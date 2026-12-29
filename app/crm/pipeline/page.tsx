import { requireCrmPage } from '@/lib/crm/pageGuard';
import { PipelineView } from '@/components/crm/WorkViews';

// CRM - Sales Pipeline (frontend-only demo: sample data in localStorage, no API).
export default async function Page() {
  const viewer = await requireCrmPage('crm-pipeline');
  return <PipelineView viewer={viewer} />;
}
