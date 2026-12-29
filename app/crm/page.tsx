import { requireCrmPage } from '@/lib/crm/pageGuard';
import { DashboardView } from '@/components/crm/InsightViews';

// CRM - Dashboard (frontend-only demo: sample data in localStorage, no API).
export default async function Page() {
  const viewer = await requireCrmPage('crm-dashboard');
  return <DashboardView viewer={viewer} />;
}
