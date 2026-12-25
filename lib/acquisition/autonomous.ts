import { QueryTypes } from 'sequelize';
import { sequelize } from '../db';
import { logAudit } from '../auditLogStore';
import { createOrMergeLead, findDuplicateLead } from '../leadStore';
import { currentOrgId } from '../tenant/context';
import { runAcquisitionAi } from './aiRunner';
import { prospectSourceText } from './intelligence';
import { autoSystemPrompt, compactCatalogue, sanitizeAuto } from './autoPipeline';
import { dataClassOf, factsOf } from './prospectAi';
import { clientContacts } from './clientMaster';
import { toLeadInput, validateConvertInput } from './convert';
import {
  acquireAiLock,
  activeProducts,
  createPitch,
  getProspect,
  listPitches,
  markConverted,
  releaseAiLock,
  saveInsight,
  saveMatchReview,
  transitionPitch
} from './store';

// AI Client Acquisition — the autonomous loop.
//
// A new prospect goes, with no clicks:
//   research + score + product match + pitch draft (one AI call)
//   → AI product matches accepted as-is
//   → a QUALIFIED prospect's pitch is submitted for approval
//   → a DISQUALIFIED prospect stops there (nothing to approve)
// The one human step left is approving the pitch (one click, or "approve
// all"). Approval then hands the prospect to the CRM by itself whenever a
// contact is known (Client Master prospects). Nothing is ever emailed to the
// prospect automatically — the CRM lead and the approved text are the output.

export const AUTO_ACTOR = 'MatrixIQ (automatic)';
const LOCK_SECONDS = 150;
const PER_SWEEP = 5;

async function audit(prospectId: string, action: string, detail: { from?: string; to?: string; remarks?: string } = {}) {
  await logAudit({
    by: AUTO_ACTOR,
    role: 'system',
    entityType: 'acquisition_prospect',
    entityId: prospectId,
    action,
    previousStatus: detail.from ?? '',
    newStatus: detail.to ?? '',
    remarks: detail.remarks ?? '',
    ip: ''
  });
}

async function prospectCreator(org: string, id: string): Promise<string | null> {
  const rows = (await sequelize.query(
    'SELECT created_by_id FROM acquisition_prospects WHERE organization_id = :org AND id = :id',
    { replacements: { org, id }, type: QueryTypes.SELECT }
  )) as { created_by_id: string | null }[];
  return rows[0]?.created_by_id ?? null;
}

export interface AutoOutcome {
  prospectId: string;
  status: 'done' | 'skipped' | 'failed';
  note: string;
}

/**
 * Runs the whole pipeline for one prospect. `actorUserId` is recorded as the
 * creator of the pitch (the database requires one, and forbids that same
 * person approving it — so the approver is always someone else).
 */
export async function processProspect(org: string, prospectId: string, actorUserId: string): Promise<AutoOutcome> {
  const prospect = await getProspect(org, prospectId);
  if (!prospect) return { prospectId, status: 'skipped', note: 'not found' };
  if (prospect.status === 'converted') return { prospectId, status: 'skipped', note: 'already converted' };
  if (!(await acquireAiLock(org, prospectId, LOCK_SECONDS))) return { prospectId, status: 'skipped', note: 'busy' };

  try {
    const facts = factsOf(prospect);
    const prospectText = prospectSourceText(facts);
    const dataClass = dataClassOf(prospect);
    const products = await activeProducts(org);

    const out = await runAcquisitionAi({
      org, userId: actorUserId, purpose: 'acq_auto', dataClass,
      system: autoSystemPrompt(products),
      blocks: [
        { label: 'PROSPECT', content: prospectText, untrusted: true },
        { label: 'PRODUCTS', content: compactCatalogue(products) || '(no active products)' }
      ],
      sanitize: sanitizeAuto(prospectText, facts, products),
      maxTokens: 3500
    });
    if (!out.ok) {
      await audit(prospectId, 'Automatic pipeline could not run', { remarks: out.reason });
      return { prospectId, status: 'failed', note: out.reason };
    }
    const r = out.data;

    await saveInsight(org, prospectId, 'research', out.runId, dataClass, { ...r.research, sourceSnapshot: prospectText }, actorUserId, prospect.status === 'new' ? 'researched' : null);
    const qualified = r.score ? r.score.qualified : false;
    if (r.score) {
      const fresh = await getProspect(org, prospectId);
      const canMove = fresh && ['new', 'researched', 'qualified', 'disqualified'].includes(fresh.status);
      await saveInsight(org, prospectId, 'score', out.runId, dataClass, { ...r.score, sourceSnapshot: prospectText }, actorUserId, canMove ? (qualified ? 'qualified' : 'disqualified') : null);
    }

    // Accept the AI's product matches as they are — the sanitizer already
    // dropped anything not in the live catalogue.
    if (r.match && r.match.candidates.length) {
      const matchId = await saveInsight(org, prospectId, 'match', out.runId, dataClass, { ...r.match, sourceSnapshot: prospectText }, actorUserId, null);
      const decisions = Object.fromEntries(r.match.candidates.map((c) => [c.productId, 'accepted']));
      await saveMatchReview(org, matchId, prospectId, { decisions, added: [], note: 'Accepted automatically.' }, actorUserId, r.match.candidates.length);
    }

    // Qualified + a pitch → straight into the approval queue.
    let note = r.pitchSkipped || '';
    if (!qualified) note = 'Not qualified — no pitch submitted.';
    else if (r.pitch) {
      const open = (await listPitches(org, prospectId)).some((p) => p.status === 'draft' || p.status === 'submitted');
      if (open) note = 'A pitch is already waiting.';
      else {
        const pitchId = await createPitch(org, prospectId, { subject: r.pitch.subject, body: r.pitch.body, origin: 'ai', aiRunId: out.runId, userId: actorUserId });
        if (pitchId && (await transitionPitch(org, pitchId, 'draft', 'submitted', null))) note = 'Pitch submitted for approval.';
      }
    }

    await audit(prospectId, 'Automatic pipeline (research, score, match, pitch)', {
      remarks: `score ${r.score ? r.score.value : 'n/a'}; ${r.match?.candidates.length ?? 0} product(s); ${note}`
    });
    return { prospectId, status: 'done', note };
  } catch (error) {
    return { prospectId, status: 'failed', note: error instanceof Error ? error.message : String(error) };
  } finally {
    await releaseAiLock(org, prospectId);
  }
}

/**
 * After a pitch is approved: create the CRM lead by itself when a contact is
 * known (Client Master prospects carry one). Returns the lead id, or a reason
 * it was left for a person.
 */
export async function autoConvert(org: string, prospectId: string, actor: { userId: string; username: string }): Promise<{ leadId: string | null; note: string }> {
  const prospect = await getProspect(org, prospectId);
  if (!prospect || prospect.converted_at) return { leadId: prospect?.converted_lead_id ?? null, note: 'already converted' };
  if (!prospect.client_key) return { leadId: null, note: 'No contact on file — add one to hand it to the CRM.' };
  const contact = (await clientContacts(org, prospect.client_key))[0];
  if (!contact) return { leadId: null, note: 'No contact on file — add one to hand it to the CRM.' };
  const v = validateConvertInput({ contactName: contact.name, mobile: contact.mobile, email: contact.email });
  if (!v.ok) return { leadId: null, note: v.error };

  const approved = (await listPitches(org, prospectId)).find((p) => p.status === 'approved') ?? null;
  if (!approved) return { leadId: null, note: 'No approved pitch.' };
  if (!(await acquireAiLock(org, prospectId, 60))) return { leadId: null, note: 'busy' };
  try {
    const duplicate = await findDuplicateLead(v.value.mobile, v.value.email);
    if (duplicate) {
      const [owner] = (await sequelize.query('SELECT organization_id FROM leads WHERE id = :id', { replacements: { id: duplicate.id }, type: QueryTypes.SELECT })) as { organization_id: string }[];
      if (!owner || owner.organization_id !== org) return { leadId: null, note: 'Contact matches a lead in another organisation.' };
    }
    const result = await createOrMergeLead(toLeadInput(prospect, v.value, { version: approved.version, subject: approved.subject }), actor.username);
    if (!(await markConverted(org, prospectId, result.record.id, actor.userId))) return { leadId: null, note: 'already converted' };
    await audit(prospectId, result.merged ? 'Auto-converted — merged into existing CRM lead' : 'Auto-converted — new CRM lead created', {
      from: prospect.status, to: 'converted', remarks: `lead ${result.record.id}`
    });
    return { leadId: result.record.id, note: '' };
  } finally {
    await releaseAiLock(org, prospectId);
  }
}

/** Picks up to PER_SWEEP untouched prospects and runs the pipeline on each. */
export async function runAcquisitionSweep(orgOverride?: string): Promise<{ processed: AutoOutcome[] }> {
  const org = orgOverride || currentOrgId();
  if (!org) return { processed: [] };
  const rows = (await sequelize.query(
    `SELECT id, created_by_id FROM acquisition_prospects
      WHERE organization_id = :org AND deleted_at IS NULL AND NOT is_sample AND status = 'new'
        AND created_by_id IS NOT NULL AND (ai_lock_until IS NULL OR ai_lock_until < now())
      ORDER BY created_at ASC LIMIT ${PER_SWEEP}`,
    { replacements: { org }, type: QueryTypes.SELECT }
  )) as { id: string; created_by_id: string }[];
  const processed: AutoOutcome[] = [];
  for (const r of rows) processed.push(await processProspect(org, r.id, r.created_by_id));
  return { processed };
}

// Fallback trigger (workspace load / new prospects) for when no cron runs.
// Throttled per server instance and per organisation; never throws.
const lastRun = new Map<string, number>();
export function triggerAcquisitionSweep(org: string, force = false): void {
  const now = Date.now();
  if (!force && now - (lastRun.get(org) || 0) < 3 * 60_000) return;
  lastRun.set(org, now);
  runAcquisitionSweep(org).catch((e) => console.error('[acquisition-sweep]', e instanceof Error ? e.message : e));
}

export { prospectCreator };
