'use client';

import Link from '@/components/ui/AppLink';
import historyStyles from './quotationHistory.module.css';
import { aiTabsFor } from '@/lib/ai/aiAdminTabs';

// One nav across the AI admin screens.
//
// All but Knowledge are AI-admin-only (Settings, Chatbot, Scoring Rules, Run Log hold
// the provider choice, the spend policy, the data-approval list and the
// scoring weights). Knowledge is not: it belongs to the department that owns
// the products, so a department manager reaches it and nothing else.
//
// So the tab list is filtered rather than fixed. Offering a department
// manager three tabs that 403 would be a worse screen than offering them one
// that works — and this is display only; every target enforces its own rule.

export default function AiAdminTabs({ active, isAiAdmin }: { active: string; isAiAdmin: boolean }) {
  const tabs = aiTabsFor(isAiAdmin);
  // A single tab is a label, not a choice — don't render a tab bar for it.
  if (tabs.length < 2) return null;

  return (
    <div className={historyStyles.tabBar}>
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          className={`${historyStyles.tabBtn} ${tab.href === active ? historyStyles.tabBtnActive : ''}`}
          aria-current={tab.href === active ? 'page' : undefined}
        >
          {tab.label}
        </Link>
      ))}
    </div>
  );
}
