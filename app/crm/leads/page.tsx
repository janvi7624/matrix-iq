import { requireCrmPage } from '@/lib/crm/pageGuard';
import { LeadsView } from '@/components/crm/ListViews';

// CRM - Leads (frontend-only demo: sample data in localStorage, no API).
export default async function Page() {
  const viewer = await requireCrmPage('crm-leads');
  return <LeadsView viewer={viewer} />;
}
