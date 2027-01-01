'use client';

import type { ReactNode } from 'react';
import Link from '@/components/ui/AppLink';
import { usePathname } from 'next/navigation';
import { BriefcaseBusiness, CalendarClock, Columns3, LayoutDashboard, Plug, Settings, Users } from 'lucide-react';
import type { HiringAccess } from '@/lib/hiring/access';
import s from './hiring.module.css';

// The Hiring sub-navigation — only the screens this viewer's access level can use.
// Interviewers see just Interviews.
// `action` is the screen's main button, at the right end of the tab row.
export default function HiringNav({ access, action }: { access: Pick<HiringAccess, 'canManageConnectors' | 'canConfigure' | 'level'> | null; action?: ReactNode }) {
  const pathname = usePathname() || '';
  // Interviewers work only on their own interviews: that is their one screen.
  const staff = access?.level !== 'interviewer';
  const items = [
    { href: '/hr/hiring', label: 'Dashboard', icon: LayoutDashboard, exact: true, show: staff },
    { href: '/hr/hiring/jobs', label: 'Jobs', icon: BriefcaseBusiness, show: staff },
    { href: '/hr/hiring/candidates', label: 'Candidates', icon: Users, show: staff },
    { href: '/hr/hiring/pipeline', label: 'Pipeline', icon: Columns3, show: staff },
    { href: '/hr/hiring/interviews', label: 'Interviews', icon: CalendarClock, show: true },
    { href: '/hr/hiring/connectors', label: 'Connectors', icon: Plug, show: Boolean(access?.canManageConnectors) },
    { href: '/hr/hiring/settings', label: 'Settings', icon: Settings, show: Boolean(access?.canConfigure) }
  ];
  return (
    <nav className={s.nav} aria-label="Hiring">
      {items
        .filter((i) => i.show)
        .map((i) => {
          const active = i.exact ? pathname === i.href : pathname === i.href || pathname.startsWith(`${i.href}/`);
          const Icon = i.icon;
          return (
            <Link key={i.href} href={i.href} className={`${s.navLink} ${active ? s.navActive : ''}`} aria-current={active ? 'page' : undefined}>
              <Icon size={15} aria-hidden /> {i.label}
            </Link>
          );
        })}
      {action ? <span className={s.navAction}>{action}</span> : null}
    </nav>
  );
}
