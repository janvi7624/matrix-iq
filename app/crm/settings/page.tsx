import { requireCrmPage } from '@/lib/crm/pageGuard';
import { SettingsView } from '@/components/crm/SettingsView';

// CRM - Settings (frontend-only demo: sample data in localStorage, no API).
export default async function Page() {
  const viewer = await requireCrmPage('crm-settings');
  return <SettingsView viewer={viewer} />;
}
