import { requireCrmPage } from '@/lib/crm/pageGuard';
import { ContactDetailView } from '@/components/crm/DetailViews';

// One contact in CRM - Contacts (frontend-only demo: sample data in localStorage, no API).
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireCrmPage('crm-contacts');
  const { id } = await params;
  return <ContactDetailView viewer={viewer} id={id} />;
}
