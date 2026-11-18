import type { Metadata } from 'next';
import AiSettingsView from '@/components/AiSettingsView';

export const metadata: Metadata = { title: 'AI Settings' };

// Under /admin/* so it inherits that prefix's privilege gate (proxy.ts). The
// API does its own strict check as well — the AI admin screens are
// superadmin/admin only, which means NOT resting on the generic isPrivileged
// bypass that also covers every 'manager' account.
export default function Page() {
  return <AiSettingsView />;
}
