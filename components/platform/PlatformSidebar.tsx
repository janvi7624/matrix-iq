'use client';

import { usePathname } from 'next/navigation';
import {
  Activity,
  BarChart3,
  Blocks,
  Building2,
  ClipboardList,
  CreditCard,
  Flag,
  HeartPulse,
  Inbox,
  IndianRupee,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  ScrollText,
  Tags,
  TrendingUp,
  Users
} from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { POWERED_BY } from '@/lib/orgBrandingShared';
import MatrixIqMark from '@/components/MatrixIqMark';
import styles from './platform.module.css';

// Platform panel navigation. Sections that are not built yet are listed (so
// the whole scope is visible) but disabled with a "Soon" tag — see
// docs/platform-multi-tenancy-design.md for the build order.

interface NavItem {
  href: string;
  label: string;
  icon: typeof Activity;
  soon?: boolean;
}

const GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: 'Overview',
    items: [
      { href: '/platform', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/platform/organizations', label: 'Organizations', icon: Building2 },
      { href: '/platform/analytics', label: 'Usage & analytics', icon: BarChart3 },
      { href: '/platform/costs', label: 'Costs & margin', icon: IndianRupee }
    ]
  },
  {
    title: 'Business',
    items: [
      { href: '/platform/plans', label: 'Plans & pricing', icon: Tags },
      { href: '/platform/modules', label: 'Module Master', icon: Blocks },
      { href: '/platform/customizations', label: 'Customizations', icon: ClipboardList },
      { href: '/platform/billing', label: 'Billing & invoices', icon: CreditCard },
      { href: '/platform/revenue', label: 'Revenue', icon: TrendingUp }
    ]
  },
  {
    title: 'Operations',
    items: [
      { href: '/platform/support', label: 'Support access', icon: LifeBuoy },
      { href: '/platform/announcements', label: 'Announcements', icon: Megaphone },
      { href: '/platform/flags', label: 'Feature flags', icon: Flag },
      { href: '/platform/infrastructure-requests', label: 'Infrastructure requests', icon: Inbox },
      { href: '/platform/health', label: 'System health', icon: HeartPulse }
    ]
  },
  {
    title: 'Admin',
    items: [
      { href: '/platform/team', label: 'Platform team', icon: Users },
      { href: '/platform/audit', label: 'Audit log', icon: ScrollText }
    ]
  }
];

function isActive(pathname: string, href: string): boolean {
  return href === '/platform' ? pathname === '/platform' : pathname === href || pathname.startsWith(`${href}/`);
}

export default function PlatformSidebar() {
  const pathname = usePathname() || '';
  return (
    <aside className={styles.sidebar}>
      <div className={styles.sideBrand}>
        <MatrixIqMark variant="logo" size={26} className={styles.sideLogo} />
      </div>
      <nav className={styles.sideNav}>
        {GROUPS.map((group) => (
          <div key={group.title} className={styles.sideGroup}>
            <div className={styles.sideGroupTitle}>{group.title}</div>
            {group.items.map(({ href, label, icon: Icon, soon }) =>
              soon ? (
                <span key={href} className={`${styles.sideItem} ${styles.sideItemSoon}`} title="Coming soon">
                  <Icon size={16} /> {label} <em>Soon</em>
                </span>
              ) : (
                <Link key={href} href={href} className={`${styles.sideItem} ${isActive(pathname, href) ? styles.sideItemActive : ''}`}>
                  <Icon size={16} /> {label}
                </Link>
              )
            )}
          </div>
        ))}
      </nav>
      <div className={styles.sideFoot}>{POWERED_BY}</div>
    </aside>
  );
}
