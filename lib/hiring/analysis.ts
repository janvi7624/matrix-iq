import { db } from '../db';
import { sqlOrgId } from '../tenant/scoping';
import { getHiringFile } from '../fileStorage';
import { getAiSettings } from '../ai/aiSettingsStore';
import { createProvider } from '../ai/registry';
import { guardedComplete } from '../ai/providerPolicy';
import { costUsdFor, retentionUntil } from '../ai/cost';
import { isRateLimitMessage } from '../ai/providerFailure';
import type { AIProvider, AIProviderName, AIResult } from '../ai/types';
import { select, inTransaction, num, str, arr, isId } from './db';
import { getHiringSettings, type HiringSettings } from './settingsStore';
import { extractResumeText, resumeKindFromName } from './resumeText';
import { buildAnalysisBlocks, sanitizeAnalysis, HIRING_PROMPT_VERSION, HIRING_SYSTEM_PROMPT, type AnalysisOutput } from './analysisPrompt';
import { bandForScore, overallScore, EMPLOYMENT_TYPE_LABEL, BAND_LABEL, type Band, type EmploymentType } from './pipeline';
import { logActivity, recordStage, applicationSummary } from './applicationStore';
import { notifyNewApplication } from './notify';

// Resume analysis: the AI-Meetiq-style "analyse, score, summarise" step of
// HR → Hiring, run on MatrixIQ's own AI machinery (provider registry,
// data-class policy, ai_runs cost log).
//
// processApplication() is idempotent and never throws. It:
//   1. claims the application (ai_status -> processing; a concurrent run loses),
//   2. extracts the resume text if not done yet,
//   3. if analysis is on and a provider is approved: scores it against the job,
//   4. stores the analysis and moves the application to HR Review.
// Whatever happens, the application ends in HR Review with a reason, so a
// missing API key or an unreadable PDF never strands a candidate.
//
// What it never does: change a candidate's outcome. It can only take an
// application from Received / AI Analysis to HR Review.

/** A run holding 'processing' longer than this is assumed dead (process restart) and may be re-claimed. */
const STALE_PROCESSING_MINUTES = 10;

export interface ProviderChoice {
  provider: AIProvider | null;
  reason: string;
}

/**
 * Which provider analyses resumes: one Hiring Settings approved AND with an
 * API key. The AI Settings provider is preferred when it qualifies (with its
 * configured model); otherwise the first approved provider that has a key.
 * Exported for tests through its pure core.
 */
export function chooseProvider(
  approved: AIProviderName[],
  configured: { provider: AIProviderName; model: string },
  available: (name: AIProviderName) => boolean,
  build: (name: AIProviderName, model?: string) => AIProvider = (name, model) => createProvider(name, { model })
): ProviderChoice {
  const eligible: AIProviderName[] = approved.filter((p) => p !== 'groq');
  if (!eligible.length) return { provider: null, reason: 'No AI provider is approved for candidate resumes yet. An admin can approve one in Hiring → Settings.' };
  const order = eligible.includes(configured.provider) ? [configured.provider, ...eligible.filter((p) => p !== configured.provider)] : eligible;
  for (const name of order) {
    if (available(name)) return { provider: build(name, name === configured.provider ? configured.model || undefined : undefined), reason: '' };
  }
  return { provider: null, reason: `No API key is configured for the approved provider${eligible.length > 1 ? 's' : ''} (${eligible.join(', ')}).` };
}

interface ClaimedRow {
  id: string;
  stage: string;
  resume_path: string;
  resume_name: string;
  resume_text: string;
  cover_letter: string;
  answers: Record<string, unknown>;
  job_title: string;
  department_name: string;
  employment_type: string;
  location: string;
  description: string;
  responsibilities: string;
  required_skills: unknown;
  preferred_skills: unknown;
  min_experience: unknown;
  max_experience: unknown;
  qualifications: string;
  current_title: string;
  total_experience: unknown;
  highest_qualification: string;
  candidate_skills: unknown;
  candidate_id: string;
  current_company: string;
}

async function claim(org: string, applicationId: string, force: boolean): Promise<ClaimedRow | null> {
  const rows = await select<{ id: string }>(
    `UPDATE hiring_applications SET ai_status = 'processing', ai_started_at = now(), ai_error = '', updated_at = now()
      WHERE organization_id = :org AND id = :id AND deleted_at IS NULL
        AND (ai_status = 'pending' OR (:force AND ai_status IN ('completed','failed','skipped'))
             OR (ai_status = 'processing' AND ai_started_at < now() - (:stale || ' minutes')::interval))
      RETURNING id`,
    { org, id: applicationId, force, stale: String(STALE_PROCESSING_MINUTES) }
  );
  if (!rows.length) return null;
  const [row] = await select<ClaimedRow>(
    `SELECT a.id, a.stage, a.resume_path, a.resume_name, a.resume_text, a.cover_letter, a.answers,
            j.title AS job_title, j.department_name, j.employment_type, j.location, j.description, j.responsibilities,
            j.required_skills, j.preferred_skills, j.min_experience, j.max_experience, j.qualifications,
            c.id AS candidate_id, c.current_title, c.current_company, c.total_experience, c.highest_qualification, c.skills AS candidate_skills
       FROM hiring_applications a
       JOIN hiring_jobs j ON j.id = a.job_id AND j.organization_id = a.organization_id
       JOIN hiring_candidates c ON c.id = a.candidate_id AND c.organization_id = a.organization_id
      WHERE a.organization_id = :org AND a.id = :id`,
    { org, id: applicationId }
  );
  return row ?? null;
}

/** Received / AI Analysis -> target, recorded as the system. Leaves any HR-set stage alone. */
async function systemStage(org: string, applicationId: string, to: 'ai_analysis' | 'hr_review', note: string): Promise<void> {
  await inTransaction(async (t) => {
    const from = to === 'ai_analysis' ? ['received'] : ['received', 'ai_analysis'];
    const [row] = await select<{ prev: string }>(
      `UPDATE hiring_applications a SET stage = :to, stage_changed_at = now(), updated_at = now()
         FROM (SELECT id, stage AS prev FROM hiring_applications WHERE organization_id = :org AND id = :id FOR UPDATE) p
        WHERE a.organization_id = :org AND a.id = p.id AND a.stage IN (:from) RETURNING p.prev`,
      { org, id: applicationId, to, from },
      t
    );
    if (row) await recordStage(org, applicationId, row.prev, to, note, null, t);
  });
}

async function finish(org: string, applicationId: string, status: 'completed' | 'failed' | 'skipped', error: string): Promise<void> {
  await select(
    `UPDATE hiring_applications SET ai_status = :status, ai_error = :error, updated_at = now()
      WHERE organization_id = :org AND id = :id RETURNING id`,
    { org, id: applicationId, status, error: error.slice(0, 1000) }
  );
}

async function ensureResumeText(org: string, row: ClaimedRow): Promise<string> {
  if (row.resume_text) return row.resume_text;
  const kind = resumeKindFromName(row.resume_path) ?? resumeKindFromName(row.resume_name);
  if (!kind) return '';
  const file = await getHiringFile(row.resume_path);
  if (!file) return '';
  const text = await extractResumeText(kind, Buffer.from(await file.blob.arrayBuffer()));
  if (text) {
    await select('UPDATE hiring_applications SET resume_text = :text WHERE organization_id = :org AND id = :id RETURNING id', { org, id: row.id, text });
  }
  return text;
}

interface RunOutcome {
  ok: boolean;
  data: AnalysisOutput | null;
  reason: string;
  runId: string | null;
  provider: string;
  model: string;
}

async function runModel(org: string, row: ClaimedRow, resumeText: string, settings: HiringSettings, triggeredById: string | null): Promise<RunOutcome> {
  const ai = await getAiSettings();
  if (!ai.enabled) return { ok: false, data: null, reason: 'AI is switched off in AI Settings.', runId: null, provider: '', model: '' };
  const choice = chooseProvider(settings.aiApprovedProviders, { provider: ai.provider, model: ai.model }, (name) => createProvider(name).available());
  if (!choice.provider) return { ok: false, data: null, reason: choice.reason, runId: null, provider: '', model: '' };
  const provider = choice.provider;

  const answers = row.answers || {};
  const blocks = buildAnalysisBlocks(
    {
      title: row.job_title,
      department: row.department_name,
      employmentType: EMPLOYMENT_TYPE_LABEL[row.employment_type as EmploymentType] || row.employment_type,
      location: row.location,
      description: row.description,
      responsibilities: row.responsibilities,
      requiredSkills: arr(row.required_skills),
      preferredSkills: arr(row.preferred_skills),
      minExperience: Number(row.min_experience) || 0,
      maxExperience: num(row.max_experience),
      qualifications: row.qualifications
    },
    {
      resumeText,
      statedExperience: answers.total_experience !== null && answers.total_experience !== undefined ? `${answers.total_experience} years` : '',
      statedSkills: arr(answers.skills).join(', '),
      statedQualifications: [str(answers.highest_qualification), str(answers.qualifications)].filter(Boolean).join('; '),
      currentTitle: str(answers.current_title),
      coverLetter: row.cover_letter
    }
  );

  const run = await db.AiRun.create({
    organization_id: org,
    lead_id: null,
    purpose: 'resume_analysis',
    status: 'pending',
    triggered_by_id: triggeredById,
    prompt_version: HIRING_PROMPT_VERSION,
    retention_until: retentionUntil(new Date(), ai.retentionDays)
  } as never);
  const runId = run.get('id') as string;

  let result: AIResult<AnalysisOutput>;
  try {
    result = await guardedComplete(
      provider,
      {
        system: HIRING_SYSTEM_PROMPT,
        blocks,
        maxTokens: ai.maxOutputTokens,
        temperature: 0,
        timeoutMs: ai.timeoutMs,
        dataClass: 'candidate_resume'
      },
      sanitizeAnalysis,
      { ...ai, candidateDataApprovedProviders: settings.aiApprovedProviders }
    );
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    await db.AiRun.update({ status: 'internal_error', error_message: reason } as never, { where: { id: runId } as never });
    return { ok: false, data: null, reason, runId, provider: provider.name, model: provider.model };
  }

  await db.AiRun.update(
    {
      status: result.ok && result.data ? 'ok' : result.status,
      error_message: result.ok ? '' : result.errorMessage,
      provider: result.provider,
      model: result.model,
      prompt_tokens: result.usage.promptTokens,
      completion_tokens: result.usage.completionTokens,
      total_tokens: result.usage.promptTokens + result.usage.completionTokens,
      usage_unknown: result.usageUnknown,
      latency_ms: result.latencyMs,
      attempts: result.attempts,
      cost_usd: costUsdFor(provider.name, result.usage, ai),
      // Scores and evidence only — never the resume text itself.
      output_json: result.ok && result.data ? { ...result.data, candidate: undefined } : {}
    } as never,
    { where: { id: runId } as never }
  );

  if (!result.ok || !result.data) {
    const reason =
      isRateLimitMessage(result.errorMessage)
        ? 'The AI service is rate-limited right now. Re-run the analysis in a minute or two.'
        : result.errorMessage || `AI call ended with status ${result.status}.`;
    return { ok: false, data: null, reason, runId, provider: result.provider, model: result.model };
  }
  return { ok: true, data: result.data, reason: '', runId, provider: result.provider, model: result.model };
}

async function saveAnalysis(org: string, row: ClaimedRow, out: RunOutcome, settings: HiringSettings, triggeredById: string | null): Promise<{ score: number; band: Band }> {
  const data = out.data!;
  const score = overallScore({ skills: data.skills_score, experience: data.experience_score, qualification: data.qualification_score }, settings.weights);
  const band = bandForScore(score, settings.thresholds);
  await inTransaction(async (t) => {
    await select('UPDATE hiring_analyses SET is_current = false WHERE organization_id = :org AND application_id = :id AND is_current RETURNING id', { org, id: row.id }, t);
    const [analysis] = await select<{ id: string }>(
      `INSERT INTO hiring_analyses (organization_id, application_id, ai_run_id, overall_score, skills_score, experience_score, qualification_score, band, scoring,
                                    matched_skills, missing_skills, strengths, experience_gaps, concerns, summary, recommendation, extracted,
                                    provider, model, prompt_version, is_current, triggered_by_id)
       VALUES (:org, :id, :runId, :score, :skills, :experience, :qualification, :band, :scoring::jsonb,
               :matched::jsonb, :missing::jsonb, :strengths::jsonb, :gaps::jsonb, :concerns::jsonb, :summary, :recommendation, :extracted::jsonb,
               :provider, :model, :version, true, :triggeredById)
       RETURNING id`,
      {
        org,
        id: row.id,
        runId: out.runId,
        score,
        skills: data.skills_score,
        experience: data.experience_score,
        qualification: data.qualification_score,
        band,
        scoring: JSON.stringify({ thresholds: settings.thresholds, weights: settings.weights }),
        matched: JSON.stringify(data.matched_skills),
        missing: JSON.stringify(data.missing_skills),
        strengths: JSON.stringify(data.strengths),
        gaps: JSON.stringify(data.experience_gaps),
        concerns: JSON.stringify(data.concerns),
        summary: data.summary,
        recommendation: data.recommendation,
        extracted: JSON.stringify(data.candidate),
        provider: out.provider,
        model: out.model,
        version: HIRING_PROMPT_VERSION,
        triggeredById
      },
      t
    );
    await select(
      `UPDATE hiring_applications SET ai_score = :score, ai_band = :band, current_analysis_id = :analysisId, ai_status = 'completed', ai_error = '', updated_at = now()
        WHERE organization_id = :org AND id = :id RETURNING id`,
      { org, id: row.id, score, band, analysisId: analysis.id },
      t
    );
    // Fill in profile fields the candidate left blank — never overwrite what they typed.
    const c = data.candidate;
    await select(
      `UPDATE hiring_candidates SET
          current_title = CASE WHEN current_title = '' THEN :title ELSE current_title END,
          current_company = CASE WHEN current_company = '' THEN :company ELSE current_company END,
          total_experience = COALESCE(total_experience, :years),
          highest_qualification = CASE WHEN highest_qualification = '' THEN :qualification ELSE highest_qualification END,
          skills = CASE WHEN jsonb_array_length(skills) = 0 THEN :skills::jsonb ELSE skills END,
          updated_at = now()
        WHERE organization_id = :org AND id = :candidateId RETURNING id`,
      { org, candidateId: row.candidate_id, title: c.current_title, company: c.current_company, years: c.total_experience_years, qualification: c.highest_qualification, skills: JSON.stringify(c.skills) },
      t
    );
  });
  return { score, band };
}

export interface ProcessOutcome {
  status: 'completed' | 'failed' | 'skipped' | 'not_claimed';
  reason: string;
  score?: number;
  band?: Band;
}

/**
 * Processes one application. `force` re-runs an analysis that already
 * finished (HR's "Re-run analysis"); `analyze: false` only extracts text
 * (auto-analysis switched off). Never throws.
 */
export async function processApplication(applicationId: string, opts: { triggeredById?: string | null; force?: boolean; notify?: boolean } = {}): Promise<ProcessOutcome> {
  if (!isId(applicationId)) return { status: 'not_claimed', reason: 'Invalid application.' };
  let org = '';
  try {
    org = await sqlOrgId('hiring analysis');
    const row = await claim(org, applicationId, Boolean(opts.force));
    if (!row) return { status: 'not_claimed', reason: 'This application is already being analysed.' };
    const triggeredById = opts.triggeredById ?? null;
    const settings = await getHiringSettings();

    const resumeText = await ensureResumeText(org, row);
    const analyze = opts.force || settings.autoAnalyze;

    let outcome: ProcessOutcome;
    if (!analyze) {
      await finish(org, applicationId, 'skipped', 'Automatic AI analysis is switched off. Run it from the candidate profile when needed.');
      outcome = { status: 'skipped', reason: 'Automatic analysis is off.' };
    } else if (!resumeText) {
      const reason = 'No text could be read from the resume (it may be a scanned image). Review the file manually.';
      await finish(org, applicationId, 'failed', reason);
      await logActivity(org, applicationId, 'analysis', 'AI analysis could not run', reason, triggeredById);
      outcome = { status: 'failed', reason };
    } else {
      await systemStage(org, applicationId, 'ai_analysis', '');
      const out = await runModel(org, row, resumeText, settings, triggeredById);
      if (out.ok && out.data) {
        const { score, band } = await saveAnalysis(org, row, out, settings, triggeredById);
        await logActivity(org, applicationId, 'analysis', `AI analysis: ${score} — ${BAND_LABEL[band]}`, out.data.summary.slice(0, 600), triggeredById);
        outcome = { status: 'completed', reason: '', score, band };
      } else {
        await finish(org, applicationId, 'failed', out.reason);
        await logActivity(org, applicationId, 'analysis', 'AI analysis could not run', out.reason, triggeredById);
        outcome = { status: 'failed', reason: out.reason };
      }
    }

    await systemStage(org, applicationId, 'hr_review', outcome.status === 'completed' ? 'AI analysis complete.' : outcome.reason);
    if (opts.notify !== false && !opts.force) {
      const summary = await applicationSummary(applicationId);
      if (summary) await notifyNewApplication(applicationId, summary);
    }
    return outcome;
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    console.error('[hiring] analysis failed:', reason);
    if (org) {
      await finish(org, applicationId, 'failed', `Internal error: ${reason}`).catch(() => undefined);
      await systemStage(org, applicationId, 'hr_review', 'Analysis error.').catch(() => undefined);
    }
    return { status: 'failed', reason };
  }
}

/** HR's "Re-run analysis": queue it and run it now. */
export async function rerunAnalysis(applicationId: string, userId: string): Promise<ProcessOutcome> {
  return processApplication(applicationId, { triggeredById: userId, force: true });
}

/** Cron safety net: applications whose after-response processing never ran (or died). */
export async function processPendingApplications(limit = 10): Promise<{ processed: number; results: ProcessOutcome[] }> {
  const org = await sqlOrgId('hiring analysis sweep');
  const rows = await select<{ id: string }>(
    `SELECT id FROM hiring_applications
      WHERE organization_id = :org AND deleted_at IS NULL
        AND ((ai_status = 'pending' AND applied_at < now() - interval '2 minutes')
          OR (ai_status = 'processing' AND ai_started_at < now() - (:stale || ' minutes')::interval))
      ORDER BY applied_at LIMIT :limit`,
    { org, limit: Math.max(1, Math.min(limit, 50)), stale: String(STALE_PROCESSING_MINUTES) }
  );
  const results: ProcessOutcome[] = [];
  for (const r of rows) results.push(await processApplication(r.id));
  return { processed: rows.length, results };
}
