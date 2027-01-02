import type { Transaction } from 'sequelize';
import { putPlatformFile } from '../fileStorage';
import { isValidModuleKey, ModuleInputError } from '../moduleCatalog';
import { overrideIsLive } from '../entitlementRules';
import { allocateDocumentNumber, billingSelect as select, billingTransaction as inTransaction, insertInvoice, type Invoice } from './billing';
import { addOrgOverride, getModule, listOrgOverrides, recordModuleRelease, saveModule } from './entitlementStore';
import {
  CLIENT_DECISIONS,
  CustomizationInputError,
  detailsEditable,
  netOneTimeFee,
  nextInvoiceable,
  platformMoveNeedsNote,
  platformNextStatuses,
  pricingEditable,
  proposalProblem,
  publishingAllowed,
  CUSTOMIZATION_STATUS_LABEL,
  type ClientDecision,
  type CustomizationEvent,
  type CustomizationMilestone,
  type CustomizationPricing,
  type CustomizationRecord,
  type CustomizationStatus,
  type EventKind,
  type MilestoneInput,
  type PlanningInput,
  type RequestDetailsInput
} from './customizationRules';

// Customization requests (docs/enterprise-saas-audit.md §5.2; migration
// 20261218100000). Control plane: raw SQL, unscoped, every row names its
// organization. The organization-side routes call the functions that take
// `orgId` and pass the signed-in organization — never one from the request
// body — so one client can never read or act on another's request.

type Row = Record<string, unknown>;

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function toRecord(r: Row): CustomizationRecord {
  return {
    id: String(r.id),
    number: String(r.number),
    organizationId: String(r.organization_id),
    organizationName: String(r.organization_name ?? ''),
    title: String(r.title),
    category: String(r.category ?? ''),
    scope: String(r.scope ?? ''),
    spec: String(r.spec ?? ''),
    priority: r.priority as CustomizationRecord['priority'],
    status: r.status as CustomizationStatus,
    requestedVia: r.requested_via as CustomizationRecord['requestedVia'],
    requestedBy: String(r.requested_by ?? ''),
    estimateHours: num(r.estimate_hours),
    estimatedCost: num(r.estimated_cost),
    pricing: {
      oneTimeFee: num(r.one_time_fee),
      discount: Number(r.discount ?? 0),
      gstRate: Number(r.gst_rate ?? 18),
      recurringFee: Number(r.recurring_fee ?? 0),
      maintenanceFee: Number(r.maintenance_fee ?? 0)
    },
    eta: str(r.eta),
    assignees: Array.isArray(r.assignees) ? (r.assignees as unknown[]).map(String) : [],
    moduleKey: str(r.module_key),
    proposalSentAt: str(r.proposal_sent_at),
    approvedAt: str(r.approved_at),
    approvedBy: str(r.approved_by),
    deliveredAt: str(r.delivered_at),
    createdBy: String(r.created_by ?? ''),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  };
}

function toEvent(r: Row): CustomizationEvent {
  const a = r.attachment as { name?: string; size?: number; contentType?: string } | null;
  return {
    id: String(r.id),
    kind: r.kind as EventKind,
    visibility: r.visibility as CustomizationEvent['visibility'],
    body: String(r.body ?? ''),
    fromStatus: (r.from_status as CustomizationStatus | null) ?? null,
    toStatus: (r.to_status as CustomizationStatus | null) ?? null,
    attachment: a ? { name: String(a.name ?? 'file'), size: Number(a.size ?? 0), contentType: String(a.contentType ?? '') } : null,
    actorType: r.actor_type as CustomizationEvent['actorType'],
    actor: String(r.actor ?? ''),
    createdAt: String(r.created_at)
  };
}

export interface Actor {
  type: 'platform' | 'organization';
  name: string;
}

async function addEvent(
  t: Transaction | undefined,
  requestId: string,
  e: { kind: EventKind; visibility: 'internal' | 'client'; body?: string; fromStatus?: string | null; toStatus?: string | null; attachment?: Row | null; actor: Actor | 'system' }
): Promise<void> {
  const actorType = e.actor === 'system' ? 'system' : e.actor.type;
  const actor = e.actor === 'system' ? '' : e.actor.name;
  await select(
    `INSERT INTO customization_events (request_id, kind, visibility, body, from_status, to_status, attachment, actor_type, actor)
     VALUES (:requestId, :kind, :visibility, :body, :fromStatus, :toStatus, CAST(:attachment AS jsonb), :actorType, :actor) RETURNING id`,
    {
      requestId,
      kind: e.kind,
      visibility: e.visibility,
      body: (e.body ?? '').slice(0, 20_000),
      fromStatus: e.fromStatus ?? null,
      toStatus: e.toStatus ?? null,
      attachment: e.attachment ? JSON.stringify(e.attachment) : null,
      actorType,
      actor: actor.slice(0, 255)
    },
    t
  );
}

const SELECT_REQUEST = `SELECT c.*, o.name AS organization_name FROM customization_requests c JOIN organizations o ON o.id = c.organization_id`;

/* ---------------------------------- reads ---------------------------------- */

export async function listCustomizations(filter: { organizationId?: string; status?: CustomizationStatus } = {}): Promise<CustomizationRecord[]> {
  const where: string[] = [];
  if (filter.organizationId) where.push('c.organization_id = :organizationId');
  if (filter.status) where.push('c.status = :status');
  const rows = await select<Row>(`${SELECT_REQUEST} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.updated_at DESC LIMIT 500`, filter);
  return rows.map(toRecord);
}

/** Requests nobody has started on: the badge on Platform → Customizations. 0 when they can't be counted. */
export async function countNewCustomizations(): Promise<number> {
  try {
    const [row] = await select<{ n: number }>(`SELECT COUNT(*)::int AS n FROM customization_requests WHERE status = 'REQUESTED'`);
    return row?.n ?? 0;
  } catch {
    return 0;
  }
}

/** One request; with `orgId`, only if it belongs to that organization. */
export async function getCustomization(id: string, orgId?: string, t?: Transaction, forUpdate = false): Promise<CustomizationRecord | null> {
  const rows = await select<Row>(
    `${SELECT_REQUEST} WHERE c.id = :id ${orgId ? 'AND c.organization_id = :orgId' : ''} ${forUpdate ? 'FOR UPDATE OF c' : ''}`,
    { id, orgId: orgId ?? null },
    t
  );
  return rows[0] ? toRecord(rows[0]) : null;
}

export async function listMilestones(requestId: string, t?: Transaction): Promise<CustomizationMilestone[]> {
  const rows = await select<Row>(
    `SELECT m.*, i.number AS invoice_number, i.status AS invoice_status FROM customization_milestones m
     LEFT JOIN platform_invoices i ON i.id = m.invoice_id WHERE m.request_id = :requestId ORDER BY m.sort, m.created_at`,
    { requestId },
    t
  );
  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    amount: Number(r.amount),
    dueDate: str(r.due_date),
    invoiceId: str(r.invoice_id),
    invoiceNumber: str(r.invoice_number),
    invoiceStatus: str(r.invoice_status)
  }));
}

export async function listEvents(requestId: string, clientOnly = false): Promise<CustomizationEvent[]> {
  const rows = await select<Row>(
    `SELECT * FROM customization_events WHERE request_id = :requestId ${clientOnly ? "AND visibility = 'client'" : ''} ORDER BY created_at, id`,
    { requestId }
  );
  return rows.map(toEvent);
}

/** The stored file of one attachment event, if it is on this request (and client-visible when `clientOnly`). */
export async function findAttachment(requestId: string, eventId: string, clientOnly: boolean): Promise<{ pathname: string; name: string } | null> {
  const rows = await select<{ attachment: { pathname?: string; name?: string } | null }>(
    `SELECT attachment FROM customization_events WHERE id = :eventId AND request_id = :requestId AND attachment IS NOT NULL
     ${clientOnly ? "AND visibility = 'client'" : ''}`,
    { requestId, eventId }
  );
  const a = rows[0]?.attachment;
  return a?.pathname ? { pathname: a.pathname, name: a.name || 'file' } : null;
}

/* ---------------------------------- writes ---------------------------------- */

export async function createCustomization(input: { organizationId: string; details: RequestDetailsInput; via: 'platform' | 'organization'; requestedBy: string; actor: Actor }): Promise<CustomizationRecord> {
  const id = await inTransaction(async (t) => {
    const [org] = await select<{ id: string }>("SELECT id FROM organizations WHERE id = :id AND status <> 'deleted'", { id: input.organizationId }, t);
    if (!org) throw new CustomizationInputError('Organization not found.');
    const number = await allocateDocumentNumber(t, 'customization_requests', 'number', 'CR');
    const d = input.details;
    const [row] = await select<{ id: string }>(
      `INSERT INTO customization_requests (number, organization_id, title, category, scope, spec, priority, requested_via, requested_by, created_by)
       VALUES (:number, :orgId, :title, :category, :scope, :spec, :priority, :via, :requestedBy, :createdBy) RETURNING id`,
      { number, orgId: input.organizationId, ...d, via: input.via, requestedBy: input.requestedBy.slice(0, 255), createdBy: input.actor.name.slice(0, 255) },
      t
    );
    await addEvent(t, row.id, { kind: 'status', visibility: 'client', toStatus: 'REQUESTED', body: 'Request created.', actor: input.actor });
    return row.id;
  });
  return (await getCustomization(id)) as CustomizationRecord;
}

export async function updateDetails(id: string, details: RequestDetailsInput, actor: Actor): Promise<void> {
  await inTransaction(async (t) => {
    const r = await getCustomization(id, undefined, t, true);
    if (!r) throw new CustomizationInputError('Request not found.');
    if (!detailsEditable(r.status)) throw new CustomizationInputError('A closed request can’t be edited.');
    await select(
      `UPDATE customization_requests SET title = :title, category = :category, scope = :scope, spec = :spec, priority = :priority, updated_at = NOW()
       WHERE id = :id RETURNING id`,
      { id, ...details },
      t
    );
    await addEvent(t, id, { kind: 'comment', visibility: 'internal', body: 'Request details updated.', actor });
  });
}

export async function updatePlanning(id: string, planning: PlanningInput, actor: Actor): Promise<void> {
  await inTransaction(async (t) => {
    const r = await getCustomization(id, undefined, t, true);
    if (!r) throw new CustomizationInputError('Request not found.');
    if (!detailsEditable(r.status)) throw new CustomizationInputError('A closed request can’t be edited.');
    await select(
      `UPDATE customization_requests SET eta = :eta, estimate_hours = :estimateHours, estimated_cost = :estimatedCost,
         assignees = CAST(:assignees AS jsonb), updated_at = NOW() WHERE id = :id RETURNING id`,
      { id, eta: planning.eta, estimateHours: planning.estimateHours, estimatedCost: planning.estimatedCost, assignees: JSON.stringify(planning.assignees) },
      t
    );
    const changed: string[] = [];
    if (planning.eta !== r.eta) changed.push(`delivery date ${planning.eta ?? 'cleared'}`);
    if (planning.assignees.join(',') !== r.assignees.join(',')) changed.push(`team: ${planning.assignees.join(', ') || 'none'}`);
    if (changed.length) await addEvent(t, id, { kind: 'comment', visibility: 'internal', body: `Planning updated — ${changed.join('; ')}.`, actor });
  });
}

/** Fees and milestones together; only before the proposal goes out. */
export async function updatePricing(id: string, pricing: CustomizationPricing, milestones: MilestoneInput[], actor: Actor): Promise<void> {
  await inTransaction(async (t) => {
    const r = await getCustomization(id, undefined, t, true);
    if (!r) throw new CustomizationInputError('Request not found.');
    if (!pricingEditable(r.status)) throw new CustomizationInputError('Pricing is fixed once the proposal has been sent. Move the request back to Estimation to revise it.');
    await select(
      `UPDATE customization_requests SET one_time_fee = :oneTimeFee, discount = :discount, gst_rate = :gstRate,
         recurring_fee = :recurringFee, maintenance_fee = :maintenanceFee, updated_at = NOW() WHERE id = :id RETURNING id`,
      { id, ...pricing },
      t
    );
    await select('DELETE FROM customization_milestones WHERE request_id = :id RETURNING id', { id }, t);
    for (const [i, m] of milestones.entries()) {
      await select(
        'INSERT INTO customization_milestones (request_id, title, amount, due_date, sort) VALUES (:id, :title, :amount, :dueDate, :sort) RETURNING id',
        { id, title: m.title, amount: m.amount, dueDate: m.dueDate, sort: i },
        t
      );
    }
    const recurring = pricing.recurringFee > 0 || pricing.maintenanceFee > 0 ? `; recurring ${inr(pricing.recurringFee)}/month, maintenance ${inr(pricing.maintenanceFee)}/month` : '; no recurring charge';
    await addEvent(t, id, {
      kind: 'pricing',
      visibility: 'internal',
      body: `Pricing set: one-time ${pricing.oneTimeFee === null ? 'not set' : inr(pricing.oneTimeFee)}, discount ${inr(pricing.discount)}, GST ${pricing.gstRate}%${recurring}; ${milestones.length} milestone(s).`,
      actor
    });
  });
}

function proposalSummary(r: CustomizationRecord, milestones: CustomizationMilestone[]): string {
  const p = r.pricing;
  const parts = [`One-time development fee ${inr(p.oneTimeFee ?? 0)}`];
  if (p.discount > 0) parts.push(`discount ${inr(p.discount)} (net ${inr(netOneTimeFee(p))})`);
  parts.push(`plus GST ${p.gstRate}%`);
  parts.push(p.recurringFee > 0 ? `module subscription ${inr(p.recurringFee)}/month` : 'no extra monthly charge for the module');
  if (p.maintenanceFee > 0) parts.push(`maintenance ${inr(p.maintenanceFee)}/month`);
  if (milestones.length) parts.push(`payable in ${milestones.length} milestone(s): ${milestones.map((m) => `${m.title} ${inr(m.amount)}`).join(', ')}`);
  if (r.eta) parts.push(`estimated delivery ${r.eta}`);
  return `Proposal: ${parts.join('; ')}.`;
}

/** A Platform status change. Moves that stand for the client's decision need a note saying how it was given. */
export async function transitionByPlatform(id: string, to: CustomizationStatus, note: string, actor: Actor): Promise<CustomizationRecord> {
  await inTransaction(async (t) => {
    const r = await getCustomization(id, undefined, t, true);
    if (!r) throw new CustomizationInputError('Request not found.');
    if (!platformNextStatuses(r.status).includes(to)) throw new CustomizationInputError(`A request that is ${CUSTOMIZATION_STATUS_LABEL[r.status]} can’t move to ${CUSTOMIZATION_STATUS_LABEL[to]}.`);
    if (platformMoveNeedsNote(r.status, to) && !note.trim()) {
      throw new CustomizationInputError(to === 'REJECTED' || to === 'CANCELLED' ? 'Give the reason.' : 'This is the client’s decision: note how and when they gave it (email, call…).');
    }
    const milestones = await listMilestones(id, t);
    if (to === 'PROPOSAL_SENT') {
      const problem = proposalProblem(r.pricing, milestones);
      if (problem) throw new CustomizationInputError(problem);
    }
    await applyStatus(t, r, to, actor.name);
    if (to === 'PROPOSAL_SENT') await addEvent(t, id, { kind: 'proposal', visibility: 'client', body: proposalSummary(r, milestones), actor });
    await addEvent(t, id, { kind: 'status', visibility: 'client', fromStatus: r.status, toStatus: to, body: note.trim(), actor });
  });
  return (await getCustomization(id)) as CustomizationRecord;
}

async function applyStatus(t: Transaction, r: CustomizationRecord, to: CustomizationStatus, by: string): Promise<void> {
  await select(
    `UPDATE customization_requests SET status = :to, updated_at = NOW(),
       proposal_sent_at = CASE WHEN :to = 'PROPOSAL_SENT' THEN NOW() ELSE proposal_sent_at END,
       approved_at = CASE WHEN :to = 'APPROVED' THEN NOW() ELSE approved_at END,
       approved_by = CASE WHEN :to = 'APPROVED' THEN :by ELSE approved_by END,
       delivered_at = CASE WHEN :to = 'DEPLOYED' THEN NOW() ELSE delivered_at END
     WHERE id = :id RETURNING id`,
    { id: r.id, to, by: by.slice(0, 255) },
    t
  );
}

/** The client's own decision on a proposal or a delivery, from their organization. */
export async function decideByClient(id: string, orgId: string, decision: ClientDecision, comment: string, actor: Actor): Promise<CustomizationRecord> {
  await inTransaction(async (t) => {
    const r = await getCustomization(id, orgId, t, true);
    if (!r) throw new CustomizationInputError('Request not found.');
    const options = CLIENT_DECISIONS[r.status as keyof typeof CLIENT_DECISIONS];
    if (!options) throw new CustomizationInputError('There is nothing to decide on this request right now.');
    if (decision === 'reject' && !comment.trim()) throw new CustomizationInputError(r.status === 'PROPOSAL_SENT' ? 'Say why you are declining the proposal.' : 'Say what needs to change.');
    const to = options[decision];
    await applyStatus(t, r, to, actor.name);
    const verb = r.status === 'PROPOSAL_SENT' ? (decision === 'approve' ? 'Proposal approved' : 'Proposal declined') : decision === 'approve' ? 'Delivery accepted' : 'Changes requested';
    await addEvent(t, id, { kind: 'decision', visibility: 'client', fromStatus: r.status, toStatus: to, body: `${verb}.${comment.trim() ? ` ${comment.trim()}` : ''}`, actor });
  });
  return (await getCustomization(id, orgId)) as CustomizationRecord;
}

/** A comment, optionally with a file. Organization comments are always client-visible. */
export async function addComment(
  r: CustomizationRecord,
  input: { body: string; visibility: 'internal' | 'client'; file: File | null },
  actor: Actor
): Promise<void> {
  const body = input.body.trim();
  const hasFile = !!input.file && input.file.size > 0;
  if (!body && !hasFile) throw new CustomizationInputError('Write a comment or attach a file.');
  if (FINAL_CLOSED.includes(r.status) && actor.type === 'organization') throw new CustomizationInputError('This request is closed.');
  let attachment: Row | null = null;
  if (hasFile && input.file) {
    if (input.file.size > 20 * 1024 * 1024) throw new CustomizationInputError('Attachments: 20 MB at most.');
    const safeName = (input.file.name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100);
    const stored = await putPlatformFile(r.organizationId, `customizations/${r.id}/${crypto.randomUUID()}-${safeName}`, input.file, actor.name);
    attachment = { pathname: stored.pathname, name: safeName, size: stored.size, contentType: stored.contentType };
  }
  const visibility = actor.type === 'organization' ? 'client' : input.visibility;
  await addEvent(undefined, r.id, { kind: attachment ? 'attachment' : 'comment', visibility, body, attachment, actor });
  await select('UPDATE customization_requests SET updated_at = NOW() WHERE id = :id RETURNING id', { id: r.id });
}

const FINAL_CLOSED: readonly CustomizationStatus[] = ['COMPLETED', 'CANCELLED'];

/* --------------------------------- invoices --------------------------------- */

/**
 * Raises the one-time invoice — the whole fee, or one milestone. A one-time
 * line is never recurring (invoiceRules + DB CHECK), so it can never reach a
 * subscription invoice.
 */
export async function invoiceCustomization(id: string, milestoneId: string | null, dueDate: string | null, actor: Actor): Promise<Invoice> {
  return inTransaction(async (t) => {
    const r = await getCustomization(id, undefined, t, true);
    if (!r) throw new CustomizationInputError('Request not found.');
    const milestones = await listMilestones(id, t);
    const live = await select<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM platform_invoices WHERE customization_id = :id AND status <> 'void'
       AND id NOT IN (SELECT invoice_id FROM customization_milestones WHERE request_id = :id AND invoice_id IS NOT NULL)`,
      { id },
      t
    );
    const next = nextInvoiceable(
      r.status,
      r.pricing,
      milestones.map((m) => ({ id: m.id, title: m.title, amount: m.amount, invoiceId: m.invoiceId, invoiceLive: m.invoiceStatus !== null && m.invoiceStatus !== 'void' })),
      live[0].n > 0
    );
    if (next.kind === 'none') throw new CustomizationInputError(next.reason);
    const base = { organizationId: r.organizationId, kind: 'customization' as const, customizationId: r.id, periodStart: null, periodEnd: null, dueDate, gstRate: r.pricing.gstRate, planId: null };
    let invoice: Invoice;
    if (next.kind === 'full') {
      if (milestoneId) throw new CustomizationInputError('This request has no milestones.');
      invoice = await insertInvoice(
        {
          ...base,
          discount: r.pricing.discount,
          notes: `Customization ${r.number}`,
          lines: [{ kind: 'customization', description: `${r.title} (${r.number}) — one-time development fee`, quantity: 1, unitPrice: r.pricing.oneTimeFee ?? 0, amount: r.pricing.oneTimeFee ?? 0, recurring: false, sourceRef: `customization:${r.id}` }]
        },
        actor.name,
        t
      );
    } else {
      const target = milestones.find((m) => m.id === milestoneId);
      if (!target || !next.ids.includes(target.id)) throw new CustomizationInputError('Pick a milestone that has not been invoiced.');
      invoice = await insertInvoice(
        {
          ...base,
          discount: 0,
          notes: `Customization ${r.number} — milestone`,
          lines: [{ kind: 'milestone', description: `${r.title} (${r.number}) — ${target.title}`, quantity: 1, unitPrice: target.amount, amount: target.amount, recurring: false, sourceRef: `milestone:${target.id}` }]
        },
        actor.name,
        t
      );
      await select('UPDATE customization_milestones SET invoice_id = :invoiceId WHERE id = :mid RETURNING id', { invoiceId: invoice.id, mid: target.id }, t);
    }
    await addEvent(t, id, { kind: 'invoice', visibility: 'client', body: `Invoice ${invoice.number} drafted for ${inr(invoice.total)} (incl. GST).`, actor });
    return invoice;
  });
}

/* ---------------------------------- module ---------------------------------- */

/**
 * Registers the Module Master entry the delivered code will sit behind: a
 * DRAFT, tier custom, for this organization only. Developers add its routes
 * and navigation keys in Module Master when the reviewed code ships.
 */
export async function registerModule(id: string, key: string, actor: Actor): Promise<void> {
  const r = await getCustomization(id);
  if (!r) throw new CustomizationInputError('Request not found.');
  if (r.moduleKey) throw new CustomizationInputError(`Already linked to module ${r.moduleKey}.`);
  if (!isValidModuleKey(key)) throw new CustomizationInputError('Module key: start with a letter; letters, digits and dashes; 2–60 characters.');
  if (await getModule(key)) throw new CustomizationInputError(`A module "${key}" already exists — link it instead.`);
  await saveModule(
    {
      key,
      name: r.title.slice(0, 80),
      description: r.scope.slice(0, 500),
      category: 'Custom',
      version: '0.1.0',
      status: 'draft',
      tier: 'custom',
      availability: 'org_specific',
      ownerOrganizationId: r.organizationId,
      priceMonthly: null,
      dependsOn: [],
      navKeys: [],
      routePrefixes: [],
      sort: 900
    },
    true,
    actor.name
  );
  await linkModuleRow(r, key, actor);
}

/** Links an existing module: this organization's own, or one shared / platform-wide. */
export async function linkModule(id: string, key: string, actor: Actor): Promise<void> {
  const r = await getCustomization(id);
  if (!r) throw new CustomizationInputError('Request not found.');
  const mod = await getModule(key);
  if (!mod) throw new CustomizationInputError('Unknown module.');
  if (mod.availability === 'org_specific' && mod.ownerOrganizationId !== r.organizationId) {
    throw new CustomizationInputError(`"${mod.name}" belongs to another organization.`);
  }
  await linkModuleRow(r, key, actor);
}

async function linkModuleRow(r: CustomizationRecord, key: string, actor: Actor): Promise<void> {
  await select('UPDATE customization_requests SET module_key = :key, updated_at = NOW() WHERE id = :id RETURNING id', { id: r.id, key });
  await addEvent(undefined, r.id, { kind: 'release', visibility: 'internal', body: `Linked to module ${key}.`, actor });
}

/**
 * Makes the delivered module available to the client: records the release
 * (when a version is given) and grants the module to THIS organization only
 * (source 'custom'). The module must be active — a draft grants nothing.
 * No price on the grant: an agreed recurring fee is billed from the
 * customization itself, so it is never charged twice.
 */
export async function publishModule(id: string, release: { version: string; notes: string } | null, actor: Actor): Promise<{ granted: boolean }> {
  const r = await getCustomization(id);
  if (!r) throw new CustomizationInputError('Request not found.');
  if (!publishingAllowed(r.status)) throw new CustomizationInputError('The module can be given to the client from Testing onwards.');
  if (!r.moduleKey) throw new CustomizationInputError('Register or link the module first.');
  const mod = await getModule(r.moduleKey);
  if (!mod) throw new CustomizationInputError('The linked module no longer exists.');
  if (mod.status !== 'active') throw new CustomizationInputError(`"${mod.name}" is ${mod.status}. Add its routes and activate it in Module Master once the reviewed code is deployed.`);
  if (release?.version) {
    try {
      await recordModuleRelease({ moduleKey: mod.key, version: release.version, notes: release.notes, customizationId: r.id }, actor.name);
    } catch (error) {
      if (error instanceof ModuleInputError) throw new CustomizationInputError(error.message);
      throw error;
    }
  }
  const now = new Date();
  const already = (await listOrgOverrides(r.organizationId)).some((o) => o.moduleKey === mod.key && o.source !== 'restriction' && overrideIsLive(o, now));
  if (!already) {
    try {
      await addOrgOverride(r.organizationId, { moduleKey: mod.key, source: 'custom', startsAt: null, expiresAt: null, priceMonthly: null, reason: `Customization ${r.number}` }, actor.name);
    } catch (error) {
      if (error instanceof ModuleInputError) throw new CustomizationInputError(error.message);
      throw error;
    }
  }
  await addEvent(undefined, r.id, {
    kind: 'release',
    visibility: 'client',
    body: `${mod.name}${release?.version ? ` ${release.version}` : ''} is ${already ? 'updated' : 'now available'} in your workspace.`,
    actor
  });
  return { granted: !already };
}
