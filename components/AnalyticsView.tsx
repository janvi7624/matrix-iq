'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CalendarClock,
  CalendarX,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Eye,
  FileClock,
  FileText,
  Handshake,
  IndianRupee,
  Layers,
  MapPin,
  Megaphone,
  PackageCheck,
  PackageOpen,
  PackageX,
  Presentation,
  ShoppingCart,
  Target,
  TrendingUp,
  Trophy,
  Truck,
  Users,
  Wrench,
  XCircle,
  type LucideIcon
} from 'lucide-react';
import { TmsBomRequestRecord, TmsProcurementRecord, TmsProjectRecord, TmsTaskRecord, UserRole } from '@/lib/types';
import { TMS_ROLE_KEYS } from '@/lib/tmsConstants';
import { closingDatePresetRange, ClosingDatePreset } from '@/lib/dateHelpers';
import AppShell from './AppShell';
import calcStyles from './calculator.module.css';
import analyticsStyles from './analyticsView.module.css';
import Dropdown from './ui/Dropdown';
import SegmentedToggle from './ui/SegmentedToggle';
import StatCard, { StatCardGrid } from './ui/StatCard';
import { SkeletonCards, SkeletonStatCards } from './ui/Skeleton';

interface AnalyticsViewProps {
  currentUser: { role: UserRole; isPrivileged: boolean };
}

type Tone = 'neutral' | 'success' | 'alert';

// One small, reusable tile for every KPI on this page — replaces the old
// bare number-over-label block with the same icon-badge card style the main
// Dashboard already uses (dashboard.module.css's kpiCardNew), so Analytics
// stops looking like an unstyled leftover of it.
function KpiTile({ icon: Icon, value, label, tone = 'neutral' }: { icon: LucideIcon; value: string | number; label: string; tone?: Tone }) {
  return (
    <StatCard
      icon={<Icon size={16} strokeWidth={2.2} />}
      tone={tone === 'alert' ? 'danger' : tone === 'success' ? 'success' : 'default'}
      value={value}
      label={label}
    />
  );
}

// A colored icon badge + title ahead of each domain's tile grid, so the page
// reads as distinct zones (Sales, Back Office, Technical, ...) instead of
// one undifferentiated wall of gray cards.
function SectionHeader({ icon: Icon, accentClass, title, note }: { icon: LucideIcon; accentClass: string; title: string; note?: string }) {
  return (
    <div className={analyticsStyles.sectionHeader}>
      <span className={`${analyticsStyles.sectionIconBadge} ${accentClass}`}>
        <Icon size={16} strokeWidth={2.2} />
      </span>
      <div>
        <h2 className={analyticsStyles.sectionTitle}>{title}</h2>
        {note && <p className={analyticsStyles.sectionNote}>{note}</p>}
      </div>
    </div>
  );
}

interface QuotationStats {
  total: number;
  draft: number;
  sent: number;
  approved: number;
  rejected: number;
  expired: number;
}

const QUOTATION_STAT_LABELS: { key: keyof QuotationStats; label: string; icon: LucideIcon; tone?: Tone }[] = [
  { key: 'total', label: 'Total Quotations', icon: FileText },
  { key: 'approved', label: 'Approved Quotations', icon: CheckCircle2, tone: 'success' },
  { key: 'rejected', label: 'Rejected Quotations', icon: XCircle, tone: 'alert' },
  { key: 'expired', label: 'Expired Quotations', icon: CalendarX, tone: 'alert' }
];

interface Kpis {
  totalProjects: number;
  siteVisitsToday: number;
  quotationsSent: number;
  upcomingDemos: number;
  pendingResponses: number;
  negotiations: number;
  wonDeals: number;
  lostDeals: number;
  conversionRate: number;
  upcomingSiteVisits: number;
  pendingApprovals: number;
  activeProjects: number;
  totalApproxValue: number;
}

const KPI_LABELS: { key: keyof Kpis; label: string; suffix?: string; icon: LucideIcon; tone?: Tone }[] = [
  { key: 'totalProjects', label: 'Total Projects', icon: Briefcase },
  { key: 'siteVisitsToday', label: 'Site Visits Today', icon: MapPin },
  { key: 'quotationsSent', label: 'Quotations Sent', icon: FileText },
  { key: 'upcomingDemos', label: 'Upcoming Demos', icon: Presentation },
  { key: 'pendingResponses', label: 'Pending Responses', icon: Clock },
  { key: 'negotiations', label: 'Negotiations', icon: Handshake },
  { key: 'wonDeals', label: 'Won Deals', icon: Trophy, tone: 'success' },
  { key: 'lostDeals', label: 'Lost Deals', icon: XCircle, tone: 'alert' },
  { key: 'conversionRate', label: 'Conversion Rate', suffix: '%', icon: TrendingUp, tone: 'success' }
];

const SALES_KPI_LABELS: { key: keyof Kpis; label: string; icon: LucideIcon }[] = [
  { key: 'upcomingSiteVisits', label: 'Upcoming Site Visits', icon: CalendarClock }
];

const MANAGER_KPI_LABELS: { key: keyof Kpis; label: string; icon: LucideIcon }[] = [
  { key: 'pendingApprovals', label: 'Pending Approvals', icon: ClipboardCheck },
  { key: 'activeProjects', label: 'Active Projects', icon: Layers }
];

interface BackOfficeKpis {
  pendingDc: number;
  materialsOut: number;
  materialsReturned: number;
  damagedMaterials: number;
  pendingVerification: number;
  todaysDispatch: number;
}

const BACK_OFFICE_KPI_LABELS: { key: keyof BackOfficeKpis; label: string; icon: LucideIcon; tone?: Tone }[] = [
  { key: 'pendingDc', label: 'Pending DC', icon: FileClock },
  { key: 'materialsOut', label: 'Materials Out', icon: PackageOpen },
  { key: 'materialsReturned', label: 'Materials Returned', icon: PackageCheck, tone: 'success' },
  { key: 'damagedMaterials', label: 'Damaged Materials', icon: PackageX, tone: 'alert' },
  { key: 'pendingVerification', label: 'Pending Verification', icon: ClipboardCheck },
  { key: 'todaysDispatch', label: "Today's Dispatch", icon: Truck }
];

// Raw lists from /api/tms/dashboard (same shape TmsDashboardView already
// consumes) — summarized here into KPI cards rather than fetching/computing
// counts a second way, so this can never drift from the TMS Dashboard's own
// numbers.
interface TmsDashboardResponse {
  projects: TmsProjectRecord[];
  tasks: TmsTaskRecord[];
  bomRequests: TmsBomRequestRecord[];
  procurements: TmsProcurementRecord[];
}

const OPEN_TASK_STATUSES = new Set(['to_do', 'in_progress', 'on_hold']);
const OPEN_BOM_STATUSES = new Set(['draft', 'submitted', 'under_review', 'approved', 'admin_approved', 'finance_approved', 'sent_for_procurement']);

function summarizeTechnical(data: TmsDashboardResponse) {
  const now = Date.now();
  return {
    activeProjects: data.projects.filter((p) => p.status === 'in_progress' || p.status === 'not_started' || p.status === 'planning').length,
    openTasks: data.tasks.filter((t) => OPEN_TASK_STATUSES.has(t.status)).length,
    overdueTasks: data.tasks.filter((t) => OPEN_TASK_STATUSES.has(t.status) && t.due_date && new Date(t.due_date).getTime() < now).length,
    pendingBomApprovals: data.bomRequests.filter((b) => OPEN_BOM_STATUSES.has(b.status)).length,
    pendingProcurement: data.procurements.filter((p) => p.delivery_status !== 'received' && p.delivery_status !== 'cancelled').length
  };
}

type TechnicalKpis = ReturnType<typeof summarizeTechnical>;

const TECHNICAL_KPI_LABELS: { key: keyof TechnicalKpis; label: string; icon: LucideIcon; tone?: Tone }[] = [
  { key: 'activeProjects', label: 'Active TMS Projects', icon: Layers },
  { key: 'openTasks', label: 'Open Tasks', icon: ClipboardList },
  { key: 'overdueTasks', label: 'Overdue Tasks', icon: AlertTriangle, tone: 'alert' },
  { key: 'pendingBomApprovals', label: 'Pending BOM Approvals', icon: ClipboardCheck },
  { key: 'pendingProcurement', label: 'Pending Procurement', icon: ShoppingCart }
];

interface MetaLeadAnalyticsBucket {
  key: string;
  label: string;
  count: number;
}

interface MetaLeadAnalytics {
  total: number;
  byPlatform: MetaLeadAnalyticsBucket[];
  byCampaign: MetaLeadAnalyticsBucket[];
  byForm: MetaLeadAnalyticsBucket[];
  byStatus: MetaLeadAnalyticsBucket[];
  byAssignedUser: MetaLeadAnalyticsBucket[];
  convertedToProject: number;
}

function BreakdownList({ title, buckets }: { title: string; buckets: MetaLeadAnalyticsBucket[] }) {
  if (!buckets.length) return null;
  const top = buckets.slice(0, 6);
  const max = Math.max(1, ...top.map((b) => b.count));
  return (
    <div className={analyticsStyles.breakdownCard}>
      <div className={analyticsStyles.breakdownTitle}>{title}</div>
      <div className={analyticsStyles.breakdownList}>
        {top.map((b) => (
          <div key={b.key} className={analyticsStyles.breakdownRow}>
            <span className={analyticsStyles.breakdownLabel} title={b.label}>{b.label}</span>
            <span className={analyticsStyles.breakdownBar} aria-hidden="true">
              <span className={analyticsStyles.breakdownFill} style={{ width: `${(b.count / max) * 100}%` }} />
            </span>
            <span className={analyticsStyles.breakdownCount}>{b.count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

interface MarketingStats {
  isReviewer: boolean;
  isTechnical: boolean;
  awaitingReview: number;
  awaitingMarketing: number;
  pendingTechnical: number;
  readyForDelivery: number;
  myPendingTechnical: number;
  myOpenCount: number;
}

type MarketingCountKey = 'myOpenCount' | 'awaitingReview' | 'awaitingMarketing' | 'readyForDelivery' | 'myPendingTechnical' | 'pendingTechnical';

// Which cards to show depends on the viewer's own relationship to the
// pipeline (reviewer sees the review queue, everyone sees their own open
// requests) — same distinction /api/marketing-requests/stats itself draws.
// Keyed to the numeric fields only (MarketingCountKey) — isReviewer/
// isTechnical are booleans and were never meant to be rendered as a count.
function marketingKpiLabels(stats: MarketingStats): { key: MarketingCountKey; label: string; icon: LucideIcon }[] {
  const labels: { key: MarketingCountKey; label: string; icon: LucideIcon }[] = [{ key: 'myOpenCount', label: 'My Open Requests', icon: FileText }];
  if (stats.isReviewer) labels.push({ key: 'awaitingReview', label: 'Awaiting Review', icon: Eye }, { key: 'awaitingMarketing', label: 'In Marketing', icon: Megaphone });
  labels.push({ key: 'readyForDelivery', label: 'Ready for Delivery', icon: PackageCheck });
  if (stats.isTechnical) labels.push({ key: 'myPendingTechnical', label: 'Awaiting My Technical Review', icon: Wrench });
  else labels.push({ key: 'pendingTechnical', label: 'Awaiting Technical Review', icon: Wrench });
  return labels;
}

export default function AnalyticsView({ currentUser }: AnalyticsViewProps) {
  const [kpis, setKpis] = useState<Kpis | null>(null);
  const [closingPreset, setClosingPreset] = useState<ClosingDatePreset>('all');
  const [closingFrom, setClosingFrom] = useState('');
  const [closingTo, setClosingTo] = useState('');
  const [quotationStats, setQuotationStats] = useState<QuotationStats | null>(null);
  const [backOfficeKpis, setBackOfficeKpis] = useState<BackOfficeKpis | null>(null);
  const [tmsData, setTmsData] = useState<TmsDashboardResponse | null>(null);
  const [marketingStats, setMarketingStats] = useState<MarketingStats | null>(null);
  const [metaLeadAnalytics, setMetaLeadAnalytics] = useState<MetaLeadAnalytics | null>(null);
  // The tab the viewer picked; falls back to the first area with data.
  const [areaPick, setAreaPick] = useState<'sales' | 'backoffice' | 'technical' | 'marketing' | 'meta'>('sales');

  // Role Management's isPrivileged flag, resolved server-side — NOT
  // re-derived from role name here, since an admin can toggle a role's
  // privileged status independently of what the role is called.
  const isPrivileged = currentUser.isPrivileged;
  const isBackOffice = currentUser.role === 'backoffice' || isPrivileged;
  const isSales = currentUser.role === 'user';
  // Technical department (TMS) — any of its roles, or a privileged viewer
  // overseeing everything, same "privileged sees every department's numbers"
  // convention the rest of this page already follows for Sales/Back Office.
  const isTechnical = (TMS_ROLE_KEYS as readonly string[]).includes(currentUser.role) || isPrivileged;

  // Sales & Back Office analytics are unchanged from before — same three
  // fetches, same endpoints, same shapes. The only addition is the Closing
  // Date filter, passed through as query params so every KPI below becomes
  // filter-aware from the one server-side change in app/api/projects/kpis/route.ts.
  const closingRange = useMemo(
    () => (closingPreset === 'custom' ? { from: closingFrom, to: closingTo } : closingDatePresetRange(closingPreset)),
    [closingPreset, closingFrom, closingTo]
  );

  useEffect(() => {
    const params = new URLSearchParams();
    if (closingRange.from) params.set('closingFrom', closingRange.from);
    if (closingRange.to) params.set('closingTo', closingRange.to);
    const qs = params.toString();
    fetch(`/api/projects/kpis${qs ? `?${qs}` : ''}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: Kpis | null) => setKpis(data))
      .catch(() => setKpis(null));
  }, [closingRange]);

  useEffect(() => {
    if (!isBackOffice) return;
    fetch('/api/backoffice/kpis')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: BackOfficeKpis | null) => setBackOfficeKpis(data))
      .catch(() => setBackOfficeKpis(null));
  }, [isBackOffice]);

  useEffect(() => {
    fetch('/api/quotations/stats')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: QuotationStats | null) => setQuotationStats(data))
      .catch(() => setQuotationStats(null));
  }, []);

  // Technical — reuses the same /api/tms/dashboard the full TMS Dashboard
  // page already calls, summarized into KPI cards below.
  useEffect(() => {
    if (!isTechnical) return;
    fetch('/api/tms/dashboard')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: TmsDashboardResponse | null) => setTmsData(data))
      .catch(() => setTmsData(null));
  }, [isTechnical]);

  // Marketing — reuses the existing marketing-requests stats endpoint.
  // Fetched for every role, not just Marketing/privileged: the endpoint
  // itself already scopes non-reviewer/non-technical viewers to only the
  // requests they raised or are assigned to (lib/marketingRequestStore.ts's
  // list()), so a Sales rep's or HR's own pending marketing request (e.g. a
  // festival banner) was previously invisible here purely because of their
  // role, even though the data was already theirs to see. The section below
  // still only renders when there's something of theirs to show.
  useEffect(() => {
    fetch('/api/marketing-requests/stats')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: MarketingStats | null) => setMarketingStats(data))
      .catch(() => setMarketingStats(null));
  }, []);

  // Meta Lead Ads — everyone who can already see leads (every role reaches
  // /leads) gets this breakdown; it's just a summarized view of records
  // already visible to them via the normal department-scoped lead list.
  useEffect(() => {
    fetch('/api/leads/meta-analytics')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: MetaLeadAnalytics | null) => setMetaLeadAnalytics(data))
      .catch(() => setMetaLeadAnalytics(null));
  }, []);

  const technicalKpis = useMemo(() => (tmsData ? summarizeTechnical(tmsData) : null), [tmsData]);

  const showMarketing =
    marketingStats &&
    (marketingStats.isReviewer ||
      marketingStats.isTechnical ||
      marketingStats.myOpenCount > 0 ||
      marketingStats.readyForDelivery > 0 ||
      marketingStats.pendingTechnical > 0 ||
      marketingStats.myPendingTechnical > 0);

  const nothingLoadedYet = !quotationStats && !kpis && !backOfficeKpis && !technicalKpis && !marketingStats && !metaLeadAnalytics;

  // One area at a time — tabs for the areas this viewer actually has data for.
  type Area = 'sales' | 'backoffice' | 'technical' | 'marketing' | 'meta';
  const areas: { key: Area; label: string; icon: LucideIcon }[] = [
    ...(quotationStats || kpis ? [{ key: 'sales' as Area, label: 'Sales & Pipeline', icon: TrendingUp }] : []),
    ...(backOfficeKpis ? [{ key: 'backoffice' as Area, label: 'Back Office', icon: PackageOpen }] : []),
    ...(technicalKpis ? [{ key: 'technical' as Area, label: 'Technical', icon: Wrench }] : []),
    ...(showMarketing ? [{ key: 'marketing' as Area, label: 'Marketing', icon: Megaphone }] : []),
    ...(metaLeadAnalytics && metaLeadAnalytics.total > 0 ? [{ key: 'meta' as Area, label: 'Meta Lead Ads', icon: Target }] : [])
  ];
  const area: Area | undefined = areas.find((a) => a.key === areaPick)?.key ?? areas[0]?.key;

  const closedDeals = kpis ? kpis.wonDeals + kpis.lostDeals : 0;
  const quotationOther = quotationStats ? Math.max(0, quotationStats.total - quotationStats.approved - quotationStats.rejected - quotationStats.expired) : 0;

  return (
    <AppShell title="Analytics" subtitle="Quotation, project, and pipeline performance at a glance.">
      <div className={analyticsStyles.page}>
        {areas.length > 1 && (
          <div className={analyticsStyles.tabRow}>
            <SegmentedToggle<Area>
              value={area ?? 'sales'}
              onChange={setAreaPick}
              options={areas.map((a) => ({
                value: a.key,
                label: (
                  <span className={analyticsStyles.tabLabel}>
                    <a.icon size={14} aria-hidden="true" /> {a.label}
                  </span>
                )
              }))}
            />
          </div>
        )}

        {nothingLoadedYet && (
          <div className={analyticsStyles.page}>
            <SkeletonStatCards count={4} />
            <SkeletonCards count={3} />
          </div>
        )}

        {/* ---------------- Sales & Pipeline ---------------- */}
        {area === 'sales' && (
          <div className={analyticsStyles.section}>
            <div className={analyticsStyles.sectionTop}>
              <SectionHeader icon={TrendingUp} accentClass={analyticsStyles.accentSales} title="Sales & Pipeline" />
              {kpis && (
                <div className={analyticsStyles.filterBar}>
                  <Dropdown<Exclude<ClosingDatePreset, 'all'>>
                    value={closingPreset === 'all' ? '' : closingPreset}
                    onChange={(v) => setClosingPreset(v || 'all')}
                    placeholder="Closing Date: All"
                    ariaLabel="Closing date"
                    options={[
                      { value: 'today', label: 'Closing Today' },
                      { value: 'this_week', label: 'Closing This Week' },
                      { value: 'this_month', label: 'Closing This Month' },
                      { value: 'next_7', label: 'Closing Next 7 Days' },
                      { value: 'next_30', label: 'Closing Next 30 Days' },
                      { value: 'custom', label: 'Closing: Custom Range…' }
                    ]}
                  />
                  {closingPreset === 'custom' && (
                    <>
                      <input type="date" className={calcStyles.formControl} value={closingFrom} onChange={(e) => setClosingFrom(e.target.value)} aria-label="Closing from" />
                      <input type="date" className={calcStyles.formControl} value={closingTo} onChange={(e) => setClosingTo(e.target.value)} aria-label="Closing to" />
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Headline: value, conversion, win/loss, quotation outcomes. */}
            <div className={analyticsStyles.heroGrid}>
              {kpis && (
                <div className={`${analyticsStyles.heroCard} ${analyticsStyles.heroPrimary}`}>
                  <span className={analyticsStyles.heroLabel}><IndianRupee size={14} aria-hidden="true" /> Total approx. value</span>
                  <span className={analyticsStyles.heroValue}>₹{kpis.totalApproxValue.toLocaleString('en-IN')}</span>
                  <span className={analyticsStyles.heroHint}>{kpis.totalProjects} projects · {kpis.activeProjects} active</span>
                </div>
              )}
              {kpis && (
                <div className={analyticsStyles.heroCard}>
                  <span className={analyticsStyles.heroLabel}><Trophy size={14} aria-hidden="true" /> Won vs lost</span>
                  <span className={analyticsStyles.heroValue}>{kpis.conversionRate}%<small> conversion</small></span>
                  <div className={analyticsStyles.splitBar} aria-label={`${kpis.wonDeals} won, ${kpis.lostDeals} lost`}>
                    {closedDeals > 0 ? (
                      <>
                        <span className={analyticsStyles.splitWon} style={{ width: `${(kpis.wonDeals / closedDeals) * 100}%` }} />
                        <span className={analyticsStyles.splitLost} style={{ width: `${(kpis.lostDeals / closedDeals) * 100}%` }} />
                      </>
                    ) : (
                      <span className={analyticsStyles.splitEmpty} />
                    )}
                  </div>
                  <span className={analyticsStyles.legend}>
                    <span><i className={analyticsStyles.dotWon} /> {kpis.wonDeals} won</span>
                    <span><i className={analyticsStyles.dotLost} /> {kpis.lostDeals} lost</span>
                  </span>
                </div>
              )}
              {quotationStats && (
                <div className={analyticsStyles.heroCard}>
                  <span className={analyticsStyles.heroLabel}><FileText size={14} aria-hidden="true" /> Quotation outcomes</span>
                  <span className={analyticsStyles.heroValue}>{quotationStats.total}<small> quotations</small></span>
                  <div className={analyticsStyles.splitBar}>
                    {quotationStats.total > 0 ? (
                      <>
                        <span className={analyticsStyles.splitWon} style={{ width: `${(quotationStats.approved / quotationStats.total) * 100}%` }} />
                        <span className={analyticsStyles.splitOpen} style={{ width: `${(quotationOther / quotationStats.total) * 100}%` }} />
                        <span className={analyticsStyles.splitLost} style={{ width: `${(quotationStats.rejected / quotationStats.total) * 100}%` }} />
                        <span className={analyticsStyles.splitMuted} style={{ width: `${(quotationStats.expired / quotationStats.total) * 100}%` }} />
                      </>
                    ) : (
                      <span className={analyticsStyles.splitEmpty} />
                    )}
                  </div>
                  <span className={analyticsStyles.legend}>
                    <span><i className={analyticsStyles.dotWon} /> {quotationStats.approved} approved</span>
                    <span><i className={analyticsStyles.dotOpen} /> {quotationOther} open</span>
                    <span><i className={analyticsStyles.dotLost} /> {quotationStats.rejected} rejected</span>
                    <span><i className={analyticsStyles.dotMuted} /> {quotationStats.expired} expired</span>
                  </span>
                </div>
              )}
            </div>

            {/* Every count as its own tile, under the bar cards above. */}
            {quotationStats && (
              <div className={analyticsStyles.panel}>
                <div className={analyticsStyles.panelTitle}>Quotations</div>
                <StatCardGrid className={analyticsStyles.kpiGrid}>
                  {QUOTATION_STAT_LABELS.map((s) => (
                    <KpiTile key={s.key} icon={s.icon} tone={s.tone} value={quotationStats[s.key]} label={s.label} />
                  ))}
                </StatCardGrid>
              </div>
            )}

            {kpis && (
              <div className={analyticsStyles.panel}>
                <div className={analyticsStyles.panelTitle}>Pipeline</div>
                <StatCardGrid className={analyticsStyles.kpiGrid}>
                  {KPI_LABELS.map((k) => (
                    <KpiTile key={k.key} icon={k.icon} tone={k.tone} value={`${kpis[k.key]}${k.suffix || ''}`} label={k.label} />
                  ))}
                  {isSales && SALES_KPI_LABELS.map((k) => <KpiTile key={k.key} icon={k.icon} value={kpis[k.key]} label={k.label} />)}
                  {isPrivileged && MANAGER_KPI_LABELS.map((k) => <KpiTile key={k.key} icon={k.icon} value={kpis[k.key]} label={k.label} />)}
                </StatCardGrid>
              </div>
            )}
          </div>
        )}

        {/* ---------------- Back Office ---------------- */}
        {area === 'backoffice' && backOfficeKpis && (
          <div className={analyticsStyles.section}>
            <SectionHeader icon={PackageOpen} accentClass={analyticsStyles.accentBackOffice} title="Back Office" />
            <div className={analyticsStyles.panel}>
              <StatCardGrid className={analyticsStyles.kpiGrid}>
                {BACK_OFFICE_KPI_LABELS.map((k) => (
                  <KpiTile key={k.key} icon={k.icon} tone={k.tone} value={backOfficeKpis[k.key]} label={k.label} />
                ))}
              </StatCardGrid>
            </div>
          </div>
        )}

        {/* ---------------- Technical ---------------- */}
        {area === 'technical' && technicalKpis && (
          <div className={analyticsStyles.section}>
            <SectionHeader icon={Wrench} accentClass={analyticsStyles.accentTechnical} title="Technical" />
            <div className={analyticsStyles.panel}>
              <StatCardGrid className={analyticsStyles.kpiGrid}>
                {TECHNICAL_KPI_LABELS.map((k) => (
                  <KpiTile key={k.key} icon={k.icon} tone={k.tone} value={technicalKpis[k.key]} label={k.label} />
                ))}
              </StatCardGrid>
            </div>
          </div>
        )}

        {/* ---------------- Marketing ---------------- */}
        {area === 'marketing' && showMarketing && marketingStats && (
          <div className={analyticsStyles.section}>
            <SectionHeader icon={Megaphone} accentClass={analyticsStyles.accentMarketing} title="Marketing" />
            <div className={analyticsStyles.panel}>
              <StatCardGrid className={analyticsStyles.kpiGrid}>
                {marketingKpiLabels(marketingStats).map((k) => (
                  <KpiTile key={k.key} icon={k.icon} value={marketingStats[k.key]} label={k.label} />
                ))}
              </StatCardGrid>
            </div>
          </div>
        )}

        {/* ---------------- Meta Lead Ads ---------------- */}
        {area === 'meta' && metaLeadAnalytics && metaLeadAnalytics.total > 0 && (
          <div className={analyticsStyles.section}>
            <SectionHeader
              icon={Target}
              accentClass={analyticsStyles.accentMeta}
              title="Meta Lead Ads"
              note="A Meta lead becomes a project only after a sales rep calls it and marks it suitable, so “Qualified on a call” is a quality figure, not a routing one. Counts before that change are not comparable with these."
            />
            <div className={analyticsStyles.heroGrid}>
              <div className={`${analyticsStyles.heroCard} ${analyticsStyles.heroPrimary}`}>
                <span className={analyticsStyles.heroLabel}><Users size={14} aria-hidden="true" /> Total Meta leads</span>
                <span className={analyticsStyles.heroValue}>{metaLeadAnalytics.total}</span>
              </div>
              <div className={analyticsStyles.heroCard}>
                <span className={analyticsStyles.heroLabel}><TrendingUp size={14} aria-hidden="true" /> Qualified on a call → Project</span>
                <span className={analyticsStyles.heroValue}>
                  {metaLeadAnalytics.convertedToProject}
                  <small> ({Math.round((metaLeadAnalytics.convertedToProject / metaLeadAnalytics.total) * 100)}%)</small>
                </span>
                <div className={analyticsStyles.splitBar}>
                  <span className={analyticsStyles.splitWon} style={{ width: `${(metaLeadAnalytics.convertedToProject / metaLeadAnalytics.total) * 100}%` }} />
                </div>
              </div>
            </div>
            <div className={analyticsStyles.breakdownGrid}>
              <BreakdownList title="By Campaign" buckets={metaLeadAnalytics.byCampaign} />
              <BreakdownList title="By Form" buckets={metaLeadAnalytics.byForm} />
              <BreakdownList title="By Platform" buckets={metaLeadAnalytics.byPlatform} />
              {/* Its buckets are "Converted to Project" / "New" — "New" now
                  covers everything a call hasn't qualified yet, including
                  leads called back or ruled out. */}
              <BreakdownList title="By Status (project = qualified on a call)" buckets={metaLeadAnalytics.byStatus} />
              <BreakdownList title="By Assigned Sales Person" buckets={metaLeadAnalytics.byAssignedUser} />
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
