import { requireCrmPage } from '@/lib/crm/pageGuard';
import { DealsView } from '@/components/crm/ListViews';

// CRM - Deals (frontend-only demo: sample data in localStorage, no API).
export default async function Page() {
  const viewer = await requireCrmPage('crm-deals');
  return <DealsView viewer={viewer} />;
}
