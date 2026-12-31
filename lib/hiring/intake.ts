import { after } from 'next/server';
import { runAsOrg } from '../tenant/context';
import { OBEDIEN_ORG_ID } from '../obedien/config';
import { recordConsentGiven } from '../obedien/reports';
import { HiringError } from './db';
import { createApplication, parseApplicant } from './applicationStore';
import { getHiringSettings } from './settingsStore';
import { processApplication } from './analysis';
import { sendCandidateEmail } from './notify';
import { recordConnectorApplication, type ConnectorRecord } from './connectorStore';
import { APPLICATION_CONSENT_TEXT } from './publicFormat';
import { RESUME_MAX_BYTES } from './resumeText';
import { jobAcceptsApplications, type ApplicationSource } from './pipeline';
import type { JobRecord } from './jobStore';

// One intake path for every way an application arrives — the careers page,
// a company website (browser form or server API), and HR adding a candidate
// by hand — so validation, duplicate checks, storage, the confirmation email
// and the AI analysis behave the same whichever door was used.

export class FieldErrors extends HiringError {
  fields: Record<string, string>;
  constructor(fields: Record<string, string>) {
    super('Please check the highlighted fields.', 400);
    this.fields = fields;
  }
}

/** Multipart form → plain fields + the resume file. */
export async function readApplicationForm(form: FormData): Promise<{ fields: Record<string, unknown>; resume: { name: string; bytes: Buffer } | null }> {
  const fields: Record<string, unknown> = {};
  let resume: { name: string; bytes: Buffer } | null = null;
  for (const [key, value] of form.entries()) {
    if (typeof value === 'string') {
      if (key === 'skills') fields.skills = [...((fields.skills as string[]) || []), ...value.split(/[,\n]/)];
      else fields[key] = value;
    } else if (key === 'resume' && value.size > 0) {
      if (value.size > RESUME_MAX_BYTES) throw new FieldErrors({ resume: 'The resume must be 5 MB or smaller.' });
      resume = { name: value.name || 'resume', bytes: Buffer.from(await value.arrayBuffer()) };
    }
  }
  return { fields, resume };
}

export async function submitApplication(input: {
  orgId: string;
  job: JobRecord | null;
  fields: Record<string, unknown>;
  resume: { name: string; bytes: Buffer } | null;
  source: ApplicationSource;
  connector: ConnectorRecord | null;
  ipHash: string | null;
  createdById: string | null;
}): Promise<{ applicationId: string }> {
  const job = input.job;
  if (!job) throw new HiringError('This job is not available.', 404);
  // HR may add a candidate to any job that is not closed; the public only to open ones.
  if (input.createdById ? job.status === 'closed' : !jobAcceptsApplications(job)) {
    throw new HiringError(input.createdById ? 'This job is closed. Reopen it to add candidates.' : 'This position is no longer accepting applications.', 409);
  }
  const parsed = parseApplicant(input.fields, { requireConsent: !input.createdById });
  if ('errors' in parsed) throw new FieldErrors(parsed.errors);
  if (!input.resume) throw new FieldErrors({ resume: 'Attach your resume (PDF, DOC or DOCX).' });

  const created = await createApplication({
    job,
    applicant: parsed.input,
    resume: input.resume,
    source: input.source,
    connectorId: input.connector?.id ?? null,
    ipHash: input.ipHash,
    createdById: input.createdById
  });
  if (input.connector) await recordConnectorApplication(input.connector.id).catch(() => undefined);
  // Only our own careers form: a company website shows its own wording, which we never saw.
  if (input.source === 'careers_page' && input.orgId === OBEDIEN_ORG_ID) await recordConsentGiven('recruitment', parsed.input.email, APPLICATION_CONSENT_TEXT);

  const settings = await getHiringSettings();
  const orgId = input.orgId;
  const applicationId = created.id;
  // After the response: the applicant is not kept waiting for the AI. The
  // cron sweep (/api/cron/hiring-analysis) picks up anything this misses.
  after(() =>
    runAsOrg(orgId, async () => {
      if (!input.createdById && settings.sendApplicationConfirmation) {
        await sendCandidateEmail(applicationId, 'application_received', { actorId: null }).catch((e) => console.error('[hiring] confirmation email failed:', e));
      }
      await processApplication(applicationId, { triggeredById: input.createdById });
    })
  );
  return { applicationId };
}
