import { sqlOrgId } from '../tenant/scoping';
import { AI_PROVIDER_NAMES, type AIProviderName } from '../ai/types';
import { select, HiringError, str } from './db';
import { DEFAULT_THRESHOLDS, DEFAULT_WEIGHTS, type Thresholds, type Weights } from './pipeline';

// Per-organization Hiring settings. A missing row reads as the defaults, so
// the module works the moment the migration has run.

export interface HiringSettings {
  thresholds: Thresholds;
  weights: Weights;
  autoAnalyze: boolean;
  sendApplicationConfirmation: boolean;
  careersEnabled: boolean;
  careersHeadline: string;
  careersIntro: string;
  /** Providers cleared to receive candidate resumes. Empty = no AI analysis runs. */
  aiApprovedProviders: AIProviderName[];
  updatedAt: string | null;
}

export const HIRING_SETTINGS_DEFAULTS: HiringSettings = {
  thresholds: { ...DEFAULT_THRESHOLDS },
  weights: { ...DEFAULT_WEIGHTS },
  autoAnalyze: true,
  sendApplicationConfirmation: true,
  careersEnabled: true,
  careersHeadline: '',
  careersIntro: '',
  aiApprovedProviders: [],
  updatedAt: null
};

function toSettings(r: Record<string, unknown> | undefined): HiringSettings {
  if (!r) return { ...HIRING_SETTINGS_DEFAULTS, thresholds: { ...DEFAULT_THRESHOLDS }, weights: { ...DEFAULT_WEIGHTS } };
  const providers = Array.isArray(r.ai_approved_providers) ? (r.ai_approved_providers as unknown[]) : [];
  return {
    thresholds: { strong: Number(r.strong_threshold), potential: Number(r.potential_threshold) },
    weights: { skills: Number(r.weight_skills), experience: Number(r.weight_experience), qualification: Number(r.weight_qualification) },
    autoAnalyze: Boolean(r.auto_analyze),
    sendApplicationConfirmation: Boolean(r.send_application_confirmation),
    careersEnabled: Boolean(r.careers_enabled),
    careersHeadline: str(r.careers_headline),
    careersIntro: str(r.careers_intro),
    aiApprovedProviders: providers.filter((p): p is AIProviderName => (AI_PROVIDER_NAMES as readonly unknown[]).includes(p)),
    updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : r.updated_at ? String(r.updated_at) : null
  };
}

export async function getHiringSettings(): Promise<HiringSettings> {
  const org = await sqlOrgId('hiring settings get');
  const [row] = await select('SELECT * FROM hiring_settings WHERE organization_id = :org', { org });
  return toSettings(row);
}

export interface HiringSettingsPatch {
  strongThreshold?: number;
  potentialThreshold?: number;
  weightSkills?: number;
  weightExperience?: number;
  weightQualification?: number;
  autoAnalyze?: boolean;
  sendApplicationConfirmation?: boolean;
  careersEnabled?: boolean;
  careersHeadline?: string;
  careersIntro?: string;
  aiApprovedProviders?: string[];
}

const intIn = (v: unknown, min: number, max: number, label: string): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HiringError(`${label} must be a whole number from ${min} to ${max}.`);
  return n;
};

/** Validates a patch against the current settings. Pure apart from the read. Exported for tests via mergeSettings. */
export function mergeSettings(current: HiringSettings, patch: HiringSettingsPatch): HiringSettings {
  const next: HiringSettings = { ...current, thresholds: { ...current.thresholds }, weights: { ...current.weights } };
  if (patch.strongThreshold !== undefined) next.thresholds.strong = intIn(patch.strongThreshold, 1, 100, 'Strong match threshold');
  if (patch.potentialThreshold !== undefined) next.thresholds.potential = intIn(patch.potentialThreshold, 0, 99, 'Potential match threshold');
  if (next.thresholds.potential >= next.thresholds.strong) throw new HiringError('The Potential Match threshold must be lower than the Strong Match threshold.');
  if (patch.weightSkills !== undefined) next.weights.skills = intIn(patch.weightSkills, 0, 100, 'Skills weight');
  if (patch.weightExperience !== undefined) next.weights.experience = intIn(patch.weightExperience, 0, 100, 'Experience weight');
  if (patch.weightQualification !== undefined) next.weights.qualification = intIn(patch.weightQualification, 0, 100, 'Qualification weight');
  if (next.weights.skills + next.weights.experience + next.weights.qualification !== 100) throw new HiringError('The three score weights must add up to 100.');
  if (typeof patch.autoAnalyze === 'boolean') next.autoAnalyze = patch.autoAnalyze;
  if (typeof patch.sendApplicationConfirmation === 'boolean') next.sendApplicationConfirmation = patch.sendApplicationConfirmation;
  if (typeof patch.careersEnabled === 'boolean') next.careersEnabled = patch.careersEnabled;
  if (typeof patch.careersHeadline === 'string') next.careersHeadline = patch.careersHeadline.trim().slice(0, 160);
  if (typeof patch.careersIntro === 'string') next.careersIntro = patch.careersIntro.trim().slice(0, 4000);
  if (Array.isArray(patch.aiApprovedProviders)) {
    const wanted = patch.aiApprovedProviders.filter((p): p is AIProviderName => (AI_PROVIDER_NAMES as readonly string[]).includes(p));
    // Groq is the free eval provider: invented fixtures only, never a real person's CV.
    if (wanted.includes('groq')) throw new HiringError('Groq may not receive candidate data. Approve Anthropic or OpenAI instead.');
    next.aiApprovedProviders = [...new Set(wanted)];
  }
  return next;
}

export async function updateHiringSettings(patch: HiringSettingsPatch, userId: string): Promise<HiringSettings> {
  const next = mergeSettings(await getHiringSettings(), patch);
  const org = await sqlOrgId('hiring settings update');
  const [row] = await select(
    `INSERT INTO hiring_settings (organization_id, strong_threshold, potential_threshold, weight_skills, weight_experience, weight_qualification,
                                  auto_analyze, send_application_confirmation, careers_enabled, careers_headline, careers_intro, ai_approved_providers, updated_by_id, updated_at)
     VALUES (:org, :strong, :potential, :ws, :we, :wq, :auto, :confirm, :careers, :headline, :intro, :providers::jsonb, :userId, now())
     ON CONFLICT (organization_id) DO UPDATE SET
       strong_threshold = EXCLUDED.strong_threshold, potential_threshold = EXCLUDED.potential_threshold,
       weight_skills = EXCLUDED.weight_skills, weight_experience = EXCLUDED.weight_experience, weight_qualification = EXCLUDED.weight_qualification,
       auto_analyze = EXCLUDED.auto_analyze, send_application_confirmation = EXCLUDED.send_application_confirmation,
       careers_enabled = EXCLUDED.careers_enabled, careers_headline = EXCLUDED.careers_headline, careers_intro = EXCLUDED.careers_intro,
       ai_approved_providers = EXCLUDED.ai_approved_providers, updated_by_id = EXCLUDED.updated_by_id, updated_at = now()
     RETURNING *`,
    {
      org,
      strong: next.thresholds.strong,
      potential: next.thresholds.potential,
      ws: next.weights.skills,
      we: next.weights.experience,
      wq: next.weights.qualification,
      auto: next.autoAnalyze,
      confirm: next.sendApplicationConfirmation,
      careers: next.careersEnabled,
      headline: next.careersHeadline,
      intro: next.careersIntro,
      providers: JSON.stringify(next.aiApprovedProviders),
      userId
    }
  );
  return toSettings(row);
}
