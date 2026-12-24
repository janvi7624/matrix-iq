import type { MetaEnvConfig } from './metaConfig';
import { NANTA_ORG_ID } from './tenant/organizations';

// Which organization a Meta webhook call belongs to. Meta's servers carry no
// MatrixIQ session, so without an explicit answer the webhook's queries had
// no tenant context at all: they ran unscoped (observe mode) or failed
// (enforce mode) instead of being tied to an organization.
//
// The Meta credentials are server env vars and belong to NANTA
// (lib/metaConfig.ts envBelongsTo): a correctly signed call can only come
// from NANTA's Meta app. When a page id is configured, an event for any other
// page is refused rather than guessed: null means "drop it".

export function metaWebhookOrgId(env: Pick<MetaEnvConfig, 'pageId'>, eventPageId?: string | null): string | null {
  const configured = (env.pageId || '').trim();
  const incoming = (eventPageId || '').trim();
  if (configured && incoming && configured !== incoming) return null;
  return NANTA_ORG_ID;
}
