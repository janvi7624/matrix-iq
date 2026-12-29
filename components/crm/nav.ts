// The CRM – Sales Workspace sections: sidebar key (module_config / Module
// Master navKey), label and route. Client-safe.

export const CRM_SECTIONS = [
  { key: 'crm-dashboard', label: 'Dashboard', href: '/crm' },
  { key: 'crm-leads', label: 'Leads', href: '/crm/leads' },
  { key: 'crm-contacts', label: 'Contacts', href: '/crm/contacts' },
  { key: 'crm-accounts', label: 'Accounts', href: '/crm/accounts' },
  { key: 'crm-deals', label: 'Deals', href: '/crm/deals' },
  { key: 'crm-activities', label: 'Activities', href: '/crm/activities' },
  { key: 'crm-pipeline', label: 'Sales Pipeline', href: '/crm/pipeline' },
  { key: 'crm-campaigns', label: 'Campaigns', href: '/crm/campaigns' },
  { key: 'crm-reports', label: 'Reports', href: '/crm/reports' },
  { key: 'crm-settings', label: 'Settings', href: '/crm/settings' }
] as const;

export type CrmSectionKey = (typeof CRM_SECTIONS)[number]['key'];

/** What the server page hands the client view: who is looking and which sections they may open. */
export interface CrmViewer {
  name: string;
  sections: CrmSectionKey[];
}
