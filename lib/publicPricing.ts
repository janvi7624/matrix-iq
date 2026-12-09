import { ALL_MODULES, PLANS, type Plan, type PlanId } from './plans';
import { listPlatformPlans, type PlatformPlan } from './platform/planStore';

// The public /pricing page, driven by Platform → Plans & pricing: every plan
// marked public and active, in the Platform's order, with its saved name,
// tagline, prices, limits and modules. The built-in plan of the same id only
// supplies what the Platform does not store (support level, "most popular").
// If the plans cannot be read at all, the built-in list is shown instead.

const moduleName = new Map(ALL_MODULES.map((m) => [m.key, m.name]));

function usersLine(users: number | null): string {
  return users === null ? 'Unlimited users' : `Up to ${users.toLocaleString('en-IN')} users`;
}

/** Highlights from the saved data, so they can never contradict the plan's own numbers. */
function highlights(plan: PlatformPlan, previous: PlatformPlan | undefined): string[] {
  const out = [usersLine(plan.limits.users ?? plan.included_users)];
  const prevModules = new Set(previous?.modules ?? []);
  const isSuperset = previous && previous.modules.every((m) => plan.modules.includes(m));
  if (isSuperset) out.push(`Everything in ${previous.name}`);
  const added = plan.modules.filter((m) => !(isSuperset && prevModules.has(m))).map((m) => moduleName.get(m) ?? m);
  if (added.length) out.push(added.slice(0, 3).join(', ') + (added.length > 3 ? ` + ${added.length - 3} more` : ''));
  const storage = plan.limits.storageGb;
  out.push(storage === null || storage === undefined ? 'Custom file storage' : `${storage} GB file storage`);
  return out;
}

export function toPublicPlans(saved: PlatformPlan[]): Plan[] {
  const builtIn = new Map(PLANS.map((p) => [p.id as string, p]));
  const shown = saved.filter((p) => p.is_public && p.is_active).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  const plans = shown.map((p, i): Plan => {
    const base = builtIn.get(p.id);
    const users = p.limits.users !== undefined ? p.limits.users : p.included_users;
    return {
      id: p.id as PlanId,
      name: p.name,
      tagline: p.tagline,
      monthlyPrice: p.price_monthly,
      yearlyPrice: p.price_yearly,
      includedUsers: users ?? null,
      extraUserPrice: p.extra_user_price,
      storageGb: p.limits.storageGb ?? null,
      maxDepartments: p.limits.departments ?? null,
      modules: p.modules,
      support: base?.support ?? (p.price_monthly === null ? 'Dedicated account manager' : 'Email support'),
      highlights: highlights(p, shown[i - 1]),
      featured: base?.featured
    };
  });
  // Exactly one "most popular" card: the built-in pick if it is still shown,
  // otherwise the middle plan.
  if (plans.length > 1 && !plans.some((p) => p.featured)) plans[Math.floor((plans.length - 1) / 2)].featured = true;
  return plans;
}

export async function publicPricingPlans(): Promise<Plan[]> {
  try {
    const plans = toPublicPlans(await listPlatformPlans());
    return plans.length ? plans : PLANS;
  } catch {
    return PLANS;
  }
}
