import { requireCrmPage } from '@/lib/crm/pageGuard';
import { CampaignsView } from '@/components/crm/CampaignsView';

// CRM - Campaigns (frontend-only demo: sample data in localStorage, no API).
export default async function Page() {
  const viewer = await requireCrmPage('crm-campaigns');
  return <CampaignsView viewer={viewer} />;
}
