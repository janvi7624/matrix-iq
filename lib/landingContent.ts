// All copy for the public landing page (/) and /request-demo, in one place so
// wording can change without touching layout. Claims here were checked
// against the software (see the MatrixIQ brief) — keep it that way: do not
// advertise attendance/leave management or SLA escalation emails, and do not
// add client names, logos or quotes a client has not approved.

import { TRIAL_DAYS } from './plans';

export const SITE = {
  url: 'https://matrix-iq.nantatech.com',
  company: 'NANTA TECH LIMITED',
  addressLines: [
    "204–207, 2nd Floor, 'F' Block, Shivalik Sharda Harmony",
    'Above Chelvies Coffee, Panjarapole Crossroads, Ambawadi',
    'Ahmedabad 380015, India'
  ],
  addressOneLine:
    "204–207, 2nd Floor, 'F' Block, Shivalik Sharda Harmony, Above Chelvies Coffee, Panjarapole Crossroads, Ambawadi, Ahmedabad 380015, India",
  phoneDisplay: '+91 99090 41679',
  phoneHref: 'tel:+919909041679',
  whatsappUrl: 'https://wa.me/919909041679?text=Hello%2C%20I%20would%20like%20to%20know%20more%20about%20MatrixIQ.',
  email: 'contact@nantatech.com',
  companyUrl: 'https://nantatech.com',
  // The company's own profiles, as linked from nantatech.com (checked Dec 2026).
  profiles: [
    { label: 'LinkedIn', url: 'https://www.linkedin.com/company/nanta-technologies' },
    { label: 'YouTube', url: 'https://www.youtube.com/@NantaTechLimited' },
    { label: 'Instagram', url: 'https://www.instagram.com/nantatechlimited/' },
    { label: 'Facebook', url: 'https://www.facebook.com/profile.php?id=61584788514109' },
    { label: 'X', url: 'https://x.com/Nanta_Tech' }
  ],
  mapsUrl:
    'https://www.google.com/maps/search/?api=1&query=Shivalik+Sharda+Harmony+Panjarapole+Crossroads+Ambawadi+Ahmedabad+380015',
  seoTitle: 'Business Management Software for Sales, Projects & Operations | MatrixIQ',
  seoDescription:
    'MatrixIQ connects CRM, quotations, project delivery, procurement, partner portals and finance for project-based businesses in India. Book a demo.'
};

// The public header menu. An `id` is a section of the home page.
export const SITE_NAV: { label: string; href: string; id?: string }[] = [
  { label: 'Home', href: '/', id: 'top' },
  { label: 'Modules', href: '/#modules', id: 'modules' },
  { label: 'How it works', href: '/#flow', id: 'flow' },
  { label: 'Features', href: '/features' },
  { label: 'Pricing', href: '/pricing' }
];

export const HERO = {
  badge: 'AI-powered business platform',
  title: ['Every process,', 'connected.'],
  category: 'Business management software for project-based businesses in India.',
  lead:
    'MatrixIQ brings sales, delivery, people and money into one system, so every lead, task, approval and payment has an owner, a status and a history.',
  chaos: ['Spreadsheets', 'Chats', 'Emails', 'Sticky notes', 'Follow-ups', 'Approvals']
};

export const DEPARTMENTS = [
  { key: 'sales', label: 'Sales & CRM' },
  { key: 'ai', label: 'AI' },
  { key: 'tech', label: 'Delivery' },
  { key: 'partners', label: 'Partners' },
  { key: 'hr', label: 'HR' },
  { key: 'accounts', label: 'Accounts' },
  { key: 'marketing', label: 'Marketing' },
  { key: 'leaders', label: 'Leadership' }
] as const;

export const CONNECTED = {
  eyebrow: 'One platform',
  title: 'Every department, finally on the same page.',
  body:
    'When one team finishes, the next team has what it needs. A won deal is handed to delivery as a project. An approved bill goes to accounts for payment. A missed report sends a reminder.',
  stats: [
    { value: '40+', label: 'connected modules' },
    { value: '1', label: 'source of truth' },
    { value: '7', label: 'steps, from first lead to final payment' }
  ],
  // Shown as floating bubbles in the "40+ connected modules" card — real
  // modules from the app, a sample rather than the full list.
  modules: [
    'Leads & CRM',
    'Quotations',
    'Projects',
    'TMS',
    'Daily reports',
    'Reimbursements',
    'Office expenses',
    'Payments',
    'Purchase orders',
    'Delivery challans',
    'Demos',
    'Site visits',
    'Installation',
    'Travel',
    'Support tickets',
    'Marketing requests',
    'Festival campaigns',
    'Partner portal',
    'Vendor assessment',
    'Materials',
    'Sales targets',
    'Analytics',
    'Custom modules'
  ],
  modulesMore: 'and more'
};

export interface ModuleCard {
  icon: string;
  title: string;
  body: string;
  points: string[];
}

export const MODULES: ModuleCard[] = [
  {
    icon: 'target',
    title: 'Sales & CRM',
    body: 'Capture every lead and walk it to the close.',
    points: ['Scan a business card on your phone', 'Facebook & Instagram ad leads land automatically', 'Pipeline from prospect to commit', 'Duplicate-client warnings as you type']
  },
  {
    icon: 'sparkles',
    title: 'AI lead intelligence',
    body: 'Know which lead to call next — and what to say.',
    points: ['Reads every inquiry and scores intent', 'Suggests the next best action', 'Drafts a ready reply', 'Answers from your company knowledge']
  },
  {
    icon: 'file',
    title: 'Quotations & demos',
    body: 'Professional quotes and demos without the back-and-forth.',
    points: ['Smart product estimators', 'Versions, follow-ups, branded PDF & Excel', 'Demo approvals → dispatch → return', 'Delivery challans built in']
  },
  {
    icon: 'handshake',
    title: 'Partner portal',
    body: 'Your channel partners, plugged straight in.',
    points: ['Own login and team logins', 'Submit leads, request quotes, book demos', 'Support tickets with SLA timers', 'Marketing materials on tap']
  },
  {
    icon: 'layers',
    title: 'Project delivery',
    body: 'Won deals move straight into execution.',
    points: ['Phases, tasks and deadlines', 'BOM approvals and procurement', 'Sales can watch what they sold', 'Deadline-extension approvals']
  },
  {
    icon: 'calendar',
    title: 'Tasks & daily reports',
    body: 'Everyone knows what to do — and leaders know it got done.',
    points: ['Department-specific report formats', 'Rows that fill themselves from real work', 'Automatic reminders and escalation', 'Team tasks and planner']
  },
  {
    icon: 'users',
    title: 'HR, expenses & culture',
    body: 'Expenses, travel and recognition, with the right approvals.',
    points: ['Reimbursements: manager → HR → accounts', 'Travel, office and admin expenses', 'Employee appreciation wall', 'Birthdays, anniversaries & festivals']
  },
  {
    icon: 'chart',
    title: 'Leadership & analytics',
    body: 'The whole company on one screen.',
    points: ['Department health traffic lights', 'Targets vs achievement', 'Performance reviews', 'One-click executive report']
  }
];

export const FLOW = {
  eyebrow: 'How it flows',
  title: 'From first lead to final payment.',
  body: 'Follow one opportunity through MatrixIQ. Each step hands over to the next team — with approvals, emails and records created for you.',
  steps: [
    { title: 'Lead', body: 'Card scan, ad form or website — captured and assigned.' },
    { title: 'Project', body: 'Becomes a tracked opportunity with an owner.' },
    { title: 'Demo', body: 'Approved, dispatched and returned on record.' },
    { title: 'Quotation', body: 'Built, versioned and sent as a branded PDF.' },
    { title: 'Purchase order', body: 'Logged against the deal, terms and all.' },
    { title: 'Delivery', body: 'Handed to the technical team as a project.' },
    { title: 'Billing & payment', body: 'Billed, approved and paid — fully traceable.' }
  ]
};

export const CONTROL = {
  eyebrow: 'Secure & in control',
  title: 'Everyone sees exactly what they should.',
  items: [
    { icon: 'shield', title: 'Role & department access', body: 'Permissions per role, per department and per tab.' },
    { icon: 'history', title: 'Full audit trail', body: 'Every status change, by whom and when.' },
    { icon: 'lock', title: 'Secure sessions', body: 'Session timeouts, login history and remote sign-out.' },
    { icon: 'stamp', title: 'Protected documents', body: 'Downloads are stamped with the downloader’s name.' },
    { icon: 'blocks', title: 'Build without code', body: 'Create new modules and fields in minutes.' },
    { icon: 'phone', title: 'Works everywhere', body: 'Desktop, tablet and phone — installs like an app.' }
  ]
};

// Real screens of MatrixIQ holding made-up sample data (public/product/).
export const PRODUCT = {
  eyebrow: 'See it working',
  title: 'This is what your team opens every morning.',
  body: 'Real MatrixIQ screens, filled with sample data.',
  screens: [
    { key: 'dashboard', label: 'Dashboard', alt: 'MatrixIQ dashboard with total leads, active projects, open quotation value and department health', body: 'Leads, projects, quotation value and department health on one screen.' },
    { key: 'sales', label: 'Sales pipeline', alt: 'MatrixIQ sales project dashboard with projects by status, win and loss, and pipeline value', body: 'Every deal by status, with win rate and pipeline value.' },
    { key: 'quotations', label: 'Quotations', alt: 'MatrixIQ quotations overview with totals, status bars and recent quotations', body: 'What was sent, what was approved and what needs a follow-up.' },
    { key: 'project', label: 'Project delivery', alt: 'A MatrixIQ technical project with its progress, tasks, team, deadline and budget', body: 'Progress, tasks, team, BOM and deadline of one project.' }
  ]
};

// Same four industries as INDUSTRY_OPTIONS below.
export const AUDIENCE = {
  eyebrow: 'Who it is for',
  title: 'Made for companies that sell and deliver projects.',
  items: [
    { icon: 'monitor', title: 'AV & automation', body: 'Site visits, product estimators, demos, branded quotations and installation in one flow.' },
    { icon: 'robot', title: 'Robotics', body: 'Demo approvals, dispatch and return, partner enquiries and after-sales support tickets.' },
    { icon: 'factory', title: 'Manufacturing & engineering', body: 'BOM approvals, procurement, purchase orders and delivery challans against each project.' },
    { icon: 'server', title: 'IT & technology services', body: 'Lead scoring, quotations, project tasks and daily reports for every team.' }
  ]
};

/** The page for people searching by category, not by our name. Same words wherever it is linked. */
export const CATEGORY_LINK = { label: 'Business management software for project-based businesses', href: '/business-management-software-india' };

/** How a new customer starts. Shown on About and on the category page. */
export const GETTING_STARTED = [
  'A 30-minute demo, using your own sales and delivery process as the example.',
  'A guided trial with the modules you selected, so your team can use real data.',
  'A review of your product catalog and pricing rules, so the estimators match what you sell.',
  'Your administrator adds users and decides what each role and department can see.'
];

export const PRICING_TEASER = {
  eyebrow: 'Pricing',
  title: 'Pay only for the modules you need.',
  body: 'Choose your modules, then add your users and storage. The calculator shows the price before you talk to anyone.',
  points: [`${TRIAL_DAYS}-day guided trial with your own data`, 'Pay monthly or yearly', 'Change your modules later and keep your data'],
  primary: 'Work out your price'
};

export const HOME_FAQ: { q: string; a: string }[] = [
  { q: 'Do we have to take every module?', a: 'No. You choose the modules you want. A few, such as user and role management, come with every organization and cost nothing extra.' },
  { q: 'Can we try it first?', a: `Yes. Every new organization gets a ${TRIAL_DAYS}-day guided trial with the modules it selected, so your team can use real data before the first invoice.` },
  { q: 'Who can see our data?', a: 'Each organization’s records are kept separate. Inside your company, people see only what their role and department allow, and status changes are recorded with who made them and when.' },
  { q: 'Does it work on a phone?', a: 'Yes. MatrixIQ works in any modern browser on desktop, tablet and mobile, with no app store installation required. For quick access, select “Add to Home Screen” from your browser menu to launch MatrixIQ directly from your device.' },
  { q: 'Can it match the way we work?', a: 'Yes. Your administrator can set roles and permissions, and create new modules and fields without code. You can also ask us to build something for your organization.' }
];

export const FINAL_CTA = {
  title: 'See MatrixIQ on your own workflow.',
  body: 'Book a 30-minute walkthrough. We will map your sales, delivery and back-office process onto MatrixIQ — live.',
  primary: 'Request a demo',
  secondary: 'Login'
};

export const INTEREST_OPTIONS = [
  'Sales & CRM',
  'AI lead intelligence',
  'Quotations & demos',
  'Partner portal',
  'Project delivery',
  'Tasks & daily reports',
  'HR & expenses',
  'Analytics'
];

export const TEAM_SIZE_OPTIONS = ['1–10', '11–50', '51–200', '201–500', '500+'];

// What the VISITOR's company does — deliberately NOT the same vocabulary as
// lib/types.ts's DomainKey ('av' | 'robotics' | 'ai' | 'si' | 'visitiq'),
// which describes what NANTA sells and is what lead.interests filters on.
// Mixing the two would corrupt that filter, which is why a website enquiry's
// answers are stored in their own web_* columns.
//
// Kept short on purpose: five options complete better than twelve, and each
// one here is actionable — the first two are the beachhead segment, the next
// two its adjacencies, and anything else self-selects into 'Other'.
export const INDUSTRY_OPTIONS = [
  'AV & automation',
  'Robotics',
  'Manufacturing & engineering',
  'IT & technology services',
  'Other'
];
