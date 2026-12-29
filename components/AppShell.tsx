'use client';

import { usePathname } from 'next/navigation';
import { useShellData } from '@/lib/shellDataStore';
import { outlineFor } from '@/lib/pageOutline';
import { usePendingPage } from '@/lib/pendingPage';
import NextPageOutline from './NextPageOutline';
import AnnouncementBanner from './AnnouncementBanner';
import PortalHeader from './PortalHeader';
import SessionTimeoutWatcher from './SessionTimeoutWatcher';
import FilterModuleWatcher from './FilterModuleWatcher';
import Sidebar from './Sidebar';
import ChatWidget from './chat/ChatWidget';
import ModuleAccessGate from './ModuleAccessGate';
import type { CommonHeaderAction, CommonHeaderMenuItem } from './ui/CommonHeader';
import historyStyles from './quotationHistory.module.css';
import shellStyles from './sidebar.module.css';

interface AppShellProps {
  title: string;
  subtitle: string;
  headerActions?: CommonHeaderAction[];
  headerMenu?: CommonHeaderMenuItem[];
  children: React.ReactNode;
  /**
   * List pages: the page itself doesn't scroll — the content fills exactly
   * one screen and the main table takes the remaining height, scrolling
   * inside with its pager right underneath (globals.css .mx-fill-page).
   * The table wrapper must be .mx-rtable-wrap, directly inside the content
   * or inside containers marked .mx-fill-grow.
   */
  fillPage?: boolean;
}

// Drop-in replacement for the old per-page
// `<div body><PortalHeader/><main>{content}</main></div>` boilerplate —
// adds the role-authorized Sidebar around every page that uses it, without
// each page needing its own layout logic. The header is the shared
// CommonHeader (via PortalHeader) and has no back button: sub-pages put
// components/ui/PageBackButton first in their own top row.
export default function AppShell({ title, subtitle, headerActions, headerMenu, fillPage = false, children }: AppShellProps) {
  // A clicked link's page is on its way: show its name and a placeholder. This
  // page stays mounted underneath, so a cancelled click loses nothing typed.
  const pathname = usePathname();
  const pending = usePendingPage();
  const { sidebar } = useShellData();
  const next = pending && pending !== pathname ? outlineFor(pending, sidebar?.modules ?? []) : null;

  return (
    <div className={`${historyStyles.body} ${shellStyles.shell}`}>
      {/* Every signed-in page goes through AppShell, and the login page does
          not — so this is exactly the set of pages an idle-timeout warning
          belongs on. */}
      <SessionTimeoutWatcher />
      {/* Clears saved list filters when a different module opens. */}
      <FilterModuleWatcher />
      {next?.title ? (
        <PortalHeader title={next.title} subtitle={next.subtitle || '\u00a0'} />
      ) : (
        <PortalHeader title={title} subtitle={subtitle} headerActions={headerActions} headerMenu={headerMenu} />
      )}
      <div className={shellStyles.layout}>
        <Sidebar />
        {/* Only this area scrolls — header and sidebar stay fixed. */}
        <div className={shellStyles.shellScroll}>
          <main className={shellStyles.shellMain}>
            <AnnouncementBanner />
            {next && <NextPageOutline isRecord={next.isRecord} className={shellStyles.nextPage} />}
            <ModuleAccessGate>{fillPage ? <div className="mx-fill-page">{children}</div> : children}</ModuleAccessGate>
          </main>
        </div>
      </div>
      {/* Assistant; renders nothing where chat is switched off. */}
      <ChatWidget />
    </div>
  );
}
