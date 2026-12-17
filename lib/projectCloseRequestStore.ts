import { QueryTypes, type Transaction } from 'sequelize';
import { db, sequelize } from './db';
import { sqlOrgId } from './tenant/scoping';
import { APPROVED_OTHER_PREFIX } from './salesStageRules';

// Close Project → "Other": a request a manager must approve before the
// project closes. Approved closes are left out of the employee's health
// score (see APPROVED_OTHER_PREFIX). Table: project_close_requests
// (db/migrations/20261217120000-create-project-close-requests.js).
//
// ISOLATION RULE: every statement filters or stamps organization_id from
// sqlOrgId() (the signed-in session), never from the request body.

export type CloseRequestStatus = 'pending' | 'approved' | 'rejected';

export interface ProjectCloseRequestRecord {
  id: string;
  project_id: string;
  reason: string;
  status: CloseRequestStatus;
  requested_by: string | null;
  requested_by_name: string;
  requested_at: string;
  decided_by: string | null;
  decided_by_name: string;
  decided_at: string | null;
  decision_remark: string;
}

export class CloseRequestError extends Error {}

async function select<T>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<T[]> {
  return (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction })) as T[];
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

function toRecord(r: Record<string, unknown>): ProjectCloseRequestRecord {
  return {
    id: r.id as string,
    project_id: r.project_id as string,
    reason: (r.reason as string) || '',
    status: r.status as CloseRequestStatus,
    requested_by: (r.requested_by as string) || null,
    requested_by_name: (r.requested_by_name as string) || '',
    requested_at: iso(r.created_at) || '',
    decided_by: (r.decided_by as string) || null,
    decided_by_name: (r.decided_by_name as string) || '',
    decided_at: iso(r.decided_at),
    decision_remark: (r.decision_remark as string) || ''
  };
}

const SELECT_SQL = `
  SELECT r.*, COALESCE(NULLIF(rq.name, ''), rq.username, '') AS requested_by_name,
         COALESCE(NULLIF(dc.name, ''), dc.username, '') AS decided_by_name
    FROM project_close_requests r
    LEFT JOIN users rq ON rq.id = r.requested_by
    LEFT JOIN users dc ON dc.id = r.decided_by`;

/** Every close request on a project, newest first — the audit trail. */
export async function listCloseRequests(projectId: string): Promise<ProjectCloseRequestRecord[]> {
  const org = await sqlOrgId('project close requests list');
  const rows = await select<Record<string, unknown>>(
    `${SELECT_SQL} WHERE r.organization_id = :org AND r.project_id = :projectId ORDER BY r.created_at DESC`,
    { org, projectId }
  );
  return rows.map(toRecord);
}

export async function findCloseRequest(id: string): Promise<ProjectCloseRequestRecord | null> {
  const org = await sqlOrgId('project close request find');
  const [row] = await select<Record<string, unknown>>(`${SELECT_SQL} WHERE r.organization_id = :org AND r.id = :id`, { org, id });
  return row ? toRecord(row) : null;
}

export async function createCloseRequest(input: { projectId: string; reason: string; requestedBy: string }): Promise<ProjectCloseRequestRecord> {
  const reason = input.reason.trim();
  if (!reason) throw new CloseRequestError('Write the reason for closing.');
  if (reason.length > 500) throw new CloseRequestError('Keep the reason under 500 characters.');
  const org = await sqlOrgId('project close request create');
  try {
    const [row] = await select<{ id: string }>(
      `INSERT INTO project_close_requests (organization_id, project_id, reason, requested_by)
       VALUES (:org, :projectId, :reason, :requestedBy) RETURNING id`,
      { org, projectId: input.projectId, reason, requestedBy: input.requestedBy }
    );
    return (await findCloseRequest(row.id))!;
  } catch (error) {
    if ((error as { parent?: { code?: string } }).parent?.code === '23505') {
      throw new CloseRequestError('A close request for this project is already waiting for approval.');
    }
    throw error;
  }
}

/**
 * Approve or reject a pending request. Approving closes the project in the
 * same transaction: status lost, stage closed_lost, lost_reason
 * 'other_approved: <reason>'.
 */
export async function decideCloseRequest(input: {
  id: string;
  decision: 'approve' | 'reject';
  deciderId: string;
  remark: string;
}): Promise<ProjectCloseRequestRecord> {
  const org = await sqlOrgId('project close request decide');
  const status: CloseRequestStatus = input.decision === 'approve' ? 'approved' : 'rejected';
  await sequelize.transaction(async (t) => {
    const [row] = await select<{ project_id: string; reason: string }>(
      `UPDATE project_close_requests
          SET status = :status, decided_by = :decider, decided_at = now(), decision_remark = :remark, updated_at = now()
        WHERE organization_id = :org AND id = :id AND status = 'pending'
        RETURNING project_id, reason`,
      { org, id: input.id, status, decider: input.deciderId, remark: input.remark.trim() },
      t
    );
    if (!row) throw new CloseRequestError('This request was already decided.');
    if (status === 'approved') {
      const project = await db.Project.findByPk(row.project_id, { transaction: t });
      if (!project) throw new CloseRequestError('Project not found');
      await project.update(
        { status: 'lost', stage: 'closed_lost', lost_reason: `${APPROVED_OTHER_PREFIX}${row.reason}`.slice(0, 255), closed_at: new Date() } as never,
        { transaction: t }
      );
    }
  });
  return (await findCloseRequest(input.id))!;
}
