'use strict';

// Sample data for the Arcedior organization (furniture & interiors, Ahmedabad),
// so every main module has something realistic to test with: team, leads,
// projects, quotations, site visits, showroom visits, the Interior design
// module (catalogue, materials, price list, designs), production (TMS),
// installations, after-sales tickets, marketing, products, partners and HR.
//
//   Seed:    npm run db:seed:arcedior            (database in .env.local)
//            npm run db:seed:arcedior:prod       (database in .env.production)
//   Revert:  npm run db:seed:arcedior:undo       (:undo:prod for production)
//
// If no organization with slug 'arcedior' exists, `up` first creates it the
// way the platform's "Add organization" does (NEW_ORG below: demo admin,
// phone and plan — change them from the platform afterwards) and prints the
// admin's temporary password. This needs `npx tsx` (downloaded on first use).
// A deleted 'arcedior' organization is refused, not re-created.
//
// Only ever touches the 'arcedior' organization. `down` removes the sample
// rows only; it never deletes the organization itself.
//
// Revertible: every row gets a FIXED id derived from a key below (stableId),
// so `down` deletes exactly the rows `up` inserted. Rows created on top of the
// sample data later are handled like the Allbotix seeder does: a required link
// to a sample row deletes that row too, an optional link is set to NULL.
//
// Re-runnable: `up` skips rows that already exist (ON CONFLICT DO NOTHING).
// Dates are relative to the day `up` runs. To refresh dates: undo, then seed.
//
// Sample users sign in as e.g. arcedior.riya.patel with the password
// "<organization name in lowercase, no spaces>@123" — arcedior@123 — taken
// from the organization's name in the database at seed time. Set
// ARCEDIOR_DEMO_PASSWORD to use a different one.
//
// Sales "departments" on projects are a fixed list (AI / AV / Robotics /
// Other) in this app, so furniture deals are tagged 'other'.

const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);
const ORG_SLUG = 'arcedior';
const DAY = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Helpers

/** Same uuid for the same key on every run — how `down` finds what `up` made. */
function stableId(key) {
  const h = crypto.createHash('md5').update(`arcedior-demo:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** YYYY-MM-DD, `offset` days from today (negative = past). */
const day = (offset) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
/** Timestamp `offset` days from now, at `hour` local time. */
function at(offset, hour = 11) {
  const t = new Date(Date.now() + offset * DAY);
  t.setHours(hour, 0, 0, 0);
  return t.toISOString();
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64);
  return `${salt}:${key.toString('hex')}`;
}

function isJson(v) {
  return v !== null && typeof v === 'object' && !(v instanceof Date);
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');

async function insert(sequelize, transaction, table, row, conflict = 'ON CONFLICT DO NOTHING') {
  // A null is left out rather than written, so the column's own default applies.
  const cols = Object.keys(row).filter((c) => row[c] !== null && row[c] !== undefined);
  const values = cols.map((c) => (isJson(row[c]) ? JSON.stringify(row[c]) : row[c]));
  const params = cols.map((c, i) => (isJson(row[c]) ? `CAST($${i + 1} AS jsonb)` : `$${i + 1}`));
  await sequelize.query(
    `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${params.join(', ')}) ${conflict}`,
    { bind: values, transaction }
  );
}

// The organization `up` creates when it doesn't exist yet: the platform's
// "Add organization" form, with demo details. Change the admin, phone, plan
// and the rest from the platform afterwards.
const NEW_ORG = {
  name: 'Arcedior',
  legalName: 'Arcedior International Pvt. Ltd.',
  slug: ORG_SLUG,
  plan: 'business',
  trialDays: 14,
  gstin: '',
  address: 'Sankalp Square, 1603/04, Sindhu Bhavan Rd, PRL Colony, Thaltej, Ahmedabad, Gujarat 380058',
  contactPhone: '9000000000',
  adminName: 'Arcedior Admin',
  adminEmail: 'admin@arcedior.example',
  adminUsername: 'arcedior.admin'
};

/**
 * Create the organization through the app's own code (scripts/create-organization.ts
 * → lib/platform/createOrganization.ts), so it gets the same roles,
 * departments, module config, company settings and first admin as one made
 * on the platform. Runs in a child process (the app code is TypeScript) that
 * inherits this process's environment, so it writes to the same database.
 */
async function ensureOrg(sequelize) {
  const [rows] = await sequelize.query('SELECT id FROM organizations WHERE slug = $1', { bind: [ORG_SLUG] });
  if (rows.length) return;
  console.log(`Organization '${ORG_SLUG}' not found — creating it with demo details...`);
  const { spawnSync } = require('child_process');
  // One fixed command string (no user input in it): the shell is needed on
  // Windows for npx.cmd, and a string avoids Node's args-with-shell warning.
  const result = spawnSync('npx --yes tsx scripts/create-organization.ts', {
    cwd: require('path').resolve(__dirname, '..', '..'),
    env: { ...process.env, NEW_ORG_JSON: JSON.stringify(NEW_ORG) },
    stdio: 'inherit',
    shell: true
  });
  if (result.status !== 0) throw new Error(`Creating organization '${ORG_SLUG}' failed (exit ${result.status}). Nothing was seeded.`);
}

async function findOrg(sequelize, transaction) {
  const [rows] = await sequelize.query('SELECT id, status FROM organizations WHERE slug = $1', { bind: [ORG_SLUG], transaction });
  if (!rows.length) throw new Error(`Organization '${ORG_SLUG}' not found — create it first.`);
  if (rows[0].status === 'deleted') throw new Error(`Organization '${ORG_SLUG}' is deleted.`);
  return rows[0].id;
}

// ---------------------------------------------------------------------------
// The sample data. Keys feed stableId; never rename one that has been seeded
// somewhere, or `down` will no longer find its row.

// Departments this seeder adds (the org already has Sales, HR, Accounts...).
const NEW_DEPARTMENTS = [
  ['design', 'Interior Design', 'Space planning, 3D visuals and design sign-off', 'ananya'],
  ['production', 'Production', 'Factory: cutting, edge-banding, assembly and polishing', 'mahesh'],
  ['installation', 'Installation', 'Site installation, handover and after-sales service', 'javed']
];

const USERS = [
  // key, name, role key, department, designation, reports to
  ['kunal', 'Kunal Shah', 'manager', 'Sales', 'Sales Manager', null],
  ['riya', 'Riya Patel', 'user', 'Sales', 'Senior Sales Executive', 'kunal'],
  ['harsh', 'Harsh Desai', 'user', 'Sales', 'Sales Executive', 'kunal'],
  ['pooja', 'Pooja Mehta', 'user', 'Sales', 'Showroom Sales Executive', 'kunal'],
  ['ananya', 'Ananya Iyer', 'technical-manager', 'Interior Design', 'Head of Design', null],
  ['ishaan', 'Ishaan Trivedi', 'engineer', 'Interior Design', 'Interior Designer', 'ananya'],
  ['sneha', 'Sneha Joshi', 'engineer', 'Interior Design', '3D Visualiser', 'ananya'],
  ['mahesh', 'Mahesh Prajapati', 'team-lead', 'Production', 'Production Supervisor', null],
  ['ramesh', 'Ramesh Suthar', 'technician', 'Production', 'Senior Carpenter', 'mahesh'],
  ['javed', 'Javed Shaikh', 'technician', 'Installation', 'Installation Lead', 'mahesh'],
  ['nidhi', 'Nidhi Agarwal', 'marketing', 'Marketing', 'Marketing Executive', null],
  ['vivek', 'Vivek Rana', 'backoffice', 'Purchase', 'Purchase Executive', null],
  ['komal', 'Komal Bhatt', 'accounts', 'Accounts', 'Accounts Executive', null],
  ['divya', 'Divya Nair', 'hr', 'HR', 'HR Executive', null]
];
const usernameOf = (key) => `${ORG_SLUG}.${slug(USERS.find((u) => u[0] === key)[1])}`;
const nameOf = (key) => USERS.find((u) => u[0] === key)[1];
const emailOf = (key) => `${slug(nameOf(key))}@arcedior.example`;

const PROJECTS = [
  // key, project name, contact, city, state, kind, price, stage, status, owner, designer, priority, closing %, created (days ago), source
  ['shahvilla', 'Shah Residence — 4BHK Villa Interiors', 'Nirav Shah', 'Ahmedabad', 'Gujarat', 'residential', 3850000, 'negotiation', 'active', 'riya', 'ishaan', 'high', 70, 35, 'Referral'],
  ['skyline', 'Skyline Heights Flat 1203 — 3BHK', 'Kavita Reddy', 'Ahmedabad', 'Gujarat', 'residential', 1450000, 'quotation', 'active', 'harsh', 'sneha', 'medium', 45, 14, 'Website'],
  ['zenith', 'Zenith Infotech — Corporate Office Fit-out', 'Rakesh Malhotra', 'Gandhinagar', 'Gujarat', 'office', 6200000, 'po_received', 'won', 'kunal', 'ananya', 'high', 100, 70, 'Referral'],
  ['aurum', 'Aurum Café & Bistro — Furniture Package', 'Farah Khan', 'Surat', 'Gujarat', 'cafe', 1850000, 'installation', 'won', 'riya', 'ishaan', 'medium', 100, 60, 'Meta'],
  ['greenleaf', 'Greenleaf School — Library & Lab Furniture', 'Sunita Rao', 'Vadodara', 'Gujarat', 'office', 2750000, 'demo', 'active', 'harsh', 'sneha', 'medium', 50, 20, 'Expo'],
  ['patel', 'Patel Bungalow — Modular Kitchen & Wardrobes', 'Hemant Patel', 'Rajkot', 'Gujarat', 'residential', 980000, 'completed', 'won', 'pooja', 'ishaan', 'medium', 100, 110, 'Marketing'],
  ['orchid', 'Orchid Boutique Hotel — 24 Guest Rooms', 'Vikram Singh Rathore', 'Udaipur', 'Rajasthan', 'hospitality', 9600000, 'commit', 'active', 'kunal', 'ananya', 'high', 85, 50, 'Referral'],
  ['mehta', 'Mehta Penthouse — Luxury Interiors', 'Anjali Mehta', 'Mumbai', 'Maharashtra', 'residential', 5400000, 'site_visit', 'active', 'riya', 'ananya', 'high', 25, 6, 'Referral'],
  ['novacare', 'NovaCare Dental Clinic Interiors', 'Dr. Sameer Kulkarni', 'Pune', 'Maharashtra', 'office', 1200000, 'closed_lost', 'lost', 'harsh', 'sneha', 'low', 0, 55, 'IndiaMART'],
  ['vrindavan', 'Vrindavan Greens — Sample Flat', 'Manish Agrawal', 'Ahmedabad', 'Gujarat', 'residential', 1650000, 'customer_response', 'active', 'pooja', 'sneha', 'medium', 55, 28, 'Cold Call'],
  ['trident', 'Trident Motors — Showroom Lounge', 'Deepak Chawla', 'Ahmedabad', 'Gujarat', 'cafe', 2300000, 'prospect', 'active', 'harsh', null, 'low', 15, 4, 'Website'],
  ['joshi', 'Joshi 2BHK — Full Home Interiors', 'Prakash Joshi', 'Ahmedabad', 'Gujarat', 'residential', 850000, 'cold_call', 'active', 'pooja', null, 'low', 10, 2, 'Meta'],
  ['lotus', 'Lotus Co-working — 120 Seats', 'Ritu Kapoor', 'Bengaluru', 'Karnataka', 'office', 4400000, 'quotation', 'active', 'kunal', 'ananya', 'high', 40, 12, 'Expo'],
  ['sapphire', 'Sapphire Salon — Interiors', 'Neha Bansal', 'Surat', 'Gujarat', 'cafe', 750000, 'closed_lost', 'lost', 'riya', 'sneha', 'low', 0, 45, 'Meta']
];
const LOST_REASON = { novacare: 'Budget constraints', sapphire: 'Went with a local carpenter' };

// Quotation line items by project kind: [description, unit, share of subtotal, qty]
const LINE_ITEMS = {
  residential: [
    ['Modular kitchen — L-shape, BWP ply carcass, acrylic shutters, Hettich fittings', 'Lot', 0.34, 1],
    ['Sliding wardrobe with loft, 2400 mm H, laminate finish', 'Nos', 0.24, 3],
    ['TV unit with fluted wall paneling', 'Lot', 0.12, 1],
    ['King bed with hydraulic storage, upholstered headboard', 'Nos', 0.12, 3],
    ['Gypsum false ceiling with cove lighting', 'Sqft', 0.12, 1200],
    ['Installation, site supervision & cleaning', 'Lot', 0.06, 1]
  ],
  office: [
    ['Linear workstation 1200 x 600 with pedestal and wire manager', 'Seat', 0.4, 60],
    ['Manager cabin — L-desk, side storage and visitor chairs', 'Nos', 0.18, 6],
    ['Conference table, 12-seater, veneer top with cable box', 'Nos', 0.1, 2],
    ['Ergonomic mesh chair with lumbar support', 'Nos', 0.17, 70],
    ['Reception desk and lounge seating', 'Lot', 0.1, 1],
    ['Installation & site supervision', 'Lot', 0.05, 1]
  ],
  hospitality: [
    ['Guest room furniture set — bed, side tables, wardrobe, work desk', 'Set', 0.56, 24],
    ['Restaurant seating — dining tables and upholstered chairs', 'Lot', 0.2, 1],
    ['Lobby lounge sofas and centre tables', 'Lot', 0.14, 1],
    ['Installation, polishing & snag closure', 'Lot', 0.1, 1]
  ],
  cafe: [
    ['Booth seating with fabric upholstery', 'Rmt', 0.3, 40],
    ['Café tables (solid wood) with chairs', 'Set', 0.3, 20],
    ['Service counter — quartz top with veneer front', 'Nos', 0.25, 1],
    ['Installation & finishing', 'Lot', 0.15, 1]
  ]
};

const QUOTATIONS = [
  // project key, status, created (days ago), validity days
  ['shahvilla', 'sent', 28, 30],
  ['skyline', 'sent', 7, 30],
  ['zenith', 'approved', 55, 15],
  ['aurum', 'approved', 50, 15],
  ['greenleaf', 'sent', 12, 30],
  ['patel', 'approved', 100, 15],
  ['orchid', 'sent', 30, 45],
  ['novacare', 'rejected', 40, 15],
  ['vrindavan', 'sent', 18, 30],
  ['lotus', 'draft', 3, 15],
  ['sapphire', 'rejected', 35, 15]
];

const SITE_VISITS = [
  // project key, visit day offset, status, by, purpose, reminder offset
  ['mehta', 0, 'open', 'riya', 'Measure the penthouse and discuss the client’s Pinterest moodboard for living and master bedroom.', null],
  ['trident', 1, 'open', 'harsh', 'Survey the showroom lounge area; check flooring levels and power points for the coffee counter.', 1],
  ['skyline', -10, 'closed', 'harsh', 'Detailed measurement of all rooms; kitchen plumbing and chimney points marked.', null],
  ['shahvilla', -30, 'closed', 'riya', 'Villa walk-through with the architect; finalised scope for kitchen, 4 wardrobes and living paneling.', null],
  ['orchid', -42, 'closed', 'kunal', 'Hotel room mock-up review with the owner; agreed on teak veneer and brass accents.', null],
  ['lotus', -9, 'open', 'kunal', 'Floor-plate study for 120 workstations, 4 cabins and 2 meeting rooms.', -1],
  ['joshi', 2, 'open', 'pooja', 'First visit — understand requirement and budget for the full 2BHK.', 2]
];

// Showroom walk-throughs / mock-up reviews (the app's Demo Schedule).
const DEMOS = [
  // project key, status, scheduled day offset, mode, outcome, rating
  ['greenleaf', 'ready_for_demo', 2, 'onsite', null, null],
  ['lotus', 'pending_technical', 5, 'onsite', null, null],
  ['vrindavan', 'demo_completed', -15, 'onsite', 'need_followup', 4],
  ['orchid', 'demo_completed', -35, 'onsite', 'successful', 5]
];

const LEADS = [
  // name, company, city, sub-interest, priority, owner, created (days ago), call outcome, lead_source, source, project key, budget
  ['Amit Thakkar', '', 'Ahmedabad', 'Modular Kitchen', 'hot', 'pooja', 0, '', 'meta_leads', 'meta_lead_ads', null, '₹5L – ₹25L'],
  ['Sejal Parikh', '', 'Ahmedabad', 'Full Home Interiors', 'hot', 'riya', 0, '', 'website', 'manual', null, '₹5L – ₹25L'],
  ['Rohit Bhatia', 'Bhatia Associates (Architects)', 'Vadodara', 'Office Furniture', 'warm', 'harsh', 1, 'callback', 'meeting', 'manual', null, '₹25L – ₹1 Cr'],
  ['Meenal Shah', '', 'Gandhinagar', 'Wardrobes', 'warm', 'pooja', 1, '', 'meta_leads', 'meta_lead_ads', null, 'Under ₹5L'],
  ['Kartik Iyer', 'Brew Theory Café', 'Surat', 'Café Furniture', 'hot', 'riya', 2, 'suitable', 'website', 'manual', null, '₹5L – ₹25L'],
  ['Prakash Joshi', '', 'Ahmedabad', 'Full Home Interiors', 'warm', 'pooja', 3, 'suitable', 'meta_leads', 'meta_lead_ads', 'joshi', '₹5L – ₹25L'],
  ['Deepak Chawla', 'Trident Motors', 'Ahmedabad', 'Showroom Interiors', 'warm', 'harsh', 5, 'suitable', 'website', 'manual', 'trident', '₹5L – ₹25L'],
  ['Anjali Mehta', '', 'Mumbai', 'Luxury Interiors', 'hot', 'riya', 8, 'suitable', 'other', 'manual', 'mehta', 'Above ₹1 Cr'],
  ['Hiral Desai', '', 'Ahmedabad', 'Modular Kitchen', 'warm', 'pooja', 4, '', 'meta_leads', 'meta_lead_ads', null, 'Under ₹5L'],
  ['Sanjay Rawal', 'Rawal Hospitals', 'Rajkot', 'Office Furniture', 'warm', 'harsh', 6, 'callback', 'meeting', 'manual', null, '₹25L – ₹1 Cr'],
  ['Tanvi Kothari', '', 'Ahmedabad', 'Kids Room', 'cool', 'pooja', 9, 'completed', 'website', 'manual', null, 'Under ₹5L'],
  ['Arjun Malhotra', 'UrbanNest Builders', 'Ahmedabad', 'Sample Flat', 'hot', 'kunal', 3, '', 'meeting', 'manual', null, '₹25L – ₹1 Cr'],
  ['Nikita Jain', '', 'Surat', 'Wardrobes', 'cool', 'riya', 12, 'not_suitable', 'meta_leads', 'meta_lead_ads', null, 'Not discussed'],
  ['Farhan Sheikh', 'Spice Route Restaurant', 'Vadodara', 'Restaurant Furniture', 'warm', 'harsh', 7, '', 'website', 'manual', null, '₹5L – ₹25L'],
  ['Bhavna Pandya', '', 'Ahmedabad', 'Living Room', 'warm', null, 1, '', 'meta_leads', 'meta_lead_ads', null, 'Under ₹5L'],
  ['Yash Modi', '', 'Gandhinagar', 'Modular Kitchen', 'warm', null, 0, '', 'website', 'manual', null, 'Not discussed'],
  ['Rekha Nanavati', 'Nanavati & Co. CA', 'Ahmedabad', 'Office Furniture', 'hot', 'kunal', 15, 'completed', 'other', 'manual', null, '₹5L – ₹25L'],
  ['Gaurav Soni', '', 'Rajkot', 'Bedroom', 'cool', 'pooja', 18, 'not_suitable', 'meta_leads', 'meta_lead_ads', null, 'Under ₹5L']
];

const RESPONSES = [
  // project key, type, feedback, decision offset
  ['vrindavan', 'interested', 'Builder liked the showroom mock-up; wants a cheaper laminate option for the 2nd bedroom before approving.', 7],
  ['shahvilla', 'need_revision', 'Asked to switch kitchen shutters from acrylic to PU and add a crockery unit in dining.', 5],
  ['greenleaf', 'budget_issue', 'Trust approved library furniture this year; labs to be taken up next academic year.', 14]
];

const NEGOTIATIONS = [
  // project key, discount, revised price, offer, closure offset
  ['shahvilla', '5%', 3657500, '5% off with free soft-close upgrade on all drawers.', 10],
  ['orchid', '4%', 9216000, 'Free mock-up room and 2-year polishing maintenance.', 12]
];

const PURCHASE_ORDERS = [
  // project key, PO no, days ago, advance %
  ['zenith', 'ZIT/ADM/PO/2026/118', 40, 0.4],
  ['aurum', 'AURUM/PO/0092', 38, 0.5],
  ['patel', 'HP/INT/2026/01', 95, 0.5]
];

const TARGETS = [['riya', 15000000], ['harsh', 10000000], ['pooja', 6000000], ['kunal', 40000000]];

const MARKETING_REQUESTS = [
  // key, by, title, type, status, priority, needed by offset, days ago
  ['catalogue', 'kunal', 'Modular kitchen & wardrobe catalogue 2027', 'brochure_flyer', 'in_progress', 'high', 10, 6],
  ['reel', 'riya', 'Instagram reel — Patel bungalow kitchen before/after', 'video_reel', 'submitted', 'medium', 7, 1],
  ['expo', 'kunal', 'Standees for Ahmedabad Home Décor Expo', 'banner_standee', 'completed', 'urgent', -4, 20],
  ['newyear', 'pooja', 'New Year interiors offer — social posts', 'social_media', 'timeline_set', 'medium', 5, 3]
];

const PRODUCT_CATEGORIES = ['Modular Kitchen', 'Wardrobes', 'Living Room', 'Bedroom', 'Office Furniture', 'Hardware & Fittings'];
const PRODUCTS = [
  // sku, name, category, brand, unit, base price, selling price
  ['ARC-KIT-LSH', 'L-shape modular kitchen (per running ft)', 'Modular Kitchen', 'Arcedior', 'Rft', 3200, 4200],
  ['ARC-KIT-PAR', 'Parallel modular kitchen (per running ft)', 'Modular Kitchen', 'Arcedior', 'Rft', 3000, 3900],
  ['ARC-KIT-TALL', 'Tall pantry unit with tandem baskets', 'Modular Kitchen', 'Arcedior', 'Nos', 28000, 36500],
  ['ARC-WRD-SLD', 'Sliding wardrobe, laminate finish (per sqft)', 'Wardrobes', 'Arcedior', 'Sqft', 1150, 1550],
  ['ARC-WRD-HNG', 'Hinged wardrobe, acrylic finish (per sqft)', 'Wardrobes', 'Arcedior', 'Sqft', 1350, 1800],
  ['ARC-LIV-TV', 'TV unit with fluted paneling', 'Living Room', 'Arcedior', 'Nos', 42000, 56000],
  ['ARC-LIV-SOFA', '3-seater sofa, fabric upholstery', 'Living Room', 'Arcedior', 'Nos', 38000, 52000],
  ['ARC-LIV-CTR', 'Centre table, solid wood with marble top', 'Living Room', 'Arcedior', 'Nos', 16000, 22500],
  ['ARC-BED-KNG', 'King bed with hydraulic storage', 'Bedroom', 'Arcedior', 'Nos', 46000, 62000],
  ['ARC-BED-SIDE', 'Bedside table with drawer', 'Bedroom', 'Arcedior', 'Nos', 7500, 10500],
  ['ARC-OFF-WS12', 'Linear workstation 1200 x 600', 'Office Furniture', 'Arcedior', 'Seat', 14500, 19000],
  ['ARC-OFF-CONF', 'Conference table 12-seater', 'Office Furniture', 'Arcedior', 'Nos', 85000, 115000],
  ['ARC-OFF-CHR', 'Ergonomic mesh chair', 'Office Furniture', 'Featherlite', 'Nos', 9800, 13500],
  ['ARC-HW-HNG', 'Soft-close hinge (pair)', 'Hardware & Fittings', 'Hettich', 'Pair', 380, 520],
  ['ARC-HW-TDM', 'Tandem drawer, 500 mm', 'Hardware & Fittings', 'Blum', 'Nos', 3400, 4600],
  ['ARC-HW-PROF', 'Gola aluminium profile handle (per rft)', 'Hardware & Fittings', 'Ebco', 'Rft', 260, 380]
];

const CLIENTS = [
  // key, client name, company, phone, email, address, notes
  ['studio9', 'Ar. Meera Vyas', 'Studio Nine Architects', '9825011201', 'meera@studionine.example', 'C.G. Road, Ahmedabad', 'Refers 2–3 residential projects a quarter.'],
  ['urbannest', 'Arjun Malhotra', 'UrbanNest Builders', '9825011202', 'arjun@urbannest.example', 'S.G. Highway, Ahmedabad', 'Sample flats for two upcoming towers.'],
  ['zenith', 'Rakesh Malhotra', 'Zenith Infotech Pvt Ltd', '9825011203', 'admin@zenithinfotech.example', 'GIFT City, Gandhinagar', 'Corporate client — phase 2 expected next year.'],
  ['orchid', 'Vikram Singh Rathore', 'Orchid Boutique Hotels', '9829011204', 'owner@orchidhotels.example', 'Lake Pichola Road, Udaipur', 'Hospitality — 2 more properties planned.'],
  ['patel', 'Hemant Patel', '', '9825011205', 'hemant.patel@example.com', 'Kalawad Road, Rajkot', 'Completed — happy to give a testimonial.']
];

const PARTNERS = [
  // key, code, company, contact, city, state, notes
  ['studio9', 'PTR-001', 'Studio Nine Architects', 'Ar. Meera Vyas', 'Ahmedabad', 'Gujarat', 'Architect partner — residential referrals.'],
  ['woodcraft', 'PTR-002', 'WoodCraft Furnishings (Dealer)', 'Sunil Gajjar', 'Rajkot', 'Gujarat', 'Saurashtra dealer for modular kitchens.'],
  ['decorhub', 'PTR-003', 'DecorHub Interiors', 'Pallavi Deshmukh', 'Pune', 'Maharashtra', 'Franchise studio — Pune and Nashik.']
];

const TICKETS = [
  // key, title, project key, category, issue type, product, priority, status, created (days ago), description
  ['slider', 'Wardrobe sliding door misaligned', 'patel', null, 'installation', 'Sliding wardrobe', 'medium', 'in_progress', 6, 'Master bedroom wardrobe sliding shutter jumps off the bottom track when pushed fast.'],
  ['drawer', 'Kitchen drawer channel making noise', 'patel', null, 'maintenance', 'Tandem drawer', 'low', 'resolved', 20, 'Cutlery drawer channel squeaks; needs lubrication or channel replacement.'],
  ['laminate', 'Laminate edge peeling on café counter', 'aurum', null, 'warranty', 'Service counter', 'high', 'assigned', 2, 'Edge band lifting near the sink area of the service counter — likely water exposure.'],
  ['chair', 'Two mesh chairs with broken gas lift', 'zenith', null, 'product_failure', 'Ergonomic mesh chair', 'medium', 'new', 1, 'Chairs at workstations 14 and 22 sink when sat on. Need replacement under warranty.']
];

const TMS_PROJECTS = [
  // key (= sales project key), code, status, progress %, start (days ago), deadline (days from now), budget
  ['zenith', 'TMS-PRJ-0001', 'in_progress', 55, 35, 25, 4300000],
  ['aurum', 'TMS-PRJ-0002', 'in_progress', 85, 32, 4, 1250000],
  ['patel', 'TMS-PRJ-0003', 'completed', 100, 90, -30, 650000]
];
const PHASES = ['Design sign-off', 'Material procurement', 'Factory production', 'Site installation', 'Handover & snag closure'];
const TMS_TASKS = [
  // key, tms project, name, assignee, department key, status, progress, start (days ago), due offset
  ['z1', 'zenith', 'Finalise workstation layout and shop drawings', 'ishaan', 'design', 'completed', 100, 34, -25],
  ['z2', 'zenith', 'Cutting & edge-banding — 60 workstations', 'ramesh', 'production', 'in_progress', 70, 18, 5],
  ['z3', 'zenith', 'Cabin storage units assembly', 'ramesh', 'production', 'to_do', 0, 0, 12],
  ['z4', 'zenith', 'Site readiness check — flooring and electricals', 'javed', 'installation', 'in_progress', 40, 5, 8],
  ['z5', 'zenith', 'Conference table veneer polishing', 'mahesh', 'production', 'blocked', 10, 6, 10],
  ['a1', 'aurum', 'Booth seating upholstery', 'ramesh', 'production', 'completed', 100, 25, -8],
  ['a2', 'aurum', 'Install counter and booth seating at site', 'javed', 'installation', 'in_progress', 80, 6, 2],
  ['a3', 'aurum', 'Final snag list walk-through with client', 'ishaan', 'design', 'to_do', 0, 0, 4],
  ['p1', 'patel', 'Kitchen and wardrobe installation', 'javed', 'installation', 'completed', 100, 45, -32],
  ['p2', 'patel', 'Handover and client sign-off', 'ishaan', 'design', 'completed', 100, 33, -30]
];
const BOM_REQUESTS = [
  // key, tms project, code, item, qty, est cost, status, requested by, days ago
  ['ply', 'zenith', 'BOM-0001', 'BWP plywood 18 mm (8 x 4 ft), IS:710', 180, 594000, 'received', 'mahesh', 30],
  ['lam', 'zenith', 'BOM-0002', 'Merino 1 mm laminate — Frosty White Suede', 140, 168000, 'payment_done', 'mahesh', 22],
  ['hw', 'zenith', 'BOM-0003', 'Hettich soft-close hinges and tandem drawers kit', 60, 210000, 'submitted', 'mahesh', 3],
  ['fab', 'aurum', 'BOM-0004', 'Upholstery fabric — mustard velvet (metres)', 85, 59500, 'received', 'ramesh', 28],
  ['qtz', 'aurum', 'BOM-0005', 'Quartz countertop slab 3000 x 1400 mm', 2, 96000, 'approved', 'mahesh', 20]
];
const PROCUREMENT = [
  // key, bom key, code, vendor, quoted, final, purchase status, delivery status, expected offset, actual offset
  ['ply', 'ply', 'PROC-0001', 'Century Ply Distributors, Ahmedabad', 600000, 588000, 'ordered', 'received', -20, -21],
  ['lam', 'lam', 'PROC-0002', 'Merino Laminates — Narol Depot', 170000, 165000, 'ordered', 'partially_received', -2, null],
  ['fab', 'fab', 'PROC-0003', 'D’Decor Fabrics, Surat', 61000, 59000, 'ordered', 'received', -15, -16],
  ['qtz', 'qtz', 'PROC-0004', 'Stone Gallery Quartz', 98000, null, 'approved', 'pending', 6, null]
];

const INSTALLATIONS = [
  // project key, date offset, engineer, status
  ['zenith', 20, 'javed', 'scheduled'],
  ['aurum', -3, 'javed', 'in_progress'],
  ['patel', -32, 'javed', 'completed']
];

// Interior design module ------------------------------------------------------
const IMD_CATEGORIES = [['kitchen', 'Kitchen', 'chef-hat'], ['wardrobe', 'Wardrobes', 'shirt'], ['living', 'Living', 'sofa'], ['bedroom', 'Bedroom', 'bed'], ['office', 'Office', 'briefcase']];
const IMD_FAMILIES = [
  // key, category, name
  ['base', 'kitchen', 'Base cabinets'], ['wall', 'kitchen', 'Wall cabinets'], ['tall', 'kitchen', 'Tall units'],
  ['sliding', 'wardrobe', 'Sliding wardrobes'], ['hinged', 'wardrobe', 'Hinged wardrobes'],
  ['tv', 'living', 'TV & media units'], ['beds', 'bedroom', 'Beds'], ['desks', 'office', 'Desks & workstations']
];
const IMD_MATERIALS = [
  // key, code, name, kind, thickness, rate, rate unit, brand, color
  ['bwp18', 'BWP-18', 'BWP plywood 18 mm', 'board', 18, 105, 'sqft', 'Century', '', ],
  ['hdhmr18', 'HDHMR-18', 'HDHMR board 18 mm', 'board', 18, 82, 'sqft', 'Action Tesa', ''],
  ['mr12', 'MR-12', 'MR plywood 12 mm (backs)', 'board', 12, 58, 'sqft', 'Greenply', ''],
  ['lamwhite', 'LAM-FWS', 'Laminate 1 mm — Frosty White Suede', 'laminate', 1, 48, 'sqft', 'Merino', 'White'],
  ['lamwalnut', 'LAM-AWN', 'Laminate 1 mm — American Walnut', 'laminate', 1, 55, 'sqft', 'Merino', 'Walnut'],
  ['acrylic', 'ACR-GRY', 'High-gloss acrylic — Dove Grey', 'finish', 1.5, 190, 'sqft', 'Rehau', 'Grey'],
  ['veneer', 'VEN-TEAK', 'Natural teak veneer, PU matt', 'finish', 0.6, 240, 'sqft', 'Greenlam', 'Teak'],
  ['edge', 'EB-2MM', 'PVC edge band 2 mm', 'edge_band', 2, 18, 'rmt', 'Rehau', 'Matching'],
  ['glass', 'GLS-FLT', 'Fluted glass 5 mm', 'glass', 5, 210, 'sqft', 'Saint-Gobain', 'Clear']
];
const IMD_ITEMS = [
  // key, family, code, name, type, unit, rate, w, h, d, brand
  ['base600', 'base', 'KB-600', 'Base cabinet 600 mm, 1 drawer + 1 shutter', 'cabinet', 'nos', 14500, 600, 720, 560, ''],
  ['base900', 'base', 'KB-900', 'Base cabinet 900 mm, 3 tandem drawers', 'cabinet', 'nos', 26500, 900, 720, 560, ''],
  ['wall600', 'wall', 'KW-600', 'Wall cabinet 600 mm with lift-up', 'cabinet', 'nos', 11800, 600, 720, 320, ''],
  ['tall', 'tall', 'KT-600', 'Tall pantry unit 600 mm with baskets', 'cabinet', 'nos', 36500, 600, 2100, 560, ''],
  ['slide2', 'sliding', 'WS-2D', 'Sliding wardrobe 2-door with loft', 'wardrobe', 'nos', 68000, 1800, 2400, 600, ''],
  ['hinge3', 'hinged', 'WH-3D', 'Hinged wardrobe 3-door', 'wardrobe', 'nos', 54000, 1500, 2100, 600, ''],
  ['tvunit', 'tv', 'TV-2400', 'TV unit 2400 mm with fluted back panel', 'other', 'nos', 56000, 2400, 450, 400, ''],
  ['kingbed', 'beds', 'BD-KNG', 'King bed with hydraulic storage', 'other', 'nos', 62000, 1950, 1050, 2150, ''],
  ['ws1200', 'desks', 'WS-1200', 'Linear workstation 1200 x 600', 'other', 'nos', 19000, 1200, 750, 600, ''],
  ['hinges', null, 'HW-HNG', 'Soft-close hinge (pair)', 'hardware', 'pair', 520, null, null, null, 'Hettich'],
  ['chimney', null, 'AP-CHM', 'Auto-clean chimney 90 cm', 'appliance', 'nos', 24500, 900, null, null, 'Elica'],
  ['install', null, 'SV-INST', 'Installation & site supervision', 'service', 'lot', 25000, null, null, null, '']
];
const IMD_OPTIONS = [
  // item, material, role, extra rate, default
  ['base600', 'bwp18', 'carcass', 0, true], ['base600', 'hdhmr18', 'carcass', 0, false],
  ['base600', 'lamwhite', 'shutter', 0, true], ['base600', 'acrylic', 'shutter', 2400, false],
  ['slide2', 'lamwalnut', 'shutter', 0, true], ['slide2', 'glass', 'shutter', 9500, false],
  ['tvunit', 'veneer', 'finish', 6500, false]
];
const IMD_DESIGNS = [
  // key, project key, name, status, designer, rooms: [room key, name, type, L, W, H, items: [item, qty, name override?]]
  ['shahvilla', 'shahvilla', 'Shah Villa — Kitchen, Bedrooms & Living', 'shared', 'ishaan', [
    ['kitchen', 'Kitchen', 'kitchen', 4200, 3000, 3000, [['base600', 4], ['base900', 2], ['wall600', 5], ['tall', 1], ['hinges', 12], ['chimney', 1]]],
    ['master', 'Master Bedroom', 'bedroom', 4800, 4200, 3000, [['slide2', 1], ['kingbed', 1]]],
    ['living', 'Living Room', 'living', 6000, 4500, 3000, [['tvunit', 1]]]
  ]],
  ['skyline', 'skyline', 'Skyline 1203 — 3BHK Concept', 'draft', 'sneha', [
    ['kitchen', 'Kitchen', 'kitchen', 3000, 2400, 2900, [['base600', 3], ['wall600', 3], ['hinges', 8]]],
    ['bed2', 'Bedroom 2', 'bedroom', 3600, 3300, 2900, [['hinge3', 1]]]
  ]],
  ['mehta', 'mehta', 'Mehta Penthouse — Design Option A', 'draft', 'ananya', [
    ['living', 'Living & Dining', 'living', 9000, 6000, 3300, [['tvunit', 1]]],
    ['master', 'Master Suite', 'bedroom', 6000, 5000, 3300, [['slide2', 2], ['kingbed', 1]]]
  ]],
  ['lotus', 'lotus', 'Lotus Co-working — Workstation Layout', 'ready', 'ananya', [
    ['floor', 'Open Office', 'office', 30000, 18000, 3200, [['ws1200', 120], ['install', 1]]]
  ]]
];

// HR ----------------------------------------------------------------------
const LEAVES = [
  // key, user, type, start offset, days, status, reason
  ['l1', 'ramesh', 'sick', -12, 2, 'approved', 'Viral fever.'],
  ['l2', 'sneha', 'casual', 4, 1, 'pending', 'Family function.'],
  ['l3', 'harsh', 'earned', 10, 3, 'pending', 'Trip to native place.'],
  ['l4', 'javed', 'casual', -20, 1, 'approved', 'Personal work.'],
  ['l5', 'pooja', 'sick', -5, 1, 'rejected', 'Not feeling well — applied after the day.'],
  ['l6', 'nidhi', 'earned', -40, 4, 'approved', 'Vacation.']
];
const REIMBURSEMENTS = [
  // key, user, days ago, from, to, km, amount, description, approval
  ['r1', 'harsh', 10, 'Office, Thaltej', 'Skyline Heights, Bopal', 18, 270, 'Site measurement visit — Skyline Heights.', 'approved'],
  ['r2', 'riya', 30, 'Office, Thaltej', 'Shah Villa, Shela', 24, 360, 'Villa walk-through with architect.', 'approved'],
  ['r3', 'javed', 3, 'Factory, Changodar', 'Aurum Café, Surat', 265, 3975, 'Installation team travel to Surat.', 'approved'],
  ['r4', 'kunal', 42, 'Ahmedabad', 'Udaipur', 260, 5200, 'Orchid Hotel mock-up review.', 'approved'],
  ['r5', 'pooja', 2, 'Showroom', 'Joshi residence, Naranpura', 9, 135, 'First site visit — Joshi 2BHK.', 'approved']
];
const OFFICE_EXPENSES = [
  // key, days ago, usecase, item, qty, amount, description, payment status
  ['e1', 25, 'Office', 'Housekeeping supplies', 1, 3450, 'Monthly cleaning material for showroom and office.', 'paid'],
  ['e2', 18, 'Office', 'Showroom flowers & décor', 1, 2200, 'Fresh flowers for weekend showroom visits.', 'paid'],
  ['e3', 10, 'Guest', 'Client refreshments', 1, 1850, 'Tea and snacks for Orchid Hotel owner visit.', 'payment_required'],
  ['e4', 6, 'Office', 'Printer cartridges', 2, 4600, 'Cartridges for drawing printouts.', 'payment_required'],
  ['e5', 2, 'Employee', 'Factory team lunch', 1, 5200, 'Lunch for production team after Aurum dispatch.', 'payment_required']
];
const TRAVEL = [
  // key, user, origin, destination, start offset, end offset, purpose, status, est cost, mode, project key
  ['t1', 'kunal', 'Ahmedabad', 'Udaipur', 6, 7, 'Final negotiation and mock-up room sign-off with Orchid Hotel.', 'manager_approved', 9000, 'Car', 'orchid'],
  ['t2', 'riya', 'Ahmedabad', 'Mumbai', 3, 4, 'Design presentation for Mehta penthouse.', 'submitted', 14500, 'Flight', 'mehta'],
  ['t3', 'javed', 'Ahmedabad', 'Surat', -4, -1, 'Aurum Café installation.', 'completed', 6500, 'Train', 'aurum']
];
const APPRECIATIONS = [
  // key, user, nominated by, category, days ago, description, reward, status
  ['ap1', 'javed', 'mahesh', 'Going the Extra Mile', 30, 'Finished Patel bungalow installation two days early, working through the weekend.', 'gift_voucher', 'approved'],
  ['ap2', 'ishaan', 'ananya', 'Customer Delight', 12, 'Client called out the Shah Villa 3D walkthrough as the reason they chose us.', 'certificate', 'approved'],
  ['ap3', 'riya', 'kunal', 'Outstanding Performance', 3, 'Closed Aurum Café and brought in the Mehta penthouse in the same month.', 'none', 'pending']
];
const ASSETS = [
  // master key, department, description
  ['laptop', 'IT', 'Laptop'], ['phone', 'IT', 'Mobile phone'], ['laser', 'Tools', 'Laser distance meter'], ['toolkit', 'Tools', 'Installation toolkit']
];
const EMPLOYEE_ASSETS = [
  // key, user, master key, brand/model, serial, condition, issued (days ago), returned (days ago) or null
  ['ea1', 'ishaan', 'laptop', 'Dell Precision 3581 (RTX A1000)', 'DLP3581-77821', 'new', 300, null],
  ['ea2', 'sneha', 'laptop', 'Lenovo Legion 5', 'LGN5-55102', 'new', 220, null],
  ['ea3', 'harsh', 'laser', 'Bosch GLM 50-27 C', 'BGL-50271', 'new', 180, null],
  ['ea4', 'javed', 'toolkit', 'Bosch GSB 180 drill kit', 'BGSB-18011', 'old', 400, null],
  ['ea5', 'riya', 'phone', 'Samsung Galaxy A55', 'SMA55-90821', 'new', 150, null],
  ['ea6', 'pooja', 'laser', 'Leica DISTO D2', 'LCD2-11920', 'old', 500, 60]
];
const TEAM_TASKS = [
  // key, title, department, assignee, created by, priority, status, deadline offset, category
  ['g1', 'Update showroom price tags for 2027 rates', 'Sales', 'pooja', 'kunal', 'medium', 'in_progress', 3, 'Showroom'],
  ['g2', 'Prepare monthly material consumption report', 'Purchase', 'vivek', 'mahesh', 'high', 'pending', 5, 'Reports'],
  ['g3', 'Shoot completed Aurum Café for portfolio', 'Marketing', 'nidhi', 'kunal', 'medium', 'pending', 9, 'Content'],
  ['g4', 'Reconcile Zenith advance and running bill', 'Accounts', 'komal', 'kunal', 'high', 'under_review', 1, 'Billing'],
  ['g5', 'Onboard two new carpenters — documents and induction', 'HR', 'divya', 'mahesh', 'medium', 'completed', -3, 'Onboarding'],
  ['g6', 'Create laminate swatch board for showroom', 'Interior Design', 'sneha', 'ananya', 'low', 'pending', 12, 'Showroom']
];
const PO_REGISTER = [
  // key, project key, PO no, days ago, item, qty, unit rate, status, delivery offset
  ['zenith', 'zenith', 'ZIT/ADM/PO/2026/118', 40, 'Office fit-out furniture as per quotation', 1, 5254237, 'in_progress', 25],
  ['aurum', 'aurum', 'AURUM/PO/0092', 38, 'Café furniture package', 1, 1567797, 'partially_dispatched', 4],
  ['patel', 'patel', 'HP/INT/2026/01', 95, 'Modular kitchen and wardrobes', 1, 830508, 'completed', -30]
];

// Ids of every sample row, per table, in the order `down` removes them
// (children before parents).
function seededIds() {
  return {
    imd_room_items: IMD_DESIGNS.flatMap(([d, , , , , rooms]) => rooms.flatMap(([r, , , , , , items]) => items.map((it, i) => stableId(`imd.ri.${d}.${r}.${i}`)))),
    imd_rooms: IMD_DESIGNS.flatMap(([d, , , , , rooms]) => rooms.map(([r]) => stableId(`imd.room.${d}.${r}`))),
    imd_designs: IMD_DESIGNS.map(([d]) => stableId(`imd.design.${d}`)),
    imd_price_list_rates: IMD_ITEMS.map(([k]) => stableId(`imd.plr.${k}`)),
    imd_price_lists: [stableId('imd.pl.standard')],
    imd_item_options: IMD_OPTIONS.map(([i, m, r]) => stableId(`imd.opt.${i}.${m}.${r}`)),
    imd_catalog_items: IMD_ITEMS.map(([k]) => stableId(`imd.item.${k}`)),
    imd_materials: IMD_MATERIALS.map(([k]) => stableId(`imd.mat.${k}`)),
    imd_families: IMD_FAMILIES.map(([k]) => stableId(`imd.fam.${k}`)),
    imd_categories: IMD_CATEGORIES.map(([k]) => stableId(`imd.cat.${k}`)),
    support_ticket_comments: TICKETS.flatMap(([k]) => [stableId(`tc.${k}.1`), stableId(`tc.${k}.2`)]),
    support_tickets: TICKETS.map(([k]) => stableId(`tkt.${k}`)),
    tms_procurement: PROCUREMENT.map(([k]) => stableId(`proc.${k}`)),
    tms_bom_requests: BOM_REQUESTS.map(([k]) => stableId(`bom.${k}`)),
    tms_tasks: TMS_TASKS.map(([k]) => stableId(`task.${k}`)),
    tms_project_phases: TMS_PROJECTS.flatMap(([k]) => PHASES.map((p, i) => stableId(`phase.${k}.${i}`))),
    tms_project_departments: TMS_PROJECTS.flatMap(([k]) => NEW_DEPARTMENTS.map(([d]) => stableId(`tpd.${k}.${d}`))),
    tms_projects: TMS_PROJECTS.map(([k]) => stableId(`tms.${k}`)),
    installations: INSTALLATIONS.map(([p]) => stableId(`inst.${p}`)),
    quotation_follow_ups: QUOTATIONS.map(([p]) => stableId(`qf.${p}`)),
    quotation_products: QUOTATIONS.flatMap(([p]) => {
      const kind = PROJECTS.find((x) => x[0] === p)[5];
      return LINE_ITEMS[kind].map((li, i) => stableId(`qp.${p}.${i}`));
    }),
    quotations: QUOTATIONS.map(([p]) => stableId(`q.${p}`)),
    purchase_orders: PURCHASE_ORDERS.map(([p]) => stableId(`po.${p}`)),
    negotiations: NEGOTIATIONS.map(([p]) => stableId(`neg.${p}`)),
    customer_responses: RESPONSES.map(([p]) => stableId(`cr.${p}`)),
    demo_schedule: DEMOS.map(([k]) => stableId(`demo.${k}`)),
    site_visits: SITE_VISITS.map((v, i) => stableId(`sv.${i}.${v[0]}`)),
    project_notes: PROJECTS.map(([k]) => stableId(`pn.${k}`)),
    general_tasks: TEAM_TASKS.map(([k]) => stableId(`gt.${k}`)),
    marketing_requests: MARKETING_REQUESTS.map(([k]) => stableId(`mr.${k}`)),
    materials: ['catalogue', 'kitchens', 'office', 'pricelist'].map((k) => stableId(`mat.${k}`)),
    material_folders: ['catalogues', 'portfolio'].map((k) => stableId(`mf.${k}`)),
    po_register_entries: PO_REGISTER.map(([k]) => stableId(`por.${k}`)),
    manual_clients: CLIENTS.map(([k]) => stableId(`mc.${k}`)),
    partners: PARTNERS.map(([k]) => stableId(`ptr.${k}`)),
    sales_targets: TARGETS.flatMap(([u]) => [stableId(`t.${u}.annual`), stableId(`t.${u}.half`)]),
    leads: LEADS.map((l, i) => stableId(`lead.${i}`)),
    projects: PROJECTS.map(([k]) => stableId(`p.${k}`)),
    products: PRODUCTS.map(([sku]) => stableId(`prod.${sku}`)),
    product_categories: PRODUCT_CATEGORIES.map((c) => stableId(`pc.${c}`)),
    employee_appreciations: APPRECIATIONS.map(([k]) => stableId(`apr.${k}`)),
    employee_assets: EMPLOYEE_ASSETS.map(([k]) => stableId(`ea.${k}`)),
    asset_master: ASSETS.map(([k]) => stableId(`am.${k}`)),
    travel_schedule: TRAVEL.map(([k]) => stableId(`trv.${k}`)),
    reimbursements: REIMBURSEMENTS.map(([k]) => stableId(`rmb.${k}`)),
    office_operation_expenses: OFFICE_EXPENSES.map(([k]) => stableId(`ooe.${k}`)),
    leave_requests: LEAVES.map(([k]) => stableId(`lv.${k}`)),
    attendance_records: USERS.flatMap(([u]) => Array.from({ length: 14 }, (_, i) => stableId(`att.${u}.${i}`))),
    daily_report_templates: NEW_DEPARTMENTS.map(([k]) => stableId(`drt.${k}`)),
    users: USERS.map(([k]) => stableId(`u.${k}`)),
    departments: NEW_DEPARTMENTS.map(([k]) => stableId(`dept.${k}`))
  };
}

// ---------------------------------------------------------------------------
// Revert: delete ids from `table`, first dealing with every row (in this org)
// that points at them — NOT NULL references are deleted (recursively),
// nullable ones are set to NULL.

async function columnsOf(sequelize, transaction, table) {
  const [rows] = await sequelize.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`,
    { bind: [table], transaction }
  );
  return new Set(rows.map((r) => r.column_name));
}

async function referencesTo(sequelize, transaction, table) {
  const [rows] = await sequelize.query(
    `SELECT child.relname AS child, a.attname AS col, a.attnotnull AS required
       FROM pg_constraint con
       JOIN pg_class child ON child.oid = con.conrelid
       JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = con.conkey[1]
      WHERE con.contype = 'f' AND array_length(con.conkey, 1) = 1
        AND con.confrelid = to_regclass($1)`,
    { bind: [table], transaction }
  );
  return rows;
}

async function deleteWithReferences(sequelize, transaction, orgId, table, ids, depth = 0) {
  if (!ids.length) return;
  if (depth > 8) throw new Error(`Reference chain too deep while removing from ${table}`);
  for (const ref of await referencesTo(sequelize, transaction, table)) {
    const cols = await columnsOf(sequelize, transaction, ref.child);
    if (!cols.has('organization_id')) continue;
    const match = `"${ref.col}" = ANY($1::uuid[]) AND organization_id = $2`;
    if (!ref.required) {
      await sequelize.query(`UPDATE "${ref.child}" SET "${ref.col}" = NULL WHERE ${match}`, { bind: [ids, orgId], transaction });
    } else if (cols.has('id')) {
      const [childRows] = await sequelize.query(`SELECT id FROM "${ref.child}" WHERE ${match}`, { bind: [ids, orgId], transaction });
      const childIds = childRows.map((r) => r.id).filter((id) => !(ref.child === table && ids.includes(id)));
      await deleteWithReferences(sequelize, transaction, orgId, ref.child, childIds, depth + 1);
    } else {
      await sequelize.query(`DELETE FROM "${ref.child}" WHERE ${match}`, { bind: [ids, orgId], transaction });
    }
  }
  await sequelize.query(`DELETE FROM "${table}" WHERE id = ANY($1::uuid[]) AND organization_id = $2`, { bind: [ids, orgId], transaction });
}

// ---------------------------------------------------------------------------

module.exports = {
  async up(queryInterface) {
    const { sequelize } = queryInterface;
    await ensureOrg(sequelize);
    await sequelize.transaction(async (transaction) => {
      const orgId = await findOrg(sequelize, transaction);
      const put = (table, row, conflict) => insert(sequelize, transaction, table, { ...row, organization_id: orgId }, conflict);
      const one = async (sql, bind) => (await sequelize.query(sql, { bind, transaction }))[0];

      const uid = (key) => (key ? stableId(`u.${key}`) : null);
      const pid = (key) => stableId(`p.${key}`);
      const now = new Date().toISOString();
      const today = new Date();

      // --- Departments ------------------------------------------------------
      for (const [i, [key, name, description, manager]] of NEW_DEPARTMENTS.entries()) {
        await put('departments', {
          id: stableId(`dept.${key}`), name, description, order: 20 + i, status: 'active',
          managerIds: [uid(manager)], createdAt: now, updatedAt: now
        });
      }
      const deptRows = await one('SELECT id, name FROM departments WHERE organization_id = $1 AND "deletedAt" IS NULL', [orgId]);
      const deptId = Object.fromEntries(deptRows.map((d) => [d.name, d.id]));
      const deptOf = (key) => deptId[NEW_DEPARTMENTS.find((d) => d[0] === key)[1]];
      for (const [key] of NEW_DEPARTMENTS) {
        await put('daily_report_templates', { id: stableId(`drt.${key}`), department_id: deptOf(key) });
      }

      // --- Users ------------------------------------------------------------
      const roleRows = await one('SELECT id, key FROM roles WHERE organization_id = $1 AND "deletedAt" IS NULL', [orgId]);
      const roleId = Object.fromEntries(roleRows.map((r) => [r.key, r.id]));
      const [{ name: orgName }] = await one('SELECT name FROM organizations WHERE id = $1', [orgId]);
      const password = process.env.ARCEDIOR_DEMO_PASSWORD || `${orgName.toLowerCase().replace(/\s+/g, '')}@123`;
      const passwordHash = await hashPassword(password);
      for (const [i, [key, name, role, dept, designation, manager]] of USERS.entries()) {
        if (!roleId[role]) throw new Error(`Role '${role}' missing in ${ORG_SLUG}`);
        const birthday = key === 'riya' ? `1995-${day(3).slice(5)}` : key === 'ramesh' ? `1988-${day(8).slice(5)}` : null;
        const joined = key === 'mahesh' ? `${today.getFullYear() - 5}-${day(4).slice(5)}` : day(-300 - i * 75);
        await put('users', {
          id: uid(key), username: usernameOf(key), passwordHash, name,
          phone: `98790${String(52100 + i * 41).padStart(5, '0')}`, email: emailOf(key),
          roleId: roleId[role], employeeId: `ARC-${String(101 + i)}`, department: dept, departmentId: deptId[dept] || null,
          designation, status: 'active', location: ['Production', 'Installation'].includes(dept) ? 'Changodar Factory' : 'Thaltej, Ahmedabad',
          mustChangePassword: false, birthday, dateOfJoining: joined, reportingManagerId: uid(manager),
          createdAt: now, updatedAt: now
        }, `ON CONFLICT (id) DO UPDATE SET "deletedAt" = NULL, status = 'active'`);
      }
      if (deptId.Sales) {
        await sequelize.query(
          `UPDATE departments SET "managerIds" = "managerIds" || to_jsonb($1::text) WHERE id = $2 AND NOT ("managerIds" @> to_jsonb($1::text))`,
          { bind: [uid('kunal'), deptId.Sales], transaction }
        );
      }

      // --- Products -----------------------------------------------------------
      for (const [i, name] of PRODUCT_CATEGORIES.entries()) {
        await put('product_categories', { id: stableId(`pc.${name}`), name, description: `${name} range`, order: i + 1, status: 'active', createdAt: now, updatedAt: now });
      }
      const pcRows = await one('SELECT id, name FROM product_categories WHERE organization_id = $1 AND "deletedAt" IS NULL', [orgId]);
      const pcId = Object.fromEntries(pcRows.map((c) => [c.name, c.id]));
      const productId = {};
      for (const [sku, name, category, brand, unit, base, selling] of PRODUCTS) {
        productId[sku] = stableId(`prod.${sku}`);
        await put('products', {
          id: productId[sku], categoryId: pcId[category] || null, name, sku, category, brand,
          description: `${name} — made to measure at our Changodar factory.`, unit, defaultQty: 1,
          basePrice: base, sellingPrice: selling, taxPercent: 18, hsnSac: category === 'Hardware & Fittings' ? '8302' : '9403',
          status: 'active', type: unit === 'Nos' || unit === 'Pair' ? 'standard' : 'custom', createdBy: uid('kunal'), createdAt: now, updatedAt: now
        });
      }

      // --- Partners & clients ---------------------------------------------------
      for (const [key, code, company, contact, city, state, notes] of PARTNERS) {
        await put('partners', {
          id: stableId(`ptr.${key}`), partner_code: code, company_name: company, contact_person: contact,
          email: `${slug(contact)}@partner.example`, phone: `98250${String(70000 + code.length * 1111).slice(0, 5)}`,
          address: `${city}, ${state}`, city, state, country: 'India', status: 'active',
          departments: [], product_categories: [], territory: [city], relationship_manager_id: uid('kunal'),
          notes, created_by: uid('kunal'), onboarded_at: at(-120)
        });
      }
      for (const [key, clientName, company, phone, email, address, notes] of CLIENTS) {
        await put('manual_clients', { id: stableId(`mc.${key}`), client_name: clientName, company, phone, email, address, notes, created_by: uid('kunal') });
      }

      // --- Projects -------------------------------------------------------------
      const projectByKey = {};
      for (const [key, name, contact, city, state, kind, price, stage, status, owner, designer, priority, closing, ago, source] of PROJECTS) {
        const closed = status === 'won' || status === 'lost';
        projectByKey[key] = { name, contact, city, state, kind, price, status, owner, designer };
        await put('projects', {
          id: pid(key), project_name: name, client_name: contact,
          company: name.split(' — ')[0], contact_person: contact,
          phone: `9${String(825000000 + ago * 7919).slice(0, 9)}`, email: `${slug(contact)}@example.com`,
          address: `${city}, ${state}`, city, state, sales_person: usernameOf(owner), source, status, stage, priority,
          opportunity_type: 'project', departments: ['other'], department_amounts: {}, approx_price: price,
          closing_probability_percent: closing,
          expected_closing_date: closed ? null : day(Math.max(7, Math.round((100 - closing) / 2))),
          next_follow_up_date: closed ? null : day((ago % 5) + 1),
          project_brief: `${kind === 'residential' ? 'Turnkey home interiors' : kind === 'hospitality' ? 'Hotel FF&E package' : kind === 'cafe' ? 'Hospitality / retail furniture' : 'Commercial furniture fit-out'} for ${contact}.`,
          remarks: '', attachments: [], skipped_stages: [],
          created_by: uid(owner), assigned_technical_person_id: uid(designer),
          lead_confirmation_status: key === 'joshi' ? 'pending_confirmation' : null,
          lost_reason: LOST_REASON[key] || null, closed_at: closed ? at(-Math.round(ago / 6)) : null,
          stage_entered_at: at(-Math.round(ago / 3)), mentor_approval_status: 'approved',
          created_at: at(-ago, 10), updated_at: at(-Math.round(ago / 3))
        });
        await put('project_notes', {
          id: stableId(`pn.${key}`), project_id: pid(key), at: at(-Math.round(ago / 2), 16), by: usernameOf(owner),
          text: closed && status === 'lost' ? `Lost: ${LOST_REASON[key]}.` : 'Client prefers warm wood tones; share 3D views before the next meeting.',
          created_at: at(-Math.round(ago / 2), 16), updated_at: at(-Math.round(ago / 2), 16)
        });
      }

      // --- Leads ----------------------------------------------------------------
      for (const [i, [name, company, city, interest, priority, owner, ago, outcome, leadSource, source, projectKey, budget]] of LEADS.entries()) {
        const meta = source === 'meta_lead_ads';
        await put('leads', {
          id: stableId(`lead.${i}`), name, company, city,
          mobile: `97${String(14000000 + i * 104729).slice(0, 8)}`, email: `${slug(name)}@example.com`,
          designation: company ? ['Owner', 'Director', 'Partner', 'Admin Head'][i % 4] : 'Home owner',
          interests: [], sub_interests: [interest], priority, follow_up_actions: outcome ? [] : ['Call today'],
          budget, notes: `Interested in ${interest.toLowerCase()}.`, source, lead_source: leadSource, reference: '',
          meta_lead_id: meta ? `arcedior-demo-${i}` : null, meta_form_name: meta ? 'Arcedior — Free Design Consultation' : null,
          meta_platform: meta ? (i % 2 ? 'ig' : 'fb') : null,
          project_id: projectKey ? pid(projectKey) : null,
          created_by: uid(meta ? 'kunal' : owner || 'kunal'), assigned_to_id: uid(owner),
          assigned_by_id: owner ? uid('kunal') : null, assigned_at: owner ? at(-ago, 12) : null,
          call_outcome: outcome, called_at: outcome ? at(-ago + 1, 15) : null, called_by_id: outcome ? uid(owner) : null,
          callback_at: outcome === 'callback' ? day(i % 3 === 0 ? -1 : 2) : null,
          call_remark: outcome === 'callback' ? 'Asked to call back after discussing with family.' : outcome ? 'Requirement discussed.' : null,
          created_at: at(-ago, 9 + (i % 8)), updated_at: at(-ago, 9 + (i % 8))
        });
      }

      // --- Quotations -------------------------------------------------------------
      for (const [n, [projectKey, status, ago, validity]] of QUOTATIONS.entries()) {
        const p = projectByKey[projectKey];
        const target = Math.round(p.price / 1.18);
        const items = LINE_ITEMS[p.kind].map(([label, unit, share, qty], i) => {
          const rate = Math.round((target * share) / qty);
          return { description: label, unit, qty, rate, amount: rate * qty, sort: i };
        });
        const subtotal = items.reduce((s, it) => s + it.amount, 0);
        const gst = Math.round(subtotal * 0.18);
        const quotationId = stableId(`q.${projectKey}`);
        const created = new Date(Date.now() - ago * DAY);
        await put('quotations', {
          id: quotationId, quotation_number: `ARC/${created.getFullYear()}/${String(n + 1).padStart(3, '0')}`,
          project_id: pid(projectKey), created_by: uid(p.owner), prepared_by: nameOf(p.owner),
          prepared_by_user_id: uid(p.owner), prepared_by_email: emailOf(p.owner), status,
          client_name: p.contact, client_company: p.name.split(' — ')[0], client_address: `${p.city}, ${p.state}`,
          client_email: '', client_phone: '', project_vertical: { residential: 'Residential', office: 'Commercial', hospitality: 'Hospitality', cafe: 'Retail & F&B' }[p.kind],
          domain_summary: 'Furniture & Interiors', products_summary: items.map((it) => it.description).join(', '),
          products_json: [{ label: 'Furniture & Interiors', lineItems: items.map(({ sort, ...it }) => it) }],
          subtotal, markup_percent: 0, discount_total: 0, gst_amount: gst, total: subtotal + gst,
          validity_days: validity, revision_number: 0, freight_included: true, installation_included: true,
          delivery_period: '45–60 days from design sign-off and advance', warranty_terms: '5 years on carcass, 1 year on hardware and finishes',
          terms_json: { custom: [
            { text: '1. 50% advance with order, 40% before dispatch, 10% on handover.', included: true },
            { text: '2. GST @18% extra as applicable.', included: true },
            { text: '3. Civil, electrical and plumbing work by client unless quoted.', included: true }
          ], excluded: [] },
          status_changed_at: at(-Math.max(1, ago - 5)), last_follow_up_at: status === 'sent' ? at(-Math.min(ago, 6)) : null,
          created_at: created.toISOString(), updated_at: at(-Math.max(1, ago - 5))
        });
        for (const it of items) {
          await put('quotation_products', {
            id: stableId(`qp.${projectKey}.${it.sort}`), quotation_id: quotationId, domain_key: 'other', label: 'Furniture & Interiors',
            description: it.description, qty: it.qty, rate: it.rate, amount: it.amount, unit: it.unit, sort_order: it.sort,
            created_at: created.toISOString(), updated_at: created.toISOString()
          });
        }
        if (status === 'sent') {
          await put('quotation_follow_ups', {
            id: stableId(`qf.${projectKey}`), quotation_id: quotationId, created_by: uid(p.owner),
            note: 'Called client — reviewing with family/architect, will revert this week.', created_at: at(-Math.min(ago, 6), 17)
          });
        }
      }

      // --- Site visits ------------------------------------------------------------
      for (const [i, [projectKey, offset, status, by, purpose, reminder]] of SITE_VISITS.entries()) {
        const p = projectByKey[projectKey];
        await put('site_visits', {
          id: stableId(`sv.${i}.${projectKey}`), project_id: pid(projectKey), created_by: uid(by),
          company_name: p.name.split(' — ')[0], contact_person: p.contact, location: `${p.city}, ${p.state}`,
          visit_date: day(offset), team_sales: [nameOf(by)], team_technical: p.designer ? [nameOf(p.designer)] : [],
          purpose, category: 'other', products_interested: ['Furniture & Interiors'],
          visit_details: offset < 0 ? 'Measurements taken; client shared floor plan and reference images.' : '',
          action_plan: offset < 0 ? 'Prepare layout and 3D views, then quotation.' : '',
          reminder_date: reminder === null ? null : day(reminder), image_urls: [],
          stage: p.price > 3000000 ? 'hot' : 'warm', status,
          created_at: at(Math.min(offset, 0) - 2, 10), updated_at: at(Math.min(offset, 0), 18)
        });
      }

      // --- Showroom visits / mock-up reviews (Demo Schedule) -----------------------
      for (const [projectKey, status, offset, mode, outcome, rating] of DEMOS) {
        const p = projectByKey[projectKey];
        const designer = p.designer || 'ananya';
        const approved = !['pending_technical', 'draft'].includes(status);
        const decision = (by) => ({ remarks: '', decision: 'approved', decided_at: at(Math.min(offset, 0) - 3), decided_by: usernameOf(by) });
        await put('demo_schedule', {
          id: stableId(`demo.${projectKey}`), project_id: pid(projectKey),
          quotation_id: QUOTATIONS.some(([q]) => q === projectKey) ? stableId(`q.${projectKey}`) : null,
          created_by: uid(p.owner), client_name: p.contact, company: p.name.split(' — ')[0],
          location: 'Arcedior Experience Centre, Thaltej', product_domains: ['other'], products_demonstrated: [],
          priority: p.price > 3000000 ? 'high' : 'medium', assigned_technical_person: nameOf(designer),
          assigned_technical_person_id: uid(designer), technical_members: [nameOf(designer)], assigned_rep: nameOf(p.owner),
          scheduled_at: at(offset, 11), mode, status,
          technical_approval: approved ? { ...decision(designer), availability: 'available', expected_arrival_time: '10:30' } : null,
          manager_approval: approved && status !== 'pending_manager' ? { ...decision('ananya'), reassigned_engineer: nameOf(designer) } : null,
          demo_objective: 'Showroom walk-through of finishes, hardware and a full-size mock-up module.',
          notes: '', outcome, customer_rating: rating,
          key_queries: outcome ? 'Finish durability in kitchens; lead time; warranty on hardware.' : null,
          suggested_next_action: outcome === 'need_followup' ? 'Share revised laminate options' : outcome ? 'Move to negotiation' : null,
          next_follow_up_date: outcome ? day(offset + 7) : null, attachments: [],
          created_at: at(Math.min(offset, 0) - 5, 10), updated_at: at(Math.min(offset, 0), 17)
        });
      }

      // --- Customer responses, negotiations, POs -----------------------------------
      for (const [projectKey, type, feedback, decisionIn] of RESPONSES) {
        await put('customer_responses', {
          id: stableId(`cr.${projectKey}`), project_id: pid(projectKey),
          demo_id: DEMOS.some(([d]) => d === projectKey) ? stableId(`demo.${projectKey}`) : null,
          created_by: uid(projectByKey[projectKey].owner), response_type: type, feedback,
          expected_decision_date: day(decisionIn), remarks: '', created_at: at(-5), updated_at: at(-5)
        });
      }
      for (const [projectKey, discount, revised, offer, closureIn] of NEGOTIATIONS) {
        const p = projectByKey[projectKey];
        await put('negotiations', {
          id: stableId(`neg.${projectKey}`), project_id: pid(projectKey), created_by: uid(p.owner),
          discussion_date: day(-3), person: p.contact, discussion: 'Commercial discussion on finishes, payment schedule and timeline.',
          offer_given: offer, discount, revised_price: revised, expected_closure: day(closureIn), remarks: '',
          created_at: at(-3), updated_at: at(-3)
        });
      }
      for (const [projectKey, poNumber, ago, advance] of PURCHASE_ORDERS) {
        const p = projectByKey[projectKey];
        await put('purchase_orders', {
          id: stableId(`po.${projectKey}`), project_id: pid(projectKey), created_by: uid(p.owner),
          po_number: poNumber, po_date: day(-ago), amount: p.price, advance_received: Math.round(p.price * advance),
          payment_terms: `${Math.round(advance * 100)}% advance, balance against dispatch and handover`, remarks: '',
          created_at: at(-ago), updated_at: at(-ago)
        });
      }
      for (const [key, projectKey, poNumber, ago, item, qty, rate, status, deliveryIn] of PO_REGISTER) {
        const p = projectByKey[projectKey];
        await put('po_register_entries', {
          id: stableId(`por.${key}`), po_date: day(-ago), po_number: poNumber, customer_name: p.name.split(' — ')[0],
          item_description: item, po_qty: qty, unit: 'Lot', unit_rate: rate, tax_percent: 18,
          delivery_date: day(deliveryIn), order_status: status,
          dispatch_date: status === 'completed' || status === 'partially_dispatched' ? day(Math.min(deliveryIn, -1)) : null,
          bill_to_address: `${p.city}, ${p.state}`, bill_to_state: p.state, ship_to_address: `${p.city}, ${p.state}`, ship_to_state: p.state,
          payment_terms: '50% advance, 40% before dispatch, 10% on handover', created_by: uid('vivek'), created_by_name: nameOf('vivek')
        });
      }

      // --- Sales targets (current financial year, Apr–Mar) -------------------------
      const fyStart = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
      const fy = `${fyStart}-${String(fyStart + 1).slice(2)}`;
      const secondHalf = today.getMonth() >= 9 || today.getMonth() <= 2;
      for (const [key, amount] of TARGETS) {
        await put('sales_targets', {
          id: stableId(`t.${key}.annual`), employee_id: uid(key), period_type: 'annual',
          period_start: `${fyStart}-04-01`, period_end: `${fyStart + 1}-03-31`, display_period: `FY ${fy}`,
          fiscal_year: fy, target_amount: amount, created_by: uid('kunal'), created_at: now, updated_at: now
        });
        await put('sales_targets', {
          id: stableId(`t.${key}.half`), employee_id: uid(key), period_type: 'half_yearly',
          period_start: secondHalf ? `${fyStart}-10-01` : `${fyStart}-04-01`,
          period_end: secondHalf ? `${fyStart + 1}-03-31` : `${fyStart}-09-30`,
          display_period: `${secondHalf ? 'H2' : 'H1'} FY${fy}`, fiscal_year: fy, target_amount: Math.round(amount / 2),
          created_by: uid('kunal'), created_at: now, updated_at: now
        });
      }

      // --- Interior design: catalogue, materials, price list, designs --------------
      for (const [i, [key, name, icon]] of IMD_CATEGORIES.entries()) {
        await put('imd_categories', { id: stableId(`imd.cat.${key}`), name, icon, sort_order: i });
      }
      for (const [i, [key, cat, name]] of IMD_FAMILIES.entries()) {
        await put('imd_families', { id: stableId(`imd.fam.${key}`), category_id: stableId(`imd.cat.${cat}`), name, sort_order: i, created_by: uid('ananya') });
      }
      for (const [key, code, name, kind, thickness, rate, unit, brand, color] of IMD_MATERIALS) {
        await put('imd_materials', {
          id: stableId(`imd.mat.${key}`), code, name, kind, thickness_mm: thickness, rate, rate_unit: unit,
          sheet_length_mm: kind === 'board' ? 2440 : null, sheet_width_mm: kind === 'board' ? 1220 : null,
          gst_percent: 18, brand, color, has_grain: ['lamwalnut', 'veneer'].includes(key), created_by: uid('ananya')
        });
      }
      for (const [key, family, code, name, type, unit, rate, w, h, d, brand] of IMD_ITEMS) {
        const fam = IMD_FAMILIES.find((f) => f[0] === family);
        await put('imd_catalog_items', {
          id: stableId(`imd.item.${key}`), code, name, item_type: type,
          category: fam ? IMD_CATEGORIES.find((c) => c[0] === fam[1])[1] : type === 'service' ? 'Services' : 'Accessories',
          family_id: fam ? stableId(`imd.fam.${family}`) : null, pricing_method: 'fixed', unit, rate, gst_percent: 18, brand,
          width_mm: w, height_mm: h, depth_mm: d, labour_basis: 'none', labour_rate: 0,
          description: `${name}. Standard Arcedior construction; sizes can be customised.`, created_by: uid('ananya')
        });
      }
      for (const [item, material, role, extra, isDefault] of IMD_OPTIONS) {
        await put('imd_item_options', {
          id: stableId(`imd.opt.${item}.${material}.${role}`), catalog_item_id: stableId(`imd.item.${item}`),
          material_id: stableId(`imd.mat.${material}`), role, extra_rate: extra, is_default: isDefault
        });
      }
      const priceListId = stableId('imd.pl.standard');
      await put('imd_price_lists', {
        id: priceListId, name: 'Standard — Gujarat 2027', region: 'Gujarat', channel: 'Retail', is_default: true,
        valid_from: `${today.getFullYear()}-01-01`, created_by: uid('ananya')
      });
      for (const [key, , , , , , rate] of IMD_ITEMS) {
        await put('imd_price_list_rates', { id: stableId(`imd.plr.${key}`), price_list_id: priceListId, target_kind: 'item', target_id: stableId(`imd.item.${key}`), rate });
      }
      for (const [key, projectKey, name, status, designer, rooms] of IMD_DESIGNS) {
        const designId = stableId(`imd.design.${key}`);
        await put('imd_designs', {
          id: designId, project_id: pid(projectKey), name, status, price_list_id: priceListId, current_version: 0,
          settings: { wastagePercent: 10, marginPercent: 20, discountPercent: 0, installationPercent: 5, installationGstPercent: 18 },
          notes: 'Concept prepared from site measurements.', assigned_to: uid(designer), created_by: uid(designer)
        });
        for (const [r, [roomKey, roomName, type, l, w, h, items]] of rooms.entries()) {
          await put('imd_rooms', { id: stableId(`imd.room.${key}.${roomKey}`), design_id: designId, name: roomName, room_type: type, length_mm: l, width_mm: w, height_mm: h, sort_order: r });
          for (const [i, [itemKey, qty]] of items.entries()) {
            const it = IMD_ITEMS.find((x) => x[0] === itemKey);
            await put('imd_room_items', {
              id: stableId(`imd.ri.${key}.${roomKey}.${i}`), design_id: designId, room_id: stableId(`imd.room.${key}.${roomKey}`),
              catalog_item_id: stableId(`imd.item.${itemKey}`), name: it[3], width_mm: it[7], height_mm: it[8], depth_mm: it[9],
              qty, materials: {}, options: {}, discount_percent: 0, sort_order: i
            });
          }
        }
      }

      // --- Production (TMS) ----------------------------------------------------------
      for (const [key, code, status, progress, startAgo, deadlineIn, budget] of TMS_PROJECTS) {
        const p = projectByKey[key];
        const tmsId = stableId(`tms.${key}`);
        await put('tms_projects', {
          id: tmsId, project_code: code, name: p.name, client_name: p.contact, client_contact: `${p.contact}, ${p.city}`,
          description: `Production and installation for ${p.name}.`, department_id: deptOf('production'),
          project_manager_id: uid('mahesh'), team_member_ids: [uid('ramesh'), uid('javed'), uid(p.designer)],
          start_date: day(-startAgo), estimated_close_date: day(deadlineIn), deadline: day(deadlineIn),
          actual_close_date: status === 'completed' ? day(deadlineIn) : null, budget, status,
          priority: p.price > 3000000 ? 'high' : 'medium', progress_percent: progress, remarks: '', attachments: [],
          project_type: 'combined', sales_project_id: pid(key), sales_person_name: nameOf(p.owner),
          sales_person_username: usernameOf(p.owner), project_category: 'Client', created_by: uid('mahesh'),
          created_at: at(-startAgo), updated_at: at(-1)
        });
        await sequelize.query('UPDATE projects SET tms_project_id = $1 WHERE id = $2 AND tms_project_id IS NULL', { bind: [tmsId, pid(key)], transaction });
        for (const [d] of NEW_DEPARTMENTS) {
          await put('tms_project_departments', { id: stableId(`tpd.${key}.${d}`), tms_project_id: tmsId, department_id: deptOf(d) });
        }
        const done = Math.floor((progress / 100) * PHASES.length);
        for (const [i, phase] of PHASES.entries()) {
          const pStatus = i < done ? 'completed' : i === done && status !== 'completed' ? 'in_progress' : 'pending';
          await put('tms_project_phases', {
            id: stableId(`phase.${key}.${i}`), tms_project_id: tmsId, name: phase, sequence: i + 1, status: pStatus,
            expected_end_date: day(-startAgo + Math.round(((startAgo + deadlineIn) * (i + 1)) / PHASES.length)),
            completed_at: pStatus === 'completed' ? day(-startAgo + Math.round(((startAgo + deadlineIn) * (i + 1)) / PHASES.length)) : null,
            created_by: uid('mahesh')
          });
        }
      }
      for (const [key, project, name, assignee, dept, status, progress, startAgo, dueIn] of TMS_TASKS) {
        await put('tms_tasks', {
          id: stableId(`task.${key}`), project_id: stableId(`tms.${project}`), name, assignee_id: uid(assignee),
          department_id: deptOf(dept), description: name, priority: status === 'blocked' ? 'high' : 'medium', status,
          start_date: day(-startAgo), due_date: day(dueIn), completion_date: status === 'completed' ? day(dueIn) : null,
          remarks: status === 'blocked' ? 'Waiting for veneer sheets from vendor.' : '', attachments: [],
          progress_percent: progress, created_by: uid('mahesh'), created_at: at(-startAgo), updated_at: at(-1)
        });
      }
      for (const [key, project, code, item, qty, cost, status, by, ago] of BOM_REQUESTS) {
        const later = ['approved', 'payment_done', 'received'].includes(status);
        await put('tms_bom_requests', {
          id: stableId(`bom.${key}`), bom_request_code: code, project_id: stableId(`tms.${project}`), requested_by_id: uid(by),
          department_id: deptOf('production'), request_date: day(-ago), required_date: day(-ago + 10),
          item_name: item, item_description: item, quantity: qty, specification: 'As per approved shop drawings.',
          estimated_cost: cost, remarks: '', attachments: [], status,
          reviewed_by_id: later ? uid('mahesh') : null, reviewed_at: later ? at(-ago + 1) : null,
          finance_reviewed_by_id: ['payment_done', 'received'].includes(status) ? uid('komal') : null,
          finance_reviewed_at: ['payment_done', 'received'].includes(status) ? at(-ago + 2) : null,
          payment_marked_by_id: ['payment_done', 'received'].includes(status) ? uid('komal') : null,
          payment_marked_at: ['payment_done', 'received'].includes(status) ? at(-ago + 3) : null,
          received_by_id: status === 'received' ? uid('vivek') : null, received_at: status === 'received' ? at(-ago + 8) : null,
          created_by: uid(by), created_at: at(-ago), updated_at: at(-Math.max(ago - 8, 1))
        });
      }
      for (const [key, bom, code, vendor, quoted, final, purchase, delivery, expectedIn, actualIn] of PROCUREMENT) {
        const b = BOM_REQUESTS.find((x) => x[0] === bom);
        await put('tms_procurement', {
          id: stableId(`proc.${key}`), procurement_code: code, project_id: stableId(`tms.${b[1]}`), bom_request_id: stableId(`bom.${bom}`),
          item_name: b[3], quantity: b[4], vendor, estimated_cost: b[5], quoted_cost: quoted, final_cost: final,
          request_date: day(-b[8] + 1), required_date: day(-b[8] + 10), expected_delivery_date: day(expectedIn),
          actual_delivery_date: actualIn === null ? null : day(actualIn), purchase_status: purchase, delivery_status: delivery,
          remarks: '', documents: [], payment_status: final ? 'paid' : 'unpaid', paid_amount: final,
          payment_date: final ? day(-b[8] + 3) : null, payment_method: final ? 'NEFT' : null,
          created_by: uid('vivek'), created_at: at(-b[8] + 1), updated_at: at(-1)
        });
      }
      for (const [projectKey, offset, engineer, status] of INSTALLATIONS) {
        await put('installations', {
          id: stableId(`inst.${projectKey}`), project_id: pid(projectKey), created_by: uid('mahesh'),
          installation_date: day(offset), assigned_engineer: nameOf(engineer), status,
          completion_report: status === 'completed' ? 'All units installed, aligned and cleaned. Client walked through care instructions.' : null,
          client_signature: status === 'completed' ? projectByKey[projectKey].contact : null,
          remarks: '', created_at: at(Math.min(offset, 0) - 7), updated_at: at(Math.min(offset, 0))
        });
      }

      // --- After-sales support -------------------------------------------------------
      for (const [n, [key, title, projectKey, category, issueType, product, priority, status, ago, description]] of TICKETS.entries()) {
        const p = projectByKey[projectKey];
        const assigned = status !== 'new';
        const ticketId = stableId(`tkt.${key}`);
        await put('support_tickets', {
          id: ticketId, ticket_number: `TKT-${new Date(Date.now() - ago * DAY).getFullYear()}-${String(n + 1).padStart(4, '0')}`,
          created_by_user_id: uid(p.owner), project_id: pid(projectKey), title, category, issue_type: issueType, product,
          customer_name: p.contact, location: `${p.city}, ${p.state}`, description, priority, status,
          department_id: deptOf('installation'), assigned_to_id: assigned ? uid('javed') : null,
          assigned_by_id: assigned ? uid('mahesh') : null, assigned_at: assigned ? at(-ago + 1) : null,
          first_response_at: assigned ? at(-ago + 1, 14) : null, occurred_on: day(-ago),
          resolved_at: status === 'resolved' ? at(-ago + 4) : null,
          resolution_summary: status === 'resolved' ? 'Channel cleaned and lubricated; soft-close damper replaced.' : null,
          contact_person: p.contact, contact_method: 'phone', attachments: [],
          created_at: at(-ago, 10), updated_at: at(-Math.max(ago - 2, 0), 16)
        });
        await put('support_ticket_comments', { id: stableId(`tc.${key}.1`), ticket_id: ticketId, author_user_id: uid(p.owner), body: 'Client called in; photos received on WhatsApp.', is_internal: true, created_at: at(-ago, 11) });
        if (assigned) {
          await put('support_ticket_comments', { id: stableId(`tc.${key}.2`), ticket_id: ticketId, author_user_id: uid('javed'), body: 'Visit scheduled; carrying spare track and hardware.', is_internal: true, created_at: at(-ago + 1, 15) });
        }
      }

      // --- Marketing ------------------------------------------------------------------
      for (const [key, by, title, type, status, priority, neededIn, ago] of MARKETING_REQUESTS) {
        await put('marketing_requests', {
          id: stableId(`mr.${key}`), created_by: uid(by), title, request_type: type, request_types: [type],
          product_categories: [], description: `${title}. Use photos from completed projects and the new brand palette.`,
          priority, needed_by_date: day(neededIn), status,
          assigned_to_id: status === 'submitted' ? null : uid('nidhi'),
          assignment_status: status === 'submitted' ? 'pending' : 'accepted',
          timeline: status === 'submitted' ? null : { expectedDeliveryDate: day(neededIn - 1), setBy: usernameOf('nidhi'), setAt: at(-ago + 1), remarks: '' },
          completion_notes: status === 'completed' ? 'Print-ready files sent to vendor.' : null,
          attachments: [], delivered_files: [], created_at: at(-ago, 11), updated_at: at(-Math.max(0, ago - 2), 16)
        });
      }
      await put('material_folders', { id: stableId('mf.catalogues'), name: 'Catalogues & Price Lists', description: 'Latest catalogues to share with clients.', created_by: uid('nidhi'), partner_visible: true });
      await put('material_folders', { id: stableId('mf.portfolio'), name: 'Project Portfolio', description: 'Photos of completed projects.', created_by: uid('nidhi') });
      for (const [key, folder, title, category, partner] of [
        ['catalogue', 'catalogues', 'Arcedior Modular Kitchen Catalogue 2027', 'brochure', true],
        ['pricelist', 'catalogues', 'Dealer Price List — Jan 2027', 'other', true],
        ['kitchens', 'portfolio', 'Completed kitchens — photo album', 'other', false],
        ['office', 'portfolio', 'Zenith Infotech office — progress photos', 'other', false]
      ]) {
        await put('materials', {
          id: stableId(`mat.${key}`), title, category, web_view_link: `https://example.com/arcedior/${key}`,
          description: title, product: 'Furniture & Interiors', created_by: uid('nidhi'), folder_id: stableId(`mf.${folder}`),
          partner_visible: partner, source: 'link'
        });
      }

      // --- Team tasks -----------------------------------------------------------------
      for (const [key, title, dept, assignee, by, priority, status, deadlineIn, category] of TEAM_TASKS) {
        if (!deptId[dept]) continue;
        await put('general_tasks', {
          id: stableId(`gt.${key}`), source_module: 'team', title, description: title, department_id: deptId[dept],
          assignee_id: uid(assignee), created_by: uid(by), reviewer_id: uid(by), priority, status, category,
          start_date: day(Math.min(deadlineIn, 0) - 4), deadline: day(deadlineIn), attachments: [], labels: [],
          created_at: at(Math.min(deadlineIn, 0) - 4), updated_at: at(-1)
        });
      }

      // --- HR: leave, attendance, expenses, travel, appreciation, assets ----------------
      for (const [key, user, type, startIn, days, status, reason] of LEAVES) {
        await put('leave_requests', {
          id: stableId(`lv.${key}`), user_id: uid(user), leave_type: type, start_date: day(startIn), end_date: day(startIn + days - 1),
          days, reason, status, approved_by: status === 'pending' ? null : uid('divya'),
          approved_at: status === 'pending' ? null : at(startIn - 2), created_at: at(startIn - 4), updated_at: at(startIn - 2)
        });
      }
      for (const [u, [key]] of USERS.entries()) {
        for (let i = 0; i < 14; i++) {
          const date = new Date(Date.now() - (i + 1) * DAY);
          if (date.getDay() === 0) continue; // Sunday off
          const roll = (u * 7 + i * 3) % 23;
          const status = roll === 0 ? 'on_leave' : roll === 5 ? 'half_day' : roll === 11 && !['ramesh', 'javed', 'mahesh'].includes(key) ? 'wfh' : 'present';
          await put('attendance_records', { id: stableId(`att.${key}.${i}`), user_id: uid(key), date: date.toISOString().slice(0, 10), status, marked_by: uid('divya') });
        }
      }
      for (const [key, user, ago, from, to, km, amount, description, approval] of REIMBURSEMENTS) {
        await put('reimbursements', {
          id: stableId(`rmb.${key}`), created_by: uid(user), date: day(-ago), description, employee_ids: [uid(user)],
          from_location: from, to_location: to, kilometers: km, amount, mode_of_payment: km > 100 ? 'Train/Bus' : 'Own vehicle',
          attachment_urls: [], approval_status: approval, approved_by: approval === 'approved' ? uid('kunal') : null,
          approved_at: approval === 'approved' ? at(-ago + 2) : null, created_at: at(-ago, 19), updated_at: at(-ago + 2)
        });
      }
      for (const [key, ago, usecase, item, qty, amount, description, payment] of OFFICE_EXPENSES) {
        await put('office_operation_expenses', {
          id: stableId(`ooe.${key}`), created_by: uid('divya'), date: day(-ago), usecase, item_name: item, item_qty: qty, amount,
          description, item_sub_names: [], payment_status: payment, paid_at: payment === 'paid' ? at(-ago + 2) : null,
          paid_by: payment === 'paid' ? uid('komal') : null, payment_method: payment === 'paid' ? 'UPI' : null,
          office_location: 'Thaltej Office', created_at: at(-ago, 13), updated_at: at(-ago + 2)
        });
      }
      for (const [n, [key, user, origin, destination, startIn, endIn, purpose, status, cost, mode, projectKey]] of TRAVEL.entries()) {
        await put('travel_schedule', {
          id: stableId(`trv.${key}`), request_code: `TRV-${String(n + 1).padStart(4, '0')}`, created_by: uid(user),
          origin, destination, start_date: day(startIn), end_date: day(endIn), purpose, linked_client: projectByKey[projectKey].contact,
          status, project_id: pid(projectKey), project_ids: [pid(projectKey)], estimated_cost: cost, mode_of_travel: mode,
          manager_id: uid(USERS.find((x) => x[0] === user)[5] || 'kunal'),
          manager_action_at: status !== 'submitted' ? at(startIn - 3) : null,
          actual_cost: status === 'completed' ? cost - 400 : null,
          created_at: at(startIn - 6), updated_at: at(Math.min(startIn, 0) - 1)
        });
      }
      for (const [key, user, by, category, ago, description, reward, status] of APPRECIATIONS) {
        const u = USERS.find((x) => x[0] === user);
        await put('employee_appreciations', {
          id: stableId(`apr.${key}`), employee_id: uid(user), employee_name: u[1], employee_department: u[3], employee_designation: u[4],
          nominated_by: uid(by), nominated_by_name: nameOf(by), category, achievement_date: day(-ago), description,
          reward_type: reward, reward_amount: reward === 'gift_voucher' ? 2000 : null, status,
          hr_reviewer_id: status === 'approved' ? uid('divya') : null, hr_reviewer_name: status === 'approved' ? nameOf('divya') : '',
          hr_remarks: status === 'approved' ? 'Well deserved.' : '', decided_at: status === 'approved' ? at(-ago + 2) : null,
          created_at: at(-ago, 12), updated_at: at(-ago + 2)
        });
      }
      for (const [i, [key, dept, description]] of ASSETS.entries()) {
        await put('asset_master', { id: stableId(`am.${key}`), department: dept, description, sort_order: i, created_by: uid('divya') });
      }
      const amRows = await one('SELECT id, lower(description) AS d FROM asset_master WHERE organization_id = $1 AND deleted_at IS NULL', [orgId]);
      const amId = Object.fromEntries(amRows.map((r) => [r.d, r.id]));
      for (const [key, user, master, model, serial, condition, issuedAgo, returnedAgo] of EMPLOYEE_ASSETS) {
        const m = ASSETS.find((a) => a[0] === master);
        await put('employee_assets', {
          id: stableId(`ea.${key}`), employee_id: uid(user), asset_master_id: amId[m[2].toLowerCase()] || null,
          asset_department: m[1], asset_description: m[2], brand_model: model, serial_no: serial, condition,
          issue_date: day(-issuedAgo), handover_date: returnedAgo === null ? null : day(-returnedAgo),
          status: returnedAgo === null ? 'issued' : 'returned', created_by: uid('divya')
        });
      }
    });
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      const orgId = await findOrg(sequelize, transaction);
      for (const [table, ids] of Object.entries(seededIds())) {
        if (table === 'users') {
          await sequelize.query(
            `UPDATE departments SET "managerIds" = "managerIds" - $1::text WHERE organization_id = $2`,
            { bind: [stableId('u.kunal'), orgId], transaction }
          );
        }
        await deleteWithReferences(sequelize, transaction, orgId, table, ids);
      }
    });
  }
};
