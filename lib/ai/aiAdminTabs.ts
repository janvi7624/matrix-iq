// Which AI screens a viewer is offered, as data.
//
// Pure and separate from the component so it can be tested — this suite has
// no DOM, which is the same reason useAutoRefresh's shouldRefresh and
// dailyReportDayState live apart from their components.
//
// Four of the five screens are AI-admin-only: Settings, Chatbot, Scoring Rules and
// the Run Log hold the provider choice, the spend policy, the real-lead data
// approval list and the scoring weights. Knowledge is not — it belongs to the
// department that owns the products, so a department manager reaches that one
// and nothing else.
//
// This is DISPLAY only. Every target enforces its own rule; offering a
// department manager three tabs that 403 would simply be a worse screen.

export interface AiTab {
  href: string;
  label: string;
}

export const AI_ADMIN_TABS: AiTab[] = [
  { href: '/admin/ai/settings', label: 'Settings' },
  { href: '/admin/ai/chat', label: 'Chatbot' },
  { href: '/admin/ai/score-rules', label: 'Scoring Rules' },
  { href: '/admin/ai/runs', label: 'Run Log' }
];

/**
 * Knowledge is NOT under /admin — that prefix is admin-only in proxy.ts,
 * which would lock out the department managers the screen is for.
 */
export const AI_KNOWLEDGE_TAB: AiTab = { href: '/ai/knowledge', label: 'Knowledge' };

export function aiTabsFor(isAiAdmin: boolean): AiTab[] {
  return isAiAdmin ? [...AI_ADMIN_TABS, AI_KNOWLEDGE_TAB] : [AI_KNOWLEDGE_TAB];
}
