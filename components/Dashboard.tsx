'use client';

import { createElement, Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import Link from '@/components/ui/AppLink';
import { DemoScheduleRecord, ModuleConfigRecord, ProjectHandoverRecord, ProjectRecord, UserRole } from '@/lib/types';
import type { SalesTeamSummaryRow } from '@/lib/salesTeamSummary';
import { DepartmentBreakdown } from '@/lib/projectDepartmentOptions';
import { formatMoney } from '@/lib/format';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import CommonChip from './ui/CommonChip';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import StatCard, { StatCardGrid } from './ui/StatCard';
import HealthGauge, { BAND_COLOR, BAND_TEXT } from './ui/HealthGauge';
import DepartmentHealthDetail from './DepartmentHealthDetail';
import { BRAND } from '@/lib/branding';
import type { MyDailyReportStatus } from '@/lib/dailyReportTypes';
import type { DailyReportAdminBrief } from '@/lib/dailyReportService';
import type { MyTargetSummary } from '@/lib/myTargetSummary';
import type { UpcomingCelebrations } from '@/lib/celebrationStore';
import { useModuleSections } from '@/lib/useModuleSections';
import { useCollapsibleSections } from '@/lib/useCollapsibleSections';
import { primarySectionForDepartment } from '@/lib/departmentCategoryMap';
import { sectionIconFor, resolveModuleIcon, ATTENTION_ICON, ALL_CAUGHT_UP_ICON, ANALYTICS_ICON, DUE_SECTION_ICON, departmentIconFor } from '@/lib/icons';
import {
  ChevronRight,
  Contact,
  FileText,
  Briefcase,
  IndianRupee,
  ListChecks,
  Users as UsersIcon,
  X,
  Plus,
  CheckCircle2,
  Calendar,
  Sun,
  SunMedium,
  Moon,
  ShieldCheck,
  BarChart3,
  Layers,
  Sparkles,
  Zap,
  ArrowRight,
  LayoutGrid,
  ListFilter,
  AlertTriangle,
  Trophy,
  Activity,
  Table as TableIcon,
  Copy,
  Check,
  ClipboardList
} from 'lucide-react';
import Modal from './ui/Modal';
import { hasSeenCelebrationPopup, markCelebrationPopupSeen } from '@/lib/celebrationPopupSeen';
import Table from './ui/Table';
import StatusBadge from './ui/StatusBadge';
import EmptyState from './ui/EmptyState';
import { Skeleton, SkeletonList, SkeletonTable } from './ui/Skeleton';
import CelebrationsSection from './CelebrationsSection';
import AppreciationWall from './AppreciationWall';
import MyTargetPanel from './MyTargetPanel';
import DailyReportAdminBriefWidget from './DailyReportAdminBriefWidget';
import AiTodayCallsWidget from './AiTodayCallsWidget';
import { readDashboardSnapshot, saveDashboardSnapshot } from '@/lib/dashboardSnapshot';
import { useAutoRefresh, DEFAULT_REFRESH_MS } from '@/lib/useAutoRefresh';
import styles from './dashboard.module.css';
import { fetchCached, OPTIONS_TTL_MS } from '@/lib/fetchCached';
import { usePersistentFilter } from '@/lib/persistentFilter';

const DUE_AFTER_SECTION = 'Workspace';
const DUE_SECTION_LABEL = 'Due';

interface DashboardProps {
  currentUser: { id: string; username: string; name: string; role: UserRole; department?: string; designation?: string; isPrivileged: boolean };
}

type ManagersByDepartment = Record<string, { id: string; username: string; name: string }[]>;

interface Kpis {
  pendingApprovals: number;
  totalProjects: number;
  activeProjects: number;
  conversionRate: number;
}

interface HeadlineKpis {
  totalLeads: number;
  totalQuotations: number;
  totalQuotationValue: number;
}

interface BackOfficeKpis {
  pendingDc: number;
  pendingVerification: number;
  pendingDispatch: number;
}

interface HealthGaugeData {
  department: string;
  score: number;
  band: 'red' | 'yellow' | 'green' | 'na';
  breakdown: { label: string; value: string; showOnCard?: boolean }[];
}

interface HealthResponse {
  scope: 'org' | 'department' | 'self';
  gauges: HealthGaugeData[];
}

interface AttentionItem {
  key: string;
  label: string;
  count: number;
  href: string;
  tone: 'urgent' | 'info';
  group: 'pending' | 'due';
}

function getInitials(name: string): string {
  if (!name) return 'U';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getTimeGreeting(): { text: string; Icon: typeof Sun } {
  const hour = new Date().getHours();
  if (hour < 12) return { text: 'Good morning', Icon: Sun };
  if (hour < 17) return { text: 'Good afternoon', Icon: SunMedium };
  return { text: 'Good evening', Icon: Moon };
}

function getFormattedDate(): string {
  const now = new Date();
  return now.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

const SECTION_DESCRIPTIONS: Record<string, string> = {
  Workspace: 'Core everyday productivity and task overview',
  Sales: 'Commercial pipeline, leads, estimations, and quotes',
  Technical: 'Engineering rosters, BOMs, and TMS project deliverables',
  Operations: 'Logistics, material inventory, and travel schedules',
  Accounts: 'Financial vouchers, reimbursements, and payouts',
  HR: 'Staff attendance, leave oversight, and team records',
  Administration: 'System configurations, roles, and module management',
  Reports: 'Executive reporting, summaries, and audit tracking'
};

export default function Dashboard({ currentUser }: DashboardProps) {
  // Just enough to decide whether to prompt, and with what wording. The
  // dedicated /status endpoint exists so this costs three lookups rather
  // than the full employee page payload — every person loads this screen.
  const [dailyReport, setDailyReport] = useState<MyDailyReportStatus | null>(null);
  const [followUpCount, setFollowUpCount] = useState<number | null>(null);
  const [reminderCount, setReminderCount] = useState<number | null>(null);
  const [kpis, setKpis] = useState<Kpis | null>(null);
  const [backOfficeKpis, setBackOfficeKpis] = useState<BackOfficeKpis | null>(null);
  const [headlineKpis, setHeadlineKpis] = useState<HeadlineKpis | null>(null);
  const [modules, setModules] = useState<ModuleConfigRecord[] | null>(null);
  const [unattendedLeads, setUnattendedLeads] = useState<number | null>(null);
  const [metaLeadsToday, setMetaLeadsToday] = useState<number>(0);
  const [marketingStats, setMarketingStats] = useState<{ isReviewer: boolean; awaitingReview?: number; myOpenCount?: number } | null>(null);
  const [marketingReminderUrgentCount, setMarketingReminderUrgentCount] = useState<number>(0);
  // Counted server-side. The full project list used to come down here — 483
  // kB of a 522 kB response — so the browser could count four departments.
  const [departmentBreakdown, setDepartmentBreakdown] = useState<DepartmentBreakdown | null>(null);
  // Loaded only when the department drill-down is opened, which is rarely.
  const [drillDownProjects, setDrillDownProjects] = useState<ProjectRecord[]>([]);
  const [demos, setDemos] = useState<DemoScheduleRecord[] | null>(null);
  const [managersByDepartment, setManagersByDepartment] = useState<ManagersByDepartment>({});
  // Just the department of each queued demo's assignee, which is all the
  // dashboard ever needed from the technical roster. See the route.
  const [demoAssigneeDepartments, setDemoAssigneeDepartments] = useState<Record<string, string>>({});
  const [pendingHandovers, setPendingHandovers] = useState<ProjectHandoverRecord[]>([]);
  const [pendingTechnicalApprovals, setPendingTechnicalApprovals] = useState<{ project_id: string; project_label: string; requested_name: string }[]>([]);
  const [travelPendingCount, setTravelPendingCount] = useState<number>(0);
  const [pendingProjectConfirmations, setPendingProjectConfirmations] = useState<number>(0);
  const [pendingProjectConfirmationsTeam, setPendingProjectConfirmationsTeam] = useState<number>(0);
  const [salesLeadership, setSalesLeadership] = useState(false);
  const [salesTeamSummary, setSalesTeamSummary] = useState<SalesTeamSummaryRow[] | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [openHealthDepartment, setOpenHealthDepartment] = useState<string | null>(null);
  // Folded into /api/dashboard's own payload — see that route's comment for
  // why these three specifically (and not health/celebrations) moved in.
  const [myTarget, setMyTarget] = useState<MyTargetSummary | null>(null);
  const [dailyReportBrief, setDailyReportBrief] = useState<DailyReportAdminBrief | null>(null);
  const [upcomingCelebrations, setUpcomingCelebrations] = useState<UpcomingCelebrations | null>(null);

  // Health Section Controls
  const [healthBandFilter, setHealthBandFilter] = usePersistentFilter<'all' | 'red' | 'yellow' | 'green'>('dashboard.health.band', 'all');
  const [healthSortOrder, setHealthSortOrder] = usePersistentFilter<'priority' | 'top' | 'alpha'>('dashboard.health.sort', 'priority');
  const [healthViewMode, setHealthViewMode] = usePersistentFilter<'cards' | 'leaderboard'>('dashboard.health.viewMode', 'cards');
  const [healthSearchQuery, setHealthSearchQuery] = usePersistentFilter('dashboard.health.search', '');

  // The three summary cards above the department list are navigation, not
  // toggles. Setting the band alone was a silent no-op whenever the card's
  // own band was already active — which for 'Overall Health' is the default
  // and the persisted state, so its View button appeared dead on every fresh
  // load. Clearing the search too (a stale query could otherwise leave 'view
  // ALL departments' showing one) and scrolling the list into view means a
  // click always produces visible feedback.
  const showHealthBand = useCallback((band: 'all' | 'red' | 'yellow' | 'green') => {
    setHealthBandFilter(band);
    setHealthSearchQuery('');
    // After the filter has re-rendered the list, not before.
    requestAnimationFrame(() => {
      document.getElementById('department-health-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, [setHealthBandFilter, setHealthSearchQuery]);
  const [copiedHealthToast, setCopiedHealthToast] = useState(false);

  // Module Directory Controls
  const [moduleSearchQuery, setModuleSearchQuery] = usePersistentFilter('dashboard.modules.search', '');
  const [selectedCategoryTab, setSelectedCategoryTab] = usePersistentFilter<string>('dashboard.modules.category', 'all');
  const [moduleViewMode, setModuleViewMode] = usePersistentFilter<'accordion' | 'grid'>('dashboard.modules.viewMode', 'accordion');

  const isPrivileged = currentUser.isPrivileged;
  const isBackOffice = currentUser.role === 'backoffice' || isPrivileged;

  const sections = useModuleSections(modules);

  const primarySection = primarySectionForDepartment(currentUser.department);
  const orderedSections = useMemo(() => {
    if (!primarySection) return sections;
    const idx = sections.findIndex((s) => s.label === primarySection);
    if (idx <= 0) return sections;
    return [sections[idx], ...sections.slice(0, idx), ...sections.slice(idx + 1)];
  }, [sections, primarySection]);

  const allSectionLabels = useMemo(
    () => [...orderedSections.map((section) => section.label), ...(salesLeadership ? [DUE_SECTION_LABEL] : [])],
    [orderedSections, salesLeadership]
  );

  const { isExpanded, toggle } = useCollapsibleSections(primarySection, { accordion: true, allLabels: allSectionLabels });

  const dueAfterSection = useMemo(() => {
    if (!orderedSections.length) return null;
    if (orderedSections.some((section) => section.label === DUE_AFTER_SECTION)) return DUE_AFTER_SECTION;
    return orderedSections[orderedSections.length - 1].label;
  }, [orderedSections]);

  // The main figures are asked for alone, first; everything else on the page
  // waits for them (mainSettled), so it can't hold them up.
  const [mainSettled, setMainSettled] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- /api/dashboard's own payload
  function applyMain(data: any) {
    setModules(data.modules ?? []);
    setKpis(data.kpis ?? null);
    setBackOfficeKpis(data.backOfficeKpis ?? null);
    setHeadlineKpis(data.headlineKpis ?? null);
    setFollowUpCount(data.followUpCount ?? null);
    setReminderCount(data.reminderCount ?? null);
    setUnattendedLeads(data.unattendedLeads ?? null);
    setMetaLeadsToday(data.metaLeadsToday ?? 0);
    setMarketingStats(data.marketingStats ?? null);
    setMarketingReminderUrgentCount(data.marketingReminderUrgentCount ?? 0);
    setDepartmentBreakdown(data.departmentBreakdown ?? null);
    setDemos(data.demos ?? []);
    setManagersByDepartment(data.managersByDepartment ?? {});
    setDemoAssigneeDepartments(data.demoAssigneeDepartments ?? {});
    setPendingHandovers(data.pendingHandovers ?? []);
    setPendingTechnicalApprovals(data.pendingTechnicalApprovals ?? []);
    setTravelPendingCount(data.travelPendingCount ?? 0);
    setPendingProjectConfirmations(data.pendingProjectConfirmations ?? 0);
    setPendingProjectConfirmationsTeam(data.pendingProjectConfirmationsTeam ?? 0);
    setSalesLeadership(!!data.salesLeadership);
    setSalesTeamSummary(data.salesTeamSummary ?? null);
  }

  // `initial` distinguishes the first load from a background refresh: only
  // the first one is allowed to clear the page on failure. See the .catch.
  async function loadDashboard(initial = false) {
    return fetch('/api/dashboard?part=main')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) throw new Error('no data');
        applyMain(data);
        saveDashboardSnapshot(currentUser.id, 'main', data);
      })
      .catch(() => {
        // A background refresh that fails leaves the page exactly as it is.
        // Blanking fourteen panels because one poll timed out would be far
        // worse than showing data a minute old.
        if (!initial) return;
        saveDashboardSnapshot(currentUser.id, 'main', null);
        setModules([]);
        setKpis(null);
        setHeadlineKpis(null);
        setBackOfficeKpis(null);
        setFollowUpCount(null);
        setReminderCount(null);
        setUnattendedLeads(null);
        setMarketingStats(null);
        setDepartmentBreakdown(null);
        setDemos([]);
        setManagersByDepartment({});
        setDemoAssigneeDepartments({});
        setSalesLeadership(false);
        setSalesTeamSummary(null);
      });
  }

  // Each of these four is null when it could not be worked out (see
  // app/api/dashboard/route.ts), which hides that widget and nothing else.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- /api/dashboard's own payload
  function applyWidgets(data: any) {
    setDailyReport(data?.dailyReportStatus ?? null);
    setMyTarget(data?.myTarget ?? null);
    setDailyReportBrief(data?.dailyReportBrief ?? null);
    setUpcomingCelebrations(data?.upcomingCelebrations ?? null);
  }

  async function loadWidgets(initial = false) {
    return fetch('/api/dashboard?part=widgets')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) throw new Error('no data');
        applyWidgets(data);
        saveDashboardSnapshot(currentUser.id, 'widgets', data);
      })
      .catch(() => {
        if (!initial) return;
        saveDashboardSnapshot(currentUser.id, 'widgets', null);
        applyWidgets(null);
      });
  }

  async function loadHealth() {
    return fetch('/api/dashboard/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        setHealth(data);
        saveDashboardSnapshot(currentUser.id, 'health', data);
      })
      // Same reasoning as above — keep the gauges that are on screen.
      .catch(() => {});
  }

  useEffect(() => {
    // What this tab showed a moment ago, until the current figures arrive.
    const main = readDashboardSnapshot(currentUser.id, 'main');
    if (main) applyMain(main);
    const widgets = readDashboardSnapshot(currentUser.id, 'widgets');
    if (widgets) applyWidgets(widgets);
    const savedHealth = readDashboardSnapshot(currentUser.id, 'health');
    if (savedHealth) setHealth(savedHealth);
    void loadDashboard(true).finally(() => setMainSettled(true));
  }, []);

  // Both dashboard payloads refreshed together on focus / slow interval, so
  // the KPI row and the health grid never show different moments in time.
  // Doubled from the shared DEFAULT_REFRESH_MS (60s) specifically for this
  // page, not changed app-wide: loadHealth() is the expensive org-wide
  // department-scoring query every admin/manager viewer triggers (see
  // app/api/dashboard/health/route.ts's own cache comment for the full
  // connection-budget reasoning), while NotificationBell/Leads/Projects/TMS
  // elsewhere still poll at the normal 60s — those aren't part of this
  // bottleneck and slowing them too would just trade one complaint
  // (dashboard load) for another (stale notifications) for no benefit.
  useAutoRefresh(
    async () => {
      await loadDashboard();
      await loadWidgets();
      await loadHealth();
    },
    { intervalMs: DEFAULT_REFRESH_MS * 2 }
  );

  const [celebrations, setCelebrations] = useState<{ userId: string; name: string; type: 'birthday' | 'anniversary'; years?: number }[]>([]);
  const [festival, setFestival] = useState<{ key: string; name: string; greeting: string } | null>(null);
  const [celebrationsDismissed, setCelebrationsDismissed] = useState(false);
  const [celebrationsAlreadySeen] = useState<boolean | null>(() =>
    typeof window === 'undefined' ? null : hasSeenCelebrationPopup(currentUser.username)
  );
  async function loadCelebrations() {
    return fetch('/api/dashboard/celebrations')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        setCelebrations(data?.celebrations ?? []);
        setFestival(data?.festival ?? null);
      })
      .catch(() => {
        setCelebrations([]);
        setFestival(null);
      });
  }

  // Department health is the heaviest read on the page, so it goes last: after
  // the widgets and the celebrations, never competing with them for the
  // server's few database connections.
  useEffect(() => {
    if (!mainSettled) return;
    void Promise.allSettled([loadWidgets(true), loadCelebrations()]).then(() => loadHealth());
  }, [mainSettled]);

  const showCelebrations = (celebrations.length > 0 || !!festival) && celebrationsAlreadySeen === false && !celebrationsDismissed;

  useEffect(() => {
    if (showCelebrations) markCelebrationPopupSeen(currentUser.username);
  }, [showCelebrations, currentUser.username]);

  // The department drill-down needs the viewer's projects, but only once it
  // is actually opened. /api/projects is the same viewer-scoped list the
  // dashboard used to inline, and it is cached (lib/fetchCached), so this is
  // often already warm from a picker elsewhere.
  useEffect(() => {
    if (!openHealthDepartment) return;
    let cancelled = false;
    fetchCached('/api/projects', OPTIONS_TTL_MS)
      .then((rows: ProjectRecord[]) => {
        if (!cancelled) setDrillDownProjects(rows);
      })
      .catch(() => {
        if (!cancelled) setDrillDownProjects([]);
      });
    return () => {
      cancelled = true;
    };
  }, [openHealthDepartment]);

  const managedDepartments = useMemo(
    () => Object.entries(managersByDepartment).filter(([, managers]) => managers.some((m) => m.id === currentUser.id)).map(([name]) => name),
    [managersByDepartment, currentUser.id]
  );

  const myAssignedDemos = useMemo(() => (demos || []).filter((d) => d.assigned_technical_person_id === currentUser.id), [demos, currentUser.id]);
  const demosAwaitingMyConfirmation = useMemo(() => myAssignedDemos.filter((d) => d.status === 'pending_technical'), [myAssignedDemos]);
  const demosAwaitingMyApproval = useMemo(() => {
    if (!managedDepartments.length) return [];
    return (demos || []).filter((d) => {
      if (d.status !== 'pending_manager') return false;
      const assigneeDepartment = demoAssigneeDepartments[d.assigned_technical_person_id];
      return !!assigneeDepartment && managedDepartments.includes(assigneeDepartment);
    });
  }, [demos, managedDepartments, demoAssigneeDepartments]);

  const attentionItems = useMemo<AttentionItem[]>(() => {
    const items: AttentionItem[] = [];
    if (isPrivileged && followUpCount) {
      items.push({ key: 'followup', group: 'due', label: `Quotation${followUpCount === 1 ? '' : 's'} needing a follow-up`, count: followUpCount, href: '/quotation-history', tone: 'urgent' });
    }
    if ((currentUser.role === 'engineer' || isPrivileged) && kpis?.pendingApprovals) {
      items.push({ key: 'demo-approvals', group: 'pending', label: `Demo request${kpis.pendingApprovals === 1 ? '' : 's'} awaiting approval`, count: kpis.pendingApprovals, href: '/demo-schedule', tone: 'urgent' });
    }
    if (isBackOffice && backOfficeKpis?.pendingDc) {
      items.push({ key: 'dc', group: 'pending', label: `Demo${backOfficeKpis.pendingDc === 1 ? '' : 's'} awaiting a Delivery Challan`, count: backOfficeKpis.pendingDc, href: '/backoffice', tone: 'urgent' });
    }
    if (isBackOffice && backOfficeKpis?.pendingDispatch) {
      items.push({ key: 'dc-dispatch', group: 'pending', label: `DC${backOfficeKpis.pendingDispatch === 1 ? '' : 's'} prepared and awaiting dispatch`, count: backOfficeKpis.pendingDispatch, href: '/backoffice', tone: 'urgent' });
    }
    if (isBackOffice && backOfficeKpis?.pendingVerification) {
      items.push({ key: 'dc-verify', group: 'pending', label: `DC${backOfficeKpis.pendingVerification === 1 ? '' : 's'} awaiting material return verification`, count: backOfficeKpis.pendingVerification, href: '/backoffice', tone: 'urgent' });
    }
    if (unattendedLeads) {
      items.push({ key: 'leads', group: 'due', label: `Lead${unattendedLeads === 1 ? '' : 's'} assigned to you with no call logged`, count: unattendedLeads, href: '/leads?filter=unattended&assignee=me', tone: 'urgent' });
    }
    if (metaLeadsToday) {
      items.push({ key: 'meta-leads', group: 'due', label: `New Meta lead${metaLeadsToday === 1 ? '' : 's'} today`, count: metaLeadsToday, href: '/leads', tone: 'info' });
    }
    if (marketingStats?.isReviewer && marketingStats.awaitingReview) {
      items.push({ key: 'marketing', group: 'pending', label: 'Marketing tickets awaiting review', count: marketingStats.awaitingReview, href: '/marketing-requests?filter=submitted', tone: 'info' });
    }
    if (marketingReminderUrgentCount) {
      items.push({
        key: 'marketing-reminders',
        group: 'due',
        label: `Marketing request${marketingReminderUrgentCount === 1 ? '' : 's'} due today or overdue`,
        count: marketingReminderUrgentCount,
        href: '/marketing-requests?filter=due',
        tone: 'urgent'
      });
    }
    if (reminderCount) {
      items.push({ key: 'sitevisit', group: 'due', label: `Site visit reminder${reminderCount === 1 ? '' : 's'} due`, count: reminderCount, href: '/site-visits?focus=open', tone: 'info' });
    }
    if (demosAwaitingMyConfirmation.length) {
      items.push({
        key: 'my-demo-confirm',
        group: 'pending',
        label: `Demo${demosAwaitingMyConfirmation.length === 1 ? '' : 's'} awaiting your confirmation`,
        count: demosAwaitingMyConfirmation.length,
        href: '/demo-schedule',
        tone: 'urgent'
      });
    }
    if (demosAwaitingMyApproval.length) {
      items.push({
        key: 'my-demo-approve',
        group: 'pending',
        label: `Demo${demosAwaitingMyApproval.length === 1 ? '' : 's'} awaiting your approval`,
        count: demosAwaitingMyApproval.length,
        href: '/demo-schedule',
        tone: 'urgent'
      });
    }
    if (pendingHandovers.length) {
      items.push({
        key: 'handover',
        group: 'pending',
        label: `Project handover request${pendingHandovers.length === 1 ? '' : 's'} awaiting your response`,
        count: pendingHandovers.length,
        href: `/projects/${pendingHandovers[0].project_id}`,
        tone: 'urgent'
      });
    }
    if (pendingTechnicalApprovals.length) {
      items.push({
        key: 'technical-approval',
        group: 'pending',
        label: `Technical assignment request${pendingTechnicalApprovals.length === 1 ? '' : 's'} awaiting your approval`,
        count: pendingTechnicalApprovals.length,
        href: `/projects/${pendingTechnicalApprovals[0].project_id}`,
        tone: 'urgent'
      });
    }
    if (travelPendingCount) {
      items.push({
        key: 'travel',
        group: 'pending',
        label: `Travel request${travelPendingCount === 1 ? '' : 's'} needing your action`,
        count: travelPendingCount,
        href: '/travel-schedule',
        tone: 'urgent'
      });
    }
    if (pendingProjectConfirmations) {
      items.push({
        key: 'project-confirm',
        group: 'pending',
        label: `Project${pendingProjectConfirmations === 1 ? '' : 's'} awaiting your confirmation`,
        count: pendingProjectConfirmations,
        href: '/projects?filter=pending_confirmation',
        tone: 'urgent'
      });
    }
    // The team's backlog, kept separate from the viewer's own. Urgent is
    // reserved for what this person can act on; somebody else's unconfirmed
    // project is worth seeing, not worth alarming them about.
    if (pendingProjectConfirmationsTeam) {
      items.push({
        key: 'team-project-confirm',
        group: 'pending',
        label: `Project${pendingProjectConfirmationsTeam === 1 ? '' : 's'} awaiting confirmation by the team`,
        count: pendingProjectConfirmationsTeam,
        href: '/projects?filter=team_pending_confirmation',
        tone: 'info'
      });
    }
    return items.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'urgent' ? -1 : 1));
  }, [
    isPrivileged,
    followUpCount,
    currentUser.role,
    kpis,
    isBackOffice,
    backOfficeKpis,
    unattendedLeads,
    metaLeadsToday,
    marketingStats,
    marketingReminderUrgentCount,
    reminderCount,
    demosAwaitingMyConfirmation,
    demosAwaitingMyApproval,
    pendingHandovers,
    pendingTechnicalApprovals,
    travelPendingCount,
    pendingProjectConfirmations,
    pendingProjectConfirmationsTeam
  ]);

  const pendingAttentionItems = useMemo(
    () => (salesLeadership ? attentionItems.filter((item) => item.group === 'pending') : attentionItems),
    [salesLeadership, attentionItems]
  );
  const dueAttentionItems = useMemo(
    () => (salesLeadership ? attentionItems.filter((item) => item.group === 'due') : []),
    [salesLeadership, attentionItems]
  );

  const urgentAttentionCount = useMemo(
    () => pendingAttentionItems.filter((item) => item.tone === 'urgent').length,
    [pendingAttentionItems]
  );

  const attentionLoading =
    reminderCount === null ||
    unattendedLeads === null ||
    kpis === null ||
    marketingStats === null ||
    (isPrivileged && followUpCount === null) ||
    (isBackOffice && backOfficeKpis === null);

  const dueSection = salesLeadership ? (
    <DueSection items={dueAttentionItems} loading={attentionLoading} isExpanded={isExpanded(DUE_SECTION_LABEL)} onToggle={() => toggle(DUE_SECTION_LABEL)} />
  ) : null;

  // Flattened modules and search/filter logic
  const allFlattenedModules = useMemo(() => {
    const list: { id: string; label: string; desc: string; href: string; icon: string; category: string }[] = [];
    for (const sec of orderedSections) {
      for (const tile of sec.tiles) {
        list.push({ ...tile, category: sec.label });
      }
    }
    return list;
  }, [orderedSections]);

  const categoryList = useMemo(() => {
    return ['all', ...orderedSections.map((s) => s.label)];
  }, [orderedSections]);

  const visibleSections = useMemo(() => {
    if (selectedCategoryTab === 'all') return orderedSections;
    return orderedSections.filter((s) => s.label === selectedCategoryTab);
  }, [orderedSections, selectedCategoryTab]);

  const filteredModules = useMemo(() => {
    const query = moduleSearchQuery.trim().toLowerCase();
    if (!query) return null;
    return allFlattenedModules.filter(
      (m) =>
        m.label.toLowerCase().includes(query) ||
        m.desc.toLowerCase().includes(query) ||
        m.category.toLowerCase().includes(query)
    );
  }, [allFlattenedModules, moduleSearchQuery]);

  // Health Stats & Filtering
  const healthStats = useMemo(() => {
    if (!health || !health.gauges.length) return null;
    const total = health.gauges.length;
    const redCount = health.gauges.filter((g) => g.band === 'red').length;
    const yellowCount = health.gauges.filter((g) => g.band === 'yellow').length;
    const greenCount = health.gauges.filter((g) => g.band === 'green').length;
    const scoredGauges = health.gauges.filter((g) => g.band !== 'na');
    const avgScore = scoredGauges.length
      ? Math.round(scoredGauges.reduce((sum, g) => sum + g.score, 0) / scoredGauges.length)
      : 0;

    const topDept = scoredGauges.length
      ? [...scoredGauges].sort((a, b) => b.score - a.score)[0]
      : null;

    const riskDept = redCount > 0
      ? [...scoredGauges].filter((g) => g.band === 'red').sort((a, b) => a.score - b.score)[0]
      : null;

    return { total, redCount, yellowCount, greenCount, avgScore, topDept, riskDept };
  }, [health]);

  const filteredAndSortedGauges = useMemo(() => {
    if (!health) return [];
    let list = [...health.gauges];

    if (healthBandFilter !== 'all') {
      list = list.filter((g) => g.band === healthBandFilter);
    }

    const query = healthSearchQuery.trim().toLowerCase();
    if (query) {
      list = list.filter((g) => g.department.toLowerCase().includes(query));
    }

    if (healthSortOrder === 'priority') {
      list.sort((a, b) => {
        if (a.band === 'na' && b.band === 'na') return a.department.localeCompare(b.department);
        if (a.band === 'na') return 1;
        if (b.band === 'na') return -1;
        return a.score - b.score;
      });
    } else if (healthSortOrder === 'top') {
      list.sort((a, b) => {
        if (a.band === 'na' && b.band === 'na') return a.department.localeCompare(b.department);
        if (a.band === 'na') return 1;
        if (b.band === 'na') return -1;
        return b.score - a.score;
      });
    } else if (healthSortOrder === 'alpha') {
      list.sort((a, b) => a.department.localeCompare(b.department));
    }

    return list;
  }, [health, healthBandFilter, healthSortOrder, healthSearchQuery]);

  function handleCopyHealthReport() {
    if (!health || !health.gauges.length) return;
    const lines = [
      `📊 MatrixIQ Executive Department Health Report — ${new Date().toLocaleDateString()}`,
      `Average Org Health: ${healthStats?.avgScore ?? 0}% (${healthStats?.total ?? 0} active departments)`,
      `Needs Attention: ${healthStats?.redCount ?? 0} | On Track: ${healthStats?.yellowCount ?? 0} | Performing: ${healthStats?.greenCount ?? 0}`,
      '',
      'Department Performance Breakdown:',
      ...filteredAndSortedGauges.map(
        (g, idx) =>
          `#${idx + 1} ${g.department}: ${g.band === 'na' ? 'No Data' : `${g.score}%`} [${BAND_TEXT[g.band]}]${g.breakdown[0] ? ` — ${g.breakdown[0].label}: ${g.breakdown[0].value}` : ''}`
      )
    ].join('\n');

    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(lines).then(() => {
        setCopiedHealthToast(true);
        setTimeout(() => setCopiedHealthToast(false), 2400);
      });
    }
  }

  // Deliberately NOT computed during the render pass (a useMemo(fn, [])
  // here still runs on the SERVER during SSR, and again on the CLIENT
  // during hydration) — the server process's clock/timezone can legitimately
  // read a different hour, or even a different calendar day, than the
  // browser's, especially across the UTC/IST gap this app's users sit in.
  // That mismatch between the SSR pass's text and the hydration pass's text
  // is exactly what threw React's hydration error #418 ("text content did
  // not match") in production. Deferred to a post-mount effect instead —
  // the same "render something stable first, fill in the real value after
  // mount" shape every data-fetching view in this app already uses; the
  // instant the greeting/date have not resolved yet, the heading reads
  // 'Welcome back' and the date is blank, for one render.
  const [greeting, setGreeting] = useState<{ text: string; Icon: typeof Sun } | null>(null);
  const [formattedDate, setFormattedDate] = useState('');
  useEffect(() => {
    setGreeting(getTimeGreeting());
    setFormattedDate(getFormattedDate());
  }, []);
  const GreetingIcon = greeting?.Icon ?? Sun;
  const totalModuleCount = allFlattenedModules.length;

  return (
    <AppShell title={BRAND.appName} subtitle={BRAND.tagline}>
      {showCelebrations && (
        <Modal
          title={
            <div className={styles.celebrationHeader}>
              <span>🎉 Today&apos;s Celebrations</span>
              <CommonButton
                variant="ghost"
                size="sm"
                iconOnly
                leadingIcon={<X size={18} />}
                onClick={() => setCelebrationsDismissed(true)}
                aria-label="Close"
              />
            </div>
          }
          ariaLabel="Today's birthdays, work anniversaries, and festival greetings"
          onClose={() => setCelebrationsDismissed(true)}
          footer={
            <CommonButton variant="primary" size="md" onClick={() => setCelebrationsDismissed(true)}>
              Close
            </CommonButton>
          }
        >
          <div className={styles.celebrationList}>
            {festival && (
              <div className={`${styles.celebrationCard} ${styles.celebrationCardAnniversary}`}>
                <span className={styles.celebrationBadge}>🎉</span>
                <div className={styles.celebrationText}>
                  <div className={styles.celebrationName}>{festival.name}</div>
                  <div className={styles.celebrationSub}>{festival.greeting}</div>
                </div>
              </div>
            )}
            {celebrations.map((c) => (
              <div
                key={`${c.userId}-${c.type}`}
                className={`${styles.celebrationCard} ${c.type === 'birthday' ? styles.celebrationCardBirthday : styles.celebrationCardAnniversary}`}
              >
                <span className={styles.celebrationBadge}>{c.type === 'birthday' ? '🎂' : '🏆'}</span>
                <div className={styles.celebrationText}>
                  <div className={styles.celebrationName}>{c.name}</div>
                  <div className={styles.celebrationSub}>
                    {c.type === 'birthday'
                      ? 'has a birthday today! 🎈'
                      : `completes ${c.years} year${c.years === 1 ? '' : 's'} with us today! 🎊`}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}

      {/* 1. HERO BANNER & GREETING HEADER */}
      <section className={styles.heroBanner} aria-label="Welcome and quick actions">
        <div className={styles.heroContent}>
          <div className={styles.heroAvatarWrapper}>
            <div className={styles.heroAvatar}>{getInitials(currentUser.name)}</div>
            <span className={styles.heroAvatarStatus} title="Active Online" />
          </div>
          <div className={styles.heroText}>
            <div className={styles.heroGreetingRow}>
              <span className={styles.heroGreetingIcon}><GreetingIcon size={18} /></span>
              <h1 className={styles.heroTitle}>{greeting?.text ?? 'Welcome back'}, {currentUser.name.split(' ')[0]}</h1>
            </div>
            <div className={styles.heroSubtitleRow}>
              <span className={styles.heroDate}>
                <Calendar size={13} /> {formattedDate}
              </span>
              <span className={styles.heroBadge}>
                <ShieldCheck size={12} />
                {currentUser.designation || (currentUser.role.charAt(0).toUpperCase() + currentUser.role.slice(1))}
                {currentUser.department ? ` · ${currentUser.department}` : ''}
              </span>
            </div>
          </div>
        </div>

        <div className={styles.heroActions}>
          {/* Only rendered when this person genuinely owes a report today —
              see /api/daily-reports/me/status, which returns required:false
              for an excused account, an unconfigured department, a
              non-working day, and a day already covered by a leave claim.
              A shortcut that opened a page saying "you are not required to
              file" would be worse than no shortcut. */}
          {dailyReport?.required && (
            <CommonButton
              href="/daily-reports"
              size="md"
              variant={
                dailyReport.submission_status === 'MISSING' || dailyReport.submission_status === 'DRAFT'
                  ? dailyReport.past_deadline
                    ? 'destructive'
                    : 'primary'
                  : 'outlined'
              }
              leadingIcon={
                dailyReport.submission_status === 'SUBMITTED' || dailyReport.submission_status === 'SUBMITTED_LATE' ? (
                  <CheckCircle2 size={15} />
                ) : (
                  <ClipboardList size={15} />
                )
              }
            >
              {dailyReport.submission_status === 'SUBMITTED' || dailyReport.submission_status === 'SUBMITTED_LATE' ? (
                'Daily Report Filed'
              ) : (
                <>
                  {/* A saved draft is NOT filed, and saying "File" rather
                      than "Finish" would hide that it is still outstanding. */}
                  {dailyReport.submission_status === 'DRAFT' ? 'Finish Daily Report' : 'File Daily Report'}
                  {dailyReport.past_deadline && ' · Overdue'}
                </>
              )}
            </CommonButton>
          )}
          <CommonButton href="/quotation?tab=new" variant="primary" size="md" leadingIcon={<Plus size={16} strokeWidth={2.5} />}>
            New Quotation
          </CommonButton>
          <CommonButton href="/leads" variant="outlined" size="md" leadingIcon={<Contact size={15} />}>
            Leads Hub
          </CommonButton>
          {/* Admin / superadmin / manager get Performance Review here instead of
              Analytics: it is the page they actually open from the dashboard, and
              /admin/performance-review is privileged-only anyway (proxy.ts's
              ADMIN_ONLY_PREFIXES), so pointing anyone else at it would just be a
              redirect. Everybody else keeps Analytics, which is open to them. */}
          {isPrivileged ? (
            <CommonButton href="/admin/performance-review" variant="outlined" size="md" leadingIcon={<BarChart3 size={15} />}>
              Performance Review
            </CommonButton>
          ) : (
            <CommonButton href="/analytics" variant="outlined" size="md" leadingIcon={<BarChart3 size={15} />}>
              Analytics
            </CommonButton>
          )}
        </div>
      </section>

      {/* 2. EXECUTIVE HEADLINE KPI CARDS */}
      <KpiRow
        headlineKpis={headlineKpis}
        kpis={kpis}
        pendingActions={pendingAttentionItems.length}
        loading={headlineKpis === null || kpis === null}
      />

      {/* 3. DEPARTMENT HEALTH & PERFORMANCE — moved above the fold, it is what managers open the dashboard for */}
      {health && health.gauges.length > 0 && (
        <section className={styles.healthSection} aria-label="Department Health & Performance">
          <div className={styles.healthHead}>
            <div>
              <div className={styles.healthTitleRow}>
                <span className={styles.healthIconWrapper}><Sparkles size={18} /></span>
                <h2 className={styles.healthTitle}>
                  {health.scope === 'org'
                    ? 'Department Health & Performance'
                    : health.scope === 'department'
                      ? health.gauges.length === 1
                        ? `${health.gauges[0].department} Team Health`
                        : 'Team Health'
                      : 'Your Performance Scorecard'}
                </h2>
                {healthStats && (
                  <span className={styles.healthOrgScoreBadge}>
                    Org Avg: {healthStats.avgScore}% · {healthStats.total} Teams
                  </span>
                )}
              </div>
              <p className={styles.healthSub}>
                Performance index tracking operational targets, turnaround SLAs, and deliverables. Click any card for detailed breakdowns.
              </p>
            </div>

            <div className={styles.healthControls}>
              {/* Department Search Input */}
              <SearchInput
                size="sm"
                inline
                placeholder="Filter departments..."
                value={healthSearchQuery}
                onChange={(v) => setHealthSearchQuery(v)}
                aria-label="Filter departments by name"
              />

              {/* Filter Pills */}
              <div className={styles.healthFilterPills}>
                <CommonChip
                  size="sm"
                  selected={healthBandFilter === 'all'}
                  showCheck={false}
                  onClick={() => setHealthBandFilter('all')}
                >
                  All ({healthStats?.total ?? 0})
                </CommonChip>
                <CommonChip
                  size="sm"
                  selected={healthBandFilter === 'red'}
                  showCheck={false}
                  leadingIcon={<span className={styles.healthFilterDot} style={{ background: 'var(--mx-danger)' }} />}
                  onClick={() => setHealthBandFilter('red')}
                >
                  Needs Attention ({healthStats?.redCount ?? 0})
                </CommonChip>
                <CommonChip
                  size="sm"
                  selected={healthBandFilter === 'yellow'}
                  showCheck={false}
                  leadingIcon={<span className={styles.healthFilterDot} style={{ background: 'var(--mx-warning)' }} />}
                  onClick={() => setHealthBandFilter('yellow')}
                >
                  On Track ({healthStats?.yellowCount ?? 0})
                </CommonChip>
                <CommonChip
                  size="sm"
                  selected={healthBandFilter === 'green'}
                  showCheck={false}
                  leadingIcon={<span className={styles.healthFilterDot} style={{ background: 'var(--mx-success)' }} />}
                  onClick={() => setHealthBandFilter('green')}
                >
                  Performing ({healthStats?.greenCount ?? 0})
                </CommonChip>
              </div>

              {/* View Mode Toggle */}
              <div className={styles.moduleViewModeToggle}>
                <CommonButton
                  variant="ghost"
                  size="sm"
                  selected={healthViewMode === 'cards'}
                  leadingIcon={<LayoutGrid size={13} />}
                  onClick={() => setHealthViewMode('cards')}
                  title="Scorecard Grid"
                >
                  Cards
                </CommonButton>
                <CommonButton
                  variant="ghost"
                  size="sm"
                  selected={healthViewMode === 'leaderboard'}
                  leadingIcon={<TableIcon size={13} />}
                  onClick={() => setHealthViewMode('leaderboard')}
                  title="Ranked Table"
                >
                  Ranked
                </CommonButton>
              </div>

              {/* Sort selector */}
              <Dropdown
                size="sm"
                value={healthSortOrder}
                onChange={(v) => { if (v) setHealthSortOrder(v as 'priority' | 'top' | 'alpha'); }}
                clearable={false}
                label="Sort"
                ariaLabel="Sort health gauges"
                options={[
                  { value: 'priority', label: 'Priority (Lowest First)' },
                  { value: 'top', label: 'Top Performing First' },
                  { value: 'alpha', label: 'Name (A-Z)' },
                ]}
              />

              {/* Executive Copy Snapshot Button */}
              <CommonButton
                variant="outlined"
                size="sm"
                leadingIcon={copiedHealthToast ? <Check size={13} className={styles.snapshotCheckIcon} /> : <Copy size={13} />}
                onClick={handleCopyHealthReport}
                title="Copy formatted Executive Health Report to clipboard"
              >
                {copiedHealthToast ? 'Copied!' : 'Snapshot'}
              </CommonButton>
            </div>
          </div>

          {/* Executive Performance Highlights Bar */}
          {healthStats && (
            <div className={styles.healthInsightsBar}>
              <StatCard
                icon={<Activity size={18} />}
                tone="info"
                value={`${healthStats.avgScore}% Overall Health`}
                label={`Across ${healthStats.total} monitored departments`}
                onClick={() => showHealthBand('all')}
                title="View all departments"
                actionLabel="View all departments"
              />

              {healthStats.riskDept ? (
                <StatCard
                  icon={<AlertTriangle size={18} />}
                  tone="danger"
                  value={`${healthStats.riskDept.department} (${healthStats.riskDept.score}%)`}
                  label={`Requires immediate review (${healthStats.redCount} at risk)`}
                  onClick={() => showHealthBand('red')}
                  title="Filter to departments needing attention"
                  actionLabel="Filter to departments needing attention"
                />
              ) : (
                <StatCard
                  icon={<CheckCircle2 size={18} />}
                  tone="success"
                  value="0 Teams At Risk"
                  label="All department targets within acceptable thresholds"
                />
              )}

              {healthStats.topDept && (
                <StatCard
                  icon={<Trophy size={18} />}
                  tone="success"
                  value={`${healthStats.topDept.department} (${healthStats.topDept.score}%)`}
                  label="Highest operational health score"
                  onClick={() => showHealthBand('green')}
                  title="Filter to top performing departments"
                  actionLabel="Filter to top performing departments"
                />
              )}
            </div>
          )}

          <div id="department-health-list" className={styles.healthListAnchor} />

          {filteredAndSortedGauges.length > 0 ? (
            healthViewMode === 'cards' ? (
              <div className={styles.healthGrid}>
                {filteredAndSortedGauges.map((g, idx) => (
                  <HealthGauge
                    // Department names aren't guaranteed unique (two "AV"
                    // gauges came back), so the name alone collided as a key.
                    key={`${g.department}-${idx}`}
                    label={g.department}
                    score={g.score}
                    band={g.band}
                    breakdown={g.breakdown}
                    managers={managersByDepartment[g.department] || []}
                    onOpen={() => setOpenHealthDepartment(g.department)}
                  />
                ))}
              </div>
            ) : (
              <div className={styles.healthLeaderboardWrap}>
                <table className={styles.healthLeaderboardTable}>
                  <thead>
                    <tr>
                      <th style={{ width: '45px' }}>Rank</th>
                      <th>Department &amp; Lead</th>
                      <th>Status Band</th>
                      <th style={{ minWidth: '180px' }}>Health Score</th>
                      <th>Primary Operational Metric</th>
                      <th style={{ textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAndSortedGauges.map((g, idx) => {
                      const deptIcon = departmentIconFor(g.department);
                      const headline = g.breakdown[0];
                      const color = BAND_COLOR[g.band];
                      const managers = managersByDepartment[g.department] || [];
                      const leadManager = managers[0];

                      return (
                        <tr key={`${g.department}-${idx}`}>
                          <td>
                            <span className={`${styles.rankBadge} ${idx === 0 ? styles.rankBadgeTop : ''}`}>
                              #{idx + 1}
                            </span>
                          </td>
                          <td>
                            <div className={styles.leaderboardDeptCell}>
                              <span className={styles.leaderboardDeptIcon}>
                                {createElement(deptIcon, { size: 15 })}
                              </span>
                              <div>
                                <strong className={styles.leaderboardDeptName}>{g.department}</strong>
                                {leadManager && (
                                  <div className={styles.leaderboardManagerName}>
                                    Lead: {leadManager.name || leadManager.username}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td>
                            <span className={styles.legendItem} style={{ color, borderColor: color }}>
                              <i style={{ background: color }} />
                              {BAND_TEXT[g.band]}
                            </span>
                          </td>
                          <td>
                            <div className={styles.leaderboardScoreBar}>
                              <div className={styles.leaderboardMiniTrack}>
                                <div
                                  className={styles.leaderboardMiniFill}
                                  style={{ width: `${Math.max(0, Math.min(100, g.score))}%`, background: color }}
                                />
                              </div>
                              <span className={styles.leaderboardScoreNum} style={{ color }}>
                                {g.band === 'na' ? '—' : `${g.score}%`}
                              </span>
                            </div>
                          </td>
                          <td>
                            {headline ? (
                              <span style={{ fontSize: '12px' }}>
                                {headline.label}: <strong>{headline.value}</strong>
                              </span>
                            ) : (
                              <span style={{ color: 'var(--mx-ink-faint)', fontSize: '12px' }}>No metrics recorded</span>
                            )}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <CommonButton
                              variant="outlined"
                              size="sm"
                              trailingIcon={<ChevronRight size={12} />}
                              onClick={() => setOpenHealthDepartment(g.department)}
                            >
                              Team Details
                            </CommonButton>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            <div className={styles.emptySearchResult}>
              {healthSearchQuery ? (
                <>No departments matching &ldquo;{healthSearchQuery}&rdquo; found.</>
              ) : (
                <>No departments found in the &ldquo;{healthBandFilter}&rdquo; status band.</>
              )}
            </div>
          )}
        </section>
      )}

      {/* 4. NEEDS YOUR ATTENTION + PROJECTS BY DEPARTMENT */}
      <div className={`${styles.topGrid} ${salesLeadership ? styles.topGridPair : ''}`}>
        {/* Needs Your Attention Hub */}
        <div id="needs-attention" className={`${styles.attentionPanel} ${styles.topGridPanel} ${urgentAttentionCount > 0 ? styles.attentionPanelUrgent : ''}`}>
          <div className={styles.attentionHead}>
            <div className={styles.attentionHeadLeft}>
              <span className={styles.attentionHeadIcon}><Zap size={16} /></span>
              <span className={styles.attentionHeadTitle}>Needs Your Attention</span>
            </div>
            {urgentAttentionCount > 0 ? (
              <span className={styles.attentionHeadBadge}>{urgentAttentionCount} urgent</span>
            ) : pendingAttentionItems.length === 0 && !attentionLoading ? (
              <span className={styles.attentionHeadClearBadge}>All Clear</span>
            ) : null}
          </div>

          {pendingAttentionItems.length > 0 ? (
            <div className={`${styles.attentionList} ${styles.attentionScroll}`}>
              {pendingAttentionItems.map((item) => (
                <AttentionRow key={item.key} item={item} />
              ))}
            </div>
          ) : (
            <div className={styles.attentionEmpty}>
              {attentionLoading ? (
                <SkeletonList rows={3} boxed={false} />
              ) : (
                <div className={styles.attentionCaughtUpCard}>
                  <div className={styles.attentionCaughtUpIcon}><CheckCircle2 size={24} /></div>
                  <div className={styles.attentionCaughtUpTitle}>You&apos;re all caught up!</div>
                  <div className={styles.attentionCaughtUpSub}>No pending approvals, urgent leads, or due reminders require your attention right now.</div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sales Leadership Summary Table OR Non-leadership Insights Grid */}
        {salesLeadership ? (
          <SalesTeamSummaryPanel rows={salesTeamSummary} />
        ) : (
          <>
            <div className={styles.recentCard}>
              <div className={styles.recentCardHead}>
                <h3>Projects by Department</h3>
                <Link href="/projects">View all &rarr;</Link>
              </div>
              <div className={styles.recentList}>
                {departmentBreakdown === null && <SkeletonList rows={4} avatar={false} boxed={false} />}
                {departmentBreakdown !== null && departmentBreakdown.total === 0 && <div className={styles.recentEmpty}>No projects yet.</div>}
                {departmentBreakdown !== null && departmentBreakdown.total > 0 && (
                  <>
                    {departmentBreakdown.rows.map((row) => (
                      <Link key={row.key} href={`/projects?department=${row.key}`} className={styles.recentRow}>
                        <div className={styles.recentRowMain}>
                          <div className={styles.recentRowTitle}>{row.label}</div>
                          <div className={styles.recentRowMeta}>{formatMoney(row.value)}</div>
                        </div>
                        <div className={styles.recentRowAmount}>{row.count}</div>
                      </Link>
                    ))}
                    {departmentBreakdown.multi > 0 && (
                      <div className={styles.recentRow}>
                        <div className={styles.recentRowMain}>
                          <div className={styles.recentRowMeta}>
                            {departmentBreakdown.multi} project{departmentBreakdown.multi === 1 ? ' spans' : 's span'} more than one
                            department and {departmentBreakdown.multi === 1 ? 'is' : 'are'} counted under each — values are split, counts are not.
                          </div>
                        </div>
                      </div>
                    )}
                    {departmentBreakdown.unset > 0 && (
                      <div className={styles.recentRow}>
                        <div className={styles.recentRowMain}>
                          <div className={styles.recentRowTitle}>Not set</div>
                          <div className={styles.recentRowMeta}>Created before departments were tracked</div>
                        </div>
                        <div className={styles.recentRowAmount}>{departmentBreakdown.unset}</div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

          </>
        )}
      </div>

      {/* 5. MY TARGET PANEL (When applicable) */}
      <MyTargetPanel data={myTarget} />

      {mainSettled && <AiTodayCallsWidget />}

      {/* 5b. ALL-DEPARTMENTS DAILY REPORT BRIEF (org-wide visibility only) */}
      <DailyReportAdminBriefWidget data={dailyReportBrief} />

      {/* 6. DEMOS ASSIGNED TO YOU (When applicable) */}
      {myAssignedDemos.length > 0 && (
        <div className={styles.recentGrid}>
          <div className={styles.recentCard}>
            <div className={styles.recentCardHead}>
              <h3>Demos Assigned to You</h3>
              <Link href="/demo-schedule">View all &rarr;</Link>
            </div>
            <div className={styles.recentList}>
              {myAssignedDemos.length === 0 && <div className={styles.recentEmpty}>None right now.</div>}
              {myAssignedDemos.map((d) => (
                <Link key={d.id} href="/demo-schedule" className={styles.recentRow}>
                  <div className={styles.recentRowMain}>
                    <div className={styles.recentRowTitle}>{d.client_name}{d.company ? ` (${d.company})` : ''}</div>
                    <div className={styles.recentRowMeta}>{d.status.replace(/_/g, ' ')}</div>
                  </div>
                  <ChevronRight size={14} className={styles.attentionArrow} />
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}


      {openHealthDepartment && (
        <DepartmentHealthDetail
          department={openHealthDepartment}
          onClose={() => setOpenHealthDepartment(null)}
          myProjects={drillDownProjects}
        />
      )}

      {/* 7. CELEBRATIONS SECTION */}
      <div className={styles.sectionHeading}>
        <span>🎉 Company Celebrations</span>
      </div>
      <CelebrationsSection data={upcomingCelebrations} />

      {mainSettled && <AppreciationWall mode="company" />}

      {/* 8. REDESIGNED WORKSPACE & OPERATIONAL MODULES DIRECTORY */}
      <section className={styles.modulesSection} aria-label="Workspace & System Modules">
        <div className={styles.modulesSectionHead}>
          <div className={styles.modulesHeadLeft}>
            <span className={styles.modulesHeadIconWrapper}><Layers size={18} /></span>
            <h2 className={styles.modulesTitle}>Workspace &amp; System Modules</h2>
            <span className={styles.modulesCount}>{totalModuleCount} tools</span>
          </div>

          <div className={styles.modulesHeadRight}>
            {/* View Mode Toggle */}
            <div className={styles.moduleViewModeToggle}>
              <CommonButton
                variant="ghost"
                size="sm"
                selected={moduleViewMode === 'accordion'}
                leadingIcon={<ListFilter size={13} />}
                onClick={() => setModuleViewMode('accordion')}
                title="Categorized View"
              >
                Grouped
              </CommonButton>
              <CommonButton
                variant="ghost"
                size="sm"
                selected={moduleViewMode === 'grid'}
                leadingIcon={<LayoutGrid size={13} />}
                onClick={() => setModuleViewMode('grid')}
                title="Expanded Grid View"
              >
                All Tools
              </CommonButton>
            </div>

            {/* Instant Search Bar */}
            <SearchInput
              className={styles.moduleSearchWrap}
              inline
              placeholder="Search tools &amp; modules…"
              value={moduleSearchQuery}
              onChange={(v) => setModuleSearchQuery(v)}
            />
          </div>
        </div>

        {/* Quick Jump Category Chips */}
        {!moduleSearchQuery && (
          <div className={styles.categoryTabsBar}>
            {categoryList.map((catKey) => {
              const label = catKey === 'all' ? 'All Categories' : catKey;
              const isActive = selectedCategoryTab === catKey;
              const Icon = catKey === 'all' ? Layers : sectionIconFor(catKey);
              return (
                <CommonChip
                  key={catKey}
                  selected={isActive}
                  showCheck={false}
                  leadingIcon={<Icon size={13} />}
                  onClick={() => setSelectedCategoryTab(catKey)}
                >
                  {label}
                </CommonChip>
              );
            })}
          </div>
        )}

        {/* Search Results Mode */}
        {filteredModules !== null ? (
          filteredModules.length > 0 ? (
            <div className={styles.searchResultsGrid}>
              {filteredModules.map((tile) => {
                const TileIcon = resolveModuleIcon(tile.icon);
                return (
                  <Link key={tile.id} href={tile.href} className={styles.searchResultCard}>
                    <div>
                      <div className={styles.searchResultCat}>{tile.category}</div>
                      <div className={styles.tileHead}>
                        {TileIcon && <span className={styles.tileIcon}><TileIcon size={18} /></span>}
                        <span className={styles.searchResultTitle}>{tile.label}</span>
                      </div>
                      <span className={styles.searchResultDesc}>{tile.desc}</span>
                    </div>
                    <div className={styles.tileFooter}>
                      <ArrowRight size={14} className={styles.tileArrow} />
                    </div>
                  </Link>
                );
              })}
            </div>
          ) : (
            <div className={styles.emptySearchResult}>
              No modules found matching &ldquo;{moduleSearchQuery}&rdquo;. Try searching for &ldquo;Leads&rdquo;, &ldquo;TMS&rdquo;, &ldquo;Quotation&rdquo;, or &ldquo;HR&rdquo;.
            </div>
          )
        ) : moduleViewMode === 'grid' ? (
          /* Full Expanded Grid Mode */
          <div className={styles.searchResultsGrid}>
            {allFlattenedModules
              .filter((m) => selectedCategoryTab === 'all' || m.category === selectedCategoryTab)
              .map((tile) => {
                const TileIcon = resolveModuleIcon(tile.icon);
                return (
                  <Link key={tile.id} href={tile.href} className={styles.searchResultCard}>
                    <div>
                      <div className={styles.searchResultCat}>{tile.category}</div>
                      <div className={styles.tileHead}>
                        {TileIcon && <span className={styles.tileIcon}><TileIcon size={18} /></span>}
                        <span className={styles.searchResultTitle}>{tile.label}</span>
                      </div>
                      <span className={styles.searchResultDesc}>{tile.desc}</span>
                    </div>
                    <div className={styles.tileFooter}>
                      <ArrowRight size={14} className={styles.tileArrow} />
                    </div>
                  </Link>
                );
              })}
          </div>
        ) : (
          /* Accordion Mode */
          visibleSections.map((section) => {
            const SectionToggleIcon = sectionIconFor(section.label);
            const isCurrentlyExpanded = isExpanded(section.label);
            const categoryDescription = SECTION_DESCRIPTIONS[section.label] || 'Manage operations and department workflows';

            return (
              <Fragment key={section.label}>
                <div>
                  <button
                    type="button"
                    className={styles.sectionToggle}
                    aria-expanded={isCurrentlyExpanded}
                    onClick={() => toggle(section.label)}
                  >
                    <span className={styles.sectionToggleIcon}><SectionToggleIcon size={18} /></span>
                    <div className={styles.sectionToggleMain}>
                      <div className={styles.sectionToggleLabel}>{section.label}</div>
                      <div className={styles.sectionToggleSub}>{categoryDescription}</div>
                    </div>
                    <span className={styles.sectionToggleCount}>{section.tiles.length} {section.tiles.length === 1 ? 'tool' : 'tools'}</span>
                    <span className={styles.sectionChevron}>›</span>
                  </button>

                  {isCurrentlyExpanded && (
                    <div className={styles.grid}>
                      {section.tiles.map((tile) => {
                        const TileIcon = resolveModuleIcon(tile.icon);
                        return (
                          <Link key={tile.id} href={tile.href} className={styles.tile}>
                            <div>
                              <span className={styles.tileHead}>
                                {TileIcon && <span className={styles.tileIcon}><TileIcon size={18} /></span>}
                                <span className={styles.tileTitle}>{tile.label}</span>
                              </span>
                              <span className={styles.tileDesc}>{tile.desc}</span>
                            </div>
                            <div className={styles.tileFooter}>
                              <ArrowRight size={14} className={styles.tileArrow} />
                            </div>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
                {dueAfterSection === section.label && dueSection}
              </Fragment>
            );
          })
        )}

        {dueAfterSection === null && dueSection}
      </section>
    </AppShell>
  );
}

function DueSection({
  items,
  loading,
  isExpanded,
  onToggle
}: {
  items: AttentionItem[];
  loading: boolean;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  return (
    <div>
      <button type="button" className={styles.sectionToggle} aria-expanded={isExpanded} onClick={onToggle}>
        <span className={styles.sectionToggleIcon}><DUE_SECTION_ICON size={18} /></span>
        <div className={styles.sectionToggleMain}>
          <div className={styles.sectionToggleLabel}>{DUE_SECTION_LABEL}</div>
          <div className={styles.sectionToggleSub}>Clock-driven deadlines, overdue calls, and reminder queues</div>
        </div>
        <span className={styles.sectionToggleCount}>{items.length} due</span>
        <span className={styles.sectionChevron}>›</span>
      </button>
      {isExpanded && (
        <div className={styles.dueBody}>
          {items.length > 0 ? (
            <div className={styles.attentionList}>
              {items.map((item) => (
                <AttentionRow key={item.key} item={item} />
              ))}
            </div>
          ) : (
            <div className={styles.attentionEmpty}>
              {loading ? (
                <SkeletonList rows={3} boxed={false} />
              ) : (
                <span className={styles.attentionAllCaughtUp}>
                  <ALL_CAUGHT_UP_ICON size={16} /> Nothing due right now.
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SalesTeamSummaryPanel({ rows }: { rows: SalesTeamSummaryRow[] | null }) {
  return (
    <div className={styles.summaryCard}>
      <div className={styles.summaryHead}>
        <div>
          <h3 className={styles.summaryTitle}>Sales Team Pipeline Summary</h3>
          <div className={styles.summaryFunnelFlow}>
            <span className={styles.summaryFunnelStep}>Lead</span>
            <span className={styles.summaryFunnelArrow}>→</span>
            <span className={styles.summaryFunnelStep}>To Call</span>
            <span className={styles.summaryFunnelArrow}>→</span>
            <span className={styles.summaryFunnelStep}>Enquiry</span>
            <span className={styles.summaryFunnelArrow}>→</span>
            <span className={styles.summaryFunnelStep}>Quote</span>
            <span className={styles.summaryFunnelArrow}>→</span>
            <span className={styles.summaryFunnelStep}>Billing</span>
            <span className={styles.summaryFunnelArrow}>→</span>
            <span className={styles.summaryFunnelStep}>Outcome</span>
          </div>
        </div>
        <div className={styles.summaryHeadActions}>
          {rows !== null && rows.length > 0 && (
            <span className={styles.summaryCount}>{rows.length} {rows.length === 1 ? 'rep' : 'reps'}</span>
          )}
          <Link href="/analytics" className={styles.summaryLink}>
            Analytics <ChevronRight size={13} />
          </Link>
        </div>
      </div>
      {rows === null ? (
        <SkeletonTable columns={9} rows={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={UsersIcon}
          title="No Sales Team members yet"
          message="Add active employees to the Sales or GEM - Sales department to see their pipeline here."
        />
      ) : (
        <>
          <Table
            rows={rows}
            rowKey={(row) => row.id}
            tableClassName={styles.summaryTable}
            wrapClassName={styles.summaryViewport}
            columns={[
              {
                key: 'name',
                header: 'Rep Name',
                render: (row: SalesTeamSummaryRow) => (
                  <div className={styles.summaryRepCell}>
                    <span className={styles.repAvatar}>{getInitials(row.name)}</span>
                    <span className={styles.repName}>{row.name}</span>
                  </div>
                )
              },
              { key: 'leads', header: 'Lead', headerClassName: styles.summaryNum, cellClassName: styles.summaryNum, render: (row: SalesTeamSummaryRow) => row.leads },
              {
                key: 'toCall',
                header: 'To Call',
                headerClassName: styles.summaryNum,
                cellClassName: styles.summaryNum,
                render: (row: SalesTeamSummaryRow) => (row.toCall ? row.toCall : '\u2014')
              },
              {
                key: 'unattended',
                header: 'Unattended',
                headerClassName: styles.summaryNum,
                cellClassName: styles.summaryNum,
                render: (row: SalesTeamSummaryRow) =>
                  row.unattended ? <span className={styles.summaryAlertBadge}>{row.unattended}</span> : '\u2014'
              },
              { key: 'enquiries', header: 'Enquiry', headerClassName: styles.summaryNum, cellClassName: styles.summaryNum, render: (row: SalesTeamSummaryRow) => row.enquiries },
              { key: 'quotations', header: 'Quotation', headerClassName: styles.summaryNum, cellClassName: styles.summaryNum, render: (row: SalesTeamSummaryRow) => row.quotations },
              {
                key: 'billing',
                header: 'Billing',
                headerClassName: styles.summaryNum,
                cellClassName: styles.summaryNum,
                render: (row: SalesTeamSummaryRow) => (row.billing ? formatMoney(row.billing) : '\u2014')
              },
              {
                key: 'status',
                header: 'Status',
                render: (row: SalesTeamSummaryRow) =>
                  row.won || row.lost ? (
                    <span className={styles.summaryStatus}>
                      {row.won > 0 && <StatusBadge tone="won" label={`${row.won} Won`} />}
                      {row.lost > 0 && <StatusBadge tone="lost" label={`${row.lost} Lost`} />}
                    </span>
                  ) : (
                    '\u2014'
                  )
              }
            ]}
          />
          <div className={styles.summaryTotals}>
            <span className={styles.summaryTotalsLabel}>Team Aggregate:</span>
            <span className={styles.summaryTotalItem}>{rows.reduce((sum, r) => sum + r.leads, 0)} Leads</span>
            <span>&bull;</span>
            <span className={styles.summaryTotalItem}>{rows.reduce((sum, r) => sum + r.quotations, 0)} Quotes</span>
            <span>&bull;</span>
            <span className={styles.summaryTotalItem}>{formatMoney(rows.reduce((sum, r) => sum + r.billing, 0))}</span>
            {rows.reduce((sum, r) => sum + r.unattended, 0) > 0 && (
              <span className={styles.summaryTotalsAlert}>
                {rows.reduce((sum, r) => sum + r.unattended, 0)} Unattended Leads
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function AttentionRow({ item, onNavigate }: { item: AttentionItem; onNavigate?: () => void }) {
  const ItemIcon = ATTENTION_ICON[item.key] || ListChecks;
  return (
    <Link
      href={item.href}
      className={`${styles.attentionRow} ${item.tone === 'urgent' ? styles.attentionUrgent : ''}`}
      onClick={onNavigate}
    >
      <span className={styles.attentionIcon}><ItemIcon size={16} /></span>
      <span className={styles.attentionLabel}>{item.label}</span>
      <span className={styles.attentionCount}>{item.count}</span>
      <ChevronRight size={15} className={styles.attentionArrow} aria-hidden />
    </Link>
  );
}

function KpiRow({
  headlineKpis,
  kpis,
  pendingActions,
  loading
}: {
  headlineKpis: HeadlineKpis | null;
  kpis: Kpis | null;
  pendingActions: number;
  loading: boolean;
}) {
  const cards = [
    {
      key: 'leads',
      type: 'leads',
      icon: Contact,
      label: 'Total Leads',
      value: headlineKpis ? headlineKpis.totalLeads.toLocaleString('en-IN') : '—',
      href: '/leads'
    },
    {
      key: 'projects',
      type: 'projects',
      icon: Briefcase,
      label: 'Active Projects',
      value: kpis ? kpis.activeProjects.toLocaleString('en-IN') : '—',
      href: '/projects'
    },
    {
      key: 'value',
      type: 'value',
      icon: IndianRupee,
      // 'Pipeline Value' read as the Sales Projects pipeline, but this is the
      // sum of the viewer's visible QUOTATION totals and links to
      // /my-quotations. Two different, individually-correct metrics were
      // sharing one ambiguous label; the label now says which one this is.
      label: 'Open Quotation Value',
      value: headlineKpis ? formatMoney(headlineKpis.totalQuotationValue) : '—',
      href: '/my-quotations'
    },
    {
      key: 'pending',
      type: pendingActions > 0 ? 'pending' : 'clear',
      icon: pendingActions > 0 ? ListChecks : CheckCircle2,
      label: 'Pending Actions',
      value: String(pendingActions),
      href: '/',
      alert: pendingActions > 0,
      clear: pendingActions === 0
    }
  ];

  function scrollToAttention() {
    const panel = document.getElementById('needs-attention');
    if (!panel) return;
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    panel.classList.remove('mx-attention-flash');
    void panel.offsetWidth; // restart the animation on a repeat click
    panel.classList.add('mx-attention-flash');
    window.setTimeout(() => panel.classList.remove('mx-attention-flash'), 1800);
  }

  return (
    <StatCardGrid>
      {cards.map((card) => {
        const Icon = card.icon;
        const tone =
          card.type === 'leads'
            ? 'info'
            : card.type === 'projects'
              ? 'accent'
              : card.type === 'value'
                ? 'success'
                : card.alert
                  ? 'danger'
                  : 'success';
        const common = {
          icon: <Icon size={17} strokeWidth={2.2} />,
          tone,
          value: loading ? <Skeleton width={64} height={24} /> : card.value,
          label: card.label,
          sub: card.alert ? 'Urgent' : card.clear ? 'All Clear' : undefined
        } as const;

        // Pending Actions isn't a page of its own: the items are the "Needs
        // Your Attention" panel further down this dashboard. Clicking the card
        // scrolls there and briefly highlights the panel so the eye lands on it.
        return card.key === 'pending' ? (
          <StatCard key={card.key} {...common} onClick={scrollToAttention} actionLabel="Show pending actions" />
        ) : (
          <StatCard key={card.key} {...common} href={card.href} actionLabel={`Open ${card.label}`} />
        );
      })}
    </StatCardGrid>
  );
}
