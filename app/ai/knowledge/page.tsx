import type { Metadata } from 'next';
import AiKnowledgeView from '@/components/AiKnowledgeView';

export const metadata: Metadata = { title: 'AI Knowledge' };

// Under /admin/* so it inherits that prefix's privilege gate (proxy.ts). The
// API does its own strict check as well — the AI admin screens are
// superadmin/admin only, which means NOT resting on the generic isPrivileged
// bypass that also covers every 'manager' account.
export default function Page() {
  return <AiKnowledgeView />;
}
