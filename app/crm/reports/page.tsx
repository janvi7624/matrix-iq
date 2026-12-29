import { requireCrmPage } from '@/lib/crm/pageGuard';
import { ReportsView } from '@/components/crm/InsightViews';

// CRM - Reports (frontend-only demo: sample data in localStorage, no API).
export default async function Page() {
  const viewer = await requireCrmPage('crm-reports');
  return <ReportsView viewer={viewer} />;
}
