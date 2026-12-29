import { Model } from 'sequelize';
import { db, isUuid } from './db';
import { LineItem, ProductManagerNoteRecord, ProductManagerNoteType, ProductManagerRollup, ProductRecord, TeamProductRecord } from './types';

export type { TeamProductRecord };
import { listProducts } from './productStore';
import { latestVersionsOnly } from './quotationLatestVersion';
import { listActiveDepartments, listDepartments } from './departmentStore';

function isoOrEmpty(value: unknown): string {
  if (!value) return '';
  return value instanceof Date ? value.toISOString() : String(value);
}

// A quotation's own status drives which bucket its linked line items land
// in — draft/sent haven't been decided yet, so both count as still "in
// play" for the Product Manager rather than splitting them further.
function bucketForStatus(status: string): 'pending' | 'won' | 'lost' | null {
  if (status === 'approved') return 'won';
  if (status === 'rejected') return 'lost';
  if (status === 'draft' || status === 'sent') return 'pending';
  return null;
}

interface ProductManagerAmounts {
  pending: number;
  won: number;
  lost: number;
}

// The actual shape QuotationCalculator.tsx's buildQuotationPayload persists
// into Quotation.products_json — {label, lineItems, remark}[], NOT the
// client-side ProductGroup type (which only holds start/end indices into a
// separate lineItems array before serialization).
interface PersistedProductGroup {
  label: string;
  lineItems: LineItem[];
  remark?: string;
}

// Scans every quotation's persisted products_json for line items that carry
// a productId (set only when that line was added via "+ Add from catalog",
// see CustomProductsList/composeQuote), and sums each by the status bucket
// of the quotation it's sitting in. Reading every quotation like this is
// the same trade this codebase already makes elsewhere for JSONB-backed
// aggregates (e.g. festivalStore, feedbackStore) — acceptable at this
// data volume; a normalized child table would be the fix if that changes.
async function sumAmountsByProductId(): Promise<Map<string, ProductManagerAmounts>> {
  const rows = await db.Quotation.findAll({ attributes: ['id', 'original_quotation_id', 'revision_number', 'status', 'products_json'] });
  const totals = new Map<string, ProductManagerAmounts>();
  const plains = latestVersionsOnly(rows.map((r) => r.get({ plain: true }) as { id: string; original_quotation_id: string | null; revision_number: number; status: string; products_json: PersistedProductGroup[] | null }));

  for (const plain of plains) {
    const bucket = bucketForStatus(plain.status);
    if (!bucket) continue;
    const groups = Array.isArray(plain.products_json) ? plain.products_json : [];
    for (const group of groups) {
      for (const item of group.lineItems || []) {
        if (!item.productId) continue;
        const entry = totals.get(item.productId) ?? { pending: 0, won: 0, lost: 0 };
        entry[bucket] += Number(item.amount) || 0;
        totals.set(item.productId, entry);
      }
    }
  }
  return totals;
}

/**
 * Is this user a Product Manager — i.e. manages at least one live product?
 * Same rule as listMyProducts / productStore's manager_id: an explicit
 * Product.managerId, or the creator when no manager was ever assigned.
 * Gates the "My Products" module (sidebar tile, page and API).
 */
export async function isProductManager(userId: string): Promise<boolean> {
  if (!isUuid(userId)) return false;
  const { Op } = db.Sequelize as unknown as { Op: Record<string, symbol> };
  const count = await db.Product.count({
    where: { [Op.or]: [{ managerId: userId }, { managerId: null, createdBy: userId }] } as never
  });
  return count > 0;
}

/**
 * Active departments this user manages, by user id.
 *
 * departmentStore's departmentsManagedBy() answers the same question from a
 * username; every caller here already holds a session user id, and resolving
 * it back to a username only to look the id up again is a round trip for
 * nothing. Both read the same cached listActiveDepartments(), so they cannot
 * disagree. 'active' matters for the same reason it does there: managerIds is
 * not cleared when a department is retired.
 */
async function departmentsManagedByUserId(userId: string): Promise<{ id: string; name: string }[]> {
  if (!isUuid(userId)) return [];
  const departments = await listActiveDepartments();
  return departments.filter((d) => d.managerIds.includes(userId)).map((d) => ({ id: d.id, name: d.name }));
}

/**
 * Every product managed by an active member of a department this user
 * manages, EXCLUDING the user's own (those are listMyProducts').
 *
 * VISIBILITY is by the manager's department (User.departmentId): "the
 * products my people look after" is exactly what a department manager is
 * accountable for. Reassigning a product's manager therefore moves it
 * between department heads, which is the behaviour you want.
 *
 * That is recorded as oversight_department_*, and is NOT the product's own
 * department (ProductRecord.department_*, Product.departmentId), which the
 * card displays. The two differ whenever someone manages a product outside
 * their own department — Om Prajapati sits in AI and manages AV products —
 * and conflating them is what previously filed those under AI.
 *
 * Returns [] for anyone who manages no department, which is most people, so
 * this is cheap to call on a gate.
 */
export async function listTeamProducts(userId: string): Promise<TeamProductRecord[]> {
  const managed = await departmentsManagedByUserId(userId);
  if (!managed.length) return [];

  const departmentNameById = new Map(managed.map((d) => [d.id, d.name]));
  // status: 'active' — a department manager inheriting a former employee's
  // products would be looking at a seat nobody holds; Product Master's
  // reassignment is the fix for that, not a ghost row in this list.
  const members = await db.User.findAll({
    where: { departmentId: managed.map((d) => d.id), status: 'active' } as never,
    attributes: ['id', 'departmentId']
  });
  const departmentByMemberId = new Map<string, string>();
  for (const member of members) {
    const id = member.get('id') as string;
    if (id === userId) continue; // the viewer's own products are "mine", never "team"
    departmentByMemberId.set(id, member.get('departmentId') as string);
  }
  if (!departmentByMemberId.size) return [];

  // The product's OWN department must be one the viewer heads too: an AI
  // engineer managing AV products (LED Display, Standee) must not put those
  // in the AI head's list. A product with no department falls back to its
  // manager's seat, as before.
  const managedNames = new Set(managed.map((d) => d.name.trim().toLowerCase()));
  const all = await listProducts();
  return all
    .filter((p) => departmentByMemberId.has(p.manager_id))
    .filter((p) => !p.department_name || managedNames.has(p.department_name.trim().toLowerCase()))
    .map((p) => {
      const departmentId = departmentByMemberId.get(p.manager_id) as string;
      return { ...p, oversight_department_id: departmentId, oversight_department_name: departmentNameById.get(departmentId) ?? '' };
    });
}

/**
 * Every product in the organization except the viewer's own, each tagged
 * with the department its manager sits in (the oversight seat). The
 * product's own department rides along on ProductRecord and is what the UI
 * shows.
 *
 * The admin/Super Admin case. Unlike the department version this is not
 * filtered by anything — a privileged role already sees every record
 * everywhere in this app (ViewerContext.isPrivileged), and Product Master
 * already lists every product; withholding them here would be an
 * inconsistency, not a safeguard.
 *
 * The department tag is best-effort and may be '': a product's manager can
 * sit in no department at all, or in one that has since been retired. That
 * is shown as a blank chip rather than guessed at.
 */
async function listAllProductsForOversight(userId: string): Promise<TeamProductRecord[]> {
  // Every department, not just active ones: a product whose manager sits in
  // a retired department should still read with that department's name
  // rather than go blank, since the product itself is live.
  const [departments, users, all] = await Promise.all([
    listDepartments(),
    db.User.findAll({ attributes: ['id', 'departmentId'] }),
    listProducts()
  ]);
  const departmentNameById = new Map(departments.map((d) => [d.id, d.name]));
  const departmentByUserId = new Map(users.map((u) => [u.get('id') as string, (u.get('departmentId') as string) || '']));

  return all
    .filter((p) => p.manager_id !== userId) // the viewer's own stay under "mine"
    .map((p) => {
      const departmentId = departmentByUserId.get(p.manager_id) || '';
      return { ...p, oversight_department_id: departmentId, oversight_department_name: departmentNameById.get(departmentId) ?? '' };
    });
}

/** Why a viewer is being shown products that aren't theirs — drives the UI's wording. */
export type ProductOversightBasis = 'none' | 'department' | 'all';

export interface ProductOversight {
  basis: ProductOversightBasis;
  /** Department names behind a 'department' basis; [] for the others. */
  departments: string[];
  products: TeamProductRecord[];
}

/**
 * The oversight list for this viewer: products they can see but do not own.
 *
 * One function with one return shape for both routes into it, because the UI
 * renders them identically apart from the wording — and because the wording
 * genuinely differs, `basis` says which it is rather than leaving the client
 * to infer "am I an admin?" a second time.
 *
 *   'all'        privileged role — every product in the organization
 *   'department' department head — only what their own people manage
 *   'none'       everybody else; an empty list and no scope switch
 *
 * Privilege wins when someone is both, since it is the strictly larger list.
 */
export async function getProductOversight(userId: string, isPrivileged: boolean): Promise<ProductOversight> {
  if (!isUuid(userId)) return { basis: 'none', departments: [], products: [] };
  if (isPrivileged) {
    return { basis: 'all', departments: [], products: await listAllProductsForOversight(userId) };
  }
  const products = await listTeamProducts(userId);
  if (!products.length) return { basis: 'none', departments: [], products: [] };
  return {
    basis: 'department',
    departments: Array.from(new Set(products.map((p) => p.department_name).filter(Boolean))).sort(),
    products
  };
}

/**
 * May this user open the "My Products" module at all?
 *
 * Three ways in, and the module gate wants all of them: managing a product
 * yourself (isProductManager), managing a department whose people do, or
 * holding a privileged role that sees everything. Kept separate from
 * isProductManager rather than widening it, because the two answer genuinely
 * different questions — several callers (Dashboard, /api/feedback, quick
 * actions) ask "is this person a Product Manager?" about the person, not
 * about what a page should let them through to, and silently making that
 * true for every admin and department head would be wrong.
 *
 * Self-limiting by construction: a department with no product managers in it
 * yields no products, so its head sees no tile, and on an install with no
 * products at all not even an admin gets one. Nobody gains a menu entry that
 * would open onto an empty page.
 */
export async function canUseProductManagerModule(userId: string, isPrivileged = false): Promise<boolean> {
  // An admin oversees every product, so any product at all (theirs or not) is
  // enough: no need to load them all, with every user, to answer yes or no.
  if (isPrivileged) return isUuid(userId) && (await db.Product.count()) > 0;
  if (await isProductManager(userId)) return true;
  return (await getProductOversight(userId, false)).products.length > 0;
}

/** Every product this user manages — explicit Product.managerId assignment, falling back to the creator when none was ever set. */
export async function listMyProducts(userId: string): Promise<ProductRecord[]> {
  const all = await listProducts();
  return all.filter((p) => p.manager_id === userId);
}

export async function getProductManagerRollup(userId: string): Promise<ProductManagerRollup | null> {
  if (!isUuid(userId)) return null;
  const user = await db.User.findByPk(userId, { attributes: ['id', 'username', 'name'] });
  if (!user) return null;

  const myProducts = await listMyProducts(userId);
  const amountsByProductId = await sumAmountsByProductId();

  let pending = 0;
  let won = 0;
  let lost = 0;
  for (const p of myProducts) {
    const amounts = amountsByProductId.get(p.id);
    if (!amounts) continue;
    pending += amounts.pending;
    won += amounts.won;
    lost += amounts.lost;
  }

  const plain = user.get({ plain: true }) as { id: string; username: string; name: string };
  return {
    pm_id: plain.id,
    pm_username: plain.username,
    pm_name: plain.name || plain.username,
    product_count: myProducts.length,
    pending_value: pending,
    won_value: won,
    lost_value: lost
  };
}

/** Admin/Superadmin overview — one rollup row per person who manages at least one product (explicit assignment, or by having created one). */
export async function listAllProductManagerRollups(): Promise<ProductManagerRollup[]> {
  const products = await listProducts();
  const managerIds = Array.from(new Set(products.map((p) => p.manager_id).filter((id): id is string => Boolean(id))));

  const rollups = await Promise.all(managerIds.map((id) => getProductManagerRollup(id)));
  return rollups.filter((r): r is ProductManagerRollup => Boolean(r)).sort((a, b) => b.pending_value + b.won_value - (a.pending_value + a.won_value));
}

const authorInclude = { get model() { return db.User; }, as: 'author', attributes: ['id', 'username', 'name'] };

function toNoteRecord(row: Model): ProductManagerNoteRecord {
  const plain = row.get({ plain: true }) as Record<string, unknown>;
  const author = plain.author as { username?: string; name?: string } | null;
  return {
    id: plain.id as string,
    product_manager_id: plain.product_manager_id as string,
    type: plain.type as ProductManagerNoteType,
    text: (plain.text as string) ?? '',
    created_at: isoOrEmpty(plain.created_at),
    created_by: author?.name || author?.username || ''
  };
}

/** A Product Manager's own running timeline — feedback they received, actions taken, what's planned next. Newest first. */
export async function listProductManagerNotes(productManagerId: string): Promise<ProductManagerNoteRecord[]> {
  if (!isUuid(productManagerId)) return [];
  const rows = await db.ProductManagerNote.findAll({
    where: { product_manager_id: productManagerId } as never,
    include: [authorInclude],
    order: [['created_at', 'DESC']]
  });
  return rows.map(toNoteRecord);
}

export async function addProductManagerNote(productManagerId: string, type: ProductManagerNoteType, text: string, createdBy: string): Promise<ProductManagerNoteRecord> {
  const row = await db.ProductManagerNote.create({
    product_manager_id: productManagerId,
    type,
    text,
    created_by: isUuid(createdBy) ? createdBy : null
  } as never);
  const full = await db.ProductManagerNote.findByPk(row.get('id') as string, { include: [authorInclude] });
  return toNoteRecord(full as Model);
}

export type ProductManagerBucket = 'pending' | 'won' | 'lost';

export interface ProductManagerBreakdownLine {
  quotation_id: string;
  quotation_number: string;
  quotation_status: string;
  quotation_date: string;
  client: string;
  project_id: string | null;
  product_id: string;
  product_name: string;
  description: string;
  qty: number | string;
  unit: string;
  rate: number;
  amount: number;
}

/**
 * The quotation lines behind one Product Manager's Pending / Won / Lost
 * figure — the same scan and the same status buckets as the rollup above, so
 * the lines always add up to the number that was clicked.
 */
export async function getProductManagerBreakdown(userId: string, bucket: ProductManagerBucket): Promise<ProductManagerBreakdownLine[]> {
  if (!isUuid(userId)) return [];
  const myProducts = await listMyProducts(userId);
  const productNames = new Map(myProducts.map((p) => [p.id, p.name || '']));
  if (!productNames.size) return [];

  const rows = await db.Quotation.findAll({
    attributes: ['id', 'original_quotation_id', 'revision_number', 'quotation_number', 'status', 'products_json', 'client_name', 'client_company', 'project_id', 'created_at'],
    order: [['created_at', 'DESC']]
  });
  const lines: ProductManagerBreakdownLine[] = [];
  for (const q of latestVersionsOnly(rows.map((r) => r.get({ plain: true }) as Record<string, unknown> & { id: string }))) {
    if (bucketForStatus(q.status as string) !== bucket) continue;
    const groups = Array.isArray(q.products_json) ? (q.products_json as PersistedProductGroup[]) : [];
    for (const group of groups) {
      for (const item of group.lineItems || []) {
        if (!item.productId || !productNames.has(item.productId)) continue;
        lines.push({
          quotation_id: q.id as string,
          quotation_number: (q.quotation_number as string) || '',
          quotation_status: q.status as string,
          quotation_date: isoOrEmpty(q.created_at),
          client: [q.client_company, q.client_name].filter(Boolean).join(' — ') || '—',
          project_id: (q.project_id as string) || null,
          product_id: item.productId,
          product_name: productNames.get(item.productId) || group.label || '',
          description: item.description || '',
          qty: item.qty,
          unit: item.unit || '',
          rate: Number(item.rate) || 0,
          amount: Number(item.amount) || 0
        });
      }
    }
  }
  return lines;
}
