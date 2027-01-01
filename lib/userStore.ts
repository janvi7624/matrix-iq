import { authSpan } from './perfAuth';
import { Model } from 'sequelize';
import { getTenantContext, runAsOrg, runUnscoped, tenantScopingMode } from './tenant/context';
import { dedicatedDatabasesEnabled, ensureRoutingSnapshot, isDedicatedOrg } from './infrastructure/databaseRouter';
import { findUserDirectoryEntry, recordUserInDirectory, removeUserFromDirectory } from './userDirectory';
import { NANTA_ORG_ID } from './tenant/organizations';
import { PublicUser, UserRecord, UserRole } from './types';
import { hashPassword, verifyPassword } from './passwords';
import { db, isUuid, sequelize } from './db';
import { listRoles, findRoleByKey } from './roleStore';
import { sendUserCreatedEmail, sendAccountChangedEmail, sendPasswordChangedEmail } from './email/notifications';
import { isPartnerRoleKey } from './partnerRoles';
import { coalesce } from './inflight';
import { isTopRole, SUPERADMIN_NOT_ASSIGNABLE } from './orgTopRole';
import { configOrgId } from './tenant/configOrg';
import { applyOrgPrefix, currentOrgSlugForUsernames, usernameBelongsToAnotherOrg } from './tenant/orgUsername';

// fn/col/where sourced from db.Sequelize (the exact class the actual
// connection/models were built from) rather than a separate top-level
// `import { fn, col, where } from 'sequelize'` — some production bundling
// setups (confirmed on the Hostinger deploy) end up with two distinct
// copies of the sequelize package, and a Where/Fn instance built from the
// "wrong" copy fails its internal instanceof check inside the query
// generator, crashing with "Invalid value Where {...}" instead of running
// the query — this was breaking every login attempt in production.
function caseInsensitiveUsername(username: string) {
  return db.Sequelize.where(db.Sequelize.fn('lower', db.Sequelize.col('username')), username.trim().toLowerCase());
}

function isoOrEmpty(value: unknown): string {
  if (!value) return '';
  return value instanceof Date ? value.toISOString() : String(value);
}

const roleInclude = { get model() { return db.Role; }, as: 'role', attributes: ['id', 'key'] };
const deptInclude = { get model() { return db.Department; }, as: 'departmentRef', attributes: ['id', 'name'] };

function toUserRecord(row: Model): UserRecord {
  const plain = row.get({ plain: true }) as Record<string, unknown>;
  return {
    id: plain.id as string,
    username: plain.username as string,
    passwordHash: plain.passwordHash as string,
    name: (plain.name as string) ?? '',
    phone: (plain.phone as string) ?? '',
    email: (plain.email as string) ?? '',
    role: (plain.role as { key?: string } | null)?.key ?? '',
    employeeId: (plain.employeeId as string) ?? '',
    department: (plain.departmentRef as { name?: string } | null)?.name ?? (plain.department as string) ?? '',
    designation: (plain.designation as string) ?? '',
    reportingManagerId: (plain.reportingManagerId as string) ?? '',
    location: (plain.location as string) ?? '',
    birthday: (plain.birthday as string) ?? '',
    dateOfJoining: (plain.dateOfJoining as string) ?? '',
    status: (plain.status as UserRecord['status']) ?? 'active',
    createdAt: isoOrEmpty(plain.createdAt),
    lastLoginAt: isoOrEmpty(plain.lastLoginAt),
    mustChangePassword: (plain.mustChangePassword as boolean) ?? false
  };
}

function toPublicUser(user: UserRecord): PublicUser {
  const { passwordHash: _passwordHash, ...rest } = user;
  void _passwordHash;
  return rest;
}

// One-time bootstrap: if no users exist yet, seed a single superadmin account
// from ADMIN_USERNAME / ADMIN_PASSWORD so there's always a way in. Once any
// user exists, accounts are managed entirely through the /admin/users UI.
// Once users are known to exist the bootstrap can never apply again in this
// process, so the COUNT(*) that used to run on every user lookup is skipped.
let usersKnownToExist = false;

async function ensureSeedAdmin(): Promise<void> {
  if (usersKnownToExist) return;
  // The env bootstrap admin is NANTA's. A new organization gets its first
  // Super Admin from the Platform panel (lib/platform/createOrganization.ts).
  const ctxOrg = getTenantContext()?.orgId;
  if (ctxOrg && ctxOrg !== NANTA_ORG_ID) return;
  const count = await db.User.count();
  if (count > 0) {
    usersKnownToExist = true;
    return;
  }
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password) return;

  await listRoles(); // ensures the built-in roles (incl. 'superadmin') exist
  const superadminRole = await findRoleByKey('superadmin');
  if (!superadminRole) return;

  const passwordHash = await hashPassword(password);
  const seeded = await db.User.create({
    username,
    passwordHash,
    name: 'Admin',
    phone: '',
    email: `${username}@nantatech.com`,
    roleId: superadminRole.id,
    employeeId: '',
    department: '',
    designation: '',
    reportingManagerId: '',
    status: 'active'
  } as never);
  await recordUserInDirectory(seeded.get('id') as string, rowOrganization(seeded), username);
}

async function resolveDepartmentId(name: string): Promise<string | null> {
  if (!name) return null;
  const dept = await db.Department.findOne({ where: { name } as never });
  return dept ? (dept.get('id') as string) : null;
}

export async function listUsers(): Promise<PublicUser[]> {
  await ensureSeedAdmin();
  const rows = await db.User.findAll({ include: [roleInclude, deptInclude], order: [['createdAt', 'ASC']] });
  return rows.map((r) => toPublicUser(toUserRecord(r)));
}

export interface ActiveEmployeeOption {
  id: string;
  username: string;
  name: string;
  department: string;
  designation: string;
}

// Partner accounts (lib/partnerRoles.ts's PARTNER_ROLE_KEYS) are external,
// not this org's own staff — excluded from every "pick an employee" picker
// that genuinely means employees, same as Delivery Challan's "Requested By".
// Not the same filter /api/users/lite applies (that one is shared by ~9
// unrelated features and includes partners), so this is a dedicated,
// narrower query rather than a reuse of that endpoint.
export async function listActiveInternalEmployees(): Promise<ActiveEmployeeOption[]> {
  const rows = await db.User.findAll({
    where: { status: 'active' } as never,
    include: [roleInclude, deptInclude],
    attributes: ['id', 'username', 'name', 'designation'],
    order: [['name', 'ASC']]
  });
  return rows
    .filter((r) => {
      const role = r.get('role') as { key?: string } | null;
      return !isPartnerRoleKey(role?.key ?? '');
    })
    .map((r) => {
      const plain = r.get({ plain: true }) as Record<string, unknown>;
      const dept = plain.departmentRef as { name?: string } | null;
      return {
        id: plain.id as string,
        username: plain.username as string,
        name: (plain.name as string) || (plain.username as string),
        department: dept?.name ?? '',
        designation: (plain.designation as string) ?? ''
      };
    });
}

export function findUserById(...args: Parameters<typeof findUserByIdUntimed>): ReturnType<typeof findUserByIdUntimed> {
  return authSpan(() => findUserByIdUntimed(...args));
}
async function findUserByIdUntimed(id: string): Promise<UserRecord | undefined> {
  // A session cookie issued before the Supabase migration carries an old
  // Date.now()-based id — treat that the same as "no such user" (forces
  // re-login) instead of letting Postgres throw on the malformed UUID.
  if (!isUuid(id)) return undefined;
  const row = await db.User.findByPk(id, { include: [roleInclude, deptInclude] });
  return row ? toUserRecord(row) : undefined;
}

// Every active Admin/Super Admin — used to notify whoever can decide a
// 'pending_admin' deadline-extension request (TMS Projects and Sales
// Projects both), same join-to-Role pattern as lib/tmsAccess.ts's
// findTechnicalManagers/findTmsManagerTierUsers.
export async function findAdminUsers(): Promise<{ id: string; username: string; name: string }[]> {
  const rows = await db.User.findAll({
    include: [{ model: db.Role, as: 'role', where: { key: ['admin', 'superadmin'] } as never, attributes: [] }],
    where: { status: 'active' } as never,
    attributes: ['id', 'username', 'name']
  });
  return rows.map((r) => ({ id: r.get('id') as string, username: r.get('username') as string, name: r.get('name') as string }));
}

// The per-request "does this account still exist and is it still active"
// check (lib/viewerContext.ts) only ever reads `.status` — findUserById's
// role+department joins are wasted work on what is the single most-called
// user lookup in the app (runs on ~every authenticated request). No joins,
// one column.
// partnerId is read here (rather than in a second query from
// lib/viewerContext.ts) because this already runs on essentially every
// authenticated request — adding one column to an existing primary-key
// lookup is free, a second round trip is not.
//
// orgId: the organization the user signed in to (the signed session's orgId),
// or the current organization context when omitted (e.g. inside login's
// runAsOrg). It decides WHICH database holds the user: an organization linked
// to its own database is looked up there — the same database login checked
// and every other query of the request uses — and everyone else in NANTA's
// database (DATABASE_URL).
export async function findUserStatusById(
  id: string,
  orgId?: string | null
): Promise<{ id: string; status: string; name: string; partnerId: string; sessionEpoch: number | null; organizationId: string } | undefined> {
  if (!isUuid(id)) return undefined;
  const org = orgId ?? getTenantContext()?.orgId ?? null;
  // Concurrent calls for the same user (a page fires several API requests at
  // once) share one in-flight query — no caching beyond that (lib/inflight.ts).
  const shared = await coalesce(`userStatus:${org ?? '-'}:${id}`, () => loadUserStatusById(id, org));
  return shared ? { ...shared } : undefined;
}

/** Is this organization served from its own database right now? Loads the routing snapshot first. */
async function usesOwnDatabase(orgId: string | null): Promise<boolean> {
  if (!orgId || orgId === NANTA_ORG_ID || !dedicatedDatabasesEnabled()) return false;
  await ensureRoutingSnapshot();
  return isDedicatedOrg(orgId);
}

async function loadUserStatusById(
  id: string,
  sessionOrgId: string | null
): Promise<{ id: string; status: string; name: string; partnerId: string; sessionEpoch: number | null; organizationId: string } | undefined> {
  const scoped = tenantScopingMode() !== 'off';
  const attributes = ['id', 'status', 'name', 'partnerId', 'sessionEpoch', 'username', ...(scoped ? ['organization_id'] : [])];
  // Which organization the user belongs to: NANTA's user directory first
  // (lib/userDirectory.ts), else the organization they signed in to.
  const entry = await findUserDirectoryEntry(id);
  const orgId = entry?.orgId ?? sessionOrgId;
  // An organization on its own database: the user is looked up THERE (as that
  // organization, so the row must also carry its organization_id). Not found
  // there means no such user — never a fallback to NANTA's read-only copy,
  // whose status and sessionEpoch stop being current after the move.
  // Otherwise: by its globally-unique id in NANTA's database, unscoped on
  // purpose — this row is what tells us the organization (lib/tenant/context.ts).
  const row = orgId && (await usesOwnDatabase(orgId))
    ? await runAsOrg(orgId, () => db.User.findByPk(id, { attributes }))
    : await runUnscoped(() => db.User.findByPk(id, { attributes }));
  if (!row) return undefined;
  const sessionEpoch = row.get('sessionEpoch') as Date | null;
  // Before the tenancy migration (scoping off) every user is NANTA's.
  const organizationId = (scoped && (row.get('organization_id') as string)) || NANTA_ORG_ID;
  const username = (row.get('username') as string) || '';
  // Heals the directory: users of an organization that was already on its own
  // database before the directory existed, or whose entry is out of date.
  if (!entry || entry.orgId !== organizationId || entry.username !== username) void recordUserInDirectory(id, organizationId, username);
  return {
    id: row.get('id') as string,
    status: row.get('status') as string,
    name: (row.get('name') as string) || '',
    partnerId: (row.get('partnerId') as string) || '',
    sessionEpoch: sessionEpoch ? sessionEpoch.getTime() : null,
    organizationId
  };
}

/** The organization a freshly written user row belongs to (stamped by the tenant hooks). */
function rowOrganization(row: Model): string {
  return (row.get('organization_id') as string) || getTenantContext()?.orgId || NANTA_ORG_ID;
}

export async function findUserByUsername(username: string): Promise<UserRecord | undefined> {
  await ensureSeedAdmin();
  const row = await db.User.findOne({
    where: caseInsensitiveUsername(username) as never,
    include: [roleInclude, deptInclude]
  });
  return row ? toUserRecord(row) : undefined;
}

// Batched counterparts of findUserByUsername/findUserById — for a multi-
// recipient notification (e.g. "email every department manager"), one query
// beats awaiting a lookup per recipient in a loop. Usernames/ids here come
// from records already read out of the DB (not raw user input), so an exact
// (case-sensitive) IN-match is correct — no need for the lower() comparison
// findUserByUsername uses to tolerate a user-typed login.
export async function findUsersByUsernames(usernames: string[]): Promise<UserRecord[]> {
  const unique = Array.from(new Set(usernames.filter(Boolean)));
  if (!unique.length) return [];
  const rows = await db.User.findAll({ where: { username: unique } as never, include: [roleInclude, deptInclude] });
  return rows.map((r) => toUserRecord(r));
}

export async function findUsersByIds(ids: string[]): Promise<UserRecord[]> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (!unique.length) return [];
  const rows = await db.User.findAll({ where: { id: unique } as never, include: [roleInclude, deptInclude] });
  return rows.map((r) => toUserRecord(r));
}

// Every ACTIVE user in a given department by name (e.g. "Accounts") — not
// just whoever is set as that department's manager(s) in Department Master
// (listDepartmentManagers() in departmentStore.ts only returns those). Used
// so a payment notification reaches the whole Accounts team, not just its
// manager, who may not personally process every payment.
export async function findUsersByDepartmentName(name: string): Promise<UserRecord[]> {
  const dept = await db.Department.findOne({ where: { name } as never, attributes: ['id'] });
  if (!dept) return [];
  const rows = await db.User.findAll({
    where: { departmentId: dept.get('id'), status: 'active' } as never,
    include: [roleInclude, deptInclude]
  });
  return rows.map((r) => toUserRecord(r));
}

// Sidebar's profile card (runs on every page) only ever needs name + department
// — it already has `role` from the signed session, so the role join
// findUserByUsername pays for is pure waste here.
export async function findUserNameAndDeptByUsername(username: string): Promise<{ name: string; department: string; designation: string } | undefined> {
  const row = await db.User.findOne({
    where: caseInsensitiveUsername(username) as never,
    include: [deptInclude],
    attributes: ['id', 'name', 'designation']
  });
  if (!row) return undefined;
  const plain = row.get({ plain: true }) as Record<string, unknown>;
  return {
    name: (plain.name as string) ?? '',
    department: (plain.departmentRef as { name?: string } | null)?.name ?? '',
    designation: (plain.designation as string) ?? ''
  };
}

// Returns null for a wrong password AND for a correct password on an
// inactive account — callers don't need to distinguish (either way, no login).
export async function verifyLogin(username: string, password: string): Promise<UserRecord | null> {
  const user = await findUserByUsername(username);
  if (!user) return null;
  if (user.status === 'inactive') return null;
  const ok = await verifyPassword(password, user.passwordHash);
  return ok ? user : null;
}

// Returns the exact Date written, for the caller to embed as the new
// token's sessionEpoch claim (see lib/auth.ts) — must be the written value,
// not a separately-computed `new Date()`, or the token would fail its own
// revocation check on its very next request.
export async function recordLogin(id: string): Promise<Date | undefined> {
  if (!isUuid(id)) return undefined;
  const row = await db.User.findByPk(id);
  if (!row) return undefined;
  const now = new Date();
  await row.update({ lastLoginAt: now } as never);
  return now;
}

// Bumps the dedicated sessionEpoch column (see SessionPayload.sessionEpoch)
// to invalidate every token issued before this call — a SEPARATE column
// from lastLoginAt (login's own display stamp, re-written by recordLogin
// on every ordinary login) precisely so that signing in from a second
// device does not silently kill the first one's session. Called only on
// logout and on password change; never on login, and never on any
// unrelated profile edit, both of which must leave a user's other valid
// sessions alone.
export async function touchSessionEpoch(id: string): Promise<Date | undefined> {
  if (!isUuid(id)) return undefined;
  const row = await db.User.findByPk(id);
  if (!row) return undefined;
  const now = new Date();
  await row.update({ sessionEpoch: now } as never);
  return now;
}

export interface CreateUserInput {
  /** Welcome-email login link, when the user signs in somewhere other than the default address. */
  loginUrl?: string;
  username: string;
  password: string;
  name: string;
  phone: string;
  email: string;
  role: UserRole;
  employeeId?: string;
  department?: string;
  designation?: string;
  // '' clears it back to 'use the department manager'; undefined leaves it.
  reportingManagerId?: string;
  location?: string;
  birthday?: string;
  dateOfJoining?: string;
  mustChangePassword?: boolean;
  // Partner Portal: binds this login to an external partner company. Omitted
  // (undefined) for every internal employee — see db/models/user.js. Only
  // lib/partnerUserStore.ts passes it, so no existing caller changes.
  partnerId?: string;
}

export async function createUser(rawInput: CreateUserInput): Promise<PublicUser> {
  // The last word on it, whichever screen, import or script is asking.
  if (rawInput.role === 'superadmin') throw new Error(SUPERADMIN_NOT_ASSIGNABLE);
  // Outside NANTA every username carries its organization: "ravi" created in
  // Allbotix is stored as "allbotix.ravi" — that is how sign-in, on the one
  // shared address, knows the organization (lib/tenant/orgUsername.ts).
  const orgSlug = await currentOrgSlugForUsernames();
  const input = { ...rawInput, username: applyOrgPrefix(rawInput.username, orgSlug) };
  if (await usernameBelongsToAnotherOrg(input.username, orgSlug)) {
    throw new Error(`Usernames starting with "${input.username.split('.')[0]}." belong to another organization — choose a different username.`);
  }
  const existing = await db.User.findOne({
    where: caseInsensitiveUsername(input.username) as never
  });
  if (existing) throw new Error('Username already exists');

  const role = await db.Role.findOne({ where: { key: input.role } as never });
  if (!role) throw new Error('Unknown role');

  const passwordHash = await hashPassword(input.password);
  const departmentId = await resolveDepartmentId(input.department || '');
  // The findOne check above is a pre-flight, not a lock — two concurrent
  // creates for the same username can both pass it and race to this
  // create(), so the DB's own unique constraint (db/models/user.js) is the
  // real guard. Without this catch, the loser gets a raw Sequelize
  // UniqueConstraintError surfaced as an unstyled 500 instead of the same
  // clean "already exists" error the pre-flight check gives everyone else.
  let row;
  try {
    row = await db.User.create({
    username: input.username,
    passwordHash,
    name: input.name,
    phone: input.phone,
    email: input.email,
    roleId: role.get('id'),
    employeeId: input.employeeId || '',
    department: input.department || '',
    departmentId,
    designation: input.designation || '',
    reportingManagerId: input.reportingManagerId || null,
    location: input.location || '',
    birthday: input.birthday || null,
    dateOfJoining: input.dateOfJoining || null,
    status: 'active',
    mustChangePassword: input.mustChangePassword ?? false,
    partnerId: input.partnerId || null
    } as never);
  } catch (error) {
    if (error instanceof Error && error.name === 'SequelizeUniqueConstraintError') {
      throw new Error('Username already exists');
    }
    throw error;
  }

  // Stored in the organization's database (above) AND listed in NANTA's user directory.
  await recordUserInDirectory(row.get('id') as string, rowOrganization(row as Model), input.username);
  const created = await db.User.findByPk(row.get('id') as string, { include: [roleInclude, deptInclude] });
  const publicUser = toPublicUser(toUserRecord(created as Model));

  // Not awaited: this runs on a long-lived Node server (not a serverless
  // function that freezes on response), so firing the email without
  // blocking the caller keeps single admin-created users fast and, more
  // importantly, keeps the Excel bulk-import loop (which calls createUser
  // once per row, sequentially) from paying SES latency on every row. The
  // function itself never throws — see lib/email/notifications.ts.
  void sendUserCreatedEmail({ name: publicUser.name, username: publicUser.username, email: publicUser.email, password: input.password, loginUrl: input.loginUrl });

  return publicUser;
}

export interface UpdateUserInput {
  name?: string;
  phone?: string;
  email?: string;
  role?: UserRole;
  password?: string;
  employeeId?: string;
  department?: string;
  designation?: string;
  // '' clears the override back to 'use the department manager';
  // undefined leaves whatever is stored alone.
  reportingManagerId?: string;
  location?: string;
  birthday?: string;
  dateOfJoining?: string;
  status?: UserRecord['status'];
  mustChangePassword?: boolean;
  // Who supplied `password`, if set — decides the password-changed email's
  // content: 'self' (default) never repeats the password back since the
  // user just typed it themselves; 'admin' must, since a reset user has no
  // other way to learn it. Defaulting to 'self' is the safe direction — the
  // failure mode is "reset user doesn't get emailed the new password"
  // rather than "a user's freshly self-chosen password gets emailed back to them".
  passwordChangeInitiatedBy?: 'self' | 'admin';
  // Notification emails normally fire-and-forget (void) so the HTTP response
  // isn't held up by an SES round trip. A caller that needs real delivery
  // confirmation before it can safely consider the operation done — e.g. a
  // one-off bulk resend script whose own process lifetime is the only thing
  // guaranteeing the send completes — can set this to await it instead.
  awaitNotifications?: boolean;
}

/** Does this update end the user's open sessions? An admin password reset or a role change does. Pure. */
export function sessionEndingChange(patch: Pick<UpdateUserInput, 'role' | 'password' | 'passwordChangeInitiatedBy'>, currentRole: string): boolean {
  if (patch.role !== undefined && patch.role !== currentRole) return true;
  return !!patch.password && patch.passwordChangeInitiatedBy === 'admin';
}

export async function updateUser(id: string, patch: UpdateUserInput): Promise<PublicUser | null> {
  if (!isUuid(id)) return null;
  // Row-locked so two concurrent updates on the same user (a double-click on
  // "deactivate", or an admin toggling status while HR resets the password
  // at the same instant) serialize instead of both reading the same stale
  // `before` snapshot — without this, the second call's role/department/
  // status-changed diff (used to decide whether to email) would be computed
  // against data the first call had already superseded.
  const result = await sequelize.transaction(async (t) => {
  // Fetched with the same includes as the post-update read below so role/
  // department can be diffed against the patch — the label (not just the
  // key) is what the account-changed email shows.
  const row = await db.User.findByPk(id, {
    include: [roleInclude, deptInclude],
    transaction: t,
    // `of: db.User` — a plain `lock: t.LOCK.UPDATE` here fails with
    // "FOR UPDATE cannot be applied to the nullable side of an outer join"
    // because role/department are LEFT JOINed; scoping the lock to just
    // the users row avoids trying to lock across the join.
    lock: { level: t.LOCK.UPDATE, of: db.User }
  });
  if (!row) return null;
  const before = toUserRecord(row);

  const attrs: Record<string, unknown> = {
    name: patch.name,
    phone: patch.phone,
    email: patch.email,
    employeeId: patch.employeeId,
    designation: patch.designation,
    location: patch.location,
    birthday: patch.birthday,
    dateOfJoining: patch.dateOfJoining,
    status: patch.status
  };
  // Normalised here rather than at the route, so every caller gets the same
  // rule: a blank means 'no override' and must be stored as NULL, not as an
  // empty string the FK would reject.
  if (patch.reportingManagerId !== undefined) {
    const next = patch.reportingManagerId.trim();
    // Reporting to yourself would make you your own approver, which is never
    // what was meant and would quietly defeat the approval step.
    if (next && next === id) throw new Error('A user cannot report to themselves');
    if (next && !isUuid(next)) throw new Error('Unknown reporting manager');
    if (next) {
      const manager = await db.User.findByPk(next, { attributes: ['id', 'status'], transaction: t });
      if (!manager) throw new Error('Unknown reporting manager');
      if ((manager.get('status') as string) !== 'active') throw new Error('That reporting manager is not an active account');
    }
    attrs.reportingManagerId = next || null;
  }
  let newRoleLabel: string | undefined;
  if (patch.role !== undefined) {
    if (patch.role === 'superadmin' && before.role !== 'superadmin') throw new Error(SUPERADMIN_NOT_ASSIGNABLE);
    const role = await db.Role.findOne({ where: { key: patch.role } as never });
    if (!role) throw new Error('Unknown role');
    attrs.roleId = role.get('id');
    if (patch.role !== before.role) newRoleLabel = (role.get('label') as string) || patch.role;
  }
  const departmentChanged = patch.department !== undefined && patch.department.trim() !== before.department;
  if (patch.department !== undefined) {
    attrs.department = patch.department;
    attrs.departmentId = await resolveDepartmentId(patch.department);
  }
  let shouldEmailPasswordChange = false;
  if (patch.password) {
    const samePassword = await verifyPassword(patch.password, before.passwordHash);
    attrs.passwordHash = await hashPassword(patch.password);
    // Admin-initiated resets must always relay the credential — the admin
    // doesn't know the user's current password, so even a same-value
    // coincidence still needs to reach the user's inbox (that's the whole
    // point of this email). Self-service changes only notify when the
    // password actually changed, so resubmitting the same value silently
    // no-ops instead of sending a pointless "your password was changed" email.
    shouldEmailPasswordChange = patch.passwordChangeInitiatedBy === 'admin' || !samePassword;
  }
  if (patch.mustChangePassword !== undefined) attrs.mustChangePassword = patch.mustChangePassword;
  // Critical security changes end the person's open sessions
  // (docs/enterprise-saas-audit.md §17): the session token carries the role,
  // so without this a demoted user kept the old role until the token expired,
  // and a password reset by an admin left a stolen session working. Bumping
  // sessionEpoch makes every older token fail isSessionEpochCurrent. A user
  // changing their own password is handled by its route, which bumps the
  // epoch and re-issues their own session.
  if (sessionEndingChange(patch, before.role)) attrs.sessionEpoch = new Date();

  await row.update(attrs as never, { transaction: t });
  const updatedRow = await db.User.findByPk(id, { include: [roleInclude, deptInclude], transaction: t });
  const updated = toPublicUser(toUserRecord(updatedRow as Model));
  const statusChanged = patch.status !== undefined && patch.status !== before.status;
  return { updated, newRoleLabel, departmentChanged, statusChanged, shouldEmailPasswordChange };
  });
  if (!result) return null;
  const { updated, newRoleLabel, departmentChanged, statusChanged, shouldEmailPasswordChange } = result;

  // Notification emails fire after the transaction commits, not inside it —
  // an SES round trip has no business holding the row lock open.
  if (newRoleLabel || departmentChanged || statusChanged) {
    const send = sendAccountChangedEmail({
      name: updated.name,
      username: updated.username,
      email: updated.email,
      newRole: newRoleLabel,
      newDepartment: departmentChanged ? updated.department : undefined,
      newStatus: statusChanged ? updated.status : undefined
    });
    if (patch.awaitNotifications) await send;
    else void send;
  }
  if (shouldEmailPasswordChange) {
    const initiatedBy = patch.passwordChangeInitiatedBy ?? 'self';
    const send = sendPasswordChangedEmail({
      name: updated.name,
      username: updated.username,
      email: updated.email,
      initiatedBy,
      newPassword: initiatedBy === 'admin' ? patch.password : undefined
    });
    if (patch.awaitNotifications) await send;
    else void send;
  }

  return updated;
}

export async function deleteUser(id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const row = await db.User.findByPk(id);
  if (!row) return false;
  await row.destroy();
  await removeUserFromDirectory(id);
  return true;
}

/** Would losing this account leave the organization with no active top admin (lib/orgTopRole.ts)? */
export async function isLastTopAdmin(user: { id: string; role: string }): Promise<boolean> {
  const orgId = await configOrgId('top admin check');
  if (!isTopRole(user.role, orgId)) return false;
  const topRoles = ['superadmin', 'admin'].filter((key) => isTopRole(key, orgId));
  const active = await db.User.findAll({
    include: [{ model: db.Role, as: 'role', where: { key: topRoles } as never, attributes: [] }],
    where: { status: 'active' } as never,
    attributes: ['id']
  });
  return !active.some((row) => row.get('id') !== user.id);
}
