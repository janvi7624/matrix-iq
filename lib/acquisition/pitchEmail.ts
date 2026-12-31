import { Op } from 'sequelize';
import { db } from '../db';
import { logAudit } from '../auditLogStore';
import { sendEmail, isEmailConfigured } from '../email/emailService';
import { renderPitchEmail } from './pitchEmailTemplate';
import { buildUnsubscribeUrl } from '../unsubscribeToken';
import { normalizeEmail } from '../festivalCampaignPlan';
import { isPermitted } from '../obedien/client';
import { marketingPurposeKey } from '../obedien/config';
import { clientContacts } from './clientMaster';
import { getProspect, latestReply, listPitches } from './store';

// Emails an APPROVED pitch to the prospect's contact — the last manual step
// of AI Client Acquisition, automated.
//
// Guards, all required:
//   - ACQUISITION_EMAIL_ENABLED must be exactly 'true'; otherwise a dry run
//     (audited, nothing leaves the server).
//   - a human approved the exact text (only approved pitches are sent).
//   - a contact email is on file in Client Master. Contacts saved on the
//     prospect are deliberately NOT used, checked or not: they did not ask to hear from us,
//     and complaints about cold mail would put the SES account that sends
//     quotations and reports at risk. A salesperson sends those from their own
//     mailbox (pitchMailto.ts).
//   - the address has not unsubscribed (shared email_unsubscribes list).
//   - with Obedien set up, the person has agreed to marketing mail; no answer
//     from Obedien counts as no (docs/obedien.md).
//   - the company has not replied that it is not interested.
//   - never twice for the same pitch (the audit row is the marker; it holds no
//     address, because audit rows are permanent).
//   - every mail carries an unsubscribe link, or it is not sent.

const SENT_ACTION = 'Approved pitch emailed';
const DRY_ACTION = 'Approved pitch email (dry run)';

export function isPitchEmailLive(): boolean {
  return process.env.ACQUISITION_EMAIL_ENABLED === 'true' && isEmailConfigured();
}

function appUrl(): string {
  return process.env.APP_URL?.replace(/\/+$/, '') || '';
}

async function alreadyEmailed(prospectId: string, marker: string): Promise<boolean> {
  const n = await db.AuditLog.count({ where: { entity_id: prospectId, action: SENT_ACTION, remarks: { [Op.startsWith]: marker } } as never });
  return (n as unknown as number) > 0;
}

/** Sends (or dry-runs) the approved pitch. Never throws; returns what happened. */
export async function emailApprovedPitch(org: string, prospectId: string, actorUsername: string): Promise<{ sent: boolean; note: string }> {
  try {
    const prospect = await getProspect(org, prospectId);
    if (!prospect) return { sent: false, note: 'Prospect not found.' };
    const pitch = (await listPitches(org, prospectId)).find((p) => p.status === 'approved');
    if (!pitch) return { sent: false, note: 'No approved pitch.' };
    if (!prospect.client_key) return { sent: false, note: 'New company — open the pitch from its Contacts to send it yourself.' };
    if ((await latestReply(org, prospectId))?.outcome === 'not_interested') return { sent: false, note: 'They replied that they are not interested — not sent.' };
    const contact = (await clientContacts(org, prospect.client_key)).find((c) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email));
    if (!contact) return { sent: false, note: 'No contact email on file — send it yourself.' };

    const to = normalizeEmail(contact.email);
    const marker = `pitch ${pitch.id}`;
    if (await alreadyEmailed(prospectId, marker)) return { sent: false, note: 'Already emailed.' };
    const optedOut = await db.EmailUnsubscribe.count({ where: { email: to } as never });
    if ((optedOut as unknown as number) > 0) return { sent: false, note: `${to} has unsubscribed — not sent.` };
    const purpose = marketingPurposeKey(org);
    if (purpose && !(await isPermitted(to, purpose))) return { sent: false, note: `${to} has not agreed to marketing emails (Obedien) — not sent.` };

    const live = isPitchEmailLive();
    if (live) {
      const unsubscribeUrl = buildUnsubscribeUrl(appUrl(), to, org);
      if (!unsubscribeUrl) return { sent: false, note: 'Not sent: the unsubscribe link needs APP_URL to be set on the server.' };
      const { html, text } = renderPitchEmail(pitch.subject, pitch.body, unsubscribeUrl);
      await sendEmail({ to, subject: pitch.subject, html, text });
    }
    await logAudit({
      by: actorUsername,
      role: 'system',
      entityType: 'acquisition_prospect',
      entityId: prospectId,
      action: live ? SENT_ACTION : DRY_ACTION,
      previousStatus: '',
      newStatus: '',
      remarks: marker,
      ip: ''
    });
    return live
      ? { sent: true, note: `Emailed to ${to}.` }
      : { sent: false, note: `Dry run — would email ${to} (set ACQUISITION_EMAIL_ENABLED=true to send).` };
  } catch (error) {
    // The approver sees the reason; the permanent record must not hold it (it can contain the address).
    await logAudit({
      by: actorUsername, role: 'system', entityType: 'acquisition_prospect', entityId: prospectId, action: 'Approved pitch email failed',
      previousStatus: '', newStatus: '', remarks: 'Not sent. Send it yourself.', ip: ''
    });
    return { sent: false, note: `Email failed: ${error instanceof Error ? error.message : String(error)}` };
  }
}
