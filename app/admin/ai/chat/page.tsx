import type { Metadata } from 'next';
import AiChatSettingsView from '@/components/AiChatSettingsView';

export const metadata: Metadata = { title: 'Chatbot Settings' };

// Under /admin/* for that prefix's gate (proxy.ts); /api/admin/ai/chat does
// the strict superadmin/admin check itself.
export default function Page() {
  return <AiChatSettingsView />;
}
