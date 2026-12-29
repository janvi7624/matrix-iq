// CRM – Sales Workspace: a frontend-only demo. Types, settings, sample data
// and the pure calculations (lead score, pipeline value, expected revenue).
// Nothing here calls an API or the database; store.ts keeps each entity in
// its own localStorage key.

export interface CrmUser {
  id: string;
  name: string;
  title: string;
}

export type StageKind = 'open' | 'won' | 'lost';
export interface DealStage {
  name: string;
  probability: number;
  kind: StageKind;
}

export interface CrmSettings {
  version: 1;
  companyName: string;
  currencySymbol: string;
  fiscalYearStartMonth: number; // 1–12
  defaultLeadOwnerId: string;
  leadSources: string[];
  leadStatuses: string[];
  dealStages: DealStage[];
  industries: string[];
  accountTypes: string[];
  dealTypes: string[];
  campaignTypes: string[];
  campaignStatuses: string[];
  users: CrmUser[];
}

export type LeadRating = 'hot' | 'warm' | 'cold';

export interface Lead {
  id: string;
  firstName: string;
  lastName: string;
  company: string;
  title: string;
  email: string;
  phone: string;
  website: string;
  source: string;
  status: string;
  rating: LeadRating;
  ownerId: string;
  industry: string;
  annualRevenue: number;
  employees: number;
  city: string;
  state: string;
  campaignId: string | null;
  description: string;
  converted: { at: string; contactId: string; accountId: string; dealId: string | null } | null;
  createdAt: string;
  updatedAt: string;
}

export interface Contact {
  id: string;
  firstName: string;
  lastName: string;
  accountId: string | null;
  title: string;
  department: string;
  email: string;
  phone: string;
  mobile: string;
  source: string;
  ownerId: string;
  city: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface Account {
  id: string;
  name: string;
  industry: string;
  type: string;
  website: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  country: string;
  annualRevenue: number;
  employees: number;
  ownerId: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface Deal {
  id: string;
  name: string;
  accountId: string | null;
  contactId: string | null;
  amount: number;
  stage: string;
  probability: number;
  closingDate: string; // YYYY-MM-DD
  ownerId: string;
  type: string;
  source: string;
  campaignId: string | null;
  description: string;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ActivityType = 'task' | 'call' | 'meeting';
export type RelatedType = 'lead' | 'contact' | 'account' | 'deal';
export type ActivityPriority = 'low' | 'normal' | 'high';

export interface Activity {
  id: string;
  type: ActivityType;
  subject: string;
  description: string;
  dueDate: string; // YYYY-MM-DD
  dueTime: string; // HH:MM, '' = no time
  durationMinutes: number;
  location: string;
  ownerId: string;
  priority: ActivityPriority;
  status: 'open' | 'completed';
  related: { type: RelatedType; id: string } | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Campaign {
  id: string;
  name: string;
  type: string;
  status: string;
  startDate: string;
  endDate: string;
  budget: number;
  actualCost: number;
  expectedRevenue: number;
  expectedResponse: number; // %
  targetAudience: string;
  ownerId: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface CrmData {
  leads: Lead[];
  contacts: Contact[];
  accounts: Account[];
  deals: Deal[];
  activities: Activity[];
  campaigns: Campaign[];
  settings: CrmSettings;
}

export const ACTIVITY_TYPE_LABEL: Record<ActivityType, string> = { task: 'Task', call: 'Call', meeting: 'Meeting' };
export const RELATED_LABEL: Record<RelatedType, string> = { lead: 'Lead', contact: 'Contact', account: 'Account', deal: 'Deal' };
export const PRIORITY_LABEL: Record<ActivityPriority, string> = { low: 'Low', normal: 'Normal', high: 'High' };
export const RATING_LABEL: Record<LeadRating, string> = { hot: 'Hot', warm: 'Warm', cold: 'Cold' };
export const CONVERTED_STATUS = 'Converted';

// ---------------------------------------------------------------- helpers

export const uid = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;

export function isoDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export const todayIso = () => isoDay(new Date());
export function parseDay(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
export function addDays(iso: string, n: number): string {
  const d = parseDay(iso);
  d.setDate(d.getDate() + n);
  return isoDay(d);
}
export function formatDay(iso: string | null | undefined): string {
  if (!iso) return '—';
  return parseDay(iso.slice(0, 10)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
export function formatTime(hhmm: string): string {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(2000, 0, 1, h, m);
  return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}
export function relativeTime(at: string): string {
  const min = Math.round((Date.now() - new Date(at).getTime()) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`;
  return formatDay(at);
}

/** ₹ with Indian grouping; `compact` gives ₹12.4L / ₹1.2Cr for tiles and charts. */
export function money(n: number, symbol = '₹', compact = false): string {
  const v = Number.isFinite(n) ? n : 0;
  if (compact) {
    const a = Math.abs(v);
    if (a >= 1e7) return `${symbol}${(v / 1e7).toFixed(a >= 1e8 ? 0 : 1)}Cr`;
    if (a >= 1e5) return `${symbol}${(v / 1e5).toFixed(a >= 1e6 ? 0 : 1)}L`;
    if (a >= 1e3) return `${symbol}${(v / 1e3).toFixed(0)}K`;
  }
  return `${symbol}${Math.round(v).toLocaleString('en-IN')}`;
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('');
}

export const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();

const SOURCE_WEIGHT: Record<string, number> = {
  Referral: 25,
  Partner: 20,
  Website: 20,
  'Trade Show': 15,
  'Email Campaign': 10,
  'Social Media': 10,
  Advertisement: 10,
  Webinar: 15,
  'Cold Call': 5
};

/** Lead score 0–100 from how complete and how promising the lead is. Shown, never stored. */
export function leadScore(l: Lead): number {
  let s = 0;
  if (l.email) s += 10;
  if (l.phone) s += 10;
  if (l.company) s += 8;
  if (l.title) s += 5;
  if (l.website) s += 2;
  s += SOURCE_WEIGHT[l.source] ?? 8;
  if (l.annualRevenue >= 5e7) s += 10;
  else if (l.annualRevenue >= 1e7) s += 5;
  if (l.rating === 'hot') s += 15;
  else if (l.rating === 'warm') s += 7;
  const st = l.status.toLowerCase();
  if (st === 'qualified' || st === CONVERTED_STATUS.toLowerCase()) s += 20;
  else if (st === 'contacted') s += 10;
  else if (st === 'not qualified') s -= 25;
  else if (st === 'lost') s -= 35;
  return Math.max(0, Math.min(100, Math.round(s)));
}
export const scoreBand = (score: number): LeadRating => (score >= 70 ? 'hot' : score >= 40 ? 'warm' : 'cold');

export function stageOf(settings: CrmSettings, name: string): DealStage {
  return settings.dealStages.find((s) => s.name === name) ?? { name, probability: 0, kind: 'open' };
}
export const isOpenDeal = (settings: CrmSettings, d: Deal) => stageOf(settings, d.stage).kind === 'open';
export const isWonDeal = (settings: CrmSettings, d: Deal) => stageOf(settings, d.stage).kind === 'won';
export const isLostDeal = (settings: CrmSettings, d: Deal) => stageOf(settings, d.stage).kind === 'lost';
export const expectedRevenue = (d: Deal) => (d.amount * d.probability) / 100;

export function isActivityOverdue(a: Activity, today = todayIso()): boolean {
  return a.status === 'open' && a.dueDate < today;
}

// ---------------------------------------------------------------- defaults

export function defaultSettings(): CrmSettings {
  return {
    version: 1,
    companyName: 'MatrixIQ Demo Co.',
    currencySymbol: '₹',
    fiscalYearStartMonth: 4,
    defaultLeadOwnerId: 'usr_neha',
    leadSources: ['Website', 'Referral', 'Cold Call', 'Trade Show', 'Email Campaign', 'Social Media', 'Partner', 'Advertisement', 'Webinar'],
    leadStatuses: ['New', 'Contacted', 'Qualified', 'Not Qualified', 'Lost', CONVERTED_STATUS],
    dealStages: [
      { name: 'Qualification', probability: 10, kind: 'open' },
      { name: 'Needs Analysis', probability: 25, kind: 'open' },
      { name: 'Proposal', probability: 50, kind: 'open' },
      { name: 'Negotiation', probability: 75, kind: 'open' },
      { name: 'Closed Won', probability: 100, kind: 'won' },
      { name: 'Closed Lost', probability: 0, kind: 'lost' }
    ],
    industries: ['Manufacturing', 'Retail', 'Healthcare', 'Education', 'Real Estate', 'Logistics', 'IT Services', 'Hospitality', 'Banking & Finance', 'Automotive'],
    accountTypes: ['Prospect', 'Customer', 'Partner', 'Vendor'],
    dealTypes: ['New Business', 'Existing Business', 'Renewal'],
    campaignTypes: ['Email', 'Webinar', 'Trade Show', 'Social Media', 'Advertisement', 'Referral Program'],
    campaignStatuses: ['Planning', 'Active', 'Completed', 'Paused', 'Cancelled'],
    users: [
      { id: 'usr_neha', name: 'Neha Kapoor', title: 'Sales Manager' },
      { id: 'usr_rahul', name: 'Rahul Verma', title: 'Account Executive' },
      { id: 'usr_ishita', name: 'Ishita Bose', title: 'Account Executive' },
      { id: 'usr_aman', name: 'Aman Gupta', title: 'Business Development Rep' },
      { id: 'usr_farah', name: 'Farah Khan', title: 'Inside Sales' },
      { id: 'usr_siddharth', name: 'Siddharth Menon', title: 'Key Account Manager' }
    ]
  };
}

// ---------------------------------------------------------------- sample data

const ACCOUNTS_SEED: [string, string, string, string, string, string, number, number, string][] = [
  // name, industry, type, city, state, website, revenue, employees, owner
  ['Sahyadri Logistics Pvt Ltd', 'Logistics', 'Customer', 'Pune', 'Maharashtra', 'sahyadrilogistics.in', 42e7, 850, 'usr_rahul'],
  ['UrbanCart Retail', 'Retail', 'Customer', 'Bengaluru', 'Karnataka', 'urbancart.in', 120e7, 2400, 'usr_ishita'],
  ['Sanjeevani Multispeciality Hospital', 'Healthcare', 'Prospect', 'Nashik', 'Maharashtra', 'sanjeevanihospital.org', 18e7, 600, 'usr_siddharth'],
  ['Vidyanidhi Education Trust', 'Education', 'Customer', 'Ahmedabad', 'Gujarat', 'vidyanidhi.edu.in', 9e7, 1200, 'usr_aman'],
  ['Precitech Components', 'Manufacturing', 'Prospect', 'Coimbatore', 'Tamil Nadu', 'precitech.co.in', 65e7, 900, 'usr_rahul'],
  ['Nexora Realty', 'Real Estate', 'Customer', 'Gurugram', 'Haryana', 'nexorarealty.com', 210e7, 450, 'usr_neha'],
  ['Kavya Finserv Ltd', 'Banking & Finance', 'Customer', 'Mumbai', 'Maharashtra', 'kavyafinserv.com', 340e7, 1600, 'usr_siddharth'],
  ['Bluepeak Hotels & Resorts', 'Hospitality', 'Prospect', 'Goa', 'Goa', 'bluepeakhotels.com', 75e7, 1100, 'usr_ishita'],
  ['Tejas Auto Ancillaries', 'Automotive', 'Prospect', 'Chennai', 'Tamil Nadu', 'tejasauto.in', 150e7, 2000, 'usr_farah'],
  ['Cloudnine IT Solutions', 'IT Services', 'Partner', 'Hyderabad', 'Telangana', 'cloudnineit.com', 30e7, 320, 'usr_aman'],
  ['GreenLeaf Organics', 'Retail', 'Prospect', 'Jaipur', 'Rajasthan', 'greenleaforganics.in', 12e7, 140, 'usr_farah'],
  ['Meridian Pharma Labs', 'Healthcare', 'Customer', 'Vadodara', 'Gujarat', 'meridianpharma.com', 280e7, 1900, 'usr_neha']
];

const FIRST = ['Arjun', 'Kavita', 'Rohit', 'Sunita', 'Vikas', 'Pooja', 'Manish', 'Anjali', 'Deepak', 'Ritu', 'Sandeep', 'Nisha', 'Karan', 'Meena', 'Harish', 'Shalini', 'Gaurav', 'Lata', 'Nitin', 'Prerna', 'Ajay', 'Swati', 'Yash', 'Tanvi', 'Mohit', 'Divya', 'Abhishek', 'Sneha', 'Varun', 'Komal', 'Rajesh', 'Bhavna', 'Ankit', 'Rekha'];
const LAST = ['Sharma', 'Iyer', 'Patil', 'Reddy', 'Joshi', 'Nair', 'Desai', 'Mehta', 'Kulkarni', 'Chopra', 'Rao', 'Bansal', 'Malhotra', 'Pillai', 'Saxena', 'Agarwal', 'Sinha', 'Ghosh'];
const TITLES = ['Purchase Manager', 'Head of Operations', 'IT Manager', 'Director', 'CFO', 'Facility Manager', 'Procurement Lead', 'General Manager', 'CEO', 'Project Manager', 'Admin Head', 'VP Technology'];
const DEPTS = ['Procurement', 'Operations', 'IT', 'Finance', 'Management', 'Administration'];
const CITIES: [string, string][] = [['Mumbai', 'Maharashtra'], ['Pune', 'Maharashtra'], ['Bengaluru', 'Karnataka'], ['Delhi', 'Delhi'], ['Hyderabad', 'Telangana'], ['Chennai', 'Tamil Nadu'], ['Ahmedabad', 'Gujarat'], ['Kolkata', 'West Bengal'], ['Jaipur', 'Rajasthan'], ['Lucknow', 'Uttar Pradesh'], ['Indore', 'Madhya Pradesh'], ['Kochi', 'Kerala']];
const LEAD_COMPANIES = ['Shree Balaji Textiles', 'Orbit Cold Chain', 'Pinnacle Infra Projects', 'Sunrise Public School', 'Aster Diagnostics', 'Royal Spice Exports', 'Vertex Engineering', 'Lotus Wellness Clinics', 'Metro Mall Developers', 'Silverline Pharma', 'Apex Warehousing', 'Kiran Agro Foods', 'Nova Polymers', 'Zenith Motors', 'Harbor Freight Movers', 'Sapphire Hotels', 'Crest Academy', 'Indus Steel Works', 'BrightPath Coaching', 'Evergreen Hospitals', 'Galaxy Electronics', 'Mahalaxmi Jewellers', 'Prime Packaging', 'Trident Chemicals', 'Om Sai Builders', 'Skyline Co-working', 'Rainbow Kids School', 'Delta Aviation Services'];
const USER_IDS = ['usr_neha', 'usr_rahul', 'usr_ishita', 'usr_aman', 'usr_farah', 'usr_siddharth'];

/** Small deterministic generator so the sample data is the same on every first load. */
function rng(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    return x / 4294967296;
  };
}

export function buildSeed(now: Date = new Date()): CrmData {
  const r = rng(20261229);
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(r() * arr.length)];
  const between = (a: number, b: number) => Math.round(a + r() * (b - a));
  const today = isoDay(now);
  const ago = (days: number, hours = 0) => new Date(now.getTime() - days * 86_400_000 - hours * 3_600_000).toISOString();
  const settings = defaultSettings();
  const domain = (company: string) => company.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 18);

  // Campaigns
  const campaignRows: [string, string, string, number, number, number, number, number, string, string][] = [
    // name, type, status, startOffset, length, budget, actualCost, expectedRevenue, audience, owner
    ['Smart Warehouse Webinar Series', 'Webinar', 'Completed', -120, 30, 250000, 232000, 4500000, 'Logistics and warehousing heads', 'usr_neha'],
    ['Q4 Hospital Automation Mailer', 'Email', 'Active', -45, 60, 80000, 52000, 2500000, 'Hospital administrators and CIOs', 'usr_siddharth'],
    ['India Retail Expo 2026', 'Trade Show', 'Completed', -75, 4, 600000, 640000, 9000000, 'Retail chain owners and operations heads', 'usr_ishita'],
    ['LinkedIn — Classroom Tech', 'Social Media', 'Active', -30, 75, 150000, 61000, 1800000, 'School trustees and principals', 'usr_aman'],
    ['Partner Referral Rewards', 'Referral Program', 'Active', -90, 180, 200000, 74000, 6000000, 'Channel partners and system integrators', 'usr_rahul'],
    ['Factory Automation Print Ads', 'Advertisement', 'Planning', 15, 45, 350000, 0, 3000000, 'Plant heads in auto and engineering clusters', 'usr_farah']
  ];
  const campaigns: Campaign[] = campaignRows.map(([name, type, status, off, len, budget, cost, rev, audience, owner], i) => {
    const start = addDays(today, off);
    const created = ago(Math.max(5, -off + 10));
    return {
      id: `cmp_${i + 1}`,
      name,
      type,
      status,
      startDate: start,
      endDate: addDays(start, len),
      budget,
      actualCost: cost,
      expectedRevenue: rev,
      expectedResponse: between(3, 12),
      targetAudience: audience,
      ownerId: owner,
      description: `${type} campaign targeting ${audience.toLowerCase()}.`,
      createdAt: created,
      updatedAt: created
    };
  });

  // Accounts
  const accounts: Account[] = ACCOUNTS_SEED.map(([name, industry, type, city, state, site, revenue, employees, owner], i) => {
    const created = ago(between(60, 400));
    return {
      id: `acc_${i + 1}`,
      name,
      industry,
      type,
      website: `https://www.${site}`,
      phone: `+91 ${between(20, 99)}${between(1000, 9999)} ${between(1000, 9999)}`,
      street: `${between(2, 220)}, ${pick(['MG Road', 'Industrial Estate', 'Business Park', 'Ring Road', 'Tech Park', 'Station Road'])}`,
      city,
      state,
      country: 'India',
      annualRevenue: revenue,
      employees,
      ownerId: owner,
      description: `${industry} ${type.toLowerCase()} based in ${city}.`,
      createdAt: created,
      updatedAt: ago(between(1, 40))
    };
  });

  // Contacts: 2 per account
  const contacts: Contact[] = [];
  let n = 0;
  accounts.forEach((a) => {
    for (let k = 0; k < 2; k++) {
      const first = FIRST[n % FIRST.length];
      const last = LAST[(n * 7) % LAST.length];
      const created = ago(between(20, 300));
      contacts.push({
        id: `con_${++n}`,
        firstName: first,
        lastName: last,
        accountId: a.id,
        title: TITLES[(n * 5) % TITLES.length],
        department: DEPTS[n % DEPTS.length],
        email: `${first.toLowerCase()}.${last.toLowerCase()}@${a.website.replace(/^https:\/\/www\./, '')}`,
        phone: `+91 ${between(70000, 99999)} ${between(10000, 99999)}`,
        mobile: `+91 ${between(70000, 99999)} ${between(10000, 99999)}`,
        source: pick(settings.leadSources),
        ownerId: a.ownerId,
        city: a.city,
        description: '',
        createdAt: created,
        updatedAt: ago(between(1, 30))
      });
    }
  });

  // Deals
  const dealRows: [number, string, number, string, number][] = [
    // account index, name, amount, stage, closing offset (days from today)
    [0, 'AMR Fleet Expansion — Phase 2', 4800000, 'Negotiation', 18],
    [0, 'Annual Maintenance Contract', 950000, 'Closed Won', -40],
    [1, 'Footfall Analytics — 20 Stores', 3600000, 'Proposal', 30],
    [1, 'Self-checkout Kiosks Pilot', 1400000, 'Closed Won', -12],
    [2, 'Delivery Robot Pilot', 2200000, 'Needs Analysis', 45],
    [3, 'Smart Classroom Kits — Phase 2', 5200000, 'Negotiation', 10],
    [3, 'Lecture Capture Upgrade', 780000, 'Closed Lost', -25],
    [4, 'Predictive Maintenance Sensors', 3100000, 'Proposal', 35],
    [5, 'Experience Centre Interactive Wall', 2600000, 'Closed Won', -60],
    [5, 'Site Office Video Conferencing', 640000, 'Qualification', 60],
    [6, 'Boardroom AV — Branch Offices', 1850000, 'Closed Won', -90],
    [6, 'Digital Signage Network', 2400000, 'Needs Analysis', 50],
    [7, 'Guest Room Automation', 3900000, 'Qualification', 75],
    [7, 'Lobby Video Wall', 1200000, 'Proposal', 22],
    [8, 'Paint Shop Vision Inspection', 6800000, 'Negotiation', -3],
    [9, 'Reseller Bundle — Q1', 1500000, 'Closed Won', -20],
    [10, 'Store Analytics Starter', 420000, 'Closed Lost', -35],
    [11, 'Lab Automation Robots', 7400000, 'Proposal', 40],
    [11, 'Cleanroom Monitoring', 1650000, 'Closed Won', -150],
    [2, 'Pharmacy Dispensing Automation', 2900000, 'Closed Lost', -70],
    [4, 'Shop-floor Andon Displays', 560000, 'Closed Won', -110],
    [8, 'AGV Line-side Delivery', 3300000, 'Qualification', 90]
  ];
  const deals: Deal[] = dealRows.map(([ai, name, amount, stage, off], i) => {
    const a = accounts[ai];
    const st = stageOf(settings, stage);
    const contact = contacts.find((c) => c.accountId === a.id) ?? null;
    const closing = addDays(today, off);
    const created = ago(Math.max(10, -off + between(20, 70)));
    return {
      id: `deal_${i + 1}`,
      name,
      accountId: a.id,
      contactId: contact?.id ?? null,
      amount,
      stage,
      probability: st.probability,
      closingDate: closing,
      ownerId: a.ownerId,
      type: a.type === 'Customer' && i % 3 !== 0 ? 'Existing Business' : 'New Business',
      source: pick(settings.leadSources),
      campaignId: i % 4 === 0 ? campaigns[i % campaigns.length].id : null,
      description: `${name} for ${a.name}.`,
      closedAt: st.kind === 'open' ? null : parseDay(closing).toISOString(),
      createdAt: created,
      updatedAt: ago(between(0, 15), between(1, 20))
    };
  });

  // Leads
  const statusPlan = ['New', 'New', 'Contacted', 'Contacted', 'Qualified', 'New', 'Contacted', 'Qualified', 'Not Qualified', 'New', 'Contacted', 'Lost', 'Qualified', 'New'];
  const leads: Lead[] = LEAD_COMPANIES.map((company, i) => {
    const first = FIRST[(i * 3 + 5) % FIRST.length];
    const last = LAST[(i * 5 + 3) % LAST.length];
    const [city, state] = CITIES[i % CITIES.length];
    const created = ago(between(0, 80), between(0, 23));
    const status = statusPlan[i % statusPlan.length];
    return {
      id: `lead_${i + 1}`,
      firstName: first,
      lastName: last,
      company,
      title: TITLES[(i * 7) % TITLES.length],
      email: i % 9 === 4 ? '' : `${first.toLowerCase()}@${domain(company)}.in`,
      phone: i % 7 === 3 ? '' : `+91 ${between(70000, 99999)} ${between(10000, 99999)}`,
      website: i % 3 === 0 ? `https://www.${domain(company)}.in` : '',
      source: settings.leadSources[i % settings.leadSources.length],
      status,
      rating: (['hot', 'warm', 'cold'] as LeadRating[])[i % 3],
      ownerId: USER_IDS[i % USER_IDS.length],
      industry: settings.industries[i % settings.industries.length],
      annualRevenue: between(5, 300) * 1e6,
      employees: between(20, 1500),
      city,
      state,
      campaignId: i % 3 === 0 ? campaigns[i % 5].id : null,
      description: `Interested in automation and AV solutions. Enquired via ${settings.leadSources[i % settings.leadSources.length].toLowerCase()}.`,
      converted: null,
      createdAt: created,
      updatedAt: created
    };
  });
  // Two leads that were already converted.
  ([[2, 1, 2], [5, 9, 15]] as [number, number, number][]).forEach(([li, ai, di]) => {
    const l = leads[li];
    const a = accounts[ai];
    const c = contacts.find((x) => x.accountId === a.id) as Contact;
    l.status = CONVERTED_STATUS;
    l.company = a.name;
    l.converted = { at: ago(between(10, 50)), contactId: c.id, accountId: a.id, dealId: deals[di].id };
  });

  // Activities
  const activities: Activity[] = [];
  const subjects: Record<ActivityType, string[]> = {
    task: ['Send revised proposal', 'Share case study deck', 'Prepare BOM and pricing', 'Follow up on PO', 'Update requirement notes', 'Send demo recording'],
    call: ['Discovery call', 'Pricing discussion', 'Follow-up call', 'Decision-maker intro call', 'Technical clarification call'],
    meeting: ['Product demo', 'Site visit', 'Negotiation meeting', 'Quarterly business review', 'Kick-off meeting']
  };
  const relTargets: { type: RelatedType; id: string; owner: string }[] = [
    ...deals.filter((d) => isOpenDeal(settings, d)).map((d) => ({ type: 'deal' as const, id: d.id, owner: d.ownerId })),
    ...leads.filter((l) => !l.converted).slice(0, 10).map((l) => ({ type: 'lead' as const, id: l.id, owner: l.ownerId })),
    ...contacts.slice(0, 8).map((c) => ({ type: 'contact' as const, id: c.id, owner: c.ownerId })),
    ...accounts.slice(0, 4).map((a) => ({ type: 'account' as const, id: a.id, owner: a.ownerId }))
  ];
  for (let i = 0; i < 38; i++) {
    const type = (['task', 'call', 'meeting'] as ActivityType[])[i % 3];
    const target = relTargets[i % relTargets.length];
    const offset = between(-12, 14);
    const done = offset < -2 ? r() < 0.75 : offset < 0 ? r() < 0.4 : false;
    const created = ago(Math.max(1, -offset + between(2, 10)));
    activities.push({
      id: `act_${i + 1}`,
      type,
      subject: pick(subjects[type]),
      description: '',
      dueDate: addDays(today, offset),
      dueTime: type === 'task' ? '' : `${String(between(10, 17)).padStart(2, '0')}:${pick(['00', '30'])}`,
      durationMinutes: type === 'task' ? 0 : pick([30, 45, 60]),
      location: type === 'meeting' ? pick(['Client office', 'Google Meet', 'Our experience centre', 'Zoom']) : '',
      ownerId: target.owner,
      priority: (['normal', 'high', 'normal', 'low'] as ActivityPriority[])[i % 4],
      status: done ? 'completed' : 'open',
      related: { type: target.type, id: target.id },
      completedAt: done ? ago(Math.max(0, -offset - 1)) : null,
      createdAt: created,
      updatedAt: created
    });
  }

  return { leads, contacts, accounts, deals, activities, campaigns, settings };
}
