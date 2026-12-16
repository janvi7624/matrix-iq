'use strict';

// Sample data for the Allbotix organization, so the Dashboard (and the
// Leads / Projects / Quotations / Site Visits / Demo screens behind it) has
// something realistic to show a client.
//
//   Seed:    npm run db:seed:allbotix
//   Revert:  npm run db:seed:allbotix:undo
//
// Only ever touches the organization whose slug is 'allbotix'; refuses to run
// if that org is missing or deleted. Nothing in NANTA (or any other org) is
// read or written.
//
// Revertible: every row gets a FIXED id, derived from a key below (stableId),
// so `down` deletes exactly the rows `up` inserted. Rows somebody created on
// top of the sample data during a demo (a quotation on a sample project, a
// login by a sample user...) are handled the way a careful manual cleanup
// would: a required link to a sample row deletes that row too, an optional
// link is just cleared (set to NULL), so real work is never thrown away.
//
// Re-runnable: `up` skips rows that already exist (ON CONFLICT DO NOTHING).
// Dates are relative to the day `up` runs (site visits "today", demos "in 2
// days"...), so seed shortly before the demo. To refresh dates: undo, seed.
//
// Sample users sign in as e.g. allbotix.priya.shah. Their password is
// ALLBOTIX_DEMO_PASSWORD when set at seed time; without it they get a random
// password nobody knows (reset one from User Master if you need to log in).

const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);
const ORG_SLUG = 'allbotix';
const DAY = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Helpers

/** Same uuid for the same key on every run — how `down` finds what `up` made. */
function stableId(key) {
  const h = crypto.createHash('md5').update(`allbotix-demo:${key}`).digest('hex');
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

async function insert(sequelize, transaction, table, row, onConflict = 'DO NOTHING') {
  // A null is left out rather than written, so the column's own default
  // applies (several NOT NULL columns default to '' or []).
  const cols = Object.keys(row).filter((c) => row[c] !== null && row[c] !== undefined);
  const values = cols.map((c) => (isJson(row[c]) ? JSON.stringify(row[c]) : row[c]));
  const params = cols.map((c, i) => (isJson(row[c]) ? `CAST($${i + 1} AS jsonb)` : `$${i + 1}`));
  await sequelize.query(
    `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${params.join(', ')}) ON CONFLICT (id) ${onConflict}`,
    { bind: values, transaction }
  );
}

async function findOrg(sequelize, transaction) {
  const [rows] = await sequelize.query('SELECT id, status FROM organizations WHERE slug = $1', { bind: [ORG_SLUG], transaction });
  if (!rows.length) throw new Error(`Organization '${ORG_SLUG}' not found — create it first.`);
  if (rows[0].status === 'deleted') throw new Error(`Organization '${ORG_SLUG}' is deleted.`);
  return rows[0].id;
}

// ---------------------------------------------------------------------------
// The sample data. Keys (u.*, p.*, ...) feed stableId; never rename one that
// has been seeded somewhere, or `down` will no longer find its row.

const USERS = [
  // key, name, role key, department, designation, reports to
  ['rohan', 'Rohan Mehta', 'manager', 'Sales', 'Sales Manager', null],
  ['priya', 'Priya Shah', 'user', 'Sales', 'Senior Sales Executive', 'rohan'],
  ['arjun', 'Arjun Patel', 'user', 'Sales', 'Sales Executive', 'rohan'],
  ['neha', 'Neha Verma', 'user', 'Sales', 'Sales Executive', 'rohan'],
  ['vikram', 'Vikram Rao', 'technical-manager', 'Technical', 'Technical Manager', null],
  ['kavya', 'Kavya Iyer', 'engineer', 'Robotics', 'Robotics Engineer', 'vikram'],
  ['sameer', 'Sameer Khan', 'engineer', 'AV', 'AV Engineer', 'vikram'],
  ['anjali', 'Anjali Desai', 'marketing', 'Marketing', 'Marketing Executive', null],
  ['meera', 'Meera Joshi', 'backoffice', 'Back Office', 'Back Office Executive', null]
];
const usernameOf = (key) => `${ORG_SLUG}.${USERS.find((u) => u[0] === key)[1].toLowerCase().replace(/\s+/g, '.')}`;
const nameOf = (key) => USERS.find((u) => u[0] === key)[1];

// Department managers (Department Master) — undone by removing just these ids.
const DEPARTMENT_MANAGERS = [['Sales', 'rohan'], ['Technical', 'vikram'], ['Marketing', 'anjali']];

const PROJECTS = [
  // key, company, contact, city, state, departments, approx price, stage, status, owner, engineer, priority, closing %, created (days ago), source
  ['sunrise', 'Sunrise Multispeciality Hospital', 'Dr. Kiran Bhatt', 'Ahmedabad', 'Gujarat', ['robotics'], 4800000, 'negotiation', 'active', 'priya', 'kavya', 'high', 70, 40, 'Referral'],
  ['apex', 'Apex Logistics Pvt Ltd', 'Manoj Kulkarni', 'Pune', 'Maharashtra', ['robotics'], 12500000, 'quotation', 'active', 'arjun', 'kavya', 'high', 40, 20, 'Website'],
  ['greenfield', 'Greenfield International School', 'Sunita Rao', 'Vadodara', 'Gujarat', ['av'], 2350000, 'po_received', 'won', 'priya', 'sameer', 'medium', 100, 75, 'Cold Call'],
  ['metromall', 'Metro Mall Ahmedabad', 'Rajesh Trivedi', 'Ahmedabad', 'Gujarat', ['av'], 6200000, 'demo', 'active', 'neha', 'sameer', 'medium', 50, 18, 'Expo'],
  ['orion', 'Orion Pharma Ltd', 'Anil Deshpande', 'Hyderabad', 'Telangana', ['ai'], 3100000, 'customer_response', 'active', 'arjun', 'vikram', 'medium', 55, 30, 'Through LinkedIn'],
  ['skyline', 'Skyline Hotels & Resorts', 'Farhan Siddiqui', 'Mumbai', 'Maharashtra', ['av', 'robotics'], 5400000, 'site_visit', 'active', 'neha', 'kavya', 'medium', 25, 6, 'Website'],
  ['vertex', 'Vertex Automotive Components', 'Harish Menon', 'Chennai', 'Tamil Nadu', ['robotics'], 9800000, 'installation', 'won', 'priya', 'kavya', 'high', 100, 90, 'Partner'],
  ['coastal', 'Coastal Co-operative Bank', 'Leena Fernandes', 'Goa', 'Goa', ['ai'], 1450000, 'closed_lost', 'lost', 'arjun', 'vikram', 'low', 0, 60, 'Cold Call'],
  ['nimbus', 'Nimbus Tech Park', 'Deepak Agarwal', 'Bengaluru', 'Karnataka', ['av'], 2800000, 'quotation', 'active', 'priya', 'sameer', 'high', 45, 12, 'Referral'],
  ['civil', 'City Civil Hospital', 'Dr. R. K. Sharma', 'Surat', 'Gujarat', ['ai'], 7500000, 'prospect', 'active', 'neha', 'vikram', 'low', 15, 4, 'GeM / Tender'],
  ['lotus', 'Lotus Retail Chain', 'Pooja Malhotra', 'Delhi', 'Delhi', ['ai'], 1900000, 'negotiation', 'active', 'neha', 'vikram', 'medium', 75, 35, 'Website'],
  ['kalpana', 'Kalpana Engineering College', 'Prof. S. Nair', 'Rajkot', 'Gujarat', ['robotics'], 3600000, 'completed', 'won', 'arjun', 'kavya', 'medium', 100, 120, 'Expo'],
  ['harbor', 'Harbor Foods Pvt Ltd', 'Vinod Shetty', 'Mangaluru', 'Karnataka', ['robotics'], 2200000, 'closed_lost', 'lost', 'priya', 'kavya', 'low', 0, 55, 'IndiaMART'],
  ['bluewave', 'BlueWave Resorts', 'Ritu Kapoor', 'Udaipur', 'Rajasthan', ['av'], 1250000, 'cold_call', 'active', 'arjun', null, 'low', 10, 2, 'Lead'],
  ['prime', 'Prime Manufacturing Works', 'Suresh Patil', 'Nashik', 'Maharashtra', ['ai'], 4200000, 'demo', 'active', 'priya', 'vikram', 'medium', 50, 15, 'Self / Existing Customer'],
  ['unity', 'Unity Convention Centre', 'Abhishek Jain', 'Jaipur', 'Rajasthan', ['av'], 8900000, 'commit', 'active', 'rohan', 'sameer', 'high', 85, 50, 'Referral']
];
const LOST_REASON = { coastal: 'Budget constraints', harbor: 'Went with competitor' };

// Line items by department: [label, unit, share of the subtotal, qty]
const LINE_ITEMS = {
  robotics: [['Autonomous Mobile Robot (AMR) — 100 kg payload', 'Nos', 0.6, 4], ['Fleet management software licence', 'Lot', 0.25, 1], ['Installation, mapping & training', 'Lot', 0.15, 1]],
  av: [['86" Interactive Flat Panel, 4K, Android 14', 'Nos', 0.55, 6], ['Ceiling microphone & DSP conferencing kit', 'Set', 0.3, 3], ['Installation & cabling', 'Lot', 0.15, 1]],
  ai: [['AI video analytics server (32 channel)', 'Nos', 0.5, 2], ['Analytics licence — PPE, intrusion, people count', 'Channel', 0.35, 64], ['Integration & commissioning', 'Lot', 0.15, 1]]
};

const QUOTATIONS = [
  // project key, status, created (days ago), validity days
  ['sunrise', 'sent', 32, 30],
  ['apex', 'sent', 8, 30],
  ['greenfield', 'approved', 55, 15],
  ['metromall', 'sent', 10, 30],
  ['orion', 'sent', 21, 30],
  ['vertex', 'approved', 70, 15],
  ['coastal', 'rejected', 45, 15],
  ['nimbus', 'draft', 3, 15],
  ['lotus', 'sent', 25, 30],
  ['kalpana', 'approved', 100, 15],
  ['harbor', 'rejected', 40, 15],
  ['prime', 'sent', 9, 30],
  ['unity', 'sent', 30, 45]
];

const SITE_VISITS = [
  // project key, visit day offset, status, by, purpose, reminder offset
  ['skyline', 0, 'open', 'neha', 'Survey lobby and banquet halls for video wall and concierge robot placement.', null],
  ['civil', 0, 'open', 'neha', 'Meet hospital administration to understand CCTV analytics tender scope.', null],
  ['prime', 2, 'open', 'priya', 'Walk the shop floor with the safety head to fix PPE-detection camera points.', 2],
  ['apex', -16, 'open', 'arjun', 'Warehouse layout study for AMR routes; measured aisle widths and docking area.', 0],
  ['metromall', -15, 'closed', 'neha', 'Atrium inspection for 12 x 4 m LED wall; power and structure checked.', null],
  ['sunrise', -38, 'closed', 'priya', 'Ward walk-through for medicine-delivery and disinfection robots.', null],
  ['nimbus', -10, 'open', 'priya', 'Meeting-room audit across 3 floors for conferencing upgrade.', -1],
  ['lotus', -33, 'closed', 'neha', 'Store visit to plan footfall and heat-map cameras at entrances.', null]
];

const DEMOS = [
  // key (= project key), status, scheduled day offset, mode, outcome, rating
  ['metromall', 'ready_for_demo', 2, 'onsite', null, null],
  ['prime', 'pending_technical', 4, 'onsite', null, null],
  ['apex', 'pending_manager', 6, 'onsite', null, null],
  ['sunrise', 'demo_completed', -25, 'onsite', 'successful', 4],
  ['orion', 'demo_completed', -22, 'virtual', 'need_followup', 3],
  ['unity', 'dc_closed', -40, 'onsite', 'successful', 5]
];

const LEADS = [
  // name, company, city, interest, priority, owner (assignee), created (days ago), call outcome, lead_source, source, project key
  ['Amit Sharma', 'Sharma Textiles', 'Surat', 'ai', 'hot', 'priya', 0, '', 'meta_leads', 'meta_lead_ads', null],
  ['Kunal Desai', 'Desai Cold Storage', 'Anand', 'robotics', 'warm', 'arjun', 0, '', 'meta_leads', 'meta_lead_ads', null],
  ['Sneha Kulkarni', 'Bright Minds Academy', 'Pune', 'av', 'hot', 'neha', 0, '', 'website', 'manual', null],
  ['Rahul Gupta', 'Gupta Steel Works', 'Ludhiana', 'robotics', 'warm', 'arjun', 1, 'callback', 'website', 'manual', null],
  ['Nisha Reddy', 'Reddy Diagnostics', 'Hyderabad', 'ai', 'warm', 'priya', 1, '', 'meta_leads', 'meta_lead_ads', null],
  ['Imran Qureshi', 'Qureshi Hospitality', 'Lucknow', 'av', 'cool', 'neha', 2, '', 'meeting', 'manual', null],
  ['Ritu Kapoor', 'BlueWave Resorts', 'Udaipur', 'av', 'hot', 'arjun', 3, 'suitable', 'website', 'manual', 'bluewave'],
  ['Farhan Siddiqui', 'Skyline Hotels & Resorts', 'Mumbai', 'robotics', 'hot', 'neha', 8, 'suitable', 'website', 'manual', 'skyline'],
  ['Dr. R. K. Sharma', 'City Civil Hospital', 'Surat', 'ai', 'warm', 'neha', 6, 'suitable', 'other', 'manual', 'civil'],
  ['Vivek Joshi', 'Joshi Agro Exports', 'Nashik', 'robotics', 'warm', 'priya', 5, '', 'infocomm_2026', 'business_card', null],
  ['Megha Bansal', 'Bansal Jewellers', 'Jaipur', 'ai', 'warm', 'neha', 6, '', 'infocomm_2026', 'business_card', null],
  ['Sanjay Thakur', 'Thakur Logistics', 'Indore', 'robotics', 'hot', 'arjun', 4, 'callback', 'meta_leads', 'meta_lead_ads', null],
  ['Pallavi Nair', 'Nair Institute of Technology', 'Kochi', 'av', 'warm', 'priya', 9, 'completed', 'infocomm_2026', 'business_card', null],
  ['Gaurav Mittal', 'Mittal Malls', 'Delhi', 'av', 'cool', 'neha', 12, 'not_suitable', 'meta_leads', 'meta_lead_ads', null],
  ['Ayesha Khan', 'Khan Healthcare', 'Bhopal', 'robotics', 'warm', 'arjun', 14, 'completed', 'website', 'manual', null],
  ['Prakash Iyer', 'Iyer Foods', 'Chennai', 'ai', 'cool', 'priya', 15, 'not_suitable', 'other', 'manual', null],
  ['Tanvi Shah', 'Shah Pharma', 'Ahmedabad', 'ai', 'hot', 'priya', 3, '', 'meeting', 'manual', null],
  ['Rohit Verma', 'Verma Auto Parts', 'Gurugram', 'robotics', 'warm', 'arjun', 7, '', 'infocomm_2026', 'csv_import', null],
  ['Divya Menon', 'Menon Convention Hall', 'Thrissur', 'av', 'warm', 'neha', 10, 'callback', 'website', 'manual', null],
  ['Harsh Vora', 'Vora Engineering', 'Rajkot', 'robotics', 'cool', null, 1, '', 'meta_leads', 'meta_lead_ads', null],
  ['Kriti Arora', 'Arora Retail', 'Chandigarh', 'ai', 'warm', null, 2, '', 'website', 'manual', null],
  ['Mohan Das', 'Das Shipping', 'Kolkata', 'robotics', 'warm', null, 0, '', 'meta_leads', 'meta_lead_ads', null],
  ['Shreya Pandey', 'Pandey Group of Schools', 'Varanasi', 'av', 'hot', 'priya', 20, 'completed', 'infocomm_2026', 'business_card', null],
  ['Nitin Chawla', 'Chawla Hotels', 'Amritsar', 'av', 'warm', 'neha', 18, 'completed', 'meta_leads', 'meta_lead_ads', null]
];
const SUB_INTEREST = { ai: 'Video analytics', av: 'Interactive display', robotics: 'Service robot' };

const RESPONSES = [
  // project key, type, feedback, decision offset
  ['orion', 'interested', 'Liked the PPE and intrusion analytics in the demo; plant head wants a pilot on 8 cameras first.', 10],
  ['sunrise', 'need_revision', 'Asked to drop the disinfection robot to one unit and add a 3-year AMC.', 7],
  ['lotus', 'budget_issue', 'Budget approved only for 12 stores this quarter; rest next quarter.', 14]
];

const NEGOTIATIONS = [
  // project key, discount, revised price, offer, closure offset
  ['sunrise', '5%', 4560000, '5% discount with 3-year comprehensive AMC included.', 12],
  ['lotus', '8%', 1748000, 'Phase-1 for 12 stores at 8% off; same rate locked for phase 2.', 20],
  ['unity', '3%', 8633000, 'Free extended warranty on LED modules (5 years).', 9]
];

const PURCHASE_ORDERS = [
  // project key, PO no, days ago, advance %
  ['greenfield', 'GIS/PO/2026/0412', 12, 0.3],
  ['vertex', 'VAC/PUR/7781', 45, 0.4],
  ['kalpana', 'KEC/LAB/2026/019', 95, 0.5]
];

const TARGETS = [['priya', 25000000], ['arjun', 20000000], ['neha', 18000000], ['rohan', 80000000]];

const MARKETING_REQUESTS = [
  // key, by, title, type, category, status, priority, needed by offset, days ago
  ['brochure', 'priya', 'Hospital robotics brochure', 'brochure_flyer', 'robotics', 'submitted', 'high', 7, 1],
  ['reel', 'neha', 'LED video wall installation reel', 'video_reel', 'av', 'in_progress', 'medium', 10, 6],
  ['emailer', 'arjun', 'AI video analytics emailer for manufacturing', 'email_campaign', 'ai', 'timeline_set', 'medium', 12, 4],
  ['standee', 'rohan', 'Expo standees — robotics & AV', 'banner_standee', 'robotics', 'completed', 'urgent', -5, 20]
];

// Ids of every sample row, per table, in the order `down` removes them.
function seededIds() {
  return {
    quotations: QUOTATIONS.map(([p]) => stableId(`q.${p}`)),
    purchase_orders: PURCHASE_ORDERS.map(([p]) => stableId(`po.${p}`)),
    negotiations: NEGOTIATIONS.map(([p]) => stableId(`neg.${p}`)),
    customer_responses: RESPONSES.map(([p]) => stableId(`cr.${p}`)),
    demo_schedule: DEMOS.map(([k]) => stableId(`demo.${k}`)),
    site_visits: SITE_VISITS.map((v, i) => stableId(`sv.${i}.${v[0]}`)),
    marketing_requests: MARKETING_REQUESTS.map(([k]) => stableId(`mr.${k}`)),
    sales_targets: TARGETS.flatMap(([u]) => [stableId(`t.${u}.annual`), stableId(`t.${u}.half`)]),
    leads: LEADS.map((l, i) => stableId(`lead.${i}`)),
    projects: PROJECTS.map(([k]) => stableId(`p.${k}`)),
    users: USERS.map(([k]) => stableId(`u.${k}`))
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
    // A table outside the org (global) is left alone; if it really points at
    // a sample row the final DELETE fails and the whole revert rolls back.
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
    await sequelize.transaction(async (transaction) => {
      const orgId = await findOrg(sequelize, transaction);
      const put = (table, row, onConflict) => insert(sequelize, transaction, table, { ...row, organization_id: orgId }, onConflict);

      const [roleRows] = await sequelize.query('SELECT id, key FROM roles WHERE organization_id = $1 AND "deletedAt" IS NULL', { bind: [orgId], transaction });
      const roleId = Object.fromEntries(roleRows.map((r) => [r.key, r.id]));
      const [deptRows] = await sequelize.query('SELECT id, name FROM departments WHERE organization_id = $1 AND "deletedAt" IS NULL', { bind: [orgId], transaction });
      const deptId = Object.fromEntries(deptRows.map((d) => [d.name, d.id]));

      const uid = (key) => (key ? stableId(`u.${key}`) : null);
      const now = new Date().toISOString();

      // --- Users ----------------------------------------------------------
      const password = process.env.ALLBOTIX_DEMO_PASSWORD || crypto.randomBytes(24).toString('hex');
      const today = new Date();
      for (const [i, [key, name, role, dept, designation, manager]] of USERS.entries()) {
        if (!roleId[role]) throw new Error(`Role '${role}' missing in ${ORG_SLUG}`);
        const birthday = key === 'priya' ? `1996-${day(2).slice(5)}` : key === 'sameer' ? `1993-${day(9).slice(5)}` : null;
        const joined = key === 'vikram' ? `${today.getFullYear() - 3}-${day(5).slice(5)}` : day(-400 - i * 90);
        await put('users', {
          id: uid(key),
          username: usernameOf(key),
          passwordHash: await hashPassword(password),
          name,
          phone: `98250${String(41100 + i * 37).padStart(5, '0')}`,
          email: `${usernameOf(key).slice(ORG_SLUG.length + 1)}@allbotix.example`,
          roleId: roleId[role],
          employeeId: `ABX-${String(101 + i)}`,
          department: dept,
          departmentId: deptId[dept] || null,
          designation,
          status: 'active',
          location: 'Ahmedabad',
          mustChangePassword: false,
          birthday,
          dateOfJoining: joined,
          reportingManagerId: uid(manager),
          createdAt: now,
          updatedAt: now
        }, `DO UPDATE SET "deletedAt" = NULL, status = 'active'`);
      }

      for (const [dept, key] of DEPARTMENT_MANAGERS) {
        if (!deptId[dept]) continue;
        await sequelize.query(
          `UPDATE departments SET "managerIds" = "managerIds" || to_jsonb($1::text)
            WHERE id = $2 AND NOT ("managerIds" @> to_jsonb($1::text))`,
          { bind: [uid(key), deptId[dept]], transaction }
        );
      }

      // --- Projects -------------------------------------------------------
      const projectById = {};
      for (const [key, company, contact, city, state, departments, price, stage, status, owner, engineer, priority, closing, ago, source] of PROJECTS) {
        const closed = status === 'won' || status === 'lost';
        const amounts = departments.length > 1 ? { av: Math.round(price * 0.4), robotics: Math.round(price * 0.6) } : {};
        projectById[key] = { company, contact, city, state, departments, price, status, owner, engineer };
        await put('projects', {
          id: stableId(`p.${key}`),
          project_name: `${company} — ${departments.map((d) => d.toUpperCase()).join(' + ')}`,
          client_name: contact,
          company,
          contact_person: contact,
          phone: `9${String(800000000 + ago * 7919).slice(0, 9)}`,
          email: `${contact.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')}@example.com`,
          address: `${city}, ${state}`,
          city,
          state,
          sales_person: usernameOf(owner),
          source,
          status,
          stage,
          priority,
          opportunity_type: price >= 3000000 ? 'project' : 'distribution',
          departments,
          department_amounts: amounts,
          approx_price: price,
          closing_probability_percent: closing,
          expected_closing_date: closed ? null : day(Math.max(7, Math.round((100 - closing) / 2))),
          next_follow_up_date: closed ? null : day((ago % 5) + 1),
          remarks: '',
          attachments: [],
          skipped_stages: [],
          created_by: uid(owner),
          assigned_technical_person_id: uid(engineer),
          lead_confirmation_status: key === 'bluewave' ? 'pending_confirmation' : null,
          lost_reason: LOST_REASON[key] || null,
          closed_at: closed ? at(-Math.round(ago / 6)) : null,
          stage_entered_at: at(-Math.round(ago / 3)),
          mentor_approval_status: 'approved',
          created_at: at(-ago, 10),
          updated_at: at(-Math.round(ago / 3))
        });
      }

      // --- Leads ----------------------------------------------------------
      for (const [i, [name, company, city, interest, priority, owner, ago, outcome, leadSource, source, projectKey]] of LEADS.entries()) {
        const createdBy = source === 'meta_lead_ads' ? 'rohan' : owner || 'rohan';
        const called = outcome ? at(-ago + 1, 15) : null;
        await put('leads', {
          id: stableId(`lead.${i}`),
          name,
          company,
          city,
          mobile: `97${String(12000000 + i * 104729).slice(0, 8)}`,
          email: `${name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')}@example.com`,
          designation: ['Owner', 'Director', 'Facility Head', 'IT Manager', 'Purchase Manager'][i % 5],
          interests: [interest],
          sub_interests: [SUB_INTEREST[interest]],
          priority,
          follow_up_actions: outcome ? [] : ['Call today'],
          budget: ['₹5L – ₹25L', '₹25L – ₹1Cr', 'Above ₹1Cr', ''][i % 4],
          notes: '',
          source,
          lead_source: leadSource,
          reference: '',
          meta_lead_id: source === 'meta_lead_ads' ? `allbotix-demo-${i}` : null,
          meta_form_name: source === 'meta_lead_ads' ? 'Allbotix — Enquiry Form' : null,
          meta_platform: source === 'meta_lead_ads' ? (i % 2 ? 'ig' : 'fb') : null,
          project_id: projectKey ? stableId(`p.${projectKey}`) : null,
          created_by: uid(createdBy),
          assigned_to_id: uid(owner),
          assigned_by_id: owner ? uid('rohan') : null,
          assigned_at: owner ? at(-ago, 12) : null,
          call_outcome: outcome,
          called_at: called,
          called_by_id: outcome ? uid(owner) : null,
          callback_at: outcome === 'callback' ? day(i % 3 === 0 ? -1 : 2) : null,
          call_remark: outcome === 'callback' ? 'Asked to call back after internal discussion.' : outcome ? 'Requirement discussed.' : null,
          created_at: at(-ago, 9 + (i % 8)),
          updated_at: at(-ago, 9 + (i % 8))
        });
      }

      // --- Quotations -----------------------------------------------------
      for (const [n, [projectKey, status, ago, validity]] of QUOTATIONS.entries()) {
        const p = projectById[projectKey];
        const dept = p.departments[p.departments.length - 1];
        const target = Math.round(p.price / 1.18);
        const items = LINE_ITEMS[dept].map(([label, unit, share, qty], i) => {
          const rate = Math.round((target * share) / qty);
          return { description: label, unit, qty, rate, amount: rate * qty, sort: i };
        });
        const subtotal = items.reduce((s, it) => s + it.amount, 0);
        const gst = Math.round(subtotal * 0.18);
        const quotationId = stableId(`q.${projectKey}`);
        const created = new Date(Date.now() - ago * DAY);
        await put('quotations', {
          id: quotationId,
          quotation_number: `ABX/${created.getFullYear()}/${String(n + 1).padStart(3, '0')}`,
          project_id: stableId(`p.${projectKey}`),
          created_by: uid(p.owner),
          prepared_by: nameOf(p.owner),
          prepared_by_user_id: uid(p.owner),
          prepared_by_email: `${usernameOf(p.owner).slice(ORG_SLUG.length + 1)}@allbotix.example`,
          status,
          client_name: p.contact,
          client_company: p.company,
          client_address: `${p.city}, ${p.state}`,
          client_email: '',
          client_phone: '',
          project_vertical: dept === 'av' ? 'Education & Corporate' : dept === 'ai' ? 'Security & Analytics' : 'Automation',
          domain_summary: dept.toUpperCase(),
          products_summary: items.map((it) => it.description).join(', '),
          products_json: [{ label: dept.toUpperCase(), lineItems: items.map(({ sort, ...it }) => it) }],
          subtotal,
          markup_percent: 0,
          discount_total: 0,
          gst_amount: gst,
          total: subtotal + gst,
          validity_days: validity,
          revision_number: 0,
          freight_included: true,
          installation_included: true,
          delivery_period: '4–6 weeks from PO',
          warranty_terms: '1 year comprehensive warranty',
          terms_json: { custom: [{ text: '1. 50% advance with PO, balance before dispatch.', included: true }, { text: '2. GST @18% extra as applicable.', included: true }], excluded: [] },
          status_changed_at: at(-Math.max(1, ago - 5)),
          last_follow_up_at: status === 'sent' ? at(-Math.min(ago, 6)) : null,
          created_at: created.toISOString(),
          updated_at: at(-Math.max(1, ago - 5))
        });
        for (const it of items) {
          await put('quotation_products', {
            id: stableId(`qp.${projectKey}.${it.sort}`),
            quotation_id: quotationId,
            domain_key: dept,
            label: dept.toUpperCase(),
            description: it.description,
            qty: it.qty,
            rate: it.rate,
            amount: it.amount,
            unit: it.unit,
            sort_order: it.sort,
            created_at: created.toISOString(),
            updated_at: created.toISOString()
          });
        }
      }

      // --- Site visits ----------------------------------------------------
      for (const [i, [projectKey, offset, status, by, purpose, reminder]] of SITE_VISITS.entries()) {
        const p = projectById[projectKey];
        await put('site_visits', {
          id: stableId(`sv.${i}.${projectKey}`),
          project_id: stableId(`p.${projectKey}`),
          created_by: uid(by),
          company_name: p.company,
          contact_person: p.contact,
          location: `${p.city}, ${p.state}`,
          visit_date: day(offset),
          team_sales: [nameOf(by)],
          team_technical: p.engineer ? [nameOf(p.engineer)] : [],
          purpose,
          category: p.departments[0],
          products_interested: p.departments.map((d) => SUB_INTEREST[d]),
          visit_details: offset < 0 ? 'Requirement captured; client shared floor plans.' : '',
          action_plan: offset < 0 ? 'Share proposal and BOQ.' : '',
          reminder_date: reminder === null ? null : day(reminder),
          image_urls: [],
          stage: p.price > 5000000 ? 'hot' : 'warm',
          status,
          created_at: at(Math.min(offset, 0) - 2, 10),
          updated_at: at(Math.min(offset, 0), 18)
        });
      }

      // --- Demos ----------------------------------------------------------
      for (const [projectKey, status, offset, mode, outcome, rating] of DEMOS) {
        const p = projectById[projectKey];
        const engineer = p.engineer || 'vikram';
        const approved = !['pending_technical', 'draft'].includes(status);
        const decision = (by) => ({ remarks: '', decision: 'approved', decided_at: at(Math.min(offset, 0) - 3), decided_by: usernameOf(by) });
        await put('demo_schedule', {
          id: stableId(`demo.${projectKey}`),
          project_id: stableId(`p.${projectKey}`),
          quotation_id: QUOTATIONS.some(([q]) => q === projectKey) ? stableId(`q.${projectKey}`) : null,
          created_by: uid(p.owner),
          client_name: p.contact,
          company: p.company,
          location: `${p.city}, ${p.state}`,
          product_domains: p.departments,
          products_demonstrated: [],
          priority: p.price > 5000000 ? 'high' : 'medium',
          assigned_technical_person: nameOf(engineer),
          assigned_technical_person_id: uid(engineer),
          technical_members: [nameOf(engineer)],
          assigned_rep: nameOf(p.owner),
          scheduled_at: at(offset, 11),
          mode,
          status,
          technical_approval: approved ? { ...decision(engineer), availability: 'available', expected_arrival_time: '10:30' } : null,
          manager_approval: approved && status !== 'pending_manager' ? { ...decision('vikram'), reassigned_engineer: nameOf(engineer) } : null,
          demo_objective: `Live demonstration of ${p.departments.map((d) => SUB_INTEREST[d].toLowerCase()).join(' and ')} for decision makers.`,
          notes: '',
          outcome,
          customer_rating: rating,
          key_queries: outcome ? 'Integration with existing systems; AMC terms.' : null,
          suggested_next_action: outcome === 'need_followup' ? 'Share pilot proposal' : outcome ? 'Move to negotiation' : null,
          next_follow_up_date: outcome ? day(offset + 7) : null,
          attachments: [],
          created_at: at(Math.min(offset, 0) - 5, 10),
          updated_at: at(Math.min(offset, 0), 17)
        });
      }

      // --- Customer responses, negotiations, POs ---------------------------
      for (const [projectKey, type, feedback, decisionIn] of RESPONSES) {
        await put('customer_responses', {
          id: stableId(`cr.${projectKey}`),
          project_id: stableId(`p.${projectKey}`),
          demo_id: DEMOS.some(([d]) => d === projectKey) ? stableId(`demo.${projectKey}`) : null,
          created_by: uid(projectById[projectKey].owner),
          response_type: type,
          feedback,
          expected_decision_date: day(decisionIn),
          remarks: '',
          created_at: at(-5),
          updated_at: at(-5)
        });
      }
      for (const [projectKey, discount, revised, offer, closureIn] of NEGOTIATIONS) {
        const p = projectById[projectKey];
        await put('negotiations', {
          id: stableId(`neg.${projectKey}`),
          project_id: stableId(`p.${projectKey}`),
          created_by: uid(p.owner),
          discussion_date: day(-3),
          person: p.contact,
          discussion: 'Commercial discussion with purchase and finance team.',
          offer_given: offer,
          discount,
          revised_price: revised,
          expected_closure: day(closureIn),
          remarks: '',
          created_at: at(-3),
          updated_at: at(-3)
        });
      }
      for (const [projectKey, poNumber, ago, advance] of PURCHASE_ORDERS) {
        const p = projectById[projectKey];
        await put('purchase_orders', {
          id: stableId(`po.${projectKey}`),
          project_id: stableId(`p.${projectKey}`),
          created_by: uid(p.owner),
          po_number: poNumber,
          po_date: day(-ago),
          amount: p.price,
          advance_received: Math.round(p.price * advance),
          payment_terms: `${Math.round(advance * 100)}% advance, balance against delivery`,
          remarks: '',
          created_at: at(-ago),
          updated_at: at(-ago)
        });
      }

      // --- Sales targets (current financial year, Apr–Mar) -----------------
      const fyStart = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
      const fy = `${fyStart}-${String(fyStart + 1).slice(2)}`;
      const secondHalf = today.getMonth() >= 9 || today.getMonth() <= 2;
      for (const [key, amount] of TARGETS) {
        await put('sales_targets', {
          id: stableId(`t.${key}.annual`),
          employee_id: uid(key),
          period_type: 'annual',
          period_start: `${fyStart}-04-01`,
          period_end: `${fyStart + 1}-03-31`,
          display_period: `FY ${fy}`,
          fiscal_year: fy,
          target_amount: amount,
          created_by: uid('rohan'),
          created_at: now,
          updated_at: now
        });
        await put('sales_targets', {
          id: stableId(`t.${key}.half`),
          employee_id: uid(key),
          period_type: 'half_yearly',
          period_start: secondHalf ? `${fyStart}-10-01` : `${fyStart}-04-01`,
          period_end: secondHalf ? `${fyStart + 1}-03-31` : `${fyStart}-09-30`,
          display_period: `${secondHalf ? 'H2' : 'H1'} FY${fy}`,
          fiscal_year: fy,
          target_amount: Math.round(amount / 2),
          created_by: uid('rohan'),
          created_at: now,
          updated_at: now
        });
      }

      // --- Marketing requests ---------------------------------------------
      for (const [key, by, title, type, category, status, priority, neededIn, ago] of MARKETING_REQUESTS) {
        await put('marketing_requests', {
          id: stableId(`mr.${key}`),
          created_by: uid(by),
          title,
          request_type: type,
          request_types: [type],
          product_category: category,
          product_categories: [category],
          description: `${title} for upcoming client meetings.`,
          priority,
          needed_by_date: day(neededIn),
          status,
          assigned_to_id: status === 'submitted' ? null : uid('anjali'),
          assignment_status: status === 'submitted' ? 'pending' : 'accepted',
          timeline: status === 'submitted' ? null : { expectedDeliveryDate: day(neededIn - 1), setBy: usernameOf('anjali'), setAt: at(-ago + 1), remarks: '' },
          completion_notes: status === 'completed' ? 'Final print files delivered.' : null,
          attachments: [],
          delivered_files: [],
          created_at: at(-ago, 11),
          updated_at: at(-Math.max(0, ago - 2), 16)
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
          for (const [, key] of DEPARTMENT_MANAGERS) {
            await sequelize.query(
              `UPDATE departments SET "managerIds" = "managerIds" - $1::text WHERE organization_id = $2`,
              { bind: [stableId(`u.${key}`), orgId], transaction }
            );
          }
        }
        await deleteWithReferences(sequelize, transaction, orgId, table, ids);
      }
    });
  }
};

