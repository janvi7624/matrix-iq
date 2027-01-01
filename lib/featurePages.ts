// Content for the public product pages (/features/<slug>).
//
// Every claim here was checked against implemented code (Dec 2026 audit):
// only describe what a customer can actually use. Deliberately NOT claimed:
// AI business-card reading (the scanner is OCR + rules, reviewed by the user),
// a quotation approval chain (quotes have status tracking only), online
// payments / a payment gateway (payments are tracked internally), WhatsApp or
// any integration not in code. AI lead scoring is an optional, admin-enabled
// feature and is described that way.
//
// Keyword targets per page are research hypotheses (no live search-volume
// data was available) — see `keywords`.

export interface FeaturePageContent {
  slug: string;
  navLabel: string;
  /** One line for cards on /features and "connected modules". */
  summary: string;
  seoTitle: string;
  seoDescription: string;
  keywords: string[];
  eyebrow: string;
  h1: [string, string];
  lead: string;
  flowTitle: string;
  flow: { title: string; body: string }[];
  problemTitle: string;
  problems: { title: string; body: string }[];
  featuresTitle: string;
  features: { title: string; body: string }[];
  audience: { role: string; gets: string }[];
  benefits: string[];
  faq: { q: string; a: string }[];
  ctaTitle: string;
  related: string[];
}

export const FEATURE_PAGES: FeaturePageContent[] = [
  {
    slug: 'crm',
    navLabel: 'CRM & Lead Management',
    summary: 'Capture leads from events, ads and imports, assign them, and follow every one up.',
    seoTitle: 'CRM & Lead Management Software for B2B Sales | MatrixIQ',
    seoDescription:
      'MatrixIQ CRM captures leads from business cards, Facebook & Instagram lead ads and CSV imports, assigns them to reps, tracks follow-ups and site visits, and turns qualified leads into projects.',
    keywords: ['CRM software', 'lead management software', 'sales CRM for B2B', 'lead capture app', 'Facebook lead ads CRM integration', 'sales follow-up tracker'],
    eyebrow: 'Sales & CRM',
    h1: ['Every lead captured,', 'every follow-up done.'],
    lead:
      'MatrixIQ brings leads from trade shows, ad campaigns and spreadsheets into one list, routes each to the right salesperson, and keeps the follow-ups moving until the lead becomes a project — or is closed with a reason.',
    flowTitle: 'How a lead moves',
    flow: [
      { title: 'Capture', body: 'Scan a card, import a CSV, or receive Meta ad leads automatically.' },
      { title: 'Assign', body: 'A sales manager routes it to a rep — or a rep claims it.' },
      { title: 'Call & log', body: 'The rep calls and records the outcome or a call-back date.' },
      { title: 'Follow up', body: 'Due follow-ups appear on the rep’s daily sheet.' },
      { title: 'Convert', body: 'A suitable lead becomes a tracked sales project.' }
    ],
    problemTitle: 'Leads go cold in inboxes and spreadsheets.',
    problems: [
      { title: 'Cards pile up after events', body: 'Business cards from an expo sit in a drawer for a week before anyone types them in.' },
      { title: 'Nobody owns the lead', body: 'Ad leads arrive in one inbox and nobody is sure who should call them.' },
      { title: 'Follow-ups depend on memory', body: 'Call-backs promised to a customer are forgotten when the rep gets busy.' }
    ],
    featuresTitle: 'Lead management that runs itself.',
    features: [
      { title: 'Business-card scanning', body: 'Photograph a card on your phone; the text is read and the fields filled for you to check and save.' },
      { title: 'Bulk import', body: 'Import leads from a CSV file or several card photos at once, with a review step before anything is saved.' },
      { title: 'Facebook & Instagram lead ads', body: 'Connect your Meta lead forms and new leads arrive in MatrixIQ automatically, with campaign and form details.' },
      { title: 'Assignment & claiming', body: 'Managers assign leads in bulk or one by one; unassigned and unattended leads are always visible.' },
      { title: 'Call outcomes & call-backs', body: 'Log whether a lead is suitable, not suitable or needs a call-back on a set date.' },
      { title: 'Daily follow-up sheet', body: 'Each rep sees today’s follow-ups, call-backs and quotations due, with a line to record feedback.' },
      { title: 'Client master & site visits', body: 'One record per client with contacts, plus site-visit reports with an update log over time.' },
      { title: 'Lead analytics', body: 'Leads by source, by salesperson and by outcome — and CSV export when you need it.' }
    ],
    audience: [
      { role: 'Sales representatives', gets: 'A clear daily list of who to call and what was promised.' },
      { role: 'Sales managers', gets: 'Assignment controls and a per-salesperson view of calls, conversions and pending work.' },
      { role: 'Marketing teams', gets: 'Ad and event leads that reach a salesperson the same day.' }
    ],
    benefits: [
      'No lead lost between an event and the CRM',
      'Every lead has an owner',
      'Follow-ups surface on the right day automatically',
      'Qualified leads become projects without re-typing'
    ],
    faq: [
      { q: 'Can MatrixIQ import leads from Facebook and Instagram ads?', a: 'Yes. An administrator connects your Meta lead forms, and leads submitted through them are created in MatrixIQ automatically with their campaign and form names.' },
      { q: 'How does business-card scanning work?', a: 'You photograph the card in the browser on your phone or computer. The text is read and placed into the lead fields, and you check and correct them before saving.' },
      { q: 'Can a manager see what each salesperson has done?', a: 'Yes. The leads overview shows, per salesperson, how many leads they captured and own, how many were called, found suitable or converted, and which call-backs are due.' },
      { q: 'What happens when a lead is qualified?', a: 'A lead marked suitable becomes a sales project, carrying its details across, so the opportunity is tracked through quotation, demo and purchase order.' }
    ],
    ctaTitle: 'See your own lead flow in MatrixIQ.',
    related: ['quotation-management', 'project-management', 'workflow-automation']
  },
  {
    slug: 'quotation-management',
    navLabel: 'Quotation Management',
    summary: 'Build accurate quotations with product estimators, versions and follow-ups.',
    seoTitle: 'Quotation Management Software for Configurable Products | MatrixIQ',
    seoDescription:
      'Create professional quotations in MatrixIQ: configurable product estimators, quotation versions and revisions, status and follow-up tracking, Excel export, and quotations shared with channel partners.',
    keywords: ['quotation management software', 'quotation software', 'quote builder for B2B', 'sales quotation tracking', 'product configurator quotation', 'quotation follow-up'],
    eyebrow: 'Quotations',
    h1: ['Quotations that are', 'right the first time.'],
    lead:
      'Product estimators work out the configuration and price, every revision is kept as a version, and each quotation carries its status and follow-ups — so sales never sends a stale or inconsistent price.',
    flowTitle: 'From requirement to quotation',
    flow: [
      { title: 'Estimate', body: 'Pick a product estimator and enter the customer’s requirement.' },
      { title: 'Build', body: 'Line items and totals are assembled into the quotation.' },
      { title: 'Revise', body: 'Every change is saved as a new version.' },
      { title: 'Follow up', body: 'Track status and log each follow-up with the customer.' },
      { title: 'Next step', body: 'Move the deal to a demo or on to a purchase order.' }
    ],
    problemTitle: 'Pricing complex products by spreadsheet is slow and risky.',
    problems: [
      { title: 'Configurations are hard to price', body: 'Technical products need sizes, quantities and accessories worked out before a price is possible.' },
      { title: 'Versions get mixed up', body: 'Several revised files go back and forth and nobody is sure which one the customer has.' },
      { title: 'Quotes are sent and forgotten', body: 'Without follow-up tracking, a sent quotation quietly goes cold.' }
    ],
    featuresTitle: 'Everything around a quotation, in one place.',
    features: [
      { title: 'Configurable product estimators', body: 'Guided estimators calculate configuration and pricing for your product lines before the quote is written.' },
      { title: 'Versions & revisions', body: 'Revise a quotation and the earlier versions stay on record with their dates.' },
      { title: 'Status & follow-ups', body: 'See which quotations are open, and log every follow-up conversation against them.' },
      { title: 'Excel and document export', body: 'Export quotations to Excel and produce a formatted proposal for the customer.' },
      { title: 'Product catalog', body: 'Products and prices are maintained centrally, so every salesperson quotes from the same list.' },
      { title: 'Partner quotation requests', body: 'Channel partners request a price through their portal; your team prepares the quotation or declines with a reason.' }
    ],
    audience: [
      { role: 'Sales teams', gets: 'Faster, consistent quotations without rebuilding spreadsheets.' },
      { role: 'Sales managers', gets: 'Visibility of every open quotation and its follow-ups.' },
      { role: 'Channel partners', gets: 'A direct way to request and receive quotations.' }
    ],
    benefits: [
      'One product list and pricing for everyone',
      'A full revision history per quotation',
      'No sent quotation forgotten',
      'Quotes connected to the project, demo and purchase order'
    ],
    faq: [
      { q: 'Does MatrixIQ keep earlier versions of a quotation?', a: 'Yes. Each revision is saved as a new version, and earlier versions remain available on the quotation’s history.' },
      { q: 'Can quotations be exported?', a: 'Quotations can be exported to Excel, and a formatted proposal document can be generated for the customer.' },
      { q: 'Can partners request quotations?', a: 'Yes. Partners raise a quotation request from the partner portal; your team prepares a quotation and shares it with them, or declines the request with a reason.' },
      { q: 'Are the product estimators customised for our products?', a: 'Estimators are configured around your product lines. We review your catalog and pricing rules during onboarding.' }
    ],
    ctaTitle: 'See a quotation built on your own products.',
    related: ['crm', 'procurement', 'partner-portal']
  },
  {
    slug: 'project-management',
    navLabel: 'Project & Task Management',
    summary: 'Track sales projects to the order, then deliver them with phases, tasks and deadlines.',
    seoTitle: 'Project & Task Management Software for Sales & Delivery | MatrixIQ',
    seoDescription:
      'MatrixIQ tracks every sales project from prospect to purchase order, then hands won deals to the technical team with phases, tasks, deadlines, extension approvals and per-person dashboards.',
    keywords: ['project management software', 'task management software', 'sales pipeline management', 'project delivery tracking', 'technical project management', 'deadline extension approval'],
    eyebrow: 'Projects & delivery',
    h1: ['From first meeting', 'to finished delivery.'],
    lead:
      'MatrixIQ follows an opportunity through every sales stage, then hands the won project to the technical team as phases and tasks with owners and deadlines — and lets the salesperson watch delivery progress.',
    flowTitle: 'One project, two teams',
    flow: [
      { title: 'Opportunity', body: 'A project is created with an owner and closing likelihood.' },
      { title: 'Sales stages', body: 'Site visit, quotation, demo, negotiation, commit.' },
      { title: 'Purchase order', body: 'The PO is logged against the project.' },
      { title: 'Delivery plan', body: 'The technical team breaks it into phases and tasks.' },
      { title: 'Execution', body: 'Tasks are worked, deadlines tracked, extensions approved.' }
    ],
    problemTitle: 'Sales and delivery usually lose sight of each other.',
    problems: [
      { title: 'Pipelines live in spreadsheets', body: 'Stages, probabilities and next steps are updated irregularly, so forecasts are guesswork.' },
      { title: 'Hand-over loses detail', body: 'When a deal is won, the delivery team starts from an email rather than the full history.' },
      { title: 'Deadlines slip silently', body: 'Nobody approves a delay — it just happens, and the customer finds out first.' }
    ],
    featuresTitle: 'Sales pipeline and delivery, connected.',
    features: [
      { title: 'Project dashboard & timeline', body: 'Every sales project with its stage, owner, documents and a full activity timeline.' },
      { title: 'Closing likelihood', body: 'Each opportunity carries a likelihood that feeds pipeline KPIs and filters.' },
      { title: 'Lead / mentor approval', body: 'A project’s lead approves it before it can be closed as won, lost or put on hold.' },
      { title: 'Phases & tasks', body: 'Technical projects are planned as phases and tasks with assignees and due dates.' },
      { title: 'Deadline-extension approvals', body: 'A delay is requested with a reason and approved — for projects and individual tasks.' },
      { title: 'Personal & team dashboards', body: 'Each person sees their own work; managers see the team’s.' },
      { title: 'Task planner', body: 'Plan, assign and track work across departments and employees.' },
      { title: '“My sold projects” for sales', body: 'Salespeople get a read-only view of delivery status for the projects they sold.' }
    ],
    audience: [
      { role: 'Sales teams & managers', gets: 'A live pipeline with stages, likelihood and next steps.' },
      { role: 'Technical managers & engineers', gets: 'Clear phases, tasks and deadlines for each won project.' },
      { role: 'Leadership', gets: 'Pipeline KPIs and delivery progress without asking around.' }
    ],
    benefits: [
      'One record from first meeting to delivery',
      'Delays are requested and approved, never silent',
      'Sales can see delivery without chasing engineers',
      'Permissions per tab: view, create, edit, approve'
    ],
    faq: [
      { q: 'Does MatrixIQ cover both sales projects and delivery projects?', a: 'Yes. Sales projects track the opportunity to the purchase order; won projects are delivered by the technical team as phases and tasks, and the salesperson keeps a read-only view of progress.' },
      { q: 'How are deadline changes handled?', a: 'A new date is requested with a reason and goes to an approver. This works for whole projects and for individual tasks.' },
      { q: 'Can we control who sees and edits project tabs?', a: 'Yes. Access can be set per tab — view, create, edit, delete, approve and manage — by role.' },
      { q: 'Is there a task view for each person?', a: 'Yes. Each person has their own tasks and dashboard, and managers can see team tasks and use the task planner.' }
    ],
    ctaTitle: 'See your pipeline and delivery in one place.',
    related: ['crm', 'procurement', 'workflow-automation']
  },
  {
    slug: 'procurement',
    navLabel: 'BOM & Procurement',
    summary: 'Approve bills of materials, then track procurement, purchase orders and delivery.',
    seoTitle: 'BOM & Procurement Management Software | MatrixIQ',
    seoDescription:
      'Manage bills of materials and procurement in MatrixIQ: BOM requests with an approval trail, procurement and delivery tracking, a purchase-order register with Excel export, delivery challans and vendor assessment approvals.',
    keywords: ['procurement management software', 'BOM management software', 'bill of materials approval', 'purchase order register', 'vendor assessment process', 'delivery challan software'],
    eyebrow: 'BOM & procurement',
    h1: ['Materials approved,', 'ordered and delivered.'],
    lead:
      'The technical team raises a bill of materials, it is approved with a full trail, and procurement tracks it through ordering, dispatch, invoice and delivery — all linked back to the project.',
    flowTitle: 'From BOM to delivery',
    flow: [
      { title: 'BOM request', body: 'The project team lists the materials needed.' },
      { title: 'Approval', body: 'The BOM is approved, with every decision recorded.' },
      { title: 'Procurement', body: 'Approved items are ordered and tracked.' },
      { title: 'PO register', body: 'Orders, dispatch, delivery dates and invoices in one register.' },
      { title: 'Delivery', body: 'Delivery challans are issued from back office.' }
    ],
    problemTitle: 'Material requests get lost between projects and purchasing.',
    problems: [
      { title: 'Requests by phone and chat', body: 'Materials are requested informally, so nobody can see what was asked for and approved.' },
      { title: 'No single PO view', body: 'Purchase orders, dispatch and invoices are scattered across files and inboxes.' },
      { title: 'New vendors skip checks', body: 'Vendors are onboarded without a consistent review by sales, finance and management.' }
    ],
    featuresTitle: 'Procurement with a paper trail.',
    features: [
      { title: 'BOM requests with approval trail', body: 'Bills of materials are raised against a project and approved, with each step recorded.' },
      { title: 'Procurement tracking', body: 'Approved BOMs flow into procurement, where ordering and delivery progress is tracked.' },
      { title: 'Purchase-order register', body: 'Order details, delivery dates, dispatch and invoices in one register, exportable to Excel.' },
      { title: 'Delivery challans', body: 'Back office issues delivery challans as documents linked to the project.' },
      { title: 'Vendor assessment', body: 'Assess a new vendor or partner company and route it through VP/GM Sales, Finance and MD approval.' },
      { title: 'Role-based access', body: 'Procurement is visible to the people who need it; the PO register is limited to the back-office team.' }
    ],
    audience: [
      { role: 'Technical / project teams', gets: 'A simple way to request materials and see their status.' },
      { role: 'Procurement & back office', gets: 'Approved requests, POs, dispatch and invoices in one place.' },
      { role: 'Finance & management', gets: 'Approval control over BOMs and new vendors.' }
    ],
    benefits: [
      'Every material request approved and recorded',
      'One register for all purchase orders',
      'Procurement linked to the project it serves',
      'A consistent vendor approval process'
    ],
    faq: [
      { q: 'Is a BOM approved before purchasing starts?', a: 'Yes. A BOM request goes through approval, and only approved BOMs move into procurement. The approval trail is kept on the request.' },
      { q: 'Can the PO register be exported?', a: 'Yes. The purchase-order register, with order, dispatch, delivery and invoice details, can be exported to Excel.' },
      { q: 'How are new vendors approved?', a: 'A vendor assessment records the company, contacts, relationship and agreements, and routes it through VP/GM Sales, Finance and MD approval.' }
    ],
    ctaTitle: 'See your procurement flow in MatrixIQ.',
    related: ['project-management', 'quotation-management', 'workflow-automation']
  },
  {
    slug: 'partner-portal',
    navLabel: 'Partner Portal',
    summary: 'Give channel partners their own portal for leads, quotations, demos and support.',
    seoTitle: 'Channel Partner Portal & Management Software | MatrixIQ',
    seoDescription:
      'MatrixIQ’s partner portal gives distributors and dealers their own logins to submit leads, request quotations, book demos, raise support tickets and download marketing materials — with onboarding approvals and partner analytics.',
    keywords: ['partner portal software', 'channel partner management', 'partner relationship management', 'dealer portal', 'distributor management software', 'partner onboarding'],
    eyebrow: 'Partners',
    h1: ['Your channel partners,', 'plugged straight in.'],
    lead:
      'Distributors and dealers log in to their own portal to send you opportunities, request quotations and demos, raise support tickets and use your marketing materials — while your team onboards, reviews and measures every partner.',
    flowTitle: 'A partner’s journey',
    flow: [
      { title: 'Onboard', body: 'Partner documents are reviewed through an approval chain.' },
      { title: 'Log in', body: 'The partner and their team get their own logins.' },
      { title: 'Submit', body: 'They submit leads and request quotations or demos.' },
      { title: 'Collaborate', body: 'Your team reviews and responds on each submission.' },
      { title: 'Measure', body: 'Partner analytics compare submissions and won business.' }
    ],
    problemTitle: 'Partner business runs on email threads.',
    problems: [
      { title: 'Opportunities arrive by email', body: 'Partner leads and quote requests are scattered across inboxes with no status.' },
      { title: 'Partners can’t see progress', body: 'Partners keep calling to ask what happened to their request.' },
      { title: 'Performance is invisible', body: 'Nobody can say which partners actually bring in business.' }
    ],
    featuresTitle: 'A portal partners actually use.',
    features: [
      { title: 'Partner & team logins', body: 'Each partner company gets an admin login and can create logins for its own colleagues.' },
      { title: 'Leads & projects', body: 'Partners submit new opportunities and track each one they have sent.' },
      { title: 'Quotation & demo requests', body: 'Partners request quotations and product demos and follow them to completion.' },
      { title: 'Support tickets with SLA', body: 'After-sales tickets are raised by partners and tracked against SLA timers.' },
      { title: 'Marketing materials & requests', body: 'Partners download published brochures and datasheets, and request new collateral.' },
      { title: 'Onboarding approvals', body: 'Partner onboarding documents go through an approval chain, with reminders.' },
      { title: 'Partner analytics', body: 'Compare partners by submissions, conversion, demos and won business.' }
    ],
    audience: [
      { role: 'Channel partners, dealers, distributors', gets: 'One place to work with you and see the status of everything they sent.' },
      { role: 'Partner / channel managers', gets: 'Every partner’s submissions, onboarding and performance.' },
      { role: 'Sales leadership', gets: 'A measurable channel instead of an email trail.' }
    ],
    benefits: [
      'Partners self-serve instead of emailing',
      'Every partner request has a status',
      'Onboarding is reviewed and recorded',
      'Partner performance you can compare'
    ],
    faq: [
      { q: 'Can a partner give logins to their own staff?', a: 'Yes. A partner administrator can create and manage portal logins for colleagues in their own company.' },
      { q: 'What can partners do in the portal?', a: 'Submit leads and projects, request quotations and demos, raise support tickets, download marketing materials and request new marketing collateral.' },
      { q: 'How are partners onboarded?', a: 'Partners upload their onboarding documents, which go through an internal approval chain with reminders until each step is decided.' },
      { q: 'Can we see which partners perform best?', a: 'Yes. Partner analytics compare partners by submissions, conversion, demos and won business.' }
    ],
    ctaTitle: 'See the partner portal with your own channel.',
    related: ['crm', 'quotation-management', 'workflow-automation']
  },
  {
    slug: 'workflow-automation',
    navLabel: 'Workflow Automation',
    summary: 'Approvals, reminders, escalations and daily reports that run without chasing.',
    seoTitle: 'Workflow Automation & Approval Software for Business | MatrixIQ',
    seoDescription:
      'Automate approvals, reminders and escalations with MatrixIQ: approval chains for BOMs, vendors, payments and deadlines, daily reports with automatic reminders, email and in-app notifications, and custom modules without code.',
    keywords: ['business workflow automation', 'approval workflow software', 'daily report software', 'automated reminders and escalation', 'no-code custom modules', 'enterprise management platform'],
    eyebrow: 'Automation',
    h1: ['Work that moves', 'without being chased.'],
    lead:
      'MatrixIQ routes each request to the right approver, reminds people before things are late, escalates when they are, and keeps everyone informed by email and in-app notification — across sales, delivery, HR and accounts.',
    flowTitle: 'What runs on its own',
    flow: [
      { title: 'Request', body: 'Someone raises a BOM, payment, extension or vendor request.' },
      { title: 'Route', body: 'It goes to the right approver automatically.' },
      { title: 'Notify', body: 'Email and in-app notifications tell people what is waiting.' },
      { title: 'Remind & escalate', body: 'Overdue items trigger reminders, then escalation.' },
      { title: 'Record', body: 'Every decision is kept in the audit trail.' }
    ],
    problemTitle: 'Managers spend their day chasing people.',
    problems: [
      { title: 'Approvals stall', body: 'Requests wait in someone’s inbox and nobody knows who is holding them.' },
      { title: 'Reports are chased by phone', body: 'Daily updates arrive late or not at all unless a manager calls.' },
      { title: 'New processes need developers', body: 'Every new form or tracker becomes another spreadsheet.' }
    ],
    featuresTitle: 'Automation built into every module.',
    features: [
      { title: 'Approval chains', body: 'BOM requests, vendor assessments, partner onboarding, payments, deadline extensions and project approvals each route to the right people.' },
      { title: 'Daily reports with reminders', body: 'Department-specific daily report formats, automatic reminders, late and missing tracking, and escalation to managers.' },
      { title: 'Monthly summaries', body: 'Managers receive scheduled monthly summaries of their team’s reporting and back-office activity.' },
      { title: 'Email & in-app notifications', body: 'Approvers and requesters are notified by email and in the app the moment something needs them.' },
      { title: 'Custom modules without code', body: 'Build new modules and fields for your own processes, and enable, rename and reorder modules per organization.' },
      { title: 'Roles, departments & audit trail', body: 'Access by role, department and tab, with every status change recorded.' }
    ],
    audience: [
      { role: 'Department managers', gets: 'Approvals and team reporting without manual chasing.' },
      { role: 'HR & operations', gets: 'Daily reports, reminders and escalations that run on schedule.' },
      { role: 'Administrators', gets: 'New processes as custom modules, without development.' }
    ],
    benefits: [
      'Approvals routed automatically',
      'Reminders before deadlines, escalation after',
      'A complete record of every decision',
      'New workflows without writing code'
    ],
    faq: [
      { q: 'Which processes have approval workflows?', a: 'Approval chains cover BOM requests, vendor assessments, partner onboarding, accounts payments, project and task deadline extensions, and project approvals by the project lead.' },
      { q: 'How do daily report reminders work?', a: 'Each department has its own report format. MatrixIQ reminds people who have not filed, tracks late and missing reports, and escalates to their manager on a schedule your administrator configures.' },
      { q: 'Can we add our own processes?', a: 'Yes. Administrators can create custom modules and fields without code, and enable, rename or reorder modules for the organization.' },
      { q: 'How are people notified?', a: 'By email and through in-app notifications.' }
    ],
    ctaTitle: 'See which of your processes MatrixIQ can run.',
    related: ['project-management', 'procurement', 'crm']
  }
];

export function findFeaturePage(slug: string): FeaturePageContent | undefined {
  return FEATURE_PAGES.find((p) => p.slug === slug);
}
