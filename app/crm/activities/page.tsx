import { requireCrmPage } from '@/lib/crm/pageGuard';
import { ActivitiesView } from '@/components/crm/WorkViews';

// CRM - Activities (frontend-only demo: sample data in localStorage, no API).
export default async function Page() {
  const viewer = await requireCrmPage('crm-activities');
  return <ActivitiesView viewer={viewer} />;
}
