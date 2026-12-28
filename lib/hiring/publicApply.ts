import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '../requestIp';
import { takeRateLimitSlots, type RateLimitTicket } from '../platform/rateLimits';
import { inHostOrg, corsHeaders, hashIp, publicError, NO_STORE } from './publicCareers';
import { findJobBySlug, type JobRecord } from './jobStore';
import { findConnectorByPublicId, type ConnectorRecord } from './connectorStore';
import { getHiringSettings } from './settingsStore';
import { readApplicationForm, submitApplication, FieldErrors } from './intake';
import { HiringError } from './db';

// The shared handler behind both public application doors:
//   - the careers page / a website's browser form (POST /api/public/careers/jobs/<slug>/apply), and
//   - a website's SERVER (POST /api/public/careers/applications, connector API key).
// Guards: per-IP and per-email rate limits, a honeypot field, a 6 MB body
// cap, the resume type sniffed from its bytes, and one live application per
// person per job.

const IP_LIMIT = { max: 10, windowMs: 60 * 60 * 1000 };
const EMAIL_LIMIT = { max: 5, windowMs: 24 * 60 * 60 * 1000 };
const MAX_BODY_BYTES = 6 * 1024 * 1024;

export async function handlePublicApplication(
  request: NextRequest,
  resolve: (fields: Record<string, unknown>) => Promise<{ job: JobRecord | null; connector: ConnectorRecord | null; source: 'careers_page' | 'website' }>,
  opts: { serverToServer: boolean; connectorForCors?: (fields: URLSearchParams) => Promise<ConnectorRecord | null> }
): Promise<NextResponse> {
  let headers: Record<string, string> = { ...NO_STORE };
  try {
    const length = Number(request.headers.get('content-length') || 0);
    if (length > MAX_BODY_BYTES) return NextResponse.json({ error: 'The upload is too large. The resume must be 5 MB or smaller.' }, { status: 413, headers });
    const result = await inHostOrg(request, async (orgId) => {
      if (!opts.serverToServer && opts.connectorForCors) {
        headers = { ...headers, ...corsHeaders(request, { write: true, connector: await opts.connectorForCors(request.nextUrl.searchParams) }) };
      }
      const settings = await getHiringSettings();
      if (!settings.careersEnabled && !opts.serverToServer) throw new HiringError('Applications are not open right now.', 404);
      const form = await request.formData().catch(() => null);
      if (!form) throw new HiringError('Send the application as a form with the resume attached.');
      const { fields, resume } = await readApplicationForm(form);
      // Honeypot: real people never see or fill this field. Pretend success.
      if (typeof fields.website === 'string' && fields.website.trim()) return { ok: true as const, applicationId: null };

      const ip = getClientIp(request) || 'unknown';
      const email = typeof fields.email === 'string' ? fields.email.trim().toLowerCase().slice(0, 160) : '';
      // Server-to-server calls come from one IP (the website's server), so only the per-email limit applies to them.
      const tickets: RateLimitTicket[] = [];
      const emailTicket = await takeRateLimitSlots([`careers-apply-email:${orgId}:${email}`], EMAIL_LIMIT);
      if (!emailTicket) throw new HiringError('Too many applications for this email address today. Please try again tomorrow.', 429);
      tickets.push(emailTicket);
      if (!opts.serverToServer) {
        const ipTicket = await takeRateLimitSlots([`careers-apply-ip:${ip}`], IP_LIMIT);
        if (!ipTicket) {
          await emailTicket.release().catch(() => undefined);
          throw new HiringError('Too many applications from here. Please try again later.', 429);
        }
        tickets.push(ipTicket);
      }
      const release = () => Promise.all(tickets.map((t) => t.release().catch(() => undefined)));

      const { job, connector, source } = await resolve(fields);
      try {
        const { applicationId } = await submitApplication({ orgId, job, fields, resume, source, connector, ipHash: hashIp(ip), createdById: null });
        return { ok: true as const, applicationId };
      } catch (error) {
        // A refused submission (validation, duplicate) should not use up the applicant's attempts.
        if (error instanceof HiringError) await release();
        throw error;
      }
    });
    if (!result) return NextResponse.json({ error: 'Not found' }, { status: 404, headers });
    return NextResponse.json(
      opts.serverToServer ? { ok: true, application_id: result.applicationId } : { ok: true, message: 'Thank you — your application has been received.' },
      { status: 201, headers }
    );
  } catch (error) {
    if (error instanceof FieldErrors) return NextResponse.json({ error: error.message, fields: error.fields }, { status: 400, headers });
    return publicError(error, headers);
  }
}

export { findJobBySlug, findConnectorByPublicId };
