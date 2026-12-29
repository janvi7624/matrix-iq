// The first path segment of every signed-in area under app/. proxy.ts sends a
// signed-out visitor to the login page only for these; any other address does
// not exist, and answers a real 404 instead of looking like a page that needs
// a login. tests/unit/agentReady.test.ts fails when a folder is added under
// app/ and not listed here. Missing one is safe: signed-out visitors get a
// 404, never the page. Pure (imported by proxy.ts).
const PRIVATE_APP_SECTIONS = new Set([
  'accounts',
  'acquisition',
  'admin',
  'admin-expenses',
  'ai',
  'analytics',
  'backoffice',
  'billing',
  'change-password',
  'clients',
  'crm',
  'customer-response',
  'daily-reports',
  'demo-schedule',
  'employee-exit',
  'feedback',
  'feedback-forms',
  'festival-campaigns',
  'follow-ups',
  'hr',
  'installation',
  'interior',
  'leads',
  'marketing-requests',
  'materials',
  'modules',
  'my-quotations',
  'my-tasks',
  'negotiation',
  'office-operation-expenses',
  'partner',
  'partners',
  'po',
  'po-register',
  'product-manager',
  'profile',
  'projects',
  'quotation',
  'quotation-history',
  'quotation-requests',
  'reimbursement',
  'settings',
  'share',
  'site-visits',
  'support',
  'targets',
  'team-tasks',
  'tms',
  'travel-schedule',
  'vendor-assessment'
]);

export function isPrivateAppPath(pathname: string): boolean {
  return PRIVATE_APP_SECTIONS.has(pathname.split('/')[1] ?? '');
}
