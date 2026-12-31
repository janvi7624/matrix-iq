import type { InfoPageContent } from './infoPages';

// The category page and the Resources guides: public pages people find before
// they know the name MatrixIQ. Same layout and Markdown copy as About/Contact
// (components/landing/InfoPage.tsx, ./markdown.ts).
//
// Statements about MatrixIQ follow lib/featurePages.ts, where each was checked
// against the software. The general advice is ours: no customer names, numbers
// or results that we cannot show.

const DEMO = { label: 'Request a demo', href: '/request-demo' };
const CATEGORY = { label: 'Business management software for project-based businesses', href: '/business-management-software-india' };

export const CATEGORY_PAGE: InfoPageContent = {
  path: '/business-management-software-india',
  navLabel: 'Business management software',
  schemaType: 'WebPage',
  seoTitle: 'Business Management Software for Project-Based Businesses in India | MatrixIQ',
  seoDescription: 'One system for CRM, quotations, project delivery, procurement, partners, expenses and accounts, made in Ahmedabad for businesses that sell and deliver projects.',
  h1: 'Business management software for project-based businesses in India',
  lead: 'If every order you win becomes a project, your sales, delivery, purchase and accounts teams need the same record. MatrixIQ keeps the lead, quotation, project, materials and payment together, so work passes from one team to the next without being typed again.',
  sections: [
    {
      title: 'Who it is for',
      body: ['Companies that quote, deliver and support work for other businesses, where one order involves several teams.'],
      points: [
        'AV, automation and robotics companies',
        'Manufacturing and engineering businesses that sell configured products',
        'IT and technology service companies',
        'Companies that sell through dealers and distributors'
      ]
    },
    {
      title: 'From lead to payment',
      steps: true,
      points: [
        'Lead: captured from a business card, a Facebook or Instagram ad form or a CSV file, and given to a salesperson.',
        'Quotation: priced with a product estimator, with every revision kept as a version.',
        'Demo and purchase order: the demo is approved and recorded, and the PO is logged against the deal.',
        'Delivery: the technical team works through phases and tasks with owners and due dates.',
        'Materials: the bill of materials is approved before purchasing starts.',
        'Billing and payment: the amount is billed, approved and marked as paid by accounts.'
      ]
    },
    {
      title: 'What it covers',
      links: [
        { label: 'CRM and lead management', href: '/features/crm' },
        { label: 'Quotation management', href: '/features/quotation-management' },
        { label: 'Project and task management', href: '/features/project-management' },
        { label: 'BOM and procurement', href: '/features/procurement' },
        { label: 'Partner portal', href: '/features/partner-portal' },
        { label: 'Approvals and workflow automation', href: '/features/workflow-automation' }
      ],
      body: ['HR and accounts work in the same system: reimbursements go from manager to HR to accounts, and travel, office and admin expenses are recorded beside them.']
    },
    {
      title: 'GST, UPI and how you pay for MatrixIQ',
      body: [
        'Prices are in Indian rupees, before GST. There is no online checkout: we send a GST invoice, and you pay by bank transfer, UPI or cheque.',
        'MatrixIQ tracks your own bills and payments through approval. It is not a payment gateway, and it does not collect money from your customers.'
      ],
      links: [{ label: 'See plans and prices', href: '/pricing' }]
    },
    {
      title: 'How you get started',
      steps: true,
      points: [
        'A 30-minute demo, using your own sales and delivery process as the example.',
        'A guided trial with the modules of the plan you asked for, so your team can use real data.',
        'A review of your product catalog and pricing rules, so the estimators match what you sell.',
        'Your administrator adds users and decides what each role and department can see.'
      ]
    },
    {
      title: 'Who can see your data',
      points: [
        'Access is set by role, by department and by tab.',
        'Status changes are recorded with the person and the time.',
        'Sessions time out, and a login can be signed out remotely.',
        'Downloaded documents are stamped with the name of the person who downloaded them.'
      ]
    },
    {
      title: 'Questions to ask any vendor',
      body: ['Ask these in every demo, including ours.'],
      points: [
        'Does a won deal become a project without typing it again?',
        'Can the salesperson see delivery progress without calling the engineer?',
        'Which approvals can we set up, and where is each decision recorded?',
        'What counts as a user, and what happens when we add more?',
        'Will we get a GST invoice, and how do we pay it?'
      ],
      links: [DEMO, { label: 'Contact us', href: '/contact' }]
    }
  ]
};

export const GUIDE_PAGES: InfoPageContent[] = [
  {
    path: '/resources/crm-lead-follow-up-process',
    navLabel: 'Lead follow-up process',
    schemaType: 'Article',
    seoTitle: 'How to Stop B2B Leads Going Cold After Trade Shows and Ads | MatrixIQ',
    seoDescription: 'A follow-up process for trade show and ad leads: who owns each lead, when to call, what to record and when to close it. Includes a checklist.',
    h1: 'How to stop B2B leads going cold after trade shows and ad campaigns',
    lead: 'B2B leads go cold when nobody owns them. After a trade show the cards sit in a drawer, and ad leads wait in a shared inbox. The fix is one list, one owner for each lead and a date for the next call.',
    sections: [
      { title: 'Why leads go cold', points: ['The lead is written down in a place the sales team does not check.', 'Two people think the other one is calling.', 'The first call goes unanswered and no second date is set.', 'Nobody records why a lead was dropped, so it is called again months later.'] },
      { title: 'A process that works', steps: true, points: ['Put every lead in one list on the day it arrives, with its source.', 'Give each lead one owner before the day ends.', 'Make the first call while the person still remembers you.', 'Record the result: suitable, not suitable, or call back on a date.', 'Look at the call-backs due each morning before starting new calls.', 'Close a lead with a reason, or turn it into a project.'] },
      { title: 'Trade show checklist', points: ['Decide before the event who will own the leads from it.', 'Note what the visitor asked about on the day, not later from memory.', 'Record the event name as the source, so you can compare events.', 'Check after a week that every lead has an owner and at least one call.'] },
      { title: 'Ad campaign checklist', points: ['Send form leads straight to the lead list, not to an inbox.', 'Keep the campaign and form name with each lead.', 'Compare campaigns by suitable leads, not by the number of forms filled.'] },
      { title: 'How MatrixIQ does this', body: ['Cards are scanned on a phone and checked before saving, and Facebook and Instagram form leads arrive automatically. Managers assign leads, and each salesperson gets a daily sheet of the follow-ups due.'], links: [{ label: 'CRM and lead management software', href: '/features/crm' }, CATEGORY, DEMO] }
    ]
  },
  {
    path: '/resources/sales-to-delivery-handover',
    navLabel: 'Sales-to-delivery handover',
    schemaType: 'Article',
    seoTitle: 'Sales-to-Delivery Handover Checklist for Project Businesses | MatrixIQ',
    seoDescription: 'What sales must hand to the delivery team when a project is won: scope, promises, contacts, dates and documents. A checklist you can use today.',
    h1: 'Sales-to-delivery handover checklist for project businesses',
    lead: 'A poor sales-to-delivery handover shows up weeks later, when the customer asks for something the engineer never heard about. This checklist covers what the delivery team needs before work starts.',
    sections: [
      { title: 'What to hand over', points: ['The purchase order, and the exact quotation version it refers to.', 'What is included, and what was discussed but left out.', 'Anything promised in a call or message that is not in the quotation.', 'The customer’s decision maker, site contact and accounts contact.', 'Site details: access, power, network and photos from the visit.', 'Dates the customer was given, and which of them are fixed.', 'Payment terms that depend on delivery stages.'] },
      { title: 'How to run the handover', steps: true, points: ['Sales fills in the checklist before the meeting.', 'Sales and the delivery lead go through it together.', 'The delivery lead lists what is missing, with a name against each item.', 'Delivery confirms the dates or proposes new ones.', 'Sales introduces the delivery lead to the customer.'] },
      { title: 'After the handover', points: ['Give the salesperson a way to see progress, so the customer gets one answer.', 'Ask for a reason and an approval when a date moves.', 'Record scope changes against the project, not in a chat.'] },
      { title: 'How MatrixIQ does this', body: ['The sales project keeps its quotations, demos, documents and timeline. When the deal is won, the technical team plans it as phases and tasks, and the salesperson keeps a read-only view of progress.'], links: [{ label: 'Project and task management software', href: '/features/project-management' }, CATEGORY, DEMO] }
    ]
  },
  {
    path: '/resources/quotation-version-control',
    navLabel: 'Quotation version control',
    schemaType: 'Article',
    seoTitle: 'Quotation Version Control for Configurable Products | MatrixIQ',
    seoDescription: 'How to stop quotation versions getting mixed up when sizes, quantities and options change. Numbering rules, what to record and a checklist.',
    h1: 'Quotation version control for configurable products',
    lead: 'Quotation version control matters most when the product is configured, because one change in size or quantity changes the price. Without it, the customer approves one file and your team builds from another.',
    sections: [
      { title: 'Where it goes wrong', points: ['Files are named “final” and “final 2”.', 'An old price list is copied into a new quotation.', 'A discount is agreed by phone and never written down.', 'The purchase order names a quotation number but not its version.'] },
      { title: 'Rules that keep it clear', steps: true, points: ['Keep one quotation number for the enquiry, and add a version to it.', 'Never change a version that has been sent. Make a new one.', 'Write one line on what changed and who asked for it.', 'Take prices from one product list that one person maintains.', 'Mark which version the customer accepted.', 'Check the purchase order against that version before work starts.'] },
      { title: 'Before you send a revision', points: ['Sizes, quantities and accessories match the latest requirement.', 'The discount and GST are shown clearly.', 'The validity date is new.', 'The next follow-up has a date and an owner.'] },
      { title: 'How MatrixIQ does this', body: ['Product estimators work out the configuration and price from one catalog. Each revision is saved as a new version, and the earlier ones stay on record with their dates.'], links: [{ label: 'Quotation management software', href: '/features/quotation-management' }, CATEGORY, DEMO] }
    ]
  },
  {
    path: '/resources/bom-procurement-approval-workflow',
    navLabel: 'BOM and procurement approval',
    schemaType: 'Article',
    seoTitle: 'BOM and Procurement Approval Workflow: Steps and Checklist | MatrixIQ',
    seoDescription: 'A BOM and procurement approval workflow for project businesses: who raises, who approves, what to check and how to track the order to delivery.',
    h1: 'BOM and procurement approval workflow',
    lead: 'A BOM and procurement approval workflow stops two costly problems: buying what was never approved, and finding out on site that something was never ordered. It needs few steps, but each one needs a named person.',
    sections: [
      { title: 'The workflow', steps: true, points: ['The project team lists the materials against the project.', 'The approver checks the list against the quotation and the budget.', 'The list is approved, or sent back with a reason.', 'Purchase orders only what was approved.', 'Dispatch, delivery date and invoice are recorded against each order.', 'The site confirms what arrived.'] },
      { title: 'What the approver should check', points: ['Quantities match the design, with spares listed separately.', 'Anything not in the customer’s quotation is explained.', 'Long delivery items are ordered first.', 'Stock you already have is used.', 'A new vendor has been assessed before the first order.'] },
      { title: 'Signs the process is being skipped', points: ['Materials are requested by phone or chat.', 'Invoices arrive for orders nobody can find.', 'The same item is bought twice for one project.'] },
      { title: 'How MatrixIQ does this', body: ['A BOM is raised against a project and approved with each decision recorded, and only approved BOMs move to procurement. Orders, dispatch, delivery dates and invoices sit in one register.'], links: [{ label: 'BOM and procurement management software', href: '/features/procurement' }, CATEGORY, DEMO] }
    ]
  },
  {
    path: '/resources/channel-partner-portal',
    navLabel: 'Managing dealer leads',
    schemaType: 'Article',
    seoTitle: 'How to Manage Dealer and Distributor Leads in One Portal | MatrixIQ',
    seoDescription: 'How to handle leads, quotation requests and support from dealers and distributors in one place, with clear rules for ownership and response times.',
    h1: 'How to manage dealer and distributor leads in one portal',
    lead: 'Dealer and distributor leads are easy to lose, because they arrive by email, phone and chat, often to different people. A channel partner portal gives partners one place to send them and shows what happened next.',
    sections: [
      { title: 'Agree the rules first', points: ['Who owns a customer that both you and a dealer are talking to.', 'How long a partner’s claim on a lead lasts.', 'How soon you will answer a quotation request.', 'Which prices and documents partners may share.'] },
      { title: 'Set it up in this order', steps: true, points: ['Collect and approve the partner’s documents.', 'Give the partner a login, and let them add their own colleagues.', 'Ask for every new lead and quotation request through the portal.', 'Name one person in your team for each partner.', 'Reply with a status every time, including when the answer is no.', 'Review each partner’s leads and won business every quarter.'] },
      { title: 'What to measure', points: ['Leads sent, and how many were new to you.', 'Quotation requests answered on time.', 'Won business, not only the number of leads.', 'Support tickets still open.'] },
      { title: 'How MatrixIQ does this', body: ['Partners log in to submit leads, request quotations and demos, raise support tickets and download marketing materials. Your team sees every request with its status, and can compare partners by conversion and won business.'], links: [{ label: 'Channel partner portal software', href: '/features/partner-portal' }, CATEGORY, DEMO] }
    ]
  }
];

export const RESOURCES_PAGE: InfoPageContent = {
  path: '/resources',
  navLabel: 'Resources',
  schemaType: 'CollectionPage',
  seoTitle: 'Guides for Sales, Projects and Procurement Teams | MatrixIQ',
  seoDescription: 'Practical guides and checklists for project-based businesses: lead follow-up, project handover, quotation versions, BOM approval and dealer leads.',
  h1: 'Guides for project-based businesses',
  lead: 'Short guides with checklists you can use whether or not you use MatrixIQ.',
  sections: GUIDE_PAGES.map((g) => ({ title: g.navLabel, body: [g.seoDescription], links: [{ label: g.h1, href: g.path }] }))
};

export function guidePage(slug: string): InfoPageContent | undefined {
  return GUIDE_PAGES.find((g) => g.path === `/resources/${slug}`);
}

/** The guide that leads to this feature page, if there is one. */
export function guideForFeature(slug: string): InfoPageContent | undefined {
  return GUIDE_PAGES.find((g) => g.sections.some((s) => s.links?.some((l) => l.href === `/features/${slug}`)));
}
