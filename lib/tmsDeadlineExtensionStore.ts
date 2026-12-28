import { Model } from 'sequelize';
import { db, isUuid } from './db';
import { DeadlineExtensionReason, TmsDeadlineExtensionRecord } from './types';

export type DeadlineApprovalTier = 'plain' | 'manager' | 'admin';

const INCLUDES = [
  { get model() { return db.User; }, as: 'extendedBy', paranoid: false, attributes: ['id', 'username', 'name'] },
  { get model() { return db.User; }, as: 'approvedBy', paranoid: false, attributes: ['id', 'username', 'name'] }
];

function isoOrEmpty(value: unknown): string {
  if (!value) return '';
  return value instanceof Date ? value.toISOString() : String(value);
}

function toRecord(row: Model): TmsDeadlineExtensionRecord {
  const plain = row.get({ plain: true }) as Record<string, unknown>;
  const extendedBy = plain.extendedBy as { username?: string; name?: string } | null;
  const approvedBy = plain.approvedBy as { username?: string; name?: string } | null;
  return {
    id: plain.id as string,
    tmsProjectId: plain.tms_project_id as string,
    previousDeadline: plain.previous_deadline ? String(plain.previous_deadline) : '',
    newDeadline: String(plain.new_deadline),
    reason: plain.reason as DeadlineExtensionReason,
    remark: (plain.remark as string) ?? '',
    attachments: Array.isArray(plain.attachments) ? (plain.attachments as string[]) : [],
    status: plain.status as TmsDeadlineExtensionRecord['status'],
    extendedByName: extendedBy?.name ?? extendedBy?.username ?? '',
    extendedByUsername: extendedBy?.username ?? '',
    approvedByName: approvedBy?.name ?? approvedBy?.username ?? '',
    approvedByUsername: approvedBy?.username ?? '',
    approvedAt: isoOrEmpty(plain.approved_at),
    decisionRemark: (plain.decision_remark as string) ?? '',
    createdAt: isoOrEmpty(plain.created_at)
  };
}

export async function listForProject(tmsProjectId: string): Promise<TmsDeadlineExtensionRecord[]> {
  if (!isUuid(tmsProjectId)) return [];
  const rows = await db.TmsProjectDeadlineExtension.findAll({
    where: { tms_project_id: tmsProjectId } as never,
    include: INCLUDES as never,
    order: [['created_at', 'DESC']]
  });
  return rows.map(toRecord);
}

export async function findById(extensionId: string): Promise<TmsDeadlineExtensionRecord | undefined> {
  if (!isUuid(extensionId)) return undefined;
  const row = await db.TmsProjectDeadlineExtension.findByPk(extensionId, { include: INCLUDES as never });
  return row ? toRecord(row) : undefined;
}

export interface RequestExtensionInput {
  tmsProjectId: string;
  previousDeadline: string;
  newDeadline: string;
  reason: DeadlineExtensionReason;
  remark: string;
  attachments?: string[];
  requestedByUserId: string;
  requesterTier: DeadlineApprovalTier;
}

export class InvalidDeadlineExtensionError extends Error {}

// A 'plain' requester's row starts 'pending_manager'; 'manager' and 'admin'
// requesters are auto-approved (managers too, as for TMS tasks) and
// the project's deadline is updated
// immediately, in the same transaction — identical to this app's previous
// (pre-approval) behavior for that one tier.
export async function requestExtension(input: RequestExtensionInput): Promise<TmsDeadlineExtensionRecord> {
  const remark = input.remark.trim();
  if (!remark) throw new InvalidDeadlineExtensionError('A remark is required to extend the deadline.');
  if (input.previousDeadline && input.newDeadline <= input.previousDeadline) {
    throw new InvalidDeadlineExtensionError('The new deadline must be later than the current deadline.');
  }

  // Managers self-approve too (same rule as TMS task extensions): the
  // mandatory remark and the extension row + audit entry are the record.
  const isAutoApproved = input.requesterTier === 'admin' || input.requesterTier === 'manager';
  const status = isAutoApproved ? 'approved' : 'pending_manager';

  const row = await db.sequelize.transaction(async (t) => {
    const project = await db.TmsProject.findByPk(input.tmsProjectId, { transaction: t });
    if (!project) throw new InvalidDeadlineExtensionError('Project not found');
    if (isAutoApproved) await project.update({ deadline: input.newDeadline } as never, { transaction: t });
    return db.TmsProjectDeadlineExtension.create(
      {
        tms_project_id: input.tmsProjectId,
        previous_deadline: input.previousDeadline || null,
        new_deadline: input.newDeadline,
        reason: input.reason,
        remark,
        attachments: input.attachments || [],
        extended_by: input.requestedByUserId,
        status,
        approved_by: isAutoApproved ? input.requestedByUserId : null,
        approved_at: isAutoApproved ? new Date() : null
      } as never,
      { transaction: t }
    );
  });

  const withAssoc = await db.TmsProjectDeadlineExtension.findByPk(row.get('id') as string, { include: INCLUDES as never });
  return toRecord(withAssoc as Model);
}

export interface DecideExtensionInput {
  extensionId: string;
  decision: 'approve' | 'reject';
  deciderUserId: string;
  deciderTier: DeadlineApprovalTier;
  decisionRemark?: string;
}

// pending_manager -> decidable by manager or admin tier; pending_admin ->
// admin tier only (it already cleared the manager step, or was raised
// directly by a manager who can't approve themselves). Approving updates
// TmsProject.deadline in the same transaction as the status flip — rejecting
// never touches the project.
export async function decideExtension(input: DecideExtensionInput): Promise<TmsDeadlineExtensionRecord> {
  if (!isUuid(input.extensionId)) throw new InvalidDeadlineExtensionError('Extension not found');
  const decisionRemark = (input.decisionRemark || '').trim();
  if (input.decision === 'reject' && !decisionRemark) {
    throw new InvalidDeadlineExtensionError('A remark is required to reject an extension request.');
  }

  const row = await db.sequelize.transaction(async (t) => {
    const extension = await db.TmsProjectDeadlineExtension.findByPk(input.extensionId, { transaction: t });
    if (!extension) throw new InvalidDeadlineExtensionError('Extension not found');
    const status = extension.get('status') as string;

    if (status === 'pending_manager') {
      if (input.deciderTier !== 'manager' && input.deciderTier !== 'admin') {
        throw new InvalidDeadlineExtensionError('Only a Manager or Admin can decide this request.');
      }
    } else if (status === 'pending_admin') {
      if (input.deciderTier !== 'admin') {
        throw new InvalidDeadlineExtensionError('Only an Admin can decide this request.');
      }
    } else {
      throw new InvalidDeadlineExtensionError('This request has already been decided.');
    }

    const newStatus = input.decision === 'approve' ? 'approved' : 'rejected';
    await extension.update(
      { status: newStatus, approved_by: input.deciderUserId, approved_at: new Date(), decision_remark: decisionRemark } as never,
      { transaction: t }
    );

    if (input.decision === 'approve') {
      const project = await db.TmsProject.findByPk(extension.get('tms_project_id') as string, { transaction: t });
      if (project) await project.update({ deadline: extension.get('new_deadline') } as never, { transaction: t });
    }

    return extension;
  });

  const withAssoc = await db.TmsProjectDeadlineExtension.findByPk(row.get('id') as string, { include: INCLUDES as never });
  return toRecord(withAssoc as Model);
}
