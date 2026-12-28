import { safeCurrentOrgBranding } from '../safeOrgBranding';
import { getHiringSettings } from './settingsStore';
import { listOpenJobs, toPublicJob, type PublicJob } from './jobStore';

// What a careers page / website widget shows: the organization's name and
// careers text, and its open jobs with their application links.

export interface CareersFeed {
  company: string;
  logoUrl: string | null;
  primaryColor: string;
  headline: string;
  intro: string;
  enabled: boolean;
  jobs: (PublicJob & { apply_url: string })[];
}

export function applyUrl(origin: string, slug: string, connectorPublicId?: string | null): string {
  const base = `${origin}/careers/${encodeURIComponent(slug)}`;
  return connectorPublicId ? `${base}?src=${encodeURIComponent(connectorPublicId)}` : base;
}

export async function loadCareersFeed(origin: string, connectorPublicId?: string | null): Promise<CareersFeed> {
  const [settings, branding] = await Promise.all([getHiringSettings(), safeCurrentOrgBranding()]);
  const company = branding?.displayName || 'Our company';
  const jobs = settings.careersEnabled ? await listOpenJobs() : [];
  return {
    company,
    logoUrl: branding?.logoUrl ?? null,
    primaryColor: branding?.primaryColor || '#111827',
    headline: settings.careersHeadline || `Careers at ${company}`,
    intro: settings.careersIntro,
    enabled: settings.careersEnabled,
    jobs: jobs.map((j) => ({ ...toPublicJob(j), apply_url: applyUrl(origin, j.slug, connectorPublicId) }))
  };
}
