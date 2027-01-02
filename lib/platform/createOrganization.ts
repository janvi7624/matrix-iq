import { runAsOrg, tenantScopingMode } from '../tenant/context';
import { tenantScopingActive } from '../tenant/scoping';
import { applyOrgPrefix, orgUsernamePrefix, slugClashesWithNantaUsernames } from '../tenant/orgUsername';
import { isValidOrgSlug, orgLoginUrl } from '../tenant/hostSlug';
import { listRoles } from '../roleStore';
import { listDepartments } from '../departmentStore';
import { listModuleConfigs } from '../moduleConfigStore';
import { applyNewOrgScreens } from './orgScreens';
import { createUser } from '../userStore';
import { updateAppConfig } from '../appConfigStore';
import { DEFAULT_NUMBER_SERIES } from '../numberSeries';
import { generateTempPassword } from '../passwords';
import { getPlatformPlan } from './planStore';
import { parseModuleSelection, priceModules, type ModuleBill } from './modulePricing';
import { loadModulePricing } from './modulePricingStore';
import { activateSubscription } from './moduleSubscription';
import { findQuoteRequest, releaseRequest } from './quoteRequestStore';
import { isUuid } from '../db';
import { abandonOrganization, insertOrganization, logPlatformAction, organizationSlugTaken } from './store';

// "Add organization" (docs/platform-multi-tenancy-design.md §8):
//   1. validate, 2. insert the organization, 3. inside it: seed roles,
//   departments and module config (each store seeds itself when its table is
//   empty for that org), 4. create the first Admin with a temporary
//   password and email it with the org's own login link, 5. audit.
// If seeding or the admin fails, the organization is marked deleted and its
// short name freed (abandonOrganization), so a half-made org can't be signed
// in to and the same name can be retried.

export interface NewOrganizationInput {
  name: string;
  legalName: string;
  slug: string;
  /** A fixed plan: only for scripts (scripts/create-organization.ts). '' when `subscription` or `requestId` is given. */
  plan: string;
  /** Modules, users, storage and cycle picked on "Add organization"; priced here (lib/platform/modulePricing.ts). */
  subscription: unknown;
  /** A subscription request to start from, at the price it was sent with. */
  requestId: string | null;
  trialDays: number;
  gstin: string;
  address: string;
  contactPhone: string;
  adminName: string;
  adminEmail: string;
  adminUsername: string;
  /**
   * With a fixed plan: the screens to leave on (lib/platform/screenPlan.ts).
   * null = everything the plan includes.
   */
  screens: string[] | null;
}

export class OrganizationInputError extends Error {}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateNewOrganization(raw: Record<string, unknown>): NewOrganizationInput {
  const s = (k: string, max = 255) => (typeof raw[k] === 'string' ? (raw[k] as string).trim().slice(0, max) : '');
  const input: NewOrganizationInput = {
    name: s('name'),
    legalName: s('legalName'),
    slug: s('slug', 40).toLowerCase(),
    plan: s('plan', 40),
    subscription: raw.subscription && typeof raw.subscription === 'object' ? raw.subscription : null,
    requestId: isUuid(s('requestId', 40)) ? s('requestId', 40) : null,
    trialDays: Math.max(0, Math.min(365, Math.floor(Number(raw.trialDays) || 0))),
    gstin: s('gstin', 20).toUpperCase(),
    address: s('address', 1000),
    contactPhone: s('contactPhone', 40),
    adminName: s('adminName'),
    adminEmail: s('adminEmail').toLowerCase(),
    adminUsername: '',
    screens: Array.isArray(raw.screens) ? raw.screens.filter((k): k is string => typeof k === 'string').slice(0, 300) : null
  };
  // The first admin signs in as "<short name>.<username>" (lib/tenant/orgUsername.ts);
  // the form may send either form.
  const rawAdmin = s('adminUsername', 60);
  input.adminUsername = input.slug ? applyOrgPrefix(rawAdmin, input.slug) : rawAdmin;
  if (!input.name) throw new OrganizationInputError('Organization name is required.');
  if (!isValidOrgSlug(input.slug)) throw new OrganizationInputError('Short name must be 3–40 lowercase letters, digits or hyphens (it becomes the web address), and not a reserved word.');
  if (!input.plan && !input.subscription && !input.requestId) throw new OrganizationInputError('Choose the modules for this organization.');
  if (!input.adminName) throw new OrganizationInputError("The first admin's name is required.");
  if (!EMAIL_RE.test(input.adminEmail)) throw new OrganizationInputError("The first admin's email is not valid.");
  const adminName = input.adminUsername.slice(orgUsernamePrefix(input.slug).length);
  if (!/^[A-Za-z0-9._-]{2,60}$/.test(adminName) || input.adminUsername.length > 100) throw new OrganizationInputError('Admin username: 2–60 letters, digits, dot, underscore or hyphen.');
  return input;
}

/** The new organization's company settings, from what was entered on "Add organization". Pure. */
export function orgAppConfigSeed(input: NewOrganizationInput) {
  const addressLines = input.address.split(/\r?\n|,\s*/).map((l) => l.trim()).filter(Boolean);
  const name = input.name;
  const code = input.slug.replace(/-/g, '').slice(0, 6).toUpperCase();
  return {
    companyName: name,
    companyLegalName: (input.legalName || name).toUpperCase(),
    gstNumber: input.gstin,
    panNumber: '',
    addressLine1: addressLines[0] || '',
    addressLine2: addressLines[1] || '',
    addressLine3: addressLines.slice(2).join(', '),
    contactPhone: input.contactPhone,
    contactEmail: input.adminEmail,
    website: '',
    // None: NANTA's terms are NANTA's. The new organization writes its own in
    // Application Configuration → Quotation terms.
    quotationTerms: [] as string[],
    // The default quotation and challan prefixes carry NANTA's own code (NT).
    dcNumberPrefix: `${code}-DC-`,
    numberSeries: { ...DEFAULT_NUMBER_SERIES, quotation: `${code}-` }
  };
}

export async function createOrganization(
  input: NewOrganizationInput,
  // id is null when a script creates the organization (scripts/create-organization.ts).
  actor: { id: string | null; email: string; ip: string }
): Promise<{ id: string; loginUrl: string; adminUsername: string; tempPassword: string }> {
  if (tenantScopingMode() === 'off') {
    // With scoping off nothing stamps organization_id, so the new org's admin
    // and seed data would silently land in NANTA.
    throw new OrganizationInputError('Organizations can only be created once TENANT_SCOPING is set to observe or enforce (run the tenancy migrations first).');
  }
  if (!tenantScopingActive()) {
    // TENANT_SCOPING was changed while the server was running: the setting
    // reads observe/enforce but the scoping hooks were never attached, so the
    // new org's roles, departments and admin would be checked against (and
    // land in) NANTA — surfacing as a misleading "Username already exists".
    throw new OrganizationInputError('TENANT_SCOPING was turned on while the server was running. Restart the server, then try again.');
  }
  // Priced (and refused when something can't be picked) before anything is created.
  let bill: ModuleBill | null = null;
  if (input.requestId) {
    const request = await findQuoteRequest(input.requestId);
    if (!request?.pricing || request.organization_id || !['new', 'contacted', 'quoted'].includes(request.status)) throw new OrganizationInputError('This subscription request can’t be used. Open it again from Subscription requests.');
    bill = request.pricing;
  } else if (input.subscription) {
    const catalog = await loadModulePricing();
    bill = priceModules(catalog, parseModuleSelection(catalog, input.subscription));
  } else {
    const plan = await getPlatformPlan(input.plan);
    if (!plan || !plan.is_active) throw new OrganizationInputError('Choose the modules for this organization.');
  }
  if (await organizationSlugTaken(input.slug)) throw new OrganizationInputError(`The short name "${input.slug}" is already in use.`);
  // Sign-in reads the organization from the username's first part, so a short
  // name that already starts a NANTA username (e.g. "janvi" vs janvi.thummar)
  // would send that NANTA user to the new organization.
  const clash = await slugClashesWithNantaUsernames(input.slug);
  if (clash) throw new OrganizationInputError(`The short name "${input.slug}" can't be used: NANTA already has a username starting with "${input.slug}." (${clash}). Pick another short name.`);

  const trialEndsAt = input.trialDays > 0 ? new Date(Date.now() + input.trialDays * 86_400_000).toISOString() : null;
  const orgId = await insertOrganization({
    slug: input.slug,
    name: input.name,
    legalName: input.legalName || input.name,
    status: input.trialDays > 0 ? 'trial' : 'active',
    trialEndsAt,
    profile: { ...(bill ? {} : { plan: input.plan }), gstin: input.gstin, address: input.address, contactName: input.adminName, contactEmail: input.adminEmail, contactPhone: input.contactPhone }
  });

  const loginUrl = orgLoginUrl(input.slug);
  const tempPassword = generateTempPassword();
  try {
    await runAsOrg(orgId, async () => {
      await listRoles(); // seeds the built-in roles for this org
      await listDepartments(); // seeds the default departments
      await listModuleConfigs(); // seeds module config
      // Company settings (quotation / delivery-challan header, DC prefix)
      // start from the NEW organization's own details, not NANTA's defaults,
      // and its quotation terms start empty.
      await updateAppConfig(orgAppConfigSeed(input), 'platform');
      await createUser({
        username: input.adminUsername,
        password: tempPassword,
        name: input.adminName,
        phone: input.contactPhone,
        email: input.adminEmail,
        role: 'admin',
        mustChangePassword: true,
        loginUrl
      });
    });
    if (bill) await activateSubscription({ orgId, bill, by: actor.email, requestId: input.requestId, isNew: true });
    else if (input.screens) await applyNewOrgScreens(orgId, input.screens, actor.email);
  } catch (error) {
    await abandonOrganization(orgId).catch(() => {});
    // The request it was made from can be used again.
    if (input.requestId) await releaseRequest(input.requestId, orgId).catch(() => {});
    throw error;
  }

  await logPlatformAction({
    actorId: actor.id,
    actorEmail: actor.email,
    organizationId: orgId,
    action: 'Organization created',
    details: { slug: input.slug, name: input.name, ...(bill ? { modules: [...bill.modules, ...bill.admin.modules].map((m) => m.key), users: bill.users.count, storageGb: bill.storage.gb, hosting: bill.hosting, installation: bill.installation?.amount, cycle: bill.cycle, monthlySubtotal: bill.monthlySubtotal, request: input.requestId } : { plan: input.plan, screens: input.screens }), trialDays: input.trialDays, admin: input.adminUsername, adminEmail: input.adminEmail },
    ip: actor.ip
  });
  return { id: orgId, loginUrl, adminUsername: input.adminUsername, tempPassword };
}
