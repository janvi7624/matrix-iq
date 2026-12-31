'use client';

import { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import AppShell from './AppShell';
import type { CurrentUser } from './QuotationCalculator';
import { ROLE_LABELS, ROLE_PILL_CLASS } from './quotationRoles';
import { SkeletonForm } from './ui/Skeleton';
import CommonButton from './ui/CommonButton';
import { Download, FileSpreadsheet, History } from 'lucide-react';
import calcStyles from './calculator.module.css';
import MyQuotationsView from './MyQuotationsView';
import QuotationsOverview from './QuotationsOverview';
import QuotationDraftsPanel from './QuotationDraftsPanel';
import { quotationDraftSlot } from '@/lib/quotationDraft';
import SegmentedToggle from './ui/SegmentedToggle';
import mq from './myQuotations.module.css';

// The builder and its price lists are most of this page's code, and only one
// tab shows it. Fetched when that tab opens, or while the others sit idle.
const loadBuilder = () => import('./QuotationCalculator');
const QuotationCalculator = dynamic(loadBuilder, { loading: () => <SkeletonForm fields={6} /> });

const TABS = [
  { key: 'overview' as const, label: 'Overview' },
  { key: 'existing' as const, label: 'Existing Quotations' },
  { key: 'new' as const, label: 'New Quotation' }
];

type QuotationTab = (typeof TABS)[number]['key'];

interface QuotationsViewProps {
  currentUser: CurrentUser;
  canEditPricing: boolean;
  isPrivileged: boolean;
}

// Merges what used to be two separate Sales sidebar entries (New Quotation,
// Existing Quotations) into one — the builder (components/QuotationCalculator,
// 1000+ lines, a stateful multi-step wizard) stays completely untouched
// internally; this just tabs it alongside the existing quotations list.
//
// The tab is read from the URL on every render rather than held in
// useState, and that is load-bearing, not a style choice.
//
// "Revise" on a past quotation links to /quotation?reviseId=… — and that
// button is rendered by QuotationTable inside THIS page's own "Existing
// Quotations" tab. Navigating /quotation -> /quotation is the same route,
// so Next client-navigates without remounting: a useState tab initialised
// once stayed on 'existing', the calculator never rendered, and pressing
// Revise did nothing at all. It only ever worked from the separate
// /my-quotations route, where the navigation really was a route change.
//
// Deriving from the URL means there is no stale state to desync, and the
// current tab is linkable and survives a refresh.
export default function QuotationsView({ currentUser, canEditPricing, isPrivileged }: QuotationsViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Revising always means the builder, whatever ?tab says — the link that
  // starts a revision carries no tab of its own.
  const requestedTab = searchParams.get('tab');
  // Revise / a project's "+ Add quotation" (?projectId=) open the builder;
  // ?highlight= (a link to one quotation) opens the list; else Overview.
  const tab: QuotationTab =
    searchParams.get('reviseId') || searchParams.get('projectId') || requestedTab === 'new'
      ? 'new'
      : requestedTab === 'existing' || searchParams.get('highlight')
        ? 'existing'
        : 'overview';

  // Partner Requests is its own page now (/quotation-requests). An old
  // ?tab=partner-requests link — a bookmark or an already-sent notification —
  // is forwarded there, keeping ?highlight=.
  useEffect(() => {
    if (requestedTab !== 'partner-requests') return;
    const highlight = searchParams.get('highlight');
    router.replace(`/quotation-requests${highlight ? `?highlight=${encodeURIComponent(highlight)}` : ''}`);
  }, [requestedTab, searchParams, router]);

  // So New Quotation opens at once when it is clicked.
  useEffect(() => {
    const timer = setTimeout(() => void loadBuilder().catch(() => null), 2500);
    return () => clearTimeout(timer);
  }, []);

  function selectTab(next: QuotationTab) {
    // Already building one: dropping ?projectId / ?reviseId would swap it for another.
    if (next === 'new' && tab === 'new') return;
    // replace, not push: flipping a tab shouldn't fill the back button with
    // history. scroll:false keeps the viewport where it was.
    router.replace(next === 'overview' ? '/quotation' : `/quotation?tab=${next}`, { scroll: false });
  }

  return (
    <AppShell fillPage={tab === 'existing'} title="Quotations" subtitle="Build a new quotation, or search and follow up on quotations you've already created.">
      <div className={mq.pageTabs}>
        <SegmentedToggle<QuotationTab>
          value={tab}
          onChange={selectTab}
          options={TABS.map((t) => ({ value: t.key, label: t.label }))}
        />
        {/* Right corner: who you are, then the way into the full history.
            Same tab, so browser Back returns here. */}
        <div className={mq.pageTabsRight}>
          <span className={`${calcStyles.rolePill} ${ROLE_PILL_CLASS[currentUser.role] || calcStyles.rolePillUser}`}>
            {ROLE_LABELS[currentUser.role] || currentUser.role}
          </span>
          {isPrivileged && (
            <CommonButton variant="secondary" leadingIcon={<History />} href="/quotation-history">
              Quotation History
            </CommonButton>
          )}
          {isPrivileged && (
            <>
              <CommonButton native variant="secondary" leadingIcon={<Download />} href="/api/admin/quotations/export.csv">
                Export CSV
              </CommonButton>
              <CommonButton native variant="secondary" leadingIcon={<FileSpreadsheet />} href="/api/admin/quotations/export.xlsx">
                Export XLSX
              </CommonButton>
            </>
          )}
        </div>
      </div>
      <QuotationDraftsPanel userId={currentUser.id} openSlot={tab === 'new' ? quotationDraftSlot(searchParams) : undefined} />
      {tab === 'new' && (
        <QuotationCalculator currentUser={currentUser} canEditPricing={canEditPricing} isPrivileged={isPrivileged} embedded />
      )}
      {tab === 'overview' && <QuotationsOverview />}
      {tab === 'existing' && <MyQuotationsView embedded />}
    </AppShell>
  );
}
