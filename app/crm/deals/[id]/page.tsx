import { requireCrmPage } from '@/lib/crm/pageGuard';
import { DealDetailView } from '@/components/crm/DetailViews';

// One deal in CRM - Deals (frontend-only demo: sample data in localStorage, no API).
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireCrmPage('crm-deals');
  const { id } = await params;
  return <DealDetailView viewer={viewer} id={id} />;
}
