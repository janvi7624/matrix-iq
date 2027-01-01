// Every MatrixIQ screen the staff chatbot can read besides tasks, leads and
// sales projects (those have their own tools). Client-safe: names and links
// only. What is read, and which fields, is in user/tools/screenReaders.ts.
//
// Left out on purpose: users, roles, module access, audit log, settings and
// configuration screens, trash, employee exit, analytics, performance review,
// staff feedback (opinions given in confidence) and the partner portal.
// Custom modules are read by look_up_custom (user/tools/customLookUp.ts).

type Names = { en: string; hi: string; gu: string };

interface ScreenDef {
  group: 'Sales' | 'Marketing' | 'Operations' | 'Technical (TMS)' | 'Partners & support' | 'HR' | 'Accounts' | 'Administration';
  label: string;
  help: string;
  /** In a sentence: "I can help with: …". */
  topic: Names;
  /** module_config keys: the person needs one of them. */
  modules: readonly string[];
  href: string;
}

const defs = {
  quotations: { group: 'Sales', label: 'Quotations', help: 'Number, client, products, total and status.', topic: { en: 'quotations', hi: 'कोटेशन', gu: 'ક્વોટેશન' }, modules: ['my-quotations'], href: '/my-quotations' },
  demos: { group: 'Sales', label: 'Demo schedule', help: 'Date, client, products, status and approvals.', topic: { en: 'demos', hi: 'डेमो', gu: 'ડેમો' }, modules: ['demo-schedule'], href: '/demo-schedule' },
  site_visits: { group: 'Sales', label: 'Site visits', help: 'Company, date, purpose and action plan.', topic: { en: 'site visits', hi: 'साइट विज़िट', gu: 'સાઇટ વિઝિટ' }, modules: ['site-visits'], href: '/site-visits' },
  clients: { group: 'Sales', label: 'Client Master', help: 'Client names, owners and number of projects.', topic: { en: 'clients', hi: 'क्लाइंट', gu: 'ક્લાયન્ટ' }, modules: ['client-master'], href: '/clients' },
  sales_billing: { group: 'Sales', label: 'Billing', help: 'Won deals with quoted and purchase order values.', topic: { en: 'billing', hi: 'बिलिंग', gu: 'બિલિંગ' }, modules: ['billing'], href: '/billing' },
  targets: { group: 'Sales', label: 'Sales targets', help: "Each person's target and achievement this month.", topic: { en: 'sales targets', hi: 'सेल्स टारगेट', gu: 'સેલ્સ ટાર્ગેટ' }, modules: ['targets'], href: '/targets' },
  vendors: { group: 'Sales', label: 'Vendor assessment', help: 'Company, categories and approval status.', topic: { en: 'vendor assessments', hi: 'वेंडर असेसमेंट', gu: 'વેન્ડર અસેસમેન્ટ' }, modules: ['vendor-assessment'], href: '/vendor-assessment' },
  prospects: { group: 'Sales', label: 'AI client acquisition', help: 'Prospect companies, status and score.', topic: { en: 'prospects', hi: 'प्रॉस्पेक्ट', gu: 'પ્રોસ્પેક્ટ' }, modules: ['ai-acquisition'], href: '/acquisition' },
  interior_designs: { group: 'Sales', label: 'Interior designs', help: 'Design, project, status and total.', topic: { en: 'interior designs', hi: 'इंटीरियर डिज़ाइन', gu: 'ઇન્ટિરિયર ડિઝાઇન' }, modules: ['interior-design'], href: '/interior/designs' },
  my_products: { group: 'Sales', label: 'My Products', help: 'Products you manage: name, SKU, brand, selling price. Never the cost price.', topic: { en: 'your products', hi: 'आपके प्रोडक्ट', gu: 'તમારા પ્રોડક્ટ' }, modules: ['product-manager'], href: '/product-manager' },
  product_managers: { group: 'Sales', label: 'Product Managers', help: "Each product manager's product count and pending, won and lost value.", topic: { en: 'product managers', hi: 'प्रोडक्ट मैनेजर', gu: 'પ્રોડક્ટ મેનેજર' }, modules: ['admin-product-managers'], href: '/admin/product-managers' },
  interior_catalogue: { group: 'Sales', label: 'Interior catalogue', help: 'Interior items: code, name, type, category, brand, unit, rate and GST.', topic: { en: 'interior catalogue', hi: 'इंटीरियर कैटलॉग', gu: 'ઇન્ટિરિયર કેટલોગ' }, modules: ['interior-catalogue'], href: '/interior/catalogue' },
  products: { group: 'Sales', label: 'Products', help: 'Name, SKU, brand, selling price and tax. Never the cost price.', topic: { en: 'products', hi: 'प्रोडक्ट', gu: 'પ્રોડક્ટ' }, modules: ['quotation', 'product-master'], href: '/quotation' },
  marketing_requests: { group: 'Marketing', label: 'Marketing requests', help: 'Request, type, status and needed-by date.', topic: { en: 'marketing requests', hi: 'मार्केटिंग रिक्वेस्ट', gu: 'માર્કેટિંગ રિક્વેસ્ટ' }, modules: ['marketing-requests'], href: '/marketing-requests' },
  materials: { group: 'Marketing', label: 'Materials', help: 'Names of brochures, datasheets and other files. Not the files.', topic: { en: 'marketing materials', hi: 'मार्केटिंग मटीरियल', gu: 'માર્કેટિંગ મટિરિયલ' }, modules: ['materials'], href: '/materials' },
  po_register: { group: 'Operations', label: 'PO Register', help: 'PO number, customer, quantities and order status.', topic: { en: 'purchase orders', hi: 'परचेज़ ऑर्डर', gu: 'પરચેઝ ઓર્ડર' }, modules: ['po-register'], href: '/po-register' },
  delivery_challans: { group: 'Operations', label: 'Delivery challans', help: 'DC number, client, items and return date.', topic: { en: 'delivery challans', hi: 'डिलीवरी चालान', gu: 'ડિલિવરી ચલણ' }, modules: ['backoffice'], href: '/backoffice' },
  tms_projects: { group: 'Technical (TMS)', label: 'Technical projects', help: 'Project, manager, progress and deadline. Not the budget.', topic: { en: 'technical projects', hi: 'टेक्निकल प्रोजेक्ट', gu: 'ટેકનિકલ પ્રોજેક્ટ' }, modules: ['tms-projects'], href: '/tms/projects' },
  bom_requests: { group: 'Technical (TMS)', label: 'BOM requests', help: 'Item, quantity, estimated cost and approval.', topic: { en: 'BOM requests', hi: 'BOM रिक्वेस्ट', gu: 'BOM રિક્વેસ્ટ' }, modules: ['tms-bom-requests'], href: '/tms/bom-requests' },
  procurement: { group: 'Technical (TMS)', label: 'Procurement', help: 'Item, vendor, cost, purchase and delivery status.', topic: { en: 'procurement', hi: 'प्रोक्योरमेंट', gu: 'પ્રોક્યોરમેન્ટ' }, modules: ['tms-procurement'], href: '/tms/procurement' },
  sold_projects: { group: 'Technical (TMS)', label: 'My sold projects', help: 'Technical status of projects you (or your team) sold. Not the budget.', topic: { en: 'your sold projects', hi: 'आपके बेचे प्रोजेक्ट', gu: 'તમારા વેચેલા પ્રોજેક્ટ' }, modules: ['my-sold-projects'], href: '/tms/my-sold-projects' },
  completed_projects: { group: 'Technical (TMS)', label: 'Completed projects', help: 'Delivered technical projects: client, manager and close date.', topic: { en: 'completed projects', hi: 'पूरे हुए प्रोजेक्ट', gu: 'પૂર્ણ થયેલા પ્રોજેક્ટ' }, modules: ['tms-completed-projects'], href: '/tms/completed-projects' },
  partners: { group: 'Partners & support', label: 'Partners', help: 'Company, territory and status. Never bank, PAN or GST details.', topic: { en: 'partners', hi: 'पार्टनर', gu: 'પાર્ટનર' }, modules: ['partners', 'partner-workspace'], href: '/partners' },
  partner_quotes: { group: 'Partners & support', label: 'Partner quotation requests', help: 'Partner, project, products and status.', topic: { en: 'partner quotation requests', hi: 'पार्टनर कोटेशन रिक्वेस्ट', gu: 'પાર્ટનર ક્વોટેશન રિક્વેસ્ટ' }, modules: ['quotation-requests'], href: '/quotation-requests' },
  support_tickets: { group: 'Partners & support', label: 'Support tickets', help: 'Ticket, customer, product, priority and status.', topic: { en: 'support tickets', hi: 'सपोर्ट टिकट', gu: 'સપોર્ટ ટિકિટ' }, modules: ['support-tickets'], href: '/support' },
  employees: { group: 'HR', label: 'Employees', help: 'Name, designation and department. Never phone or email.', topic: { en: 'employees', hi: 'कर्मचारी', gu: 'કર્મચારી' }, modules: ['hr-employees'], href: '/hr/employees' },
  my_daily_reports: { group: 'HR', label: 'My daily reports', help: 'Which of your own reports are filed, late or missing.', topic: { en: 'your daily reports', hi: 'आपकी डेली रिपोर्ट', gu: 'તમારા ડેઇલી રિપોર્ટ' }, modules: ['daily-report'], href: '/daily-reports' },
  team_daily_reports: { group: 'HR', label: 'Team daily reports', help: 'Who filed on a day and who did not.', topic: { en: 'team daily reports', hi: 'टीम की डेली रिपोर्ट', gu: 'ટીમના ડેઇલી રિપોર્ટ' }, modules: ['team-daily-reports'], href: '/daily-reports/team' },
  travel: { group: 'HR', label: 'Travel schedule', help: 'Trip, dates, purpose, status and cost.', topic: { en: 'travel requests', hi: 'ट्रैवल रिक्वेस्ट', gu: 'ટ્રાવેલ રિક્વેસ્ટ' }, modules: ['travel-schedule'], href: '/travel-schedule' },
  reimbursements: { group: 'HR', label: 'My reimbursements', help: "The person's own claims only.", topic: { en: 'your reimbursements', hi: 'आपके रीइम्बर्समेंट', gu: 'તમારા રીઇમ્બર્સમેન્ટ' }, modules: ['reimbursement'], href: '/reimbursement' },
  admin_expenses: { group: 'HR', label: 'Admin expenses', help: 'Date, description, amount and people.', topic: { en: 'admin expenses', hi: 'एडमिन खर्च', gu: 'એડમિન ખર્ચ' }, modules: ['admin-expenses'], href: '/admin-expenses' },
  office_expenses: { group: 'HR', label: 'Office operation expenses', help: 'Date, item, amount and office.', topic: { en: 'office expenses', hi: 'ऑफिस खर्च', gu: 'ઓફિસ ખર્ચ' }, modules: ['office-operation-expenses'], href: '/office-operation-expenses' },
  assets: { group: 'HR', label: 'Assets', help: 'Who holds which asset, serial number and condition.', topic: { en: 'company assets', hi: 'कंपनी एसेट', gu: 'કંપની એસેટ' }, modules: ['hr-assets'], href: '/hr/assets' },
  appreciations: { group: 'HR', label: 'Employee appreciation', help: 'Employee, category and status. Never the reward amount.', topic: { en: 'employee appreciation', hi: 'कर्मचारी सराहना', gu: 'કર્મચારી પ્રશંસા' }, modules: ['hr-appreciation'], href: '/hr/appreciation' },
  hiring_jobs: { group: 'HR', label: 'Hiring: jobs', help: 'Open positions: title, department, location, vacancies, deadline and status. Never salary.', topic: { en: 'job openings', hi: 'जॉब ओपनिंग', gu: 'જોબ ઓપનિંગ' }, modules: ['hr-hiring'], href: '/hr/hiring' },
  hiring_candidates: { group: 'HR', label: 'Hiring: candidates', help: 'Candidate, job, stage, AI score and source. Never phone, email or resume.', topic: { en: 'candidates', hi: 'कैंडिडेट', gu: 'ઉમેદવાર' }, modules: ['hr-hiring'], href: '/hr/hiring' },
  interviews: { group: 'HR', label: 'Hiring: interviews', help: 'Candidate, job, round, date, mode, interviewers and status.', topic: { en: 'interviews', hi: 'इंटरव्यू', gu: 'ઇન્ટરવ્યૂ' }, modules: ['hr-hiring'], href: '/hr/hiring' },
  hr_expense_report: { group: 'HR', label: 'HR expense report', help: 'Expense totals per employee for a period.', topic: { en: 'the HR expense report', hi: 'HR खर्च रिपोर्ट', gu: 'HR ખર્ચ રિપોર્ટ' }, modules: ['hr-reports'], href: '/hr/reports' },
  celebrations: { group: 'HR', label: 'Company celebration', help: 'Celebration albums and how many photos or videos each has.', topic: { en: 'company celebrations', hi: 'कंपनी सेलिब्रेशन', gu: 'કંપની સેલિબ્રેશન' }, modules: ['hr-celebrations'], href: '/hr/celebrations' },
  festivals: { group: 'HR', label: 'Festivals', help: 'Festival names and dates.', topic: { en: 'festivals', hi: 'त्योहार', gu: 'તહેવાર' }, modules: ['hr-festivals'], href: '/hr/festivals' },
  knowledge: { group: 'Administration', label: 'AI knowledge', help: 'Approved product knowledge: title, kind, status and review date.', topic: { en: 'AI knowledge', hi: 'AI नॉलेज', gu: 'AI નોલેજ' }, modules: ['ai-knowledge'], href: '/ai/knowledge' },
  customizations: { group: 'Administration', label: 'Customization requests', help: 'Number, title, category, priority, status and ETA. Never pricing.', topic: { en: 'customization requests', hi: 'कस्टमाइज़ेशन रिक्वेस्ट', gu: 'કસ્ટમાઇઝેશન રિક્વેસ્ટ' }, modules: ['customization-requests'], href: '/admin/customizations' },
  departments: { group: 'Administration', label: 'Departments', help: 'Department names, status and managers.', topic: { en: 'departments', hi: 'विभाग', gu: 'વિભાગ' }, modules: ['department-master'], href: '/admin/departments' },
  payments: { group: 'Accounts', label: 'Payments', help: 'Unpaid items: payee, amount, due date and status. Never bank details.', topic: { en: 'payments', hi: 'पेमेंट', gu: 'પેમેન્ટ' }, modules: ['accounts-payments'], href: '/accounts/payments' }
} as const satisfies Record<string, ScreenDef>;

export type ChatScreenKey = keyof typeof defs;
export const CHAT_SCREENS: Record<ChatScreenKey, ScreenDef> = defs;
export const CHAT_SCREEN_KEYS = Object.keys(defs) as ChatScreenKey[];
export const isChatScreen = (k: string): k is ChatScreenKey => Object.hasOwn(defs, k);

/** On/off switches in Admin > AI > Chatbot: the first three, then one per screen. */
export type ChatModuleKey = 'tasks' | 'leads' | 'projects' | ChatScreenKey | 'custom_modules';
export const CHAT_MODULE_KEYS: ChatModuleKey[] = ['tasks', 'leads', 'projects', ...CHAT_SCREEN_KEYS, 'custom_modules'];
export type ChatModuleSwitches = Record<ChatModuleKey, boolean>;

export interface ChatModuleRow {
  key: ChatModuleKey;
  label: string;
  help: string;
}
const rowsOf = (group: string): ChatModuleRow[] => CHAT_SCREEN_KEYS.filter((k) => CHAT_SCREENS[k].group === group).map((key) => ({ key, label: CHAT_SCREENS[key].label, help: CHAT_SCREENS[key].help }));
/** The switches as shown on screen: Admin > AI > Chatbot and Platform > Organizations > Chatbot. */
export const CHAT_MODULE_GROUPS: { title: string; rows: ChatModuleRow[] }[] = [
  { title: 'Tasks', rows: [{ key: 'tasks', label: 'Tasks', help: 'My tasks, team tasks and technical tasks.' }] },
  {
    title: 'Sales',
    rows: [
      { key: 'leads', label: 'Leads and follow-ups', help: 'Leads, follow-ups and lead counts.' },
      { key: 'projects', label: 'Sales projects', help: 'Projects from the Project Dashboard.' },
      ...rowsOf('Sales')
    ]
  },
  ...[...new Set(CHAT_SCREEN_KEYS.map((k) => CHAT_SCREENS[k].group))].filter((g) => g !== 'Sales').map((title) => ({ title, rows: rowsOf(title) })),
  { title: 'Custom modules', rows: [{ key: 'custom_modules', label: 'Custom modules', help: 'Every module built in Custom Module Builder, including new ones. Phone, email, file, bank, salary and similar fields are never read.' }] }
];

/** Everything not explicitly true is off. */
export function moduleSwitches(on: Record<string, unknown> = {}): ChatModuleSwitches {
  return Object.fromEntries(CHAT_MODULE_KEYS.map((k) => [k, on[k] === true])) as ChatModuleSwitches;
}
