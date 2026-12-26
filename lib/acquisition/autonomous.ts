import { QueryTypes } from 'sequelize';
import { sequelize } from '../db';
import { logAudit } from '../auditLogStore';
import { assignLeads, canWorkLead, createOrMergeLead, findDuplicateLead, findLeadById } from '../leadStore';
import { findUserById } from '../userStore';
import { notifyUsers } from '../notificationStore';
import { createInteraction } from '../ai/leadConversationStore';
import { currentOrgId } from '../tenant/context';
import { runAcquisitionAi } from './aiRunner';
import { prospectSourceText, sanitizePitch } from './intelligence';
import { autoSystemPrompt, compactCatalogue, mentionsUnmatchedProduct, sanitizeAuto } from './autoPipeline';
import { dataClassOf, factsOf, matchOf } from './prospectAi';
import { clientContacts, clientContexts } from './clientMaster';
import { validateProspect, withoutContactDetails } from './prospectInput';
import { toLeadInput, validateConvertInput } from './convert';
import { acceptedProducts } from './intelligence';
import type { ReplyOutcome } from './reply';
import {
  PIPELINE_FAILED_ACTION,
  PIPELINE_RETRY_HOURS,
  acquireAiLock,
  aiRunsToday,
  activeProducts,
  createPitch,
  insertClientProspect,
  latestReply,
  listContacts,
  prospectClientKeys,
  currentInsights,
  prospectsDueFollowUp,
  recentRejectionNotes,
  getProspect,
  listPitches,
  markConverted,
  recordReply,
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
// contact is known (Client Master, or saved on the prospect). Nothing is ever emailed to the
// prospect automatically — the CRM lead and the approved text are the output.

export const AUTO_ACTOR = 'MatrixIQ (automatic)';
const LOCK_SECONDS = 150;
const PER_SWEEP = 5;
// Follow-ups that need no AI call (no products to mention) do not use up a slot.
const FOLLOW_UPS_READ = 50;
// Stops the automatic runs, never a person's click: a big CSV import is spread over days.
export const DAILY_AUTO_RUNS = 200;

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
  /** The AI provider is out of capacity: the sweep stops, and the next one carries on. */
  rateLimited?: boolean;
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
    // The sweep's list may be old by now: another sweep can have done this one.
    const now = await getProspect(org, prospectId);
    const rescore = now?.status === 'disqualified' && (await currentInsights(org, prospectId)).score?.payload.scoringVersion !== 2;
    if (now?.status !== 'new' && !rescore) return { prospectId, status: 'skipped', note: 'already processed' };
    const facts = factsOf(prospect);
    const prospectText = prospectSourceText(facts);
    const dataClass = dataClassOf(prospect);
    const products = await activeProducts(org);
    const feedback = await recentRejectionNotes(org);

    const out = await runAcquisitionAi({
      org, userId: actorUserId, purpose: 'acq_auto', dataClass,
      system: autoSystemPrompt(products),
      blocks: [
        { label: 'PROSPECT', content: prospectText, untrusted: true },
        { label: 'PRODUCTS', content: compactCatalogue(products) || '(no active products)' },
        // Learning loop: why reviewers rejected recent pitches — avoid repeating it.
        ...(feedback.length ? [{ label: 'REVIEWER_FEEDBACK (avoid these mistakes in the pitch)', content: feedback.map((f) => `- ${f}`).join('\n'), untrusted: true }] : [])
      ],
      sanitize: sanitizeAuto(prospectText, facts, products),
      maxTokens: 3500
    });
    // Not audited: nothing happened to the prospect, and the next sweep retries it.
    if (!out.ok && out.rateLimited) return { prospectId, status: 'skipped', note: out.reason, rateLimited: true };
    if (!out.ok) {
      await audit(prospectId, PIPELINE_FAILED_ACTION, { remarks: out.reason });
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
    if (!qualified) note = 'No product fits — no pitch.';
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
    await audit(prospectId, PIPELINE_FAILED_ACTION, { remarks: 'Internal error.' });
    return { prospectId, status: 'failed', note: error instanceof Error ? error.message : String(error) };
  } finally {
    await releaseAiLock(org, prospectId);
  }
}

/**
 * After a pitch is approved: hand the prospect to the CRM by itself.
 *  - contact on file → a full lead with that contact. Client Master comes
 *    first because that is who the approved pitch is emailed to (pitchEmail.ts);
 *    otherwise the first contact saved on the prospect
 *  - no contact → a company lead flagged "find contact", so it is not lost
 *  - assigned to whoever added the prospect, and they are notified
 *  - the approved pitch is logged as the first (outbound) message on the
 *    lead, so the Lead AI starts with context
 */
export async function autoConvert(org: string, prospectId: string, actor: { userId: string; username: string }): Promise<{ leadId: string | null; note: string; followUp?: boolean }> {
  const prospect = await getProspect(org, prospectId);
  if (!prospect) return { leadId: null, note: 'Prospect not found.' };
  if (prospect.converted_at) {
    // A follow-up: nothing to convert, but the lead's conversation should show it.
    const pitch = (await listPitches(org, prospectId)).find((p) => p.status === 'approved');
    if (pitch && prospect.converted_lead_id) await logPitchOnLead(prospect.converted_lead_id, pitch, actor.userId);
    return { leadId: null, note: '', followUp: true };
  }

  const fromClient = prospect.client_key ? (await clientContacts(org, prospect.client_key)).slice(0, 1) : [];
  const saved = (await listContacts(org, prospectId)) ?? [];
  const known = [
    ...fromClient.map((c) => ({ contactName: c.name, mobile: c.mobile, email: c.email })),
    ...saved.map((c) => ({ contactName: c.name, mobile: c.phone, email: c.email, designation: c.designation }))
  ]
    .map(validateConvertInput)
    .flatMap((v) => (v.ok ? [v.value] : []))[0] ?? null;

  const approved = (await listPitches(org, prospectId)).find((p) => p.status === 'approved') ?? null;
  if (!approved) return { leadId: null, note: 'No approved pitch.' };
  if (!(await acquireAiLock(org, prospectId, 60))) return { leadId: null, note: 'busy' };
  try {
    if (known) {
      const duplicate = await findDuplicateLead(known.mobile, known.email);
      if (duplicate) {
        const [owner] = (await sequelize.query('SELECT organization_id FROM leads WHERE id = :id', { replacements: { id: duplicate.id }, type: QueryTypes.SELECT })) as { organization_id: string }[];
        if (!owner || owner.organization_id !== org) return { leadId: null, note: 'Contact matches a lead in another organisation.' };
      }
    }
    const contactInput = known ?? { contactName: `Contact at ${prospect.company_name}`.slice(0, 120), mobile: '', email: '', designation: '' };
    const input = toLeadInput(prospect, contactInput, { version: approved.version, subject: approved.subject });
    if (!known) input.notes = `${input.notes}\nACTION: find the right contact person (no contact on file).`;
    const result = await createOrMergeLead(input, actor.username);
    const leadId = result.record.id;
    if (!(await markConverted(org, prospectId, leadId, actor.userId))) return { leadId: null, note: 'already converted' };

    // Owner = whoever added the prospect (falls back to the approver).
    const ownerId = (await prospectCreator(org, prospectId)) || actor.userId;
    const wanted = await findUserById(ownerId).catch(() => undefined);
    // assignLeads refuses anyone outside the sales team; a merged lead keeps the owner it has.
    let owner = result.record.assigned_to;
    if (!owner && wanted && (await assignLeads([leadId], ownerId, actor.username).catch(() => null))?.assigned) owner = wanted.username;

    // The pitch becomes the lead's first message, for the Lead AI.
    await logPitchOnLead(leadId, approved, actor.userId);

    const tell = owner ? [owner] : [wanted?.username ?? '', actor.username];
    if (tell.some(Boolean)) {
      await notifyUsers(tell, {
        title: `${result.merged ? 'Pitch approved for your lead' : 'New CRM lead'}: ${prospect.company_name}`,
        body: !owner ? 'Pitch approved, but this lead has no owner yet. Assign it to a salesperson.'
          : known ? 'Pitch approved — the lead is yours. Follow up.' : 'Pitch approved — find the right contact person, then follow up.',
        type: 'acquisition_lead', entityType: 'lead', entityId: leadId
      });
    }
    await audit(prospectId, result.merged ? 'Auto-converted — merged into existing CRM lead' : 'Auto-converted — new CRM lead created', {
      from: prospect.status, to: 'converted', remarks: `lead ${leadId}${known ? '' : ' (no contact — flagged)'}; owner ${owner || 'unassigned'}`
    });
    return { leadId, note: [!known && 'Lead created without a contact — find one.', !owner && 'The lead has no owner yet — assign it to a salesperson.'].filter(Boolean).join(' ') };
  } finally {
    await releaseAiLock(org, prospectId);
  }
}

/** The approved text on the CRM lead's conversation, for the Lead AI. */
async function logPitchOnLead(leadId: string, pitch: { subject: string; body: string }, userId: string): Promise<void> {
  await createInteraction({
    leadId, channel: 'email', direction: 'outbound', body: `${pitch.subject}\n\n${pitch.body}`.slice(0, 8000),
    author: 'AI Client Acquisition', authorUserId: userId, language: '', createdBy: userId
  }).catch(() => undefined);
}

/** A follow-up was approved and MatrixIQ did not email it: somebody has to send it. */
export async function askOwnerToSend(org: string, prospectId: string): Promise<void> {
  const prospect = await getProspect(org, prospectId);
  if (!prospect) return;
  const lead = prospect.converted_lead_id ? await findLeadById(prospect.converted_lead_id) : undefined;
  const creatorId = await prospectCreator(org, prospectId);
  const to = lead?.assigned_to || (creatorId ? (await findUserById(creatorId).catch(() => undefined))?.username : '');
  if (!to) return;
  await notifyUsers([to], {
    title: `Follow-up ready to send: ${prospect.company_name}`,
    body: 'The follow-up was approved. MatrixIQ did not email it — open the prospect and send it yourself.',
    type: 'acquisition_lead', entityType: 'acquisition_prospect', entityId: prospectId
  });
}

export type LogReplyResult = { ok: true; withdrawn: number; alerted: boolean } | { ok: false; status: 403 | 404 | 409; error: string };

/**
 * A person logs how the company replied. Allowed for whoever may work the CRM
 * lead (the same rule as adding to its conversation) and for whoever added the
 * prospect. "Interested" alerts the lead's owner in the app, unless they
 * logged it themselves.
 */
export async function logReply(
  org: string,
  prospectId: string,
  reply: { outcome: ReplyOutcome; text: string },
  actor: { userId: string; username: string; role: string; ip: string }
): Promise<LogReplyResult> {
  const prospect = await getProspect(org, prospectId);
  if (!prospect) return { ok: false, status: 404, error: 'Not found' };
  if (prospect.status !== 'converted') return { ok: false, status: 409, error: 'Hand this prospect over to the CRM first.' };
  const lead = prospect.converted_lead_id ? await findLeadById(prospect.converted_lead_id) : undefined;
  const creatorId = await prospectCreator(org, prospectId);
  if (creatorId !== actor.userId && !(await canWorkLead(actor.username, { created_by: lead?.created_by ?? '', assigned_to: lead?.assigned_to ?? '' }))) {
    return { ok: false, status: 403, error: 'Only the lead’s owner, their manager or whoever added this prospect can log a reply.' };
  }
  if (reply.text && !lead) return { ok: false, status: 409, error: 'The CRM lead was deleted, so the reply text cannot be saved. Clear the text to log only the outcome.' };

  const withdrawn = await recordReply(org, prospectId, { ...reply, leadId: lead?.id ?? null }, actor);
  if (withdrawn === null) return { ok: false, status: 409, error: 'The prospect changed in the meantime — reload.' };

  let alerted = false;
  if (reply.outcome === 'interested') {
    const owner = lead?.assigned_to || (creatorId ? (await findUserById(creatorId).catch(() => undefined))?.username : '');
    if (owner && owner !== actor.username) {
      await notifyUsers([owner], {
        title: `Interested: ${prospect.company_name}`,
        body: lead ? 'They replied to the pitch and are interested. Contact them.' : 'They replied to the pitch and are interested.',
        type: 'acquisition_lead',
        entityType: lead ? 'lead' : 'acquisition_prospect', entityId: lead?.id ?? prospectId
      });
      alerted = true;
    }
  }
  return { ok: true, withdrawn, alerted };
}

/** Picks up to PER_SWEEP untouched prospects and runs the pipeline on each. */
export async function runAcquisitionSweep(orgOverride?: string): Promise<{ processed: AutoOutcome[]; crossSellAdded: number; approversReminded: number }> {
  const org = orgOverride || currentOrgId();
  if (!org) return { processed: [], crossSellAdded: 0, approversReminded: 0 };
  if ((await aiRunsToday(org)) >= DAILY_AUTO_RUNS) return { processed: [], crossSellAdded: 0, approversReminded: await remindApprovers(org).catch(() => 0) };
  const crossSellAdded = await autoCrossSell(org).catch(() => 0);
  const rows = (await sequelize.query(
    `SELECT id, created_by_id FROM acquisition_prospects
      WHERE organization_id = :org AND deleted_at IS NULL AND NOT is_sample
        AND (status = 'new'
             -- re-check prospects disqualified by the old (v1) scoring
             OR (status = 'disqualified' AND NOT EXISTS (
                   SELECT 1 FROM acquisition_insights s
                    WHERE s.prospect_id = acquisition_prospects.id AND s.kind = 'score' AND s.is_current
                      AND s.payload->>'scoringVersion' = '2')))
        AND NOT EXISTS (SELECT 1 FROM audit_logs f WHERE f.entity_type = 'acquisition_prospect' AND f.entity_id = acquisition_prospects.id
                          AND f.action = :failedAction AND f.at > now() - make_interval(hours => :retryHours))
        AND created_by_id IS NOT NULL AND (ai_lock_until IS NULL OR ai_lock_until < now())
      ORDER BY (status = 'new') DESC, created_at ASC LIMIT ${PER_SWEEP}`,
    { replacements: { org, failedAction: PIPELINE_FAILED_ACTION, retryHours: PIPELINE_RETRY_HOURS }, type: QueryTypes.SELECT }
  )) as { id: string; created_by_id: string }[];
  const processed: AutoOutcome[] = [];
  for (const r of rows) {
    processed.push(await processProspect(org, r.id, r.created_by_id));
    if (processed[processed.length - 1].rateLimited) break;
  }
  if (!processed.some((x) => x.rateLimited)) processed.push(...(await runFollowUps(org)));
  const approversReminded = await remindApprovers(org).catch(() => 0);
  return { processed, crossSellAdded, approversReminded };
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

// ---------- Follow-ups: no reply, no call → AI drafts the next touch ----------

const FOLLOW_UP_SYSTEM = [
  'You write a short B2B FOLLOW-UP email for Nanta Tech. Earlier emails (PREVIOUS) got no reply.',
  'Rules: 70-130 words, plain text, polite, new angle (a use case, a quick benefit, or offer a 15-minute call/demo), do not repeat the previous text,',
  'mention ONLY the products named in MATCHED, no invented facts, people, prices, discounts or dates, no guilt-tripping. One clear call to action.',
  'If REPLY is present they did answer: respect what it says, thank them, and check in lightly instead of saying they did not reply.',
  'If this is the final follow-up (FINAL: yes), close politely and leave the door open.',
  'Reply with JSON only: {"subject": string, "body": string}'
].join('\n');

/** Drafts and submits follow-up #2/#3 for converted prospects that went quiet. */
export async function runFollowUps(org: string): Promise<AutoOutcome[]> {
  const due = await prospectsDueFollowUp(org, FOLLOW_UPS_READ);
  const feedback = due.length ? await recentRejectionNotes(org) : [];
  const out: AutoOutcome[] = [];
  let calls = 0;
  for (const d of due) {
    if (calls >= PER_SWEEP) break;
    const prospectId = d.id;
    const prospect = await getProspect(org, prospectId);
    if (!prospect) continue;
    if (!(await acquireAiLock(org, prospectId, LOCK_SECONDS))) { out.push({ prospectId, status: 'skipped', note: 'busy' }); continue; }
    // Asked again under the lock and after the AI call: another sweep may have
    // drafted it, or a reply been logged, since the list was read.
    const stillDue = async () => (await prospectsDueFollowUp(org, 1, prospectId)).length > 0;
    try {
      if (!(await stillDue())) { out.push({ prospectId, status: 'skipped', note: 'no longer due' }); continue; }
      const pitches = (await listPitches(org, prospectId)).filter((p) => p.status === 'approved' || p.status === 'superseded');
      const match = matchOf((await currentInsights(org, prospectId)).match);
      const accepted = !match ? [] : match.review ? acceptedProducts(match.candidates, match.review) : match.candidates;
      if (!accepted.length) { out.push({ prospectId, status: 'skipped', note: 'no matched products' }); continue; }
      const reply = await latestReply(org, prospectId);
      const products = await activeProducts(org);
      const matchedIds = new Set(accepted.map((c) => c.productId));
      calls++;
      const res = await runAcquisitionAi({
        org, userId: d.created_by_id, purpose: 'acq_pitch', dataClass: dataClassOf(prospect),
        system: FOLLOW_UP_SYSTEM,
        blocks: [
          { label: 'PROSPECT', content: prospectSourceText(factsOf(prospect)), untrusted: true },
          { label: 'MATCHED', content: accepted.map((c) => c.productName).join('\n') },
          { label: 'PREVIOUS', content: withoutContactDetails(pitches.map((p) => `Subject: ${p.subject}\n${p.body}`).join('\n---\n')).slice(0, 4000), untrusted: true },
          ...(reply ? [{ label: 'REPLY', content: 'A while ago they answered that the timing was not right.' }] : []),
          ...(feedback.length ? [{ label: 'REVIEWER_FEEDBACK (avoid these mistakes)', content: feedback.map((f) => `- ${f}`).join('\n'), untrusted: true }] : []),
          { label: 'FINAL', content: d.sent >= 2 ? 'yes' : 'no' }
        ],
        sanitize: (raw: unknown) => {
          const pitch = sanitizePitch(raw);
          return pitch && !mentionsUnmatchedProduct(pitch, products, matchedIds) ? pitch : null;
        },
        maxTokens: 1200
      });
      if (!res.ok && res.rateLimited) { out.push({ prospectId, status: 'skipped', note: res.reason, rateLimited: true }); break; }
      if (!res.ok) {
        await audit(prospectId, PIPELINE_FAILED_ACTION, { remarks: `Follow-up: ${res.reason}` });
        out.push({ prospectId, status: 'failed', note: res.reason });
        continue;
      }
      if (!(await stillDue())) { out.push({ prospectId, status: 'skipped', note: 'no longer due' }); continue; }
      const pitchId = await createPitch(org, prospectId, { subject: res.data.subject, body: res.data.body, origin: 'ai', aiRunId: res.runId, userId: d.created_by_id });
      if (pitchId) await transitionPitch(org, pitchId, 'draft', 'submitted', null);
      await audit(prospectId, `Follow-up #${d.sent + 1} drafted and submitted`, { remarks: 'No call logged since the last approved pitch.' });
      out.push({ prospectId, status: 'done', note: `follow-up #${d.sent + 1} submitted` });
    } catch (error) {
      out.push({ prospectId, status: 'failed', note: error instanceof Error ? error.message : String(error) });
    } finally {
      await releaseAiLock(org, prospectId);
    }
  }
  return out;
}

// ---------- Auto cross-sell: keep the pipeline fed from Client Master ----------

const CROSS_SELL_PER_DAY = 10;

/**
 * Adds up to CROSS_SELL_PER_DAY existing clients (not yet prospects) per day.
 * Owner = the person who most recently added a prospect in this organisation
 * (someone actively using the module), so the approver is someone else.
 */
export async function autoCrossSell(org: string): Promise<number> {
  const [today] = (await sequelize.query(
    `SELECT count(*)::int AS n FROM acquisition_prospects
      WHERE organization_id = :org AND source = 'client_master' AND created_at >= date_trunc('day', now())`,
    { replacements: { org }, type: QueryTypes.SELECT }
  )) as { n: number }[];
  const room = CROSS_SELL_PER_DAY - (today?.n ?? 0);
  if (room <= 0) return 0;

  const [owner] = (await sequelize.query(
    `SELECT p.created_by_id FROM acquisition_prospects p JOIN users u ON u.id = p.created_by_id AND u.status = 'active'
      WHERE p.organization_id = :org AND NOT p.is_sample ORDER BY p.created_at DESC LIMIT 1`,
    { replacements: { org }, type: QueryTypes.SELECT }
  )) as { created_by_id: string }[];
  if (!owner) return 0; // nobody uses the module yet — don't start on our own

  const taken = await prospectClientKeys(org, true);
  // Most projects first: the clients we know best are the best cross-sell bets.
  const candidates = (await clientContexts(org)).filter((c) => !taken.has(c.clientKey)).sort((a, b) => b.projectCount - a.projectCount);
  let added = 0;
  for (const ctx of candidates) {
    if (added >= room) break;
    const v = validateProspect({ companyName: ctx.displayName.slice(0, 200), city: ctx.city.slice(0, 120), country: '' });
    if (!v.ok || !v.value) continue;
    const id = await insertClientProspect(org, owner.created_by_id, v.value, ctx.clientKey, ctx as unknown as Record<string, unknown>);
    if (!id) continue;
    added++;
    await audit(id, `Auto cross-sell: added from Client Master — ${ctx.displayName}`, { to: 'new', remarks: `${ctx.projectCount} project(s)` });
  }
  return added;
}

// ---------- Approver nudge: nothing waits in the queue for days ----------

/** Once a day, tells approvers when pitches have waited 24h+. The notification row is the dedup marker. */
export async function remindApprovers(org: string): Promise<number> {
  const [w] = (await sequelize.query(
    `SELECT count(*)::int AS n, (array_agg(pi.prospect_id ORDER BY pi.submitted_at))[1] AS oldest
       FROM acquisition_pitches pi JOIN acquisition_prospects p ON p.id = pi.prospect_id AND p.deleted_at IS NULL
      WHERE pi.organization_id = :org AND pi.status = 'submitted' AND pi.submitted_at < now() - interval '24 hours'`,
    { replacements: { org }, type: QueryTypes.SELECT }
  )) as { n: number; oldest: string }[];
  if (!w?.n) return 0;
  const approvers = (await sequelize.query(
    `SELECT u.id, u.username FROM users u JOIN roles r ON r.id = u."roleId"
      WHERE u.organization_id = :org AND u.status = 'active' AND r.key IN ('superadmin','admin','manager')
        AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n."userId" = u.id AND n.type = 'acquisition_approval_reminder'
                          AND n."createdAt" >= date_trunc('day', now()))`,
    { replacements: { org }, type: QueryTypes.SELECT }
  )) as { id: string; username: string }[];
  if (!approvers.length) return 0;
  await notifyUsers(approvers.map((a) => a.username), {
    title: `${w.n} AI pitch${w.n === 1 ? '' : 'es'} waiting 24h+ for approval`,
    body: 'Open AI Client Acquisition → Approval queue. One click each, or Approve all.',
    type: 'acquisition_approval_reminder', entityType: 'acquisition', entityId: w.oldest
  });
  return approvers.length;
}
