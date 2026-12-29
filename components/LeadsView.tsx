'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { fetchList, lastList } from '@/lib/listMemory';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { useSearchParams } from 'next/navigation';
import { DomainKey, LeadCallOutcome, LeadHandoverOutcome, LeadOrigin, LeadPriority, LeadRecord, LeadSource, UserRole, LEAD_CALL_OUTCOMES } from '@/lib/types';
import type { LeadPersonStats } from '@/lib/leadStore';
import { LEAD_ORIGIN_OPTIONS, LEAD_ORIGIN_UNSET_LABEL, leadOriginLabel } from '@/lib/leadSources';
import { LeadReference } from '@/lib/leadReferenceOptions';
import { useOrgPicklists } from './ui/useOrgPicklists';
import { withCurrent } from '@/lib/orgPicklists';
import { LEAD_DOMAIN_TILES, LEAD_SUB_INTERESTS, LEAD_FOLLOW_UP_ACTIONS, LEAD_BUDGET_OPTIONS, LEAD_PRIORITY_META } from '@/lib/leadInterestOptions';
import { FILTER_UNASSIGNED, FILTER_MINE, FILTER_UNSET } from '@/lib/leadFilters';
import { setListParam } from '@/lib/listParam';
import { todayDateInputValue } from '@/lib/dateHelpers';
import { AlertTriangle, Ban, CalendarClock, CheckCircle2, Flame, Contact, Phone, PhoneCall, Share2, UserPlus, UserCheck, Pencil, Eye, Download, Printer, SlidersHorizontal, Sparkles } from 'lucide-react';
import AppShell from './AppShell';
import LeadCaptureWizard from './LeadCaptureWizard';
import LeadBulkImportWizard from './LeadBulkImportWizard';
import PhoneInput from './ui/PhoneInput';
import CommonButton from './ui/CommonButton';
import CommonChip from './ui/CommonChip';
import leadStyles from './leadsView.module.css';
import historyStyles from './quotationHistory.module.css';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import { SkeletonStatCards, SkeletonTable } from './ui/Skeleton';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import StatTile from './ui/StatTile';
import SegmentedToggle, { SegmentedOption } from './ui/SegmentedToggle';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import Select from './ui/Select';
import ToolbarButton, { ToolbarLink, DeleteButton } from './ui/ToolbarButton';
import Table, { TableColumn } from './ui/Table';
import TablePager from './ui/TablePager';
import Modal, { ModalCancelButton, ModalOkButton } from './ui/Modal';
import { Field, FieldRow } from './ui/Field';
import ProjectLeadField from './ui/ProjectLeadField';
import OpportunityTypeField from './ui/OpportunityTypeField';
import ProjectDepartmentField from './ui/ProjectDepartmentField';
import LeadAiPanel from './LeadAiPanel';

const AI_BAND_COLOR: Record<string, string> = { hot: '#dc2626', warm: '#d97706', cold: '#2563eb', unqualified: '#6b7280' };
import { ProjectDepartment } from '@/lib/projectDepartmentOptions';
import { useProjectLeads } from './ui/useProjectLeads';
import { OpportunityType, nextLeadOnTypeChange } from '@/lib/projectLeadOptions';
import Input from './ui/Input';
import Textarea from './ui/Textarea';
import PriorityBadge from './ui/PriorityBadge';
import StatusBadge, { StatusTone } from './ui/StatusBadge';
import { useAutoRefresh } from '@/lib/useAutoRefresh';
import { fetchCached } from '@/lib/fetchCached';
import RowActions from './ui/RowActions';
import { RefreshButton } from './ui/ListControls';

interface LeadsViewProps {
  currentUser: { username: string; role: UserRole; isPrivileged: boolean };
}

interface Assignee {
  id: string;
  username: string;
  name: string;
  department: string;
  designation: string;
}

const PAGE_SIZE = 20;
// Rows-per-page choices — the API clamps pageSize to 200 (lib/leadStore.ts).
const PAGE_SIZE_CHOICES = [10, 20, 50, 100] as const;

type Mode = 'overview' | 'list' | 'bulk' | 'capture';
const MODE_OPTIONS: SegmentedOption<Mode>[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'list', label: 'All Leads' },
  { value: 'bulk', label: 'Import Leads / Inquiries' },
  { value: 'capture', label: '+ Add Lead' }
];

function formatDateTime(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('en-IN');
  } catch {
    return iso;
  }
}

// A stored 'YYYY-MM-DD' day (callback_at) for display — parsed at local
// midnight so it can't slide a day backwards the way new Date('2026-09-24')
// (UTC) does east of Greenwich.
function formatDay(day: string): string {
  if (!day) return '';
  const time = Date.parse(`${day}T00:00:00`);
  if (Number.isNaN(time)) return day;
  return new Date(time).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

// ── Qualification call ────────────────────────────────────────────────────
// The outcomes a rep can actually record — LEAD_CALL_OUTCOMES minus the ''
// "nobody has called yet" state. Driven off the shared list so this dialog
// can never offer something POST /api/leads/[id]/call would reject.
type LoggedCallOutcome = Exclude<LeadCallOutcome, ''>;

const CALL_OUTCOME_META: Record<LoggedCallOutcome, { label: string; hint: string; tone: StatusTone }> = {
  suitable: { label: 'Suitable', hint: 'Converts this lead into a Sales project.', tone: 'confirmed' },
  not_suitable: { label: 'Not suitable', hint: 'Stays a contact — a reason is required.', tone: 'cancelled' },
  completed: { label: 'Not interested', hint: 'Resolved, no project needed — stays a contact.', tone: 'done' },
  callback: { label: 'Call back later', hint: 'Stays in the queue with a date.', tone: 'done' }
};

const CALL_OUTCOMES = LEAD_CALL_OUTCOMES.filter((o): o is LoggedCallOutcome => o !== '');

type CallFilter = 'to-call' | 'suitable' | 'not_suitable' | 'completed' | 'callback-due';

// A stat tile over a multi-select filter: active while its value is selected;
// tapping it then removes that value, otherwise narrows the filter to it.
function toggleTileValue<T extends string>(selected: T[], value: T): T[] {
  return selected.includes(value) ? selected.filter((v) => v !== value) : [value];
}

// The rep's queue: handed to somebody, nobody has called yet, and it isn't
// already a project. Identical to what lib/leadCall.ts's computeLeadCallStats
// counts as `toCall` — see callStats below for why it isn't imported.
function leadNeedsCall(lead: LeadRecord): boolean {
  return !lead.call_outcome && !!lead.assigned_to_id && !lead.project_id;
}

// Whether THIS viewer may log the call, mirroring canLogLeadCall() in
// lib/leadCall.ts. The list is already visibility-scoped server-side, so
// anything on screen is in scope and the only questions left are the ones the
// browser can answer: is it mine, is it nobody's yet, or do I assign leads?
//   - mine                  -> canLogLeadCall's `assigned_to === actor`
//   - visible + unassigned  -> its `canWorkLead && !assigned_to` (a lead with
//                              no assignee is only visible to someone whose
//                              scope covers the capturer, which is canWorkLead)
//   - otherwise             -> its in-scope + canAssignLeads branch
// Without this the capturer of a card handed to someone else was shown a "To
// call" queue, a Log Call button and a tile count for work the server refuses.
function canLogCall(lead: LeadRecord, viewerUsername: string, canAssign: boolean): boolean {
  if (lead.project_id) return false;
  if (lead.assigned_to === viewerUsername) return true;
  if (!lead.assigned_to_id) return true;
  return canAssign;
}

// What came of the call, in one badge. The detail (who rang, when, what they
// wrote) goes in the title rather than the cell — this list renders every
// lead, 600+ of them after an expo.
function CallCell({ lead, todayKey }: { lead: LeadRecord; todayKey: string }) {
  const title = lead.called_at
    ? `${lead.called_by_name || 'Someone'} called on ${formatDateTime(lead.called_at)}${lead.call_remark ? ` — ${lead.call_remark}` : ''}`
    : undefined;
  if (!lead.call_outcome) {
    if (!leadNeedsCall(lead)) return <span className={leadStyles.emptyCell}>-</span>;
    return <StatusBadge tone="pending" label="To call" />;
  }
  if (lead.call_outcome === 'callback') {
    // "Due" (today or earlier) is what the tile counts; "overdue" (the day
    // has passed) is what lib/followUp.ts flags as unattended — so a missed
    // call-back reads differently from one that's simply come round.
    const overdue = !!lead.callback_at && lead.callback_at < todayKey;
    return (
      <span title={title} className={overdue ? leadStyles.callOverdue : undefined}>
        <StatusBadge tone={overdue ? 'rejected' : 'done'} label={`${overdue ? 'Overdue' : 'Call back'} ${formatDay(lead.callback_at)}`} />
      </span>
    );
  }
  const meta = CALL_OUTCOME_META[lead.call_outcome];
  return <span title={title}><StatusBadge tone={meta.tone} label={meta.label} /></span>;
}

const SOURCE_LABEL: Record<LeadSource, string> = {
  manual: 'Manual',
  business_card: 'Business Card',
  csv_import: 'CSV Import',
  meta_lead_ads: 'Meta Lead Ads'
};

function metaPlatformLabel(platform: string): string {
  return platform === 'ig' ? 'Instagram' : platform === 'fb' ? 'Facebook' : 'Meta';
}

function SourceBadge({ lead, onClick }: { lead: LeadRecord; onClick?: () => void }) {
  const isMeta = lead.source === 'meta_lead_ads';
  const label = SOURCE_LABEL[lead.source] || 'Manual';
  const classes = [leadStyles.sourceBadge, isMeta ? leadStyles.sourceBadgeMeta : ''].filter(Boolean).join(' ');
  return (
    <button type="button" onClick={isMeta ? onClick : undefined} className={classes}>
      {isMeta && <Share2 size={11} />}
      {label}
    </button>
  );
}

function LeadsViewContent({ currentUser }: LeadsViewProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const searchParams = useSearchParams();
  const startUnattended = searchParams.get('filter') === 'unattended';
  // Where a hand-over email / notification lands the recipient (see
  // lib/leadHandover.ts) — straight onto the leads now assigned to them.
  const startAssignedToMe = searchParams.get('filter') === 'assigned-to-me';
  // Where a batch-assignment notification lands the rep (see
  // lib/notificationResolver.ts's lead_assignment) — the leads they now have
  // to ring, nothing else.
  const startToCall = searchParams.get('filter') === 'to-call';
  // The Dashboard counts the viewer's OWN overdue leads but the list's
  // unattended filter shows every one they can see, so a manager clicking
  // "3 leads with no call logged" used to land on a list of forty-seven. The
  // link now carries the scope its count was calculated with.
  const startMine = searchParams.get('assignee') === 'me';
  // Deep links to a filtered list (Dashboard counts) land on All Leads; otherwise Overview.
  // Only the Overview / List choice is remembered — the Add Lead and Bulk
  // Import screens are forms, and coming Back to Leads must not reopen one.
  const [savedMode, setSavedMode] = usePersistentFilter<'overview' | 'list'>('leads.list.mode', startUnattended || startAssignedToMe || startToCall ? 'list' : 'overview');
  const [formMode, setFormMode] = useState<'bulk' | 'capture' | null>(null);
  const mode: Mode = formMode ?? (savedMode === 'list' ? 'list' : 'overview');
  function setMode(next: Mode) {
    if (next === 'bulk' || next === 'capture') {
      setFormMode(next);
    } else {
      setFormMode(null);
      setSavedMode(next);
    }
  }
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [status, setStatus] = useState('Loading...');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(true);
  const wantedUrl = useRef('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [convertPicker, setConvertPicker] = useState<{ leadId: string; resolve: (ok: boolean) => void } | null>(null);
  const [convertLeadPick, setConvertLeadPick] = useState('');
  const [convertType, setConvertType] = useState<OpportunityType | ''>('');
  const [convertDepartments, setConvertDepartments] = useState<ProjectDepartment[]>([]);
  const [convertName, setConvertName] = useState('');
  const [convertBrief, setConvertBrief] = useState('');
  const [convertPrice, setConvertPrice] = useState('');
  const [convertLeadTouched, setConvertLeadTouched] = useState(false);
  const [converting, setConverting] = useState(false);
  const projectLeads = useProjectLeads();
  const { referrers } = useOrgPicklists();
  const [q, setQ] = usePersistentFilter('leads.list.search', '');
  // Filtering moved server-side (see loadLeads below) — a request per
  // keystroke would be a network round-trip where the old in-browser
  // .filter() cost nothing, so the text search is debounced and only the
  // settled value drives a fetch.
  const [debouncedQ, setDebouncedQ] = useState(q);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 300);
    return () => clearTimeout(t);
  }, [q]);
  // Multi-select: an empty list means "no filter", several values are OR-ed.
  const [priorityFilter, setPriorityFilter] = usePersistentFilter<LeadPriority[]>('leads.list.priority', []);
  const [aiBandFilter, setAiBandFilter] = usePersistentFilter<string[]>('leads.list.aiBand', []);
  const [interestFilter, setInterestFilter] = usePersistentFilter<DomainKey[]>('leads.list.interest', []);
  const [sourceFilter, setSourceFilter] = usePersistentFilter<LeadSource[]>('leads.list.source', []);
  // Meta Lead Ads attribution. Both only ever narrow Meta leads, so they are
  // offered and applied only while the capture-method filter is on Meta (and
  // only Meta) — see changeSourceFilter below.
  const [metaFormFilter, setMetaFormFilter] = usePersistentFilter<string[]>('leads.list.metaForm', []);
  const [metaCampaignFilter, setMetaCampaignFilter] = usePersistentFilter<string[]>('leads.list.metaCampaign', []);
  // Where leads came from — the category row above the table. FILTER_UNSET
  // selects the leads captured before the field existed, which is a real
  // queue to clean up rather than a blank to ignore.
  const [originFilter, setOriginFilter] = usePersistentFilter<string>('leads.list.origin', '');
  const [unattendedOnly, setUnattendedOnly] = usePersistentFilter('leads.list.unattendedOnly', startUnattended);
  const [callFilter, setCallFilter] = usePersistentFilter<CallFilter[]>('leads.list.callOutcome', startToCall ? ['to-call'] : []);
  const [sortBy, setSortBy] = usePersistentFilter<'newest' | 'oldest' | 'name' | 'ai_score'>('leads.list.sort', 'newest');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePersistentFilter<number>('leads.list.pageSize', PAGE_SIZE);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<{
    total: number; today: number; hot: number; unattended: number; metaTotal: number; metaToday: number; unassigned: number; assignedToMe: number;
    originCounts: Record<string, number>;
    callStats: { toCall: number; suitable: number; notSuitable: number; completed: number; callbackDue: number };
    metaFormOptions: string[];
    metaCampaignOptions: string[];
    byPerson?: LeadPersonStats[];
  } | null>(null);
  const [metaInfoLead, setMetaInfoLead] = useState<LeadRecord | null>(null);
  // The row's "View Full Details" action — everything the row itself no
  // longer shows (Email, Designation, the plain Source/origin tag,
  // Captured By) plus the actions that used to clutter every row
  // regardless of state (View Project / To Project / Delete) now live here.
  const [viewLead, setViewLead] = useState<LeadRecord | null>(null);
  // /leads?focus=<id> (global search, assistant record cards) opens that lead,
  // whatever page or filter the list is on.
  const focusId = searchParams.get('focus');
  useEffect(() => {
    if (!focusId) return;
    let stale = false;
    fetch(`/api/leads/${encodeURIComponent(focusId)}`)
      .then(async (res) => {
        if (stale) return;
        if (res.ok) setViewLead(await res.json());
        else toast.error(res.status === 404 ? 'That lead does not exist or you do not have access to it.' : 'Could not open that lead. Please try again.');
      })
      .catch(() => { if (!stale) toast.error('Could not open that lead. Please try again.'); });
    return () => { stale = true; };
  }, [focusId, toast]);
  function closeViewLead() {
    setViewLead(null);
    // Drop the focus so the same link opens the lead again, and a refresh does not.
    const url = new URL(window.location.href);
    if (!url.searchParams.has('focus')) return;
    url.searchParams.delete('focus');
    window.history.replaceState(null, '', url);
  }
  // The row's "AI Analyse" action — the lead's AI Assistant in its own popup.
  const [aiLead, setAiLead] = useState<LeadRecord | null>(null);
  const [showMoreFilters, setShowMoreFilters] = usePersistentFilter('leads.list.moreFiltersOpen', false);
  const [editingLead, setEditingLead] = useState<LeadRecord | null>(null);
  const [editForm, setEditForm] = useState({
    name: '', company: '', designation: '', mobile: '', alt_mobile: '', email: '', city: '', company_address: '', reference: '' as LeadReference, budget: '', priority: '' as LeadPriority, notes: '',
    source: 'manual' as LeadSource, leadSource: '' as LeadOrigin, interests: [] as DomainKey[], subInterests: [] as string[], followUpActions: [] as string[]
  });
  const [savingEdit, setSavingEdit] = useState(false);

  // ── Qualification call ──────────────────────────────────────────────────
  const [callLead, setCallLead] = useState<LeadRecord | null>(null);
  const [callForm, setCallForm] = useState<{ outcome: LeadCallOutcome; remark: string; callbackAt: string; opportunityType: OpportunityType | ''; projectLeadId: string; departments: ProjectDepartment[]; projectName: string; projectBrief: string; approxPrice: string }>({ outcome: '', remark: '', callbackAt: '', opportunityType: '', projectLeadId: '', departments: [], projectName: '', projectBrief: '', approxPrice: '' });
  // Once a lead is picked by hand, changing the Opportunity Type stops moving it.
  const [callLeadTouched, setCallLeadTouched] = useState(false);
  const [callError, setCallError] = useState('');
  const [savingCall, setSavingCall] = useState(false);

  // Local wall-clock "today" — the same day the date picker's `min` uses, so
  // a call-back is never overdue on screen before it is for the person
  // reading it (UTC would flip it early in an IST morning).
  const todayKey = todayDateInputValue();

  // ── Assignment ──────────────────────────────────────────────────────────
  // `assignees` non-empty is also the "this viewer may assign" signal:
  // /api/leads/assignees 403s for anyone who can't, so one fetch decides both
  // whether to render the assignment controls and what to put in them.
  const [assignees, setAssignees] = useState<Assignee[] | null>(null);
  const [assigneeFilter, setAssigneeFilter] = usePersistentFilter<string[]>('leads.list.assignee', startAssignedToMe || startMine ? [FILTER_MINE] : []);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkAssigneeId, setBulkAssigneeId] = useState('');
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const canAssign = !!assignees;
  // The Meta-only slice: Form/Campaign filters and columns apply only while
  // Meta Lead Ads is the one capture method selected.
  const metaOnly = sourceFilter.length === 1 && sourceFilter[0] === 'meta_lead_ads';

  // Builds the query string from every filter dimension plus the current
  // page — the backend does the actual WHERE/LIMIT now (lib/leadStore.ts's
  // listFiltered), so this is the one place the whole filter state has to be
  // kept in sync with what gets sent.
  function buildLeadsQuery(forPage: number): string {
    const params = new URLSearchParams();
    params.set('page', String(forPage));
    params.set('pageSize', String(pageSize));
    params.set('sort', sortBy);
    if (debouncedQ.trim()) params.set('search', debouncedQ.trim());
    setListParam(params, 'priority', priorityFilter);
    setListParam(params, 'aiBand', aiBandFilter);
    setListParam(params, 'interest', interestFilter);
    setListParam(params, 'source', sourceFilter);
    if (metaOnly) {
      setListParam(params, 'metaForm', metaFormFilter);
      setListParam(params, 'metaCampaign', metaCampaignFilter);
    }
    if (originFilter) params.set('origin', originFilter);
    setListParam(params, 'callOutcome', callFilter);
    if (unattendedOnly) params.set('unattended', '1');
    setListParam(params, 'assignee', assigneeFilter);
    return params.toString();
  }

  // `silent` skips the loading flag — used for a refresh right after a
  // mutation (assign, edit, log a call) or the auto-refresh tick, both of
  // which used to patch the row in place specifically to avoid blanking the
  // table (see handleLogCall's own comment). Now that a refetch is one page
  // of ~20 rows rather than the whole list, it's cheap enough to just redo
  // it — but still without flashing "Loading…" over whatever is on screen.
  async function loadLeads(options: { silent?: boolean } = {}) {
    const url = `/api/leads?${buildLeadsQuery(page)}`;
    wantedUrl.current = url;
    if (!options.silent) {
      const last = lastList<{ leads: LeadRecord[]; total: number }>(url);
      if (last) {
        setLeads(last.leads);
        setTotal(last.total);
      }
      setStatus('Loading...');
      setLoading(!last);
      setRefreshing(true);
    }
    setLoadFailed(false);
    try {
      const data = await fetchList<{ leads: LeadRecord[]; total: number }>(url);
      if (wantedUrl.current !== url) return;
      setLeads(data.leads);
      setTotal(data.total);
      setStatus(data.total ? `${data.total} lead${data.total === 1 ? '' : 's'}.` : 'No leads captured yet.');
    } catch {
      if (wantedUrl.current !== url) return;
      setStatus('Could not load leads. Refresh to try again.');
      setLoadFailed(true);
    } finally {
      if (wantedUrl.current === url) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }

  async function loadStats() {
    try {
      const last = lastList<typeof stats>('/api/leads/stats');
      if (last) setStats((shown) => shown ?? last);
      setStats(await fetchList<typeof stats>('/api/leads/stats'));
    } catch {
      // The figures already shown stay; the next refresh asks again.
    }
  }

  // A 403 here is the expected answer for a rep rather than an error — it just
  // means no assignment controls for them, so it stays silent. Cached: this is
  // called again on every focus and every slow-interval refresh alongside the
  // leads themselves, and the roster of who may be assigned a lead does not
  // change between two refreshes of the list.
  async function loadAssignees() {
    try {
      const data = await fetchCached<{ assignees: Assignee[] }>('/api/leads/assignees');
      setAssignees(data.assignees);
    } catch {
      setAssignees(null);
    }
  }

  // Both halves of the page, refetched together on focus / slow interval
  // (lib/useAutoRefresh.ts) so the tiles cannot disagree with the table.
  // Silent: this fires every 60s or on every tab-focus, and must not flash
  // "Loading…" over the table each time.
  useAutoRefresh(() => {
    loadLeads({ silent: true });
    loadStats();
  });

  useEffect(() => {
    loadStats();
    loadAssignees();
  }, []);

  // A filter changing invalidates both the page (results may no longer span
  // as many pages) and any multi-page selection (a selected lead chosen under
  // one filter has no obvious meaning under another) — see selectedVisibleIds
  // below for what used to do this implicitly by re-deriving from the full
  // in-browser list, which no longer exists now that filtering is server-side.
  useEffect(() => {
    setPage(1);
    setSelectedIds(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQ, priorityFilter, interestFilter, sourceFilter, metaFormFilter, metaCampaignFilter, originFilter, callFilter, unattendedOnly, sortBy, assigneeFilter, aiBandFilter]);

  // The actual fetch — fires on mount, on every filter settling (via the page
  // reset above), on page navigation, and once canAssign resolves (the
  // 'to-call' filter's meaning depends on it — see lib/leadStore.ts's
  // isMyCallRow).
  useEffect(() => {
    loadLeads();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, debouncedQ, priorityFilter, interestFilter, sourceFilter, metaFormFilter, metaCampaignFilter, originFilter, callFilter, unattendedOnly, sortBy, assigneeFilter, aiBandFilter, canAssign]);

  // Sends both the per-row change and the bulk action through the one
  // endpoint, so authorisation and audit logging can't diverge between them.
  // `claim` asks the server to assign to whoever is calling — the browser
  // never knows its own user id, and "me" must not be something the client
  // gets to name.
  async function assign(leadIds: string[], assigneeId: string, claim = false): Promise<boolean> {
    try {
      const response = await fetch('/api/leads/assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(claim ? { leadIds, claim: true } : { leadIds, assigneeId })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error(body?.error || 'Could not assign. Please try again.');
        return false;
      }
      const result: { assigned: number; failed: string[]; assigneeName: string; leads: LeadRecord[] } = await response.json();

      // Patch the rows in place first, for instant feedback, then a silent
      // refetch — the assignment can move a lead out of the active filter
      // (e.g. assigning the last "Unassigned" lead), which the in-place patch
      // alone can't express now that filtering happens on the server; the
      // refetch is one page of ~20 rows, cheap enough to just redo.
      setLeads((prev) => {
        const updatedById = new Map(result.leads.map((l) => [l.id, l]));
        return prev.map((l) => updatedById.get(l.id) ?? l);
      });
      loadLeads({ silent: true });
      loadStats();

      const noun = `${result.assigned} lead${result.assigned === 1 ? '' : 's'}`;
      if (result.failed.length) {
        toast.error(`${noun} updated, ${result.failed.length} could not be.`);
      } else if (claim) {
        toast.success(`${noun} assigned to you — it's in your "To Call" list.`);
      } else {
        toast.success(assigneeId ? `${noun} assigned to ${result.assigneeName}.` : `${noun} unassigned.`);
      }
      return true;
    } catch {
      toast.error('Could not reach the server.');
      return false;
    }
  }

  async function handleRowAssign(leadId: string, assigneeId: string) {
    setAssigningId(leadId);
    try {
      await assign([leadId], assigneeId);
    } finally {
      setAssigningId(null);
    }
  }

  // "This one's mine" — the rep takes an unassigned lead into their own call
  // queue without waiting for a manager to route it.
  async function handleClaim(leadId: string) {
    setAssigningId(leadId);
    try {
      await assign([leadId], '', true);
    } finally {
      setAssigningId(null);
    }
  }

  async function handleBulkAssign() {
    // selectedVisibleIds, not selectedIds — see its definition below.
    const ids = selectedVisibleIds;
    if (!ids.length) return;
    // Unassigning several leads at once is destructive enough to confirm —
    // it silently drops whoever was working them.
    if (!bulkAssigneeId) {
      const ok = await confirm({
        title: `Unassign ${ids.length} lead${ids.length === 1 ? '' : 's'}?`,
        message: 'They will go back to the unassigned queue and whoever is working them now will lose them.',
        confirmLabel: 'Unassign',
        danger: true
      });
      if (!ok) return;
    }
    setBulkBusy(true);
    try {
      const ok = await assign(ids, bulkAssigneeId);
      if (ok) {
        setSelectedIds(new Set());
        setBulkAssigneeId('');
      }
    } finally {
      setBulkBusy(false);
    }
  }

  // Distinct Form / Campaign names across the viewer's Meta leads — now
  // computed server-side (lib/leadStore.ts's computeLeadStats) over every
  // Meta lead the viewer can see, not just whatever page happens to be
  // loaded, so the dropdown offers the same options regardless of which page
  // or filter you opened it from.
  const metaFormOptions = stats?.metaFormOptions ?? [];
  const metaCampaignOptions = stats?.metaCampaignOptions ?? [];

  // Moving the capture-method filter off Meta clears both, so re-entering
  // Meta never starts with a stale Form/Campaign already narrowing the list.
  // Done in a handler rather than an effect, and both entry points (this
  // bar's select and the "Meta Leads" tile) route through it.
  function changeSourceFilter(next: LeadSource[]) {
    setSourceFilter(next);
    if (!(next.length === 1 && next[0] === 'meta_lead_ads')) {
      setMetaFormFilter([]);
      setMetaCampaignFilter([]);
    }
  }

  // Filtering, sorting and pagination all happen on the server now
  // (lib/leadStore.ts's listFiltered, driven by buildLeadsQuery above) — the
  // 1,262+ lead table no longer round-trips through the browser just to
  // decide what ten of them to show. `leads` IS the current page.
  const pageRows = leads;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, totalPages);

  // The post-expo funnel and the origin chip row — both now come straight
  // from GET /api/leads/stats (lib/leadStore.ts's computeLeadStats), computed
  // over every lead the viewer can see, exactly as before; only WHERE the
  // arithmetic runs changed; see that function for the one copy of the rule.
  const originCounts = useMemo(() => new Map(Object.entries(stats?.originCounts ?? {})), [stats]);
  const callStats = stats?.callStats ?? { toCall: 0, suitable: 0, notSuitable: 0, completed: 0, callbackDue: 0 };

  // Selection now spans pages deliberately (accumulated in selectedIds across
  // page navigation within the same filters, cleared the moment a filter
  // changes by the effect above) rather than being re-validated against a
  // full in-browser list that no longer exists. A bulk action still can't
  // reach a lead outside the viewer's scope — the server re-checks that
  // independently of whatever the client thinks is selected.
  const selectedVisibleIds = Array.from(selectedIds);
  const allOnPageSelected = pageRows.length > 0 && pageRows.every((l) => selectedIds.has(l.id));

  function toggleRowSelection(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function togglePageSelection() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) pageRows.forEach((l) => next.delete(l.id));
      else pageRows.forEach((l) => next.add(l.id));
      return next;
    });
  }

  async function handleSubmitLead(form: {
    name: string; mobile: string; altMobile: string; email: string; designation: string; company: string; city: string; companyAddress: string; reference: string; cardImageUrl: string;
    interests: DomainKey[]; subInterests: string[]; priority: LeadPriority; followUpActions: string[]; budget: string; notes: string;
    leadSource: LeadOrigin;
    handoverToId: string;
  }): Promise<(LeadRecord & { duplicate?: boolean; duplicateCapturedBy?: string; handover?: LeadHandoverOutcome }) | null> {
    setCreating(true);
    try {
      const response = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      if (!response.ok) {
        // A refused hand-over (that person can't receive leads) says so
        // rather than a generic failure.
        const body = await response.json().catch(() => null);
        toast.error(body?.error || 'Could not save this lead. Please try again.');
        return null;
      }
      const result: LeadRecord & { duplicate?: boolean; duplicateCapturedBy?: string; handover?: LeadHandoverOutcome } = await response.json();
      // A merged duplicate updates an existing row in place instead of
      // prepending a second copy of the same contact — a reasonable guess at
      // the common case (capturing while already on page 1, sorted newest
      // first), backed up by a silent refetch so the list is exactly right
      // the moment the rep switches to it regardless of sort/filter/page.
      setLeads((prev) => {
        const index = prev.findIndex((l) => l.id === result.id);
        if (index === -1) return [result, ...prev];
        const next = [...prev];
        next[index] = result;
        return next;
      });
      loadLeads({ silent: true });
      loadStats();
      return result;
    } catch {
      toast.error('Could not reach the server.');
      return null;
    } finally {
      setCreating(false);
    }
  }

  // Drops ?filter= once its filter has been cleared, so a reload doesn't
  // silently put it back on. replaceState (rather than a router push) keeps
  // the list and its scroll position exactly where they are and still syncs
  // with useSearchParams.
  function clearFilterParam() {
    if (typeof window === 'undefined' || (!searchParams.get('filter') && !searchParams.get('assignee'))) return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete('filter');
    params.delete('assignee');
    const query = params.toString();
    window.history.replaceState(null, '', query ? `${window.location.pathname}?${query}` : window.location.pathname);
  }

  // "All Leads" has to mean all of them. Arriving from the Dashboard's
  // ?filter=unattended item (or a batch-assignment notification) switches a
  // filter on, and this used to leave it on through every mode switch — a
  // short list with no visible cause.
  function showAllLeads() {
    setMode('list');
    setUnattendedOnly(false);
    setCallFilter([]);
    // Every filter, not just the two this used to clear: arriving from a
    // notification also sets the assignee filter ("assigned to me"), and a
    // search or priority left over from earlier is just as capable of hiding
    // most of the list behind a control the user has scrolled past.
    setAssigneeFilter([]);
    setQ('');
    setPriorityFilter([]);
    setAiBandFilter([]);
    setInterestFilter([]);
    changeSourceFilter([]);
    clearFilterParam();
    loadLeads();
  }

  // Every project needs a Project Lead / Mentor, and "To Project" creates the
  // project outright with no form — so it asks first. Resolves true once the
  // project exists, false if the picker is cancelled or the request fails
  // (the failure is toasted here), which is what both callers already expect.
  function handleConvertToProject(leadId: string): Promise<boolean> {
    return new Promise((resolve) => {
      setConvertLeadPick('');
      setConvertType('');
      setConvertDepartments([]);
      setConvertName(leads.find((l) => l.id === leadId)?.company || '');
      setConvertBrief('');
      setConvertPrice('');
      setConvertLeadTouched(false);
      setConvertPicker({ leadId, resolve });
    });
  }

  function cancelConvert() {
    convertPicker?.resolve(false);
    setConvertPicker(null);
  }

  async function submitConvert() {
    if (!convertPicker || !convertLeadPick || !convertType || !convertDepartments.length || !convertName.trim() || !convertBrief.trim() || !(Number(convertPrice) > 0)) return;
    setConverting(true);
    try {
      const response = await fetch(`/api/leads/${convertPicker.leadId}/convert-to-project`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectLeadId: convertLeadPick, opportunityType: convertType, departments: convertDepartments, projectName: convertName.trim(), projectBrief: convertBrief.trim(), approxPrice: Number(convertPrice) })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error(body?.error || 'Could not convert this lead.');
        convertPicker.resolve(false);
      } else {
        await loadLeads();
        // The tiles count conversions too — refreshing only the rows left them
        // showing the pre-conversion numbers until the next page load.
        loadStats();
        convertPicker.resolve(true);
      }
      setConvertPicker(null);
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setConverting(false);
    }
  }

  // Funnel tiles behave like the Meta tile: tapping the one already applied
  // clears it, so the list is never stuck behind a filter the tile turned on.
  // A tile is "applied" when its value is among the selected ones; tapping one
  // that isn't narrows the filter to just that value, as it always did.
  function toggleCallFilter(value: CallFilter) {
    setMode('list');
    setCallFilter((v) => toggleTileValue(v, value));
  }

  function openCallLead(lead: LeadRecord) {
    setCallForm({ outcome: lead.call_outcome || '', remark: lead.call_remark || '', callbackAt: lead.callback_at || '', opportunityType: '', projectLeadId: '', departments: [], projectName: lead.company || '', projectBrief: '', approxPrice: '' });
    setCallLeadTouched(false);
    setCallError('');
    setCallLead(lead);
  }

  async function handleLogCall() {
    if (!callLead) return;
    const outcome = callForm.outcome;
    const remark = callForm.remark.trim();
    // Mirrors lib/leadCall.ts's own validation so the rep sees the problem
    // before the round trip — the server still enforces all three.
    if (!outcome) {
      setCallError('Pick what came of the call.');
      return;
    }
    if (outcome === 'not_suitable' && !remark) {
      setCallError('Say why this lead is not suitable, so the next person knows.');
      return;
    }
    if (!callForm.callbackAt && outcome !== 'not_suitable' && outcome !== 'completed') {
      setCallError(outcome === 'callback' ? 'Pick the date to call back on.' : 'Pick the next follow-up date.');
      return;
    }
    // "Suitable" is what creates the project, and every project carries an
    // Opportunity Type and a Project Lead / Mentor — asked for right here, since
    // nobody fills in a project form on this path.
    const createsProject = outcome === 'suitable' && !callLead.project_id;
    if (createsProject && !callForm.opportunityType) {
      setCallError('Pick the Opportunity Type (Distribution or Project).');
      return;
    }
    if (createsProject && !callForm.departments.length) {
      toast.error('Department is required — AI, AV, Robotics, or a combination.');
      return;
    }
    if (createsProject && !callForm.projectLeadId) {
      setCallError('Pick the Project Lead / Mentor for the new project.');
      return;
    }
    if (createsProject && (!callForm.projectName.trim() || !callForm.projectBrief.trim())) {
      setCallError(!callForm.projectName.trim() ? 'Project Name is required for the new project.' : 'Project Brief is required — a line or two on what the client needs.');
      return;
    }
    if (createsProject && !(Number(callForm.approxPrice) > 0)) {
      setCallError('Approx. Project Price is required and must be more than 0.');
      return;
    }
    setSavingCall(true);
    setCallError('');
    try {
      const response = await fetch(`/api/leads/${callLead.id}/call`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outcome, remark, callbackAt: outcome === 'not_suitable' || outcome === 'completed' ? '' : callForm.callbackAt,
          ...(createsProject ? { opportunityType: callForm.opportunityType, projectLeadId: callForm.projectLeadId, departments: callForm.departments, projectName: callForm.projectName.trim(), projectBrief: callForm.projectBrief.trim(), approxPrice: Number(callForm.approxPrice) } : {})
        })
      });
      const body: { error?: string; lead?: LeadRecord; projectCreated?: boolean } | null = await response.json().catch(() => null);
      if (!response.ok) {
        setCallError(body?.error || 'Could not record this call.');
        return;
      }
      setCallLead(null);
      // Patch the one row from the response first, the way assign() does, for
      // instant feedback — then a silent refetch, same reasoning as assign():
      // a call outcome routinely moves a lead out of the active filter (e.g.
      // the "to-call" or "callback-due" queues), which the in-place patch
      // alone can't express now that filtering is server-side. A refetch used
      // to mean reloading 600+ rows to change one of them (see the git
      // history of this comment); it's now one page of ~20, so redoing it is
      // cheap and keeps scroll position since loadLeads({silent:true}) never
      // shows a loading state.
      const savedLead = body?.lead;
      if (savedLead) setLeads((prev) => prev.map((l) => (l.id === savedLead.id ? savedLead : l)));
      toast.success(
        outcome === 'suitable'
          ? body?.projectCreated ? 'Marked suitable — project created.' : 'Marked suitable — it already has a project.'
          : outcome === 'not_suitable'
            ? 'Marked not suitable — kept as a contact.'
            : outcome === 'completed'
              ? 'Marked not interested.'
              : `Call back on ${formatDay(callForm.callbackAt)}.`
      );
      loadLeads({ silent: true });
      loadStats();
    } catch {
      setCallError('Could not reach the server.');
    } finally {
      setSavingCall(false);
    }
  }

  async function handleDelete(lead: LeadRecord) {
    if (!(await confirm({ message: `Delete the lead for "${lead.name || lead.company}"? This cannot be undone.`, danger: true }))) return;
    const response = await fetch(`/api/leads/${lead.id}`, { method: 'DELETE' });
    if (!response.ok) {
      toast.error('Could not delete this lead.');
      return;
    }
    setLeads((prev) => prev.filter((l) => l.id !== lead.id));
    // A silent refetch, not just the optimistic removal — deleting the last
    // row on a page should pull one in from the next page rather than
    // leaving the page short, and `total` (and so the pagination control)
    // needs to drop by one too.
    loadLeads({ silent: true });
    loadStats();
  }

  function openEditLead(lead: LeadRecord) {
    setEditForm({
      name: lead.name,
      company: lead.company,
      designation: lead.designation,
      mobile: lead.mobile,
      alt_mobile: lead.alt_mobile,
      email: lead.email,
      city: lead.city,
      company_address: lead.company_address,
      reference: (lead.reference as LeadReference) || '',
      budget: lead.budget,
      priority: lead.priority,
      notes: lead.notes,
      source: lead.source,
      leadSource: lead.lead_source,
      interests: lead.interests ?? [],
      subInterests: lead.sub_interests ?? [],
      followUpActions: lead.follow_up_actions ?? []
    });
    setEditingLead(lead);
  }

  // Turning an area of interest off also drops that area's specifics —
  // otherwise they'd stay saved on the lead with nothing on screen showing them.
  function toggleEditInterest(domain: DomainKey) {
    setEditForm((f) => {
      const on = f.interests.includes(domain);
      const dropped = on ? LEAD_SUB_INTERESTS[domain] ?? [] : [];
      return {
        ...f,
        interests: on ? f.interests.filter((d) => d !== domain) : [...f.interests, domain],
        subInterests: f.subInterests.filter((s) => !dropped.includes(s))
      };
    });
  }

  function toggleEditSubInterest(tag: string) {
    setEditForm((f) => ({ ...f, subInterests: f.subInterests.includes(tag) ? f.subInterests.filter((t) => t !== tag) : [...f.subInterests, tag] }));
  }

  function toggleEditFollowUp(tag: string) {
    setEditForm((f) => ({ ...f, followUpActions: f.followUpActions.includes(tag) ? f.followUpActions.filter((t) => t !== tag) : [...f.followUpActions, tag] }));
  }

  async function handleSaveEdit() {
    if (!editingLead) return;
    if (!editForm.name.trim() && !editForm.company.trim()) {
      toast.error('Enter at least a name or a company.');
      return;
    }
    setSavingEdit(true);
    try {
      const response = await fetch(`/api/leads/${editingLead.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editForm)
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error(body?.error || 'Could not save changes.');
        return;
      }
      const updated: LeadRecord = await response.json();
      setLeads((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
      // An edit can change exactly the fields a filter narrows on (priority,
      // interest, source, origin) — same reasoning as assign()/the call log.
      loadLeads({ silent: true });
      loadStats();
      toast.success('Lead updated.');
      setEditingLead(null);
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setSavingEdit(false);
    }
  }

  // Role Management's isPrivileged flag, resolved server-side — NOT
  // re-derived from role name, since an admin can toggle a role's
  // privileged status independently of what the role is called.
  const isPrivileged = currentUser.isPrivileged;

  const columns: TableColumn<LeadRecord>[] = [];
  if (canAssign) {
    columns.push({
      key: 'select',
      header: (
        <input
          type="checkbox"
          className={leadStyles.checkbox}
          checked={allOnPageSelected}
          onChange={togglePageSelection}
          aria-label={allOnPageSelected ? 'Deselect all leads on this page' : 'Select all leads on this page'}
        />
      ),
      headerClassName: leadStyles.checkCell,
      cellClassName: leadStyles.checkCell,
      render: (l) => (
        <input
          type="checkbox"
          className={leadStyles.checkbox}
          checked={selectedIds.has(l.id)}
          onChange={() => toggleRowSelection(l.id)}
          aria-label={`Select lead ${l.name || l.company || l.id}`}
        />
      )
    });
  }
  columns.push(
    { key: 'name', header: 'Name', render: (l) => l.name || '-' },
    { key: 'company', header: 'Company', render: (l) => l.company || '-' },
    { key: 'mobile', header: 'Mobile', cellClassName: leadStyles.num, render: (l) => l.mobile || '-' },
    // Email dropped from the list too (still visible in View Full Details)
    // — one more column off the row so the table fits one screen width
    // without a nested scroll box, same reasoning as the columns already
    // dropped above.
    // Meta's lead-gen forms carry no domain-interest or hot/warm/cool concept
    // (every Meta lead is created with interests: [] and priority: '' — see
    // lib/metaLeadIngest.ts), so those two columns are dead weight once the
    // table is filtered down to Meta leads only. Form/Campaign are the
    // attribution that's actually populated for that slice.
    ...(metaOnly
      ? [
        { key: 'metaForm', header: 'Form', render: (l: LeadRecord) => l.meta_form_name || '-' },
        { key: 'metaCampaign', header: 'Campaign', render: (l: LeadRecord) => l.meta_campaign_name || '-' }
      ]
      : [
        {
          key: 'interests',
          header: 'Interests',
          render: (l: LeadRecord) =>
            l.interests.length > 0 ? (
              <div className={leadStyles.interestIcons}>
                {l.interests.map((d) => {
                  const tile = LEAD_DOMAIN_TILES.find((t) => t.key === d);
                  const Icon = tile?.icon;
                  return Icon ? <Icon key={d} size={14} /> : <span key={d}>{d}</span>;
                })}
              </div>
            ) : (
              '-'
            )
        },
        {
          key: 'priority',
          header: 'Priority',
          render: (l: LeadRecord) => {
            if (!l.priority) return <span className={leadStyles.emptyCell}>-</span>;
            const Icon = LEAD_PRIORITY_META[l.priority].icon;
            return <PriorityBadge tone={l.priority} icon={<Icon size={12} />} label={l.priority.toUpperCase()} />;
          }
        },
        {
          key: 'ai',
          header: 'AI Score',
          render: (l: LeadRecord) =>
            l.ai_band ? (
              <button
                type="button"
                onClick={() => setAiLead(l)}
                title={l.ai_next_action || 'Open AI analysis'}
                style={{ border: 0, cursor: 'pointer', borderRadius: 999, padding: '2px 10px', fontSize: 11, fontWeight: 700, color: '#fff', background: AI_BAND_COLOR[l.ai_band] || '#6b7280' }}
              >
                {l.ai_band.toUpperCase()} {l.ai_score ?? ''}
              </button>
            ) : (
              <span className={leadStyles.emptyCell}>-</span>
            )
        }
      ]),
    // Origin/campaign (lead_source) dropped from the list itself — it's
    // still filterable via the Source dropdown above, and the badge below
    // plus Edit cover it per-row; keeping both here was the Leads
    // equivalent of Projects' old Status+Confirmation redundancy that made
    // the table too wide to read at a normal screen size.
    { key: 'source', header: 'Captured via', render: (l) => <SourceBadge lead={l} onClick={() => setMetaInfoLead(l)} /> },
    {
      key: 'assignedTo',
      header: 'Assigned To',
      cellClassName: leadStyles.assigneeCell,
      render: (l) =>
        canAssign ? (
          <Select
            dropdownSize="sm"
            auto
            className={`${leadStyles.rowSelect} ${!l.assigned_to_id ? leadStyles.rowSelectUnassigned : ''}`}
            value={l.assigned_to_id || ''}
            disabled={assigningId === l.id}
            onChange={(e) => handleRowAssign(l.id, e.target.value)}
            aria-label={`Assign lead ${l.name || l.company || l.id} to`}
          >
            <option value="">Unassigned</option>
            {(assignees || []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            {/* Keeps the current assignee selectable even if they've since
                moved out of the assignable set (department change,
                deactivation) — otherwise the select would silently show
                "Unassigned" for a lead that is in fact assigned. */}
            {l.assigned_to_id && !(assignees || []).some((a) => a.id === l.assigned_to_id) && (
              <option value={l.assigned_to_id}>{l.assigned_to_name || l.assigned_to} (inactive)</option>
            )}
          </Select>
        ) : l.assigned_to ? (
          <>
            <span className={leadStyles.assigneeName}>
              {l.assigned_to_name || l.assigned_to}
              {l.assigned_to === currentUser.username && <span className={leadStyles.assigneeMine}>You</span>}
            </span>
            {l.assigned_by && <span className={leadStyles.assigneeMeta}>by {l.assigned_by}</span>}
          </>
        ) : (
          // Nobody holds this lead, so it is in no call queue at all. Anyone
          // who can see it can take it — the server re-checks that it really
          // is unassigned and really is theirs to work.
          <CommonButton
            variant="outlined"
            size="sm"
            disabled={assigningId === l.id}
            onClick={() => handleClaim(l.id)}
            aria-label={`Assign lead ${l.name || l.company || l.id} to me`}
          >
            {assigningId === l.id ? 'Taking…' : 'Unassigned — take it'}
          </CommonButton>
        )
    },
    { key: 'call', header: 'Call', render: (l) => <CallCell lead={l} todayKey={todayKey} /> },
    { key: 'date', header: 'Date', render: (l) => formatDateTime(l.created_at) },
    {
      key: 'actions',
      header: '',
      // Pinned to the right edge: the ⋮ stays on screen while the other
      // columns scroll sideways underneath it.
      headerClassName: historyStyles.colActionsSticky,
      cellClassName: historyStyles.colActionsSticky,
      // Same compact pill style Projects' table already settled on
      // (historyStyles.rowAction/.rowActionPrimary) — short labels with a
      // full-sentence title tooltip instead of spelling everything out in
      // the button itself, which is what made three actions too wide for
      // the row in the first place.
      render: (l) => (
        // The call leads for a lead that has been handed over and not yet called —
        // nothing reaches the pipeline until somebody has rung the contact. Up to
        // two actions show as buttons; three collapse into the ⋮ menu.
        <RowActions
          label={`Actions for ${l.name || l.company || 'this lead'}`}
          actions={[
            {
              key: 'call',
              label: 'Call',
              icon: <Phone size={12} />,
              variant: leadNeedsCall(l) ? 'primary' : 'secondary',
              hidden: !canLogCall(l, currentUser.username, canAssign),
              title: `Log a call for ${l.name || l.company || 'this lead'}`,
              onClick: () => openCallLead(l)
            },
            { key: 'details', label: 'Details', icon: <Eye size={12} />, title: `View full details for ${l.name || l.company || 'this lead'}`, onClick: () => setViewLead(l) },
            { key: 'edit', label: 'Edit', icon: <Pencil size={12} />, title: `Edit details for ${l.name || l.company || 'this lead'}`, onClick: () => openEditLead(l) },
            { key: 'ai', label: 'AI Analyse', icon: <Sparkles size={12} />, title: `Analyse ${l.name || l.company || 'this lead'} with AI`, onClick: () => setAiLead(l) }
          ]}
        />
      )
    }
  );

  // How many of the filters behind "More filters" are set — shown on the button.
  const moreFilterCount = sourceFilter.length + metaFormFilter.length + metaCampaignFilter.length + (unattendedOnly ? 1 : 0);

  return (
    <AppShell fillPage={mode === 'list'} title="Lead Capture / Inquiry" subtitle="Scan a business card, bulk-import from CSV or photos, qualify the lead, and follow up — all in one flow.">
      {/* Mode switch on the left, page-level actions on the right. */}
      <div className={leadStyles.topBar}>
        <SegmentedToggle options={MODE_OPTIONS} value={mode} onChange={(v) => (v === 'list' ? showAllLeads() : setMode(v))} />
        {mode === 'list' && (
          <div className={leadStyles.topActions}>
            <CommonButton variant="secondary" leadingIcon={<Download size={15} />} href="/api/leads/export.csv" native>
              Export CSV
            </CommonButton>
            <CommonButton variant="secondary" leadingIcon={<Printer size={15} />} onClick={() => window.print()}>
              Print
            </CommonButton>
            <RefreshButton onRefresh={() => loadLeads()} loading={refreshing} label="Refresh leads" />
          </div>
        )}
      </div>

      {mode === 'overview' && !stats && leads.length === 0 && loading && <SkeletonStatCards count={8} minWidth={150} />}
      {mode === 'overview' && (stats || leads.length > 0) && (
        <div className={leadStyles.statsRow}>
          {stats && (
            <>
              <StatTile value={stats.total} label="Total Leads" onClick={showAllLeads} />
              <StatTile value={stats.today} label="Captured Today" tone="success" />
            </>
          )}
          {/* The funnel an expo actually needs: what's still to ring, and
                what the calls came to. A project count would be useless here
                — it used to be one project per business card. */}
          <StatTile
            value={callStats.toCall}
            label="To Call"
            tone="warning"
            icon={<PhoneCall size={18} />}
            onClick={() => toggleCallFilter('to-call')}
            active={callFilter.includes('to-call')}
            ariaPressed={callFilter.includes('to-call')}
          />
          <StatTile
            value={callStats.suitable}
            label="Suitable"
            tone="success"
            icon={<CheckCircle2 size={18} />}
            onClick={() => toggleCallFilter('suitable')}
            active={callFilter.includes('suitable')}
            ariaPressed={callFilter.includes('suitable')}
          />
          <StatTile
            value={callStats.notSuitable}
            label="Not Suitable"
            icon={<Ban size={18} />}
            onClick={() => toggleCallFilter('not_suitable')}
            active={callFilter.includes('not_suitable')}
            ariaPressed={callFilter.includes('not_suitable')}
          />
          <StatTile
            value={callStats.completed}
            label="Not Interested"
            tone="success"
            icon={<CheckCircle2 size={18} />}
            onClick={() => toggleCallFilter('completed')}
            active={callFilter.includes('completed')}
            ariaPressed={callFilter.includes('completed')}
          />
          <StatTile
            value={callStats.callbackDue}
            label="Call-back Due"
            tone="danger"
            icon={<CalendarClock size={18} />}
            onClick={() => toggleCallFilter('callback-due')}
            active={callFilter.includes('callback-due')}
            ariaPressed={callFilter.includes('callback-due')}
          />
          {stats && (
            <>
              <StatTile
                value={stats.hot}
                label="Hot Leads"
                tone="danger"
                icon={<Flame size={20} />}
                iconPosition="after"
                onClick={() => { setMode('list'); setPriorityFilter((v) => toggleTileValue(v, 'hot')); }}
                active={priorityFilter.includes('hot')}
                ariaPressed={priorityFilter.includes('hot')}
              />
              {/* A sales manager's actual queue: what has come in and still
                    needs routing to a rep. One tap filters the list to it. */}
              <StatTile
                value={stats.metaTotal}
                label="Meta Leads"
                tone="accent"
                icon={<Share2 size={18} />}
                onClick={() => { setMode('list'); changeSourceFilter(toggleTileValue(sourceFilter, 'meta_lead_ads')); }}
                active={sourceFilter.includes('meta_lead_ads')}
              />
              {/* Toggles, like every other tile here — it only ever switched
                    the filter on, so a second tap on the tile you'd just used
                    did nothing and left no way back out of it. */}
              <StatTile
                value={stats.unattended}
                label="Unattended"
                tone="danger"
                icon={<AlertTriangle size={20} />}
                onClick={() => { setMode('list'); setUnattendedOnly((v) => !v); }}
                active={unattendedOnly}
                ariaPressed={unattendedOnly}
              />
              {canAssign && (
                <StatTile
                  value={stats.unassigned}
                  label="To Assign"
                  tone="warning"
                  icon={<UserPlus size={20} />}
                  onClick={() => { setMode('list'); setAssigneeFilter([FILTER_UNASSIGNED]); }}
                  active={assigneeFilter.includes(FILTER_UNASSIGNED)}
                  ariaPressed={assigneeFilter.includes(FILTER_UNASSIGNED)}
                />
              )}
              {/* Reps get the mirror image — what has been routed to them. */}
              {stats.assignedToMe > 0 && (
                <StatTile
                  value={stats.assignedToMe}
                  label="Assigned To Me"
                  tone="info"
                  icon={<UserCheck size={20} />}
                  onClick={() => { setMode('list'); setAssigneeFilter([FILTER_MINE]); }}
                  active={assigneeFilter.includes(FILTER_MINE)}
                  ariaPressed={assigneeFilter.includes(FILTER_MINE)}
                />
              )}
            </>
          )}
        </div>
      )}

      {mode === 'overview' && stats && (
        <section className={leadStyles.ovPanel}>
          <div className={leadStyles.ovHead}>
            <h3 className={leadStyles.ovTitle}>Leads by source</h3>
            <CommonButton variant="link" size="sm" onClick={showAllLeads}>Open all leads</CommonButton>
          </div>
          <div className={leadStyles.ovBars}>
            {[...LEAD_ORIGIN_OPTIONS.map((o) => ({ value: o.value, label: o.label })), { value: FILTER_UNSET, label: LEAD_ORIGIN_UNSET_LABEL }]
              .map((o) => ({ ...o, n: originCounts.get(o.value) || 0 }))
              .filter((o) => o.n > 0)
              .sort((x, y) => y.n - x.n)
              .map((o, _i, all) => (
                <button
                  key={o.value}
                  type="button"
                  className={leadStyles.ovBarRow}
                  onClick={() => { showAllLeads(); setOriginFilter(o.value); }}
                  title={`Show ${o.label} leads`}
                >
                  <span className={leadStyles.ovBarLabel}>{o.label}</span>
                  <span className={leadStyles.ovBarTrack} aria-hidden="true">
                    <span className={leadStyles.ovBarFill} style={{ width: `${(o.n / Math.max(1, all[0].n)) * 100}%` }} />
                  </span>
                  <span className={leadStyles.ovBarCount}>{o.n}</span>
                </button>
              ))}
          </div>
        </section>
      )}

      {mode === 'overview' && stats?.byPerson && stats.byPerson.length > 0 && (
        <section className={leadStyles.ovPanel}>
          <div className={leadStyles.ovHead}>
            <h3 className={leadStyles.ovTitle}>Salesperson performance</h3>
            <span className={leadStyles.ovHint}>Captured = leads they created · other columns = leads they own (assigned, or captured and not yet assigned)</span>
          </div>
          <div className={leadStyles.ovPeopleWrap}>
            <table className={leadStyles.ovPeople}>
              <thead>
                <tr>
                  <th>Salesperson</th>
                  <th>Captured</th>
                  <th>Owned</th>
                  <th>Not called</th>
                  <th>Called</th>
                  <th>Suitable</th>
                  <th>Not suitable</th>
                  <th>Call-back due</th>
                  <th>Converted</th>
                  <th>Hot</th>
                  <th>Call rate</th>
                </tr>
              </thead>
              <tbody>
                {stats.byPerson.map((p) => {
                  const rate = p.owned ? Math.round((p.called / p.owned) * 100) : 0;
                  const clickable = !!p.userId && p.owned > 0;
                  return (
                    <tr
                      key={p.username}
                      className={clickable ? leadStyles.ovPeopleClickable : undefined}
                      onClick={clickable ? () => { setMode('list'); setAssigneeFilter([p.userId]); } : undefined}
                      title={clickable ? `Show leads assigned to ${p.name}` : undefined}
                    >
                      <td className={leadStyles.ovPeopleName}>
                        <span className={leadStyles.ovAvatar} aria-hidden="true">{p.name.charAt(0).toUpperCase()}</span>
                        {p.name}
                      </td>
                      <td>{p.captured}</td>
                      <td><strong>{p.owned}</strong></td>
                      <td className={p.toCall ? leadStyles.ovWarn : undefined}>{p.toCall}</td>
                      <td>{p.called}</td>
                      <td className={p.suitable ? leadStyles.ovGood : undefined}>{p.suitable}</td>
                      <td>{p.notSuitable}</td>
                      <td className={p.callbackDue ? leadStyles.ovBad : undefined}>{p.callbackDue}</td>
                      <td className={p.converted ? leadStyles.ovGood : undefined}>{p.converted}</td>
                      <td>{p.hot}</td>
                      <td>
                        <span className={leadStyles.ovRate}>
                          <span className={leadStyles.ovBarTrack} aria-hidden="true"><span className={leadStyles.ovBarFill} style={{ width: `${rate}%` }} /></span>
                          {rate}%
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {mode === 'capture' && (
        <LeadCaptureWizard creating={creating} onSubmit={handleSubmitLead} onViewAllLeads={showAllLeads} />
      )}

      {mode === 'bulk' && (
        <LeadBulkImportWizard
          onImportComplete={() => {
            loadStats();
          }}
          onCancel={showAllLeads}
        />
      )}

      {mode === 'list' && (
        <>
          <FilterBar>
            <SearchInput value={q} onChange={(v) => setQ(v)} placeholder="Search name, company, city, email, mobile..." />
            {/* Source (expo / event) — was a row of chips; a dropdown with the
                  same counts keeps the table's height. */}
            <Dropdown
              value={originFilter}
              onChange={(v) => setOriginFilter(v || '')}
              placeholder={`All sources (${stats?.total ?? 0})`}
              label="Source"
              ariaLabel="Filter by source"
              options={[
                ...LEAD_ORIGIN_OPTIONS.map((o) => ({ value: o.value, label: `${o.label} (${originCounts.get(o.value) || 0})` })),
                ...((originCounts.get(FILTER_UNSET) || 0) > 0
                  ? [{ value: FILTER_UNSET, label: `${LEAD_ORIGIN_UNSET_LABEL} (${originCounts.get(FILTER_UNSET)})` }]
                  : [])
              ]}
            />
            <Dropdown
              multiselect
              value={priorityFilter}
              onChange={(v) => setPriorityFilter(v as LeadPriority[])}
              placeholder="All priorities"
              label="Priority"
              options={[
                { value: 'hot', label: 'Hot' },
                { value: 'warm', label: 'Warm' },
                { value: 'cool', label: 'Cold' },
              ]}
            />
            <Dropdown
              multiselect
              value={aiBandFilter}
              onChange={(v) => setAiBandFilter(v as string[])}
              placeholder="All AI scores"
              label="AI Score"
              options={[
                { value: 'hot', label: 'AI: Hot' },
                { value: 'warm', label: 'AI: Warm' },
                { value: 'cold', label: 'AI: Cold' },
                { value: 'unqualified', label: 'AI: Unqualified' },
                { value: 'none', label: 'Not analysed yet' },
              ]}
            />
            <Dropdown
              multiselect
              value={interestFilter}
              onChange={(v) => setInterestFilter(v as DomainKey[])}
              placeholder="All interests"
              label="Interest"
              options={LEAD_DOMAIN_TILES.map((t) => ({ value: t.key, label: t.label }))}
            />
            <Dropdown
              multiselect
              value={assigneeFilter}
              onChange={(v) => setAssigneeFilter(v)}
              placeholder="All assignees"
              label="Assignee"
              ariaLabel="Filter by assignee"
              options={[
                { value: FILTER_UNASSIGNED, label: 'Unassigned' },
                { value: FILTER_MINE, label: 'Assigned to me' },
                ...(assignees || []).map((a) => ({ value: a.id, label: a.name })),
              ]}
            />
            <Dropdown
              value={sortBy}
              onChange={(v) => setSortBy(v as 'newest' | 'oldest' | 'name' | 'ai_score')}
              clearable={false}
              label="Sort"
              ariaLabel="Sort leads"
              options={[
                { value: 'newest', label: 'Newest first' },
                { value: 'oldest', label: 'Oldest first' },
                { value: 'name', label: 'Name (A-Z)' },
                { value: 'ai_score', label: 'AI score (best first)' },
              ]}
            />
            <CommonButton
              variant="secondary"
              leadingIcon={<SlidersHorizontal size={15} />}
              selected={showMoreFilters || moreFilterCount > 0}
              onClick={() => setShowMoreFilters((v) => !v)}
              aria-expanded={showMoreFilters}
            >
              More filters{moreFilterCount ? ` (${moreFilterCount})` : ''}
            </CommonButton>
          </FilterBar>

          {showMoreFilters && (
            <div className={leadStyles.moreFilters}>
              <Dropdown
                multiselect
                value={sourceFilter}
                onChange={(v) => changeSourceFilter(v as LeadSource[])}
                placeholder="All capture methods"
                label="Captured via"
                options={[
                  { value: 'meta_lead_ads', label: 'Meta Lead Ads' },
                  { value: 'manual', label: 'Manual' },
                  { value: 'business_card', label: 'Business Card' },
                  { value: 'csv_import', label: 'CSV Import' },
                ]}
              />
              <Dropdown
                multiselect
                value={callFilter}
                onChange={(v) => setCallFilter(v as CallFilter[])}
                placeholder="All call outcomes"
                label="Call"
                ariaLabel="Filter by call outcome"
                options={[
                  { value: 'to-call', label: 'To call' },
                  { value: 'suitable', label: 'Suitable' },
                  { value: 'not_suitable', label: 'Not suitable' },
                  { value: 'callback-due', label: 'Call back due' },
                ]}
              />
              {/* Form and Campaign are the attribution that is actually
                    populated on a Meta lead, and they are the two columns the
                    table swaps in for this slice — so they are filterable from
                    here, and only here, where they mean something. */}
              {metaOnly && (
                <>
                  <Dropdown
                    multiselect
                    className={leadStyles.metaFilterSelect}
                    value={metaFormFilter}
                    onChange={(v) => setMetaFormFilter(v)}
                    placeholder="All forms"
                    label="Form"
                    ariaLabel="Filter by Meta form"
                    options={metaFormOptions.map((f) => ({ value: f, label: f }))}
                  />
                  <Dropdown
                    multiselect
                    className={leadStyles.metaFilterSelect}
                    value={metaCampaignFilter}
                    onChange={(v) => setMetaCampaignFilter(v)}
                    placeholder="All campaigns"
                    label="Campaign"
                    ariaLabel="Filter by Meta campaign"
                    options={metaCampaignOptions.map((c) => ({ value: c, label: c }))}
                  />
                </>
              )}
              {/* A filter, so it looks like one: a toggle chip, not a button. */}
              <CommonChip selected={unattendedOnly} onSelectedChange={setUnattendedOnly}>
                Unattended only
              </CommonChip>
            </div>
          )}

          {canAssign && selectedVisibleIds.length > 0 && (
            <div className={leadStyles.bulkBar}>
              <span className={leadStyles.bulkCount}>
                {selectedVisibleIds.length} lead{selectedVisibleIds.length === 1 ? '' : 's'} selected
              </span>
              <Select
                auto
                className={leadStyles.bulkSelect}
                value={bulkAssigneeId}
                onChange={(e) => setBulkAssigneeId(e.target.value)}
                aria-label="Assign selected leads to"
              >
                <option value="">— Unassign —</option>
                {(assignees || []).map((a) => (
                  <option key={a.id} value={a.id}>{a.name}{a.designation ? ` · ${a.designation}` : ''}</option>
                ))}
              </Select>
              <ToolbarButton primary onClick={handleBulkAssign} disabled={bulkBusy}>
                {bulkBusy ? 'Assigning…' : bulkAssigneeId ? 'Assign' : 'Unassign'}
              </ToolbarButton>
              <CommonButton variant="link" size="sm" onClick={() => setSelectedIds(new Set())}>
                Clear selection
              </CommonButton>
            </div>
          )}

          {loading ? (
            <SkeletonTable rows={8} columns={columns.length} />
          ) : loadFailed ? (
            <ErrorState message="Could not load leads — check your connection and try again." onRetry={() => loadLeads()} />
          ) : (
            // The list tab is a fill-the-screen page (AppShell fillPage): the
            // table takes the remaining height and its rows scroll inside it,
            // with the pager directly underneath.
            <Table
              columns={columns}
              rows={pageRows}
              rowKey={(l) => l.id}
              rowClassName={(l) => (selectedIds.has(l.id) ? leadStyles.rowSelected : undefined)}
              empty={
                <EmptyState
                  icon={Contact}
                  title={stats?.total === 0 ? 'No leads captured yet' : 'No leads match your filters'}
                  message={stats?.total === 0 ? 'Scan a business card to capture your first lead.' : 'Try clearing a filter or search term.'}
                  action={stats?.total === 0 ? <CommonButton variant="primary" size="md" onClick={() => setMode('capture')}>Capture a Lead</CommonButton> : undefined}
                />
              }
            />
          )}

          <TablePager
            page={currentPage}
            pageSize={pageSize}
            total={total}
            noun="leads"
            sizes={PAGE_SIZE_CHOICES}
            allowAll={false}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        </>
      )}

      {convertPicker && (
        <Modal
          title="Convert to Project"
          ariaLabel="Convert lead to project"
          onClose={cancelConvert}
          dismissible={!converting}
          footer={
            <>
              <ModalCancelButton disabled={converting} onClick={cancelConvert}>Cancel</ModalCancelButton>
              <ModalOkButton disabled={converting || !convertLeadPick || !convertType || !convertDepartments.length || !convertName.trim() || !convertBrief.trim() || !(Number(convertPrice) > 0)} onClick={submitConvert}>{converting ? 'Creating…' : 'Create Project'}</ModalOkButton>
            </>
          }
        >
          <Field label="Project Name *">
            <Input value={convertName} maxLength={255} disabled={converting} placeholder="e.g. MeetIQ - Adani" onChange={(e) => setConvertName(e.target.value)} />
          </Field>
          <Field label="Project Brief *">
            <Textarea rows={3} value={convertBrief} maxLength={4000} disabled={converting} placeholder="A line or two on what the client needs" onChange={(e) => setConvertBrief(e.target.value)} />
          </Field>
          <Field label="Approx. Project Price (₹) *">
            <Input required type="number" min={1} step="any" inputMode="decimal" value={convertPrice} disabled={converting} placeholder="e.g. 500000" onChange={(e) => setConvertPrice(e.target.value)} />
          </Field>
          <Field label="Opportunity Type *">
            <OpportunityTypeField
              required
              disabled={converting || !projectLeads}
              value={convertType}
              onChange={(type) => {
                setConvertLeadPick((current) => nextLeadOnTypeChange(current, convertLeadTouched, type, projectLeads ?? []));
                setConvertType(type);
              }}
            />
          </Field>
          <Field label="Project Lead / Mentor *">
            <ProjectLeadField required value={convertLeadPick} onChange={(v) => { setConvertLeadTouched(true); setConvertLeadPick(v); }} disabled={converting} />
          </Field>
          <Field label="Department *">
            <ProjectDepartmentField
              departments={convertDepartments}
              amounts={{}}
              onChange={(departments) => setConvertDepartments(departments)}
              disabled={converting}
            />
          </Field>
        </Modal>
      )}

      {viewLead && (
        <Modal
          title={viewLead.name || viewLead.company || 'Lead Details'}
          ariaLabel="Lead Details"
          size="wide"
          onClose={closeViewLead}
          footer={
            <>
              {/* Styled the same as the "To Project" button right below it
                    (ToolbarLink shares ToolbarButton's .button class) — this
                    used to be .mutedLink, a tiny unstyled grey table-cell
                    link, which looked broken sitting next to the real
                    Close/Delete pill buttons in a modal footer. */}
              {viewLead.project_id ? (
                <ToolbarLink href={`/projects/${viewLead.project_id}`}>View Project</ToolbarLink>
              ) : viewLead.call_outcome === 'suitable' ? (
                <ToolbarButton onClick={() => handleConvertToProject(viewLead.id)}>To Project</ToolbarButton>
              ) : null}
              <CommonButton variant="secondary" leadingIcon={<Sparkles size={15} />} onClick={() => { setAiLead(viewLead); closeViewLead(); }}>AI Analyse</CommonButton>
              {isPrivileged && <DeleteButton onClick={() => { closeViewLead(); handleDelete(viewLead); }}>Delete</DeleteButton>}
              <ModalOkButton onClick={closeViewLead}>Close</ModalOkButton>
            </>
          }
        >
          <div className={leadStyles.metaGrid}>
            <span className={leadStyles.metaLabel}>Company</span><span>{viewLead.company || '—'}</span>
            <span className={leadStyles.metaLabel}>Designation</span><span>{viewLead.designation || '—'}</span>
            <span className={leadStyles.metaLabel}>Mobile</span><span>{viewLead.mobile || '—'}</span>
            <span className={leadStyles.metaLabel}>Alt. Mobile</span><span>{viewLead.alt_mobile || '—'}</span>
            <span className={leadStyles.metaLabel}>Email</span><span>{viewLead.email || '—'}</span>
            <span className={leadStyles.metaLabel}>City</span><span>{viewLead.city || '—'}</span>
            <span className={leadStyles.metaLabel}>Company Address</span><span>{viewLead.company_address || '—'}</span>
            <span className={leadStyles.metaLabel}>Reference</span><span>{viewLead.reference || '—'}</span>
            {/* Website "Request a demo" answers. Rendered only when present:
                they are blank for every other source, and three permanent
                em-dashes on a card that already has sixteen rows is noise. */}
            {viewLead.web_industry && (
              <>
                <span className={leadStyles.metaLabel}>Industry</span><span>{viewLead.web_industry}</span>
              </>
            )}
            {viewLead.web_team_size && (
              <>
                <span className={leadStyles.metaLabel}>Team size</span><span>{viewLead.web_team_size}</span>
              </>
            )}
            {viewLead.web_interests?.length > 0 && (
              <>
                <span className={leadStyles.metaLabel}>Wants modules</span>
                <span>{viewLead.web_interests.join(', ')}</span>
              </>
            )}
            <span className={leadStyles.metaLabel}>Interests</span>
            <span>{viewLead.interests.length ? viewLead.interests.join(', ') : '—'}</span>
            <span className={leadStyles.metaLabel}>Sub-interests</span>
            <span>{viewLead.sub_interests.length ? viewLead.sub_interests.join(', ') : '—'}</span>
            <span className={leadStyles.metaLabel}>Priority</span><span>{viewLead.priority ? viewLead.priority.toUpperCase() : '—'}</span>
            <span className={leadStyles.metaLabel}>Budget</span><span>{viewLead.budget || '—'}</span>
            <span className={leadStyles.metaLabel}>Lead Source</span>
            <span>{viewLead.lead_source ? leadOriginLabel(viewLead.lead_source) : LEAD_ORIGIN_UNSET_LABEL}</span>
            <span className={leadStyles.metaLabel}>Captured via</span><span><SourceBadge lead={viewLead} /></span>
            <span className={leadStyles.metaLabel}>Captured By</span><span>{viewLead.created_by || '—'}</span>
            <span className={leadStyles.metaLabel}>Captured On</span><span>{formatDateTime(viewLead.created_at)}</span>
            <span className={leadStyles.metaLabel}>Assigned To</span>
            <span>{viewLead.assigned_to_name || viewLead.assigned_to || '—'}{viewLead.assigned_by ? ` (by ${viewLead.assigned_by})` : ''}</span>
            <span className={leadStyles.metaLabel}>Call Outcome</span>
            <span>{viewLead.call_outcome ? CALL_OUTCOME_META[viewLead.call_outcome].label : '—'}</span>
            <span className={leadStyles.metaLabel}>Call Remark</span><span>{viewLead.call_remark || '—'}</span>
            <span className={leadStyles.metaLabel}>Callback Due</span><span>{viewLead.callback_at || '—'}</span>
            <span className={leadStyles.metaLabel}>Notes</span><span style={{ whiteSpace: 'pre-line' }}>{viewLead.notes || '—'}</span>
            {viewLead.source === 'meta_lead_ads' && (
              <>
                <span className={leadStyles.metaLabel}>Meta Platform</span><span>{metaPlatformLabel(viewLead.meta_platform)}</span>
                <span className={leadStyles.metaLabel}>Meta Campaign</span><span>{viewLead.meta_campaign_name || '—'}</span>
                <span className={leadStyles.metaLabel}>Meta Form</span><span>{viewLead.meta_form_name || '—'}</span>
              </>
            )}
          </div>
        </Modal>
      )}

      {aiLead && (
        <Modal
          title={`AI Analyse — ${aiLead.name || aiLead.company || 'Lead'}`}
          ariaLabel="AI Analyse"
          size="wide"
          onClose={() => setAiLead(null)}
          footer={<ModalOkButton onClick={() => setAiLead(null)}>Close</ModalOkButton>}
        >
          <LeadAiPanel key={aiLead.id} leadId={aiLead.id} mobile={aiLead.mobile} showHeading={false} />
        </Modal>
      )}

      {metaInfoLead && (
        <Modal
          title="Meta Information"
          ariaLabel="Meta Information"
          size="wide"
          onClose={() => setMetaInfoLead(null)}
          footer={<ModalOkButton onClick={() => setMetaInfoLead(null)}>Close</ModalOkButton>}
        >
          <div className={leadStyles.metaGrid}>
            <span className={leadStyles.metaLabel}>Platform</span><span>{metaPlatformLabel(metaInfoLead.meta_platform)}</span>
            <span className={leadStyles.metaLabel}>Campaign</span><span>{metaInfoLead.meta_campaign_name || '—'}</span>
            <span className={leadStyles.metaLabel}>Ad Set</span><span>{metaInfoLead.meta_adset_name || '—'}</span>
            <span className={leadStyles.metaLabel}>Ad</span><span>{metaInfoLead.meta_ad_name || '—'}</span>
            <span className={leadStyles.metaLabel}>Form</span><span>{metaInfoLead.meta_form_name || '—'}</span>
            <span className={leadStyles.metaLabel}>Meta Lead ID</span><span className={leadStyles.metaMono}>{metaInfoLead.meta_lead_id || '—'}</span>
            <span className={leadStyles.metaLabel}>Received</span><span>{formatDateTime(metaInfoLead.meta_created_at)}</span>
          </div>
        </Modal>
      )}

      {callLead && (
        <Modal
          title={`Log Call — ${callLead.name || callLead.company || 'Lead'}`}
          ariaLabel="Log a qualification call"
          dismissible={!savingCall}
          onClose={() => setCallLead(null)}
          // A real form, not a confirm: picking "Suitable" adds the project
          // lead, opportunity type and department fields, and at the default
          // 420px the four outcome options wrapped onto two rows on top of
          // that. The wide card gives it one row of options and far less
          // height, which is what made Save Call unreachable on a small
          // laptop in the first place.
          size="wide"
          footer={
            <>
              <ModalCancelButton disabled={savingCall} onClick={() => setCallLead(null)}>Cancel</ModalCancelButton>
              <ModalOkButton disabled={savingCall} onClick={handleLogCall}>{savingCall ? 'Saving…' : 'Save Call'}</ModalOkButton>
            </>
          }
        >
          <p className={leadStyles.callIntro}>
            Only “Suitable” creates a Sales project. The other two keep this contact in Leads and out of the pipeline.
          </p>
          <div className={leadStyles.callOptions} role="radiogroup" aria-label="What came of the call">
            {CALL_OUTCOMES.map((value) => {
              const meta = CALL_OUTCOME_META[value];
              const active = callForm.outcome === value;
              return (
                <label key={value} className={`${leadStyles.callOption} ${active ? leadStyles.callOptionActive : ''}`}>
                  <input
                    type="radio"
                    name="lead-call-outcome"
                    className={leadStyles.hiddenRadio}
                    value={value}
                    checked={active}
                    disabled={savingCall}
                    onChange={() => setCallForm((f) => ({ ...f, outcome: value }))}
                  />
                  <span className={leadStyles.callOptionLabel}>{meta.label}</span>
                  <span className={leadStyles.callOptionHint}>{meta.hint}</span>
                </label>
              );
            })}
          </div>
          <Field label={callForm.outcome === 'not_suitable' ? 'Why not suitable? (required)' : 'Remark'} htmlFor="lead-call-remark">
            <Textarea
              id="lead-call-remark"
              rows={3}
              value={callForm.remark}
              disabled={savingCall}
              placeholder={callForm.outcome === 'not_suitable' ? 'Why this contact is not worth a project — this is the only record of it.' : 'What was said on the call (optional).'}
              onChange={(e) => setCallForm((f) => ({ ...f, remark: e.target.value }))}
            />
          </Field>
          {callForm.outcome !== 'not_suitable' && callForm.outcome !== 'completed' && (
          <Field label={callForm.outcome === 'callback' ? 'Call back on (required)' : 'Next follow-up date (required)'} htmlFor="lead-callback-at">
            <Input
              id="lead-callback-at"
              type="date"
              min={todayDateInputValue()}
              value={callForm.callbackAt}
              disabled={savingCall}
              onChange={(e) => setCallForm((f) => ({ ...f, callbackAt: e.target.value }))}
            />
          </Field>
          )}
          {callForm.outcome === 'suitable' && !callLead.project_id && (
            <>
              <Field label="Project Name *">
                <Input value={callForm.projectName} maxLength={255} disabled={savingCall} placeholder="e.g. MeetIQ - Adani" onChange={(e) => setCallForm((f) => ({ ...f, projectName: e.target.value }))} />
              </Field>
              <Field label="Project Brief *">
                <Textarea rows={3} value={callForm.projectBrief} maxLength={4000} disabled={savingCall} placeholder="A line or two on what the client needs" onChange={(e) => setCallForm((f) => ({ ...f, projectBrief: e.target.value }))} />
              </Field>
              <Field label="Approx. Project Price (₹) *">
                <Input required type="number" min={1} step="any" inputMode="decimal" value={callForm.approxPrice} disabled={savingCall} placeholder="e.g. 500000" onChange={(e) => setCallForm((f) => ({ ...f, approxPrice: e.target.value }))} />
              </Field>
              <Field label="Opportunity Type *">
                <OpportunityTypeField
                  required
                  disabled={savingCall || !projectLeads}
                  value={callForm.opportunityType}
                  onChange={(type) => setCallForm((f) => ({ ...f, opportunityType: type, projectLeadId: nextLeadOnTypeChange(f.projectLeadId, callLeadTouched, type, projectLeads ?? []) }))}
                />
              </Field>
              <Field label="Project Lead / Mentor *">
                <ProjectLeadField
                  required
                  disabled={savingCall}
                  value={callForm.projectLeadId}
                  onChange={(v) => { setCallLeadTouched(true); setCallForm((f) => ({ ...f, projectLeadId: v })); }}
                />
              </Field>
              <Field label="Department *">
                <ProjectDepartmentField
                  disabled={savingCall}
                  departments={callForm.departments}
                  amounts={{}}
                  onChange={(departments) => setCallForm((f) => ({ ...f, departments }))}
                />
              </Field>
            </>
          )}
          {callError && <div className={leadStyles.callError} role="alert">{callError}</div>}
        </Modal>
      )}

      {editingLead && (
        <Modal
          title="Edit Lead"
          ariaLabel="Edit Lead"
          size="wide"
          dismissible={!savingEdit}
          onClose={() => setEditingLead(null)}
          footer={
            <>
              <ModalCancelButton disabled={savingEdit} onClick={() => setEditingLead(null)}>Cancel</ModalCancelButton>
              <ModalOkButton disabled={savingEdit} onClick={handleSaveEdit}>{savingEdit ? 'Saving…' : 'Save Changes'}</ModalOkButton>
            </>
          }
        >
          <FieldRow className={leadStyles.firstRow}>
            <Field label="Name">
              <Input value={editForm.name} onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))} />
            </Field>
            <Field label="Company">
              <Input value={editForm.company} onChange={(e) => setEditForm((f) => ({ ...f, company: e.target.value }))} />
            </Field>
            <Field label="Designation">
              <Input value={editForm.designation} onChange={(e) => setEditForm((f) => ({ ...f, designation: e.target.value }))} />
            </Field>
          </FieldRow>
          <FieldRow>
            <Field label="Mobile">
              <PhoneInput value={editForm.mobile} onChange={(v) => setEditForm((f) => ({ ...f, mobile: v }))} />
            </Field>
            <Field label="Alternate Mobile (optional)">
              <PhoneInput value={editForm.alt_mobile} onChange={(v) => setEditForm((f) => ({ ...f, alt_mobile: v }))} />
            </Field>
            <Field label="Email">
              <Input type="email" value={editForm.email} onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))} />
            </Field>
            <Field label="City">
              <Input value={editForm.city} onChange={(e) => setEditForm((f) => ({ ...f, city: e.target.value }))} />
            </Field>
          </FieldRow>
          <FieldRow>
            <Field label="Company Full Address (optional)">
              <Input value={editForm.company_address} onChange={(e) => setEditForm((f) => ({ ...f, company_address: e.target.value }))} placeholder="Building, street, city, state, PIN" />
            </Field>
            <Field label="Reference (optional)">
              <Select value={editForm.reference} onChange={(e) => setEditForm((f) => ({ ...f, reference: e.target.value as LeadReference }))}>
                <option value="">— None —</option>
                {withCurrent(referrers, editForm.reference).map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </Select>
            </Field>
          </FieldRow>
          <FieldRow>
            <Field label="Source">
              {/* Where the lead CAME FROM (InfoComm, Google Leads, ...) — the "Source"
                    column in the list. A lead captured before this existed can still be
                    "Not set" until someone picks one; a picked source can be changed but
                    not cleared (the server ignores a blank). */}
              <Select value={editForm.leadSource} onChange={(e) => setEditForm((f) => ({ ...f, leadSource: e.target.value as LeadOrigin }))}>
                {!editingLead.lead_source && <option value="">{LEAD_ORIGIN_UNSET_LABEL}</option>}
                {LEAD_ORIGIN_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </Select>
            </Field>
            <Field label="Captured via">
              <Select value={editForm.source} onChange={(e) => setEditForm((f) => ({ ...f, source: e.target.value as LeadSource }))}>
                {/* Meta Lead Ads is only offered on a lead that already came from
                      Meta — it's attribution set by the integration, and the server
                      refuses to stamp it onto any other lead. */}
                {(['manual', 'business_card', 'csv_import'] as LeadSource[]).concat(editingLead.source === 'meta_lead_ads' ? ['meta_lead_ads'] : []).map((s) => (
                  <option key={s} value={s}>{SOURCE_LABEL[s]}</option>
                ))}
              </Select>
            </Field>
            <Field label="Priority">
              <Select value={editForm.priority} onChange={(e) => setEditForm((f) => ({ ...f, priority: e.target.value as LeadPriority }))}>
                <option value="">Unrated</option>
                <option value="hot">{LEAD_PRIORITY_META.hot.label}</option>
                <option value="warm">{LEAD_PRIORITY_META.warm.label}</option>
                <option value="cool">{LEAD_PRIORITY_META.cool.label}</option>
              </Select>
            </Field>
          </FieldRow>
          <Field label="Area of interest">
            <div className={historyStyles.pillWrap}>
              {LEAD_DOMAIN_TILES.map((t) => (
                <CommonChip
                  key={t.key}
                  selected={editForm.interests.includes(t.key)}
                  leadingIcon={<t.icon size={13} />}
                  onClick={() => toggleEditInterest(t.key)}
                >
                  {t.label}
                </CommonChip>
              ))}
            </div>
          </Field>
          {editForm.interests.map((domain) => {
            const options = LEAD_SUB_INTERESTS[domain];
            const tile = LEAD_DOMAIN_TILES.find((t) => t.key === domain);
            if (!options || !tile) return null;
            return (
              <Field key={domain} label={`Which ${tile.label.toLowerCase()}?`}>
                <div className={historyStyles.pillWrap}>
                  {options.map((opt) => (
                    <CommonChip
                      key={opt}
                      selected={editForm.subInterests.includes(opt)}
                      onClick={() => toggleEditSubInterest(opt)}
                    >
                      {opt}
                    </CommonChip>
                  ))}
                </div>
              </Field>
            );
          })}
          <Field label="Follow-up action">
            <div className={historyStyles.pillWrap}>
              {LEAD_FOLLOW_UP_ACTIONS.map((a) => (
                <CommonChip
                  key={a.tag}
                  selected={editForm.followUpActions.includes(a.tag)}
                  leadingIcon={<a.icon size={13} />}
                  onClick={() => toggleEditFollowUp(a.tag)}
                >
                  {a.tag}
                </CommonChip>
              ))}
            </div>
          </Field>
          <Field label="Budget range">
            {/* Free text stays editable (imported/Meta leads carry their own wording);
                  the capture wizard's presets are one tap away. */}
            <div className={historyStyles.pillWrap}>
              {LEAD_BUDGET_OPTIONS.map((b) => (
                <CommonChip
                  key={b}
                  selected={editForm.budget === b}
                  onClick={() => setEditForm((f) => ({ ...f, budget: f.budget === b ? '' : b }))}
                >
                  {b}
                </CommonChip>
              ))}
            </div>
            <Input value={editForm.budget} placeholder="Or type a budget" onChange={(e) => setEditForm((f) => ({ ...f, budget: e.target.value }))} />
          </Field>
          <Field label="Notes">
            <Textarea rows={3} value={editForm.notes} onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))} />
          </Field>
        </Modal>
      )}
    </AppShell>
  );
}

export default function LeadsView(props: LeadsViewProps) {
  return (
    <Suspense fallback={<AppShell title="Lead Capture / Inquiry" subtitle="Scan a business card, bulk-import from CSV or photos, qualify the lead, and follow up — all in one flow.">{null}</AppShell>}>
      <LeadsViewContent {...props} />
    </Suspense>
  );
}
