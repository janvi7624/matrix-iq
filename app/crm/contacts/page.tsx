import { requireCrmPage } from '@/lib/crm/pageGuard';
import { ContactsView } from '@/components/crm/ListViews';

// CRM - Contacts (frontend-only demo: sample data in localStorage, no API).
export default async function Page() {
  const viewer = await requireCrmPage('crm-contacts');
  return <ContactsView viewer={viewer} />;
}
