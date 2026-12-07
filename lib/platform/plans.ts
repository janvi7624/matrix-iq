import { PLANS, TRIAL_DAYS } from '../plans';

// The plans an organization can be put on. Phase 3 turns plans into editable
// data; until then they are the marketing definitions in lib/plans.ts.
export const PLAN_IDS: string[] = PLANS.map((p) => p.id);
export const PLAN_OPTIONS = PLANS.map((p) => ({ id: p.id, name: p.name }));
export const DEFAULT_TRIAL_DAYS = TRIAL_DAYS;
