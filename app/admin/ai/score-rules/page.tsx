import type { Metadata } from 'next';
import AiScoreRulesView from '@/components/AiScoreRulesView';

export const metadata: Metadata = { title: 'AI Scoring Rules' };

// Under /admin/* so it inherits that prefix's privilege gate (proxy.ts). The
// API does its own strict check as well — the AI admin screens are
// superadmin/admin only, which means NOT resting on the generic isPrivileged
// bypass that also covers every 'manager' account.
export default function Page() {
  return <AiScoreRulesView />;
}
