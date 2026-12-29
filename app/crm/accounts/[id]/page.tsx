import { requireCrmPage } from '@/lib/crm/pageGuard';
import { AccountDetailView } from '@/components/crm/DetailViews';

// One account in CRM - Accounts (frontend-only demo: sample data in localStorage, no API).
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireCrmPage('crm-accounts');
  const { id } = await params;
  return <AccountDetailView viewer={viewer} id={id} />;
}
