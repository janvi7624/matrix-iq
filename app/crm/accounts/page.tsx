import { requireCrmPage } from '@/lib/crm/pageGuard';
import { AccountsView } from '@/components/crm/ListViews';

// CRM - Accounts (frontend-only demo: sample data in localStorage, no API).
export default async function Page() {
  const viewer = await requireCrmPage('crm-accounts');
  return <AccountsView viewer={viewer} />;
}
