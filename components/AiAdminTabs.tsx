'use client';

import Link from 'next/link';
import historyStyles from './quotationHistory.module.css';

// One nav across the four AI admin screens.
//
// Four pages behind two module tiles: the tiles are the entry points
// (AI Settings and AI Knowledge) and these tabs are how you move between
// them once inside. Registering four tiles for what is one job would make
// the Administration section longer without making anything easier to find.

const TABS = [
  { href: '/admin/ai/settings', label: 'Settings' },
  { href: '/admin/ai/score-rules', label: 'Scoring Rules' },
  { href: '/admin/ai/runs', label: 'Run Log' },
  { href: '/admin/ai/knowledge', label: 'Knowledge' }
];

export default function AiAdminTabs({ active }: { active: string }) {
  return (
    <div className={historyStyles.tabBar}>
      {TABS.map((tab) => (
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
