import { requireCrmPage } from '@/lib/crm/pageGuard';
import { LeadDetailView } from '@/components/crm/DetailViews';

// One lead in CRM - Leads (frontend-only demo: sample data in localStorage, no API).
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireCrmPage('crm-leads');
  const { id } = await params;
  return <LeadDetailView viewer={viewer} id={id} />;
}
