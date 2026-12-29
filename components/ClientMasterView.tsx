'use client';

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Users, Plus, Download, ArrowDown, ArrowUp, Columns3 } from 'lucide-react';
import { ClientProject, LeadCallOutcome, ProjectPriority, ProjectStatus, UserRole } from '@/lib/types';
// Type-only import — erased at compile time, so the store's server-side
// Sequelize imports never reach this client bundle.
import type { ClientMasterRow } from '@/lib/clientMasterStore';
import type { ClientMasterStats, ClientMasterOptions } from '@/lib/clientMasterQuery';
import { STAGE_LABEL } from '@/lib/projectStages';
import { setListParam } from '@/lib/listParam';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import historyStyles from './quotationHistory.module.css';
import calcStyles from './calculator.module.css';
import styles from './clientMaster.module.css';
import { Skeleton, SkeletonTable, SkeletonText } from './ui/Skeleton';
import { fetchList, lastList } from '@/lib/listMemory';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import Input from './ui/Input';
import PhoneInput from './ui/PhoneInput';
import { Field, FieldRow } from './ui/Field';
import SubmitButton from './ui/SubmitButton';
import { useToast } from './ui/ToastProvider';
import Table, { TableColumn } from './ui/Table';
import StatTile from './ui/StatTile';
import StatusBadge, { StatusTone } from './ui/StatusBadge';
import PriorityBadge, { PriorityTone } from './ui/PriorityBadge';
import Popover from './ui/Popover';
import Drawer from './ui/Drawer';
import TablePager from './ui/TablePager';
import SegmentedToggle from './ui/SegmentedToggle';
import { usePersistentFilter } from '@/lib/persistentFilter';

interface ClientMasterViewProps {
  currentUser: { username: string; role: UserRole };
}

const EMPTY_ADD_FORM = { clientName: '', company: '', phone: '', email: '', address: '' };

const PAGE_SIZE = 20;
// Rows-per-page choices — the API clamps pageSize to 200 (lib/clientMasterQuery.ts).
const PAGE_SIZE_CHOICES = [10, 20, 50, 100] as const;

const STATUS_LABEL: Record<ProjectStatus, string> = { active: 'Active', on_hold: 'On Hold', won: 'Won', lost: 'Lost' };
const STATUS_TONE: Record<ProjectStatus, StatusTone> = { active: 'confirmed', on_hold: 'pending', won: 'won', lost: 'lost' };
const PRIORITY_LABEL: Record<ProjectPriority, string> = { low: 'Low', medium: 'Medium', high: 'High' };
const PRIORITY_TONE: Record<ProjectPriority, PriorityTone> = { low: 'cool', medium: 'info', high: 'warm' };

// Mirrors lib/clientMasterStore.ts's CALL_OUTCOME_LABEL — that module can't be
// imported for real here (it pulls in Sequelize), so the four labels are
// repeated rather than dragging the server layer into the client bundle.
const CALL_OUTCOME_LABEL: Record<LeadCallOutcome, string> = {
  '': 'Not called yet', suitable: 'Suitable', not_suitable: 'Not suitable', completed: 'Not interested', callback: 'Call back'
};
const CALL_OUTCOME_TONE: Record<Exclude<LeadCallOutcome, ''>, StatusTone> = {
  suitable: 'won', not_suitable: 'lost', completed: 'done', callback: 'pending'
};

type ActiveFilter = '' | 'has' | 'none';
type HandlerFilter = 'has' | 'none';
type TypeFilter = 'customer' | 'prospect';
type OutcomeFilter = 'not_called' | 'suitable' | 'not_suitable' | 'completed' | 'callback';
type SortKey = 'name' | 'company' | 'owner' | 'projects' | 'updated' | 'created';

const SORT_LABEL: Record<SortKey, string> = {
  name: 'Name', company: 'Company Name', owner: 'Client Owner', projects: 'Project Count', updated: 'Last Updated', created: 'Created Date'
};

const COLUMN_KEYS = ['srNo', 'type', 'name', 'company', 'mobile', 'email', 'newProject', 'projects', 'owner', 'remarks', 'defaultUser'] as const;
type ColumnKey = (typeof COLUMN_KEYS)[number];
const COLUMN_LABEL: Record<ColumnKey, string> = {
  srNo: 'Sr. No.', type: 'Type', name: 'Name', company: 'Company Name', mobile: 'Mobile Number', email: 'E-mail ID',
  newProject: 'New Project', projects: 'Projects', owner: 'Whose Client', remarks: 'Remarks', defaultUser: 'By Default User ID'
};
// The key is versioned because a saved set is a list of column keys, so a set
// saved against an older column list silently hides any column added since —
// for everyone who ever opened the Columns menu.
//   v2: the Type column was new.
//   v3: 'handlers' became 'newProject'.
const COLUMN_STORAGE_KEY = 'clientMaster.visibleColumns.v3';

function formatDate(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('en-IN');
  } catch {
    return iso;
  }
}

function isThisMonth(iso: string): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
}

function hasActiveProject(c: ClientMasterRow): boolean {
  return (c.statusCounts.active || 0) > 0;
}

// A prospect is a captured lead that hasn't earned a project yet (only a
// 'suitable' qualification call creates one) — it has no project to open, no
// active/inactive status, and shouldn't be counted as a customer.
function isProspect(c: ClientMasterRow): boolean {
  return c.type === 'prospect';
}

function typeLabel(c: ClientMasterRow): string {
  return isProspect(c) ? 'Prospect' : 'Customer';
}

// Safe tel:/mailto: link — never links malformed values, just shows the raw
// text so nothing silently disappears from the table.
function isLikelyPhone(v: string): boolean {
  return /^[+()\-\d\s]{6,}$/.test(v);
}
function isLikelyEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

export default function ClientMasterView({ currentUser }: ClientMasterViewProps) {
  const toast = useToast();
  const [clients, setClients] = useState<ClientMasterRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const wantedUrl = useRef('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [addForm, setAddForm] = useState(EMPTY_ADD_FORM);
  const [adding, setAdding] = useState(false);

  const [searchInput, setSearchInput] = usePersistentFilter('clients.list.search', '');
  const [search, setSearch] = useState(() => searchInput.trim().toLowerCase());
  // Multi-select: an empty list means "no filter", several values are OR-ed.
  const [companyFilter, setCompanyFilter] = usePersistentFilter<string[]>('clients.list.company', []);
  const [ownerFilter, setOwnerFilter] = usePersistentFilter<string[]>('clients.list.owner', []);
  const [handlerNameFilter, setHandlerNameFilter] = usePersistentFilter<string[]>('clients.list.handlerName', []);
  const [activeFilter, setActiveFilter] = usePersistentFilter<ActiveFilter>('clients.list.active', '');
  const [typeFilter, setTypeFilter] = usePersistentFilter<TypeFilter[]>('clients.list.type', []);
  const [outcomeFilter, setOutcomeFilter] = usePersistentFilter<OutcomeFilter[]>('clients.list.outcome', []);
  const [productHandlerFilter, setProductHandlerFilter] = usePersistentFilter<HandlerFilter[]>('clients.list.productHandler', []);
  const [dateFrom, setDateFrom] = usePersistentFilter('clients.list.dateFrom', '');
  const [dateTo, setDateTo] = usePersistentFilter('clients.list.dateTo', '');

  const [sortKey, setSortKey] = usePersistentFilter<SortKey>('clients.list.sortKey', 'updated');
  const [sortDesc, setSortDesc] = usePersistentFilter('clients.list.sortDesc', true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePersistentFilter<number>('clients.list.pageSize', PAGE_SIZE);
  // `clients` now holds ONLY the current page. The totals, the KPI tiles and
  // the filter dropdowns are answered by the server from the whole directory,
  // because every one of them has to describe all 1343 rows, not the 20 on
  // screen. Shipping the whole directory to do that in the browser cost
  // 1.27MB on every load.
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<ClientMasterStats | null>(null);
  const [options, setOptions] = useState<ClientMasterOptions | null>(null);
  // A ref, not state: it must not be a dependency of load() or asking for
  // the options would invalidate the very callback that fetched them.
  const haveOptions = useRef(false);
  // Overview (counts + ownership) / List (filters + table).
  const [view, setView] = usePersistentFilter<'overview' | 'list'>('clients.list.view', 'overview');
  const [drawerKey, setDrawerKey] = useState<string | null>(null);
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState<Set<ColumnKey>>(new Set(COLUMN_KEYS));

  // Debounced search (spec section 11) — plain setTimeout, no new dependency.
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim().toLowerCase()), 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(COLUMN_STORAGE_KEY);
      if (raw) {
        const saved: string[] = JSON.parse(raw);
        setVisibleColumns(new Set(saved.filter((k): k is ColumnKey => (COLUMN_KEYS as readonly string[]).includes(k))));
      }
    } catch {
      // ignore — falls back to the all-visible default
    }
  }, []);

  const columnsRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!showColumnMenu) return;
    function onDown(e: MouseEvent) {
      if (columnsRef.current && !columnsRef.current.contains(e.target as Node)) setShowColumnMenu(false);
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showColumnMenu]);

  function toggleColumn(key: ColumnKey) {
    setVisibleColumns((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        localStorage.setItem(COLUMN_STORAGE_KEY, JSON.stringify([...next]));
      } catch {
        // ignore — localStorage may be unavailable (private mode etc.)
      }
      return next;
    });
  }

  // Every filter, the search, the sort and the page go to the server, which
  // answers with one page plus the directory-wide totals and option lists.
  // The predicates live in lib/clientMasterQuery.ts and are a deliberate copy
  // of what this component used to do in the browser.
  const load = useCallback(async () => {
    setLoadFailed(false);
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    setListParam(params, 'company', companyFilter);
    setListParam(params, 'owner', ownerFilter);
    setListParam(params, 'handlerName', handlerNameFilter);
    setListParam(params, 'type', typeFilter);
    setListParam(params, 'outcome', outcomeFilter);
    if (activeFilter) params.set('active', activeFilter);
    setListParam(params, 'handler', productHandlerFilter);
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);
    params.set('sortKey', sortKey);
    params.set('sortDesc', sortDesc ? '1' : '0');
    params.set('page', String(page));
    params.set('pageSize', String(pageSize));
    // Ask for the dropdown lists only until we have them.
    if (haveOptions.current) params.set('options', '0');
    const url = `/api/clients?${params.toString()}`;
    wantedUrl.current = url;
    type Answer = { clients: ClientMasterRow[]; total: number; stats: ClientMasterStats; options?: ClientMasterOptions };
    const show = (data: Answer) => {
      setClients(data.clients);
      setTotal(data.total);
      setStats(data.stats);
      // Omitted on every request after the first — keep what we have.
      if (data.options) setOptions(data.options);
    };
    const last = lastList<Answer>(url);
    if (last) show(last);
    setLoading(!last);
    try {
      const data = await fetchList<Answer>(url);
      if (data.options) haveOptions.current = true;
      if (wantedUrl.current === url) show(data);
      else if (data.options) setOptions(data.options);
    } catch {
      if (wantedUrl.current === url) setLoadFailed(true);
    } finally {
      if (wantedUrl.current === url) setLoading(false);
    }
  }, [search, companyFilter, ownerFilter, handlerNameFilter, typeFilter, outcomeFilter, activeFilter, productHandlerFilter, dateFrom, dateTo, sortKey, sortDesc, page, pageSize]);

  // Client Master is a read-only directory derived from Project records and
  // from leads with no project (see lib/clientMasterStore.ts) — there's no
  // separate clients table to insert into, so "manual entry" writes to one of
  // those two sources. It creates a LEAD (the same POST /api/leads the Lead
  // Capture module uses, with its duplicate-merge and its visibility), never a
  // Project: under the call-qualification flow a project is only created once
  // someone rings the contact and marks them suitable (lib/leadCall.ts).
  // It also used to be broken — it posted this form straight to
  // /api/projects, which has required `source` and `approxPrice` for a while
  // now, so every attempt 400'd.
  async function handleAddClient(e: FormEvent) {
    e.preventDefault();
    if (!addForm.clientName.trim() && !addForm.company.trim()) {
      toast.error('Client name or company is required.');
      return;
    }
    setAdding(true);
    try {
      const response = await fetch('/api/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientName: addForm.clientName,
          company: addForm.company,
          phone: addForm.phone,
          email: addForm.email,
          address: addForm.address
        })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || String(response.status));
      }
      setAddForm(EMPTY_ADD_FORM);
      setShowAddForm(false);
      await load();
      toast.success('Client added.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not add this client.');
    } finally {
      setAdding(false);
    }
  }

  useEffect(() => {
    load();
  }, [load]);

  // Reset to page 1 whenever the effective result set changes underneath the
  // current page.
  useEffect(() => {
    setPage(1);
  }, [search, companyFilter, ownerFilter, handlerNameFilter, activeFilter, typeFilter, outcomeFilter, productHandlerFilter, dateFrom, dateTo]);

  const distinctCompanies = useMemo(() => options?.companies ?? [], [options]);
  // [username, name] pairs, the shape the dropdown already renders.
  const distinctOwners = useMemo<[string, string][]>(
    () => (options?.owners ?? []).map((o) => [o.username, o.name]),
    [options]
  );
  const distinctHandlers = useMemo(() => options?.handlers ?? [], [options]);

  // Counted across the WHOLE directory by the server — counting the current
  // page would turn "Prashant: 198" into "Prashant: 3".
  const ownerCounts = useMemo(
    () => [...(options?.owners ?? [])].sort((a, b) => b.count - a.count),
    [options]
  );

  // The two project-shaped tiles count CUSTOMERS only. With 600 expo cards in
  // the directory, "No Active Projects" counting prospects too would read as
  // 600 neglected customers when in truth they are contacts nobody has
  // qualified yet — the prospects get their own tile instead. "Added This
  // Month" deliberately counts every row: a month's new prospects are real
  // directory growth.
  // From the server, over the whole directory. These tiles describe the
  // DIRECTORY, not the current page — counting `clients` now would report
  // "20 clients" however many there really are.
  const kpis = useMemo(
    () => ({
      total: stats?.totalClients ?? 0,
      withActive: stats?.withActiveProject ?? 0,
      // Customers without an active project. Prospects are excluded from
      // both project tiles, so this is customers minus those with one.
      withoutActive: Math.max(0, (stats?.customers ?? 0) - (stats?.withActiveProject ?? 0)),
      prospects: stats?.prospects ?? 0,
      addedThisMonth: stats?.addedThisMonth ?? 0
    }),
    [stats]
  );
  // First load only — a refetch keeps the previous figures on screen.
  const kpiPending = loading && !stats;
  const kpiSkeleton = <Skeleton width={64} height={24} />;

  // The filter/search/sort that used to live here now runs on the server
  // (lib/clientMasterQuery.ts). It was moved rather than duplicated: two
  // copies of this logic would drift, and a filter that quietly disagrees
  // about which rows match is a data-visibility bug, not a cosmetic one.

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  // Already the right page, already filtered and sorted, straight from the
  // server — no slicing left to do here.
  const pageRows = clients;
  const drawerClient = drawerKey ? clients.find((c) => c.key === drawerKey) : null;

  function clearAllFilters() {
    setCompanyFilter([]);
    setOwnerFilter([]);
    setHandlerNameFilter([]);
    setActiveFilter('');
    setTypeFilter([]);
    setOutcomeFilter([]);
    setProductHandlerFilter([]);
    setDateFrom('');
    setDateTo('');
    setSearchInput('');
  }

  function ownerCell(c: ClientMasterRow): string {
    if (!c.owners.length) return 'Unassigned';
    return c.owners.length === 1 ? c.owners[0].name : `${c.owners[0].name} +${c.owners.length - 1}`;
  }

  function defaultUserCell(c: ClientMasterRow): string {
    if (!c.owners.length) return '-';
    return c.owners.length === 1 ? c.owners[0].username : `${c.owners[0].username} +${c.owners.length - 1}`;
  }

  const allColumns: TableColumn<ClientMasterRow>[] = [
    { key: 'srNo', header: '#', headerClassName: styles.cSr, cellClassName: styles.cellMuted, render: (c) => (page - 1) * pageSize + pageRows.indexOf(c) + 1 },
    {
      key: 'type',
      header: 'Type',
      headerClassName: styles.cType,
      render: (c) => (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          <StatusBadge tone={isProspect(c) ? 'pending' : 'confirmed'} label={typeLabel(c)} />
          {c.callOutcome && <StatusBadge tone={CALL_OUTCOME_TONE[c.callOutcome]} label={CALL_OUTCOME_LABEL[c.callOutcome]} />}
        </div>
      )
    },
    {
      key: 'name',
      header: 'Name',
      headerClassName: styles.cName,
      render: (c) => {
        const primary = c.contacts[0];
        return (
          <div>
            <div className={styles.primaryName}>{primary?.clientName || '-'}</div>
            {c.contacts.length > 1 && (
              <Popover ariaLabel="Additional contacts" trigger={`+${c.contacts.length - 1} contacts`}>
                <div className={calcStyles.small} style={{ fontWeight: 700, marginBottom: 8 }}>Contacts</div>
                {c.contacts.map((ct, i) => (
                  <div key={i} style={{ padding: '6px 0', borderBottom: i < c.contacts.length - 1 ? '1px solid var(--mx-border)' : 'none' }}>
                    <div style={{ fontWeight: 600 }}>{ct.clientName || '-'}</div>
                    <div className={calcStyles.small}>{ct.phone}{ct.phone && ct.email ? ' · ' : ''}{ct.email}</div>
                    {(ct.altContactName || ct.altContactPhone) && (
                      <div className={calcStyles.small}>Alt: {ct.altContactName || '-'}{ct.altContactPhone ? ` · ${ct.altContactPhone}` : ''}</div>
                    )}
                  </div>
                ))}
              </Popover>
            )}
          </div>
        );
      }
    },
    { key: 'company', header: 'Company', headerClassName: styles.cCompany, cellClassName: `${historyStyles.clientName} ${styles.cellClip}`, render: (c) => c.displayName },
    {
      key: 'mobile',
      header: 'Mobile',
      headerClassName: styles.cMobile,
      cellClassName: styles.cellNowrap,
      render: (c) => {
        const phone = c.contacts[0]?.phone || '';
        if (!phone) return '-';
        return isLikelyPhone(phone) ? <a href={`tel:${phone}`} onClick={(e) => e.stopPropagation()}>{phone}</a> : phone;
      }
    },
    {
      key: 'email',
      header: 'E-mail',
      headerClassName: styles.cEmail,
      cellClassName: styles.cellClip,
      render: (c) => {
        const email = c.contacts[0]?.email || '';
        if (!email) return '-';
        return isLikelyEmail(email) ? <a href={`mailto:${email}`} onClick={(e) => e.stopPropagation()}>{email}</a> : email;
      }
    },
    {
      key: 'newProject',
      header: 'New Project',
      headerClassName: styles.cNew,
      cellClassName: styles.cellCenter,
      // Replaced the Product Handlers column. A directory of clients is the
      // natural place to start their next job, and the handler list was
      // read-only trivia in a column people were scanning for an action.
      //
      // Offered on EVERY row, prospects included: a prospect with no project
      // yet is exactly who you would be opening one for. The Projects page
      // fills in this client's details from their most recent project (or
      // just the company name, when there is no project to copy from) and
      // still creates a NEW project — see useExistingClient there.
      render: (c) => {
        // Hand the client over in full rather than by name alone. The name on
        // its own made the Projects page re-find this client in the project
        // directory, which fails for a prospect (there is no project to find)
        // and leaves the contact details to be retyped. `key` is this row's
        // own grouping key, so the lookup there is an exact match instead of
        // a re-derived guess at the same normalisation.
        const primary = c.contacts[0];
        const params = new URLSearchParams({ newForClient: c.displayName, newClientKey: c.key });
        if (primary?.clientName) params.set('ncClient', primary.clientName);
        if (primary?.phone) params.set('ncPhone', primary.phone);
        if (primary?.altContactPhone) params.set('ncAltPhone', primary.altContactPhone);
        if (primary?.email) params.set('ncEmail', primary.email);
        return (
          // Designed hover pop-up (CSS, data-tip) rather than the browser's title tooltip.
          <span className={styles.tipWrap} data-tip="New Project">
            <CommonButton
              variant="secondary"
              size="sm"
              leadingIcon={<Plus />}
              className={styles.newProjectBtn}
              href={`/projects?${params.toString()}`}
              onClick={(e) => e.stopPropagation()}
              aria-label={`New project for ${c.displayName}`}
            >
              New
            </CommonButton>
          </span>
        );
      }
    },
    {
      key: 'projects',
      header: 'Projects',
      headerClassName: styles.cProjects,
      // A prospect has nothing to open — "0 Projects" as a clickable popover
      // that reveals an empty panel is worse than saying so in plain text.
      render: (c) => (c.projectCount === 0 ? (
        <span className={calcStyles.small}>No project yet</span>
      ) : (
        <Popover ariaLabel="Projects" trigger={`${c.projectCount} Project${c.projectCount === 1 ? '' : 's'}`}>
          <div className={calcStyles.small} style={{ fontWeight: 700, marginBottom: 8 }}>Projects</div>
          {c.projects.map((p, i) => (
            <div key={p.id} style={{ padding: '6px 0', borderBottom: i < c.projects.length - 1 ? '1px solid var(--mx-border)' : 'none' }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 2 }}>
                <StatusBadge tone={STATUS_TONE[p.status]} label={STATUS_LABEL[p.status]} />
                <PriorityBadge tone={PRIORITY_TONE[p.priority]} label={PRIORITY_LABEL[p.priority]} />
              </div>
              <div className={calcStyles.small}>{STAGE_LABEL[p.stage] || p.stage} · Owner: {p.ownerName || '-'} · Created {formatDate(p.createdAt)}</div>
            </div>
          ))}
        </Popover>
      ))
    },
    { key: 'owner', header: 'Owner', headerClassName: styles.cOwner, cellClassName: styles.cellClip, render: (c) => ownerCell(c) },
    {
      key: 'remarks',
      header: 'Remarks',
      headerClassName: styles.cRemarks,
      cellClassName: styles.cellClip,
      render: (c) =>
        c.remarks.length === 0 ? (
          <span className={calcStyles.small}>-</span>
        ) : (
          <Popover ariaLabel="Remarks" trigger={c.remarks[0].length > 40 || c.remarks.length > 1 ? 'View more' : c.remarks[0]}>
            <div className={calcStyles.small} style={{ fontWeight: 700, marginBottom: 8 }}>Remarks</div>
            {c.remarks.map((r, i) => (
              <div key={i} style={{ padding: '6px 0', borderBottom: i < c.remarks.length - 1 ? '1px solid var(--mx-border)' : 'none' }}>{r}</div>
            ))}
          </Popover>
        )
    },
    { key: 'defaultUser', header: 'Default user', headerClassName: styles.cDefault, cellClassName: styles.cellClip, render: (c) => defaultUserCell(c) }
  ];
  const columns = allColumns.filter((c) => visibleColumns.has(c.key as ColumnKey));

  return (
    <AppShell fillPage={view === 'list'} title="Client Master" subtitle="Every client and prospect — contact details, ownership, and who's handling which product.">
      {/* Tabs on the left; on the List, its actions on the right. */}
      <div className={styles.topBar}>
        <SegmentedToggle<'overview' | 'list'>
          value={view}
          onChange={setView}
          options={[
            { value: 'overview', label: 'Overview' },
            { value: 'list', label: `List (${kpiPending ? '…' : kpis.total})` }
          ]}
        />
        {view === 'list' && (
          <div className={styles.topActions}>
            <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setShowAddForm(true)}>Add Client</CommonButton>
            <CommonButton variant="secondary" leadingIcon={<Download />} href="/api/clients/export.csv" native download>Export CSV</CommonButton>
            <span className={styles.columnsWrap} ref={columnsRef}>
              <CommonButton variant="secondary" leadingIcon={<Columns3 />} aria-expanded={showColumnMenu} onClick={() => setShowColumnMenu((v) => !v)}>Columns</CommonButton>
              {showColumnMenu && (
                <div className={styles.columnMenu} role="dialog" aria-label="Choose visible columns">
                  <div className={styles.columnMenuHead}>
                    <span className={styles.columnMenuTitle}>Columns</span>
                    <span className={styles.columnMenuCount}>{visibleColumns.size}/{COLUMN_KEYS.length} shown</span>
                  </div>
                  <div className={styles.columnMenuList}>
                    {COLUMN_KEYS.map((key) => (
                      <label key={key} className={`${styles.columnMenuItem} ${visibleColumns.has(key) ? styles.columnMenuItemOn : ''}`}>
                        <input type="checkbox" checked={visibleColumns.has(key)} onChange={() => toggleColumn(key)} />
                        <span>{COLUMN_LABEL[key]}</span>
                      </label>
                    ))}
                  </div>
                  <div className={styles.columnMenuFoot}>
                    <CommonButton
                      variant="link"
                      size="sm"
                      disabled={visibleColumns.size === COLUMN_KEYS.length}
                      onClick={() => COLUMN_KEYS.forEach((k) => { if (!visibleColumns.has(k)) toggleColumn(k); })}
                    >
                      Show all
                    </CommonButton>
                    <CommonButton variant="secondary" size="sm" onClick={() => setShowColumnMenu(false)}>Done</CommonButton>
                  </div>
                </div>
              )}
            </span>
          </div>
        )}
      </div>

      {view === 'overview' && (
        <div className={styles.overview}>
          <div className={styles.statRow}>
            <StatTile value={kpiPending ? kpiSkeleton : kpis.total} label="Total Clients" onClick={() => { clearAllFilters(); setView('list'); }} tone="brand" />
            <StatTile
              value={kpiPending ? kpiSkeleton : kpis.withActive}
              label="Clients With Active Projects"
              tone="success"
              active={activeFilter === 'has'}
              onClick={() => {
                setTypeFilter([]);
                setActiveFilter('has');
                setView('list');
              }}
            />
            <StatTile
              value={kpiPending ? kpiSkeleton : kpis.withoutActive}
              label="No Active Projects"
              tone="warning"
              active={activeFilter === 'none'}
              onClick={() => {
                setTypeFilter([]);
                setActiveFilter('none');
                setView('list');
              }}
            />
            <StatTile
              value={kpiPending ? kpiSkeleton : kpis.prospects}
              label="Prospects (No Project Yet)"
              tone="accent"
              active={typeFilter.length === 1 && typeFilter[0] === 'prospect'}
              onClick={() => {
                setActiveFilter('');
                setTypeFilter(['prospect']);
                setView('list');
              }}
            />
            <StatTile value={kpiPending ? kpiSkeleton : kpis.addedThisMonth} label="Added This Month" tone="info" />
          </div>


          {/* Client ownership — always open here (it was a Show/Hide panel).
              Each owner opens the List filtered to their clients. */}
          <section className={styles.ovPanel}>
            <div className={styles.ovHead}>
              <h3 className={styles.ovTitle}>Client ownership</h3>
              <CommonButton variant="link" size="sm" onClick={() => { clearAllFilters(); setView('list'); }}>Open all clients</CommonButton>
            </div>
            {ownerCounts.length === 0 && !options && loading ? (
              <SkeletonText lines={3} />
            ) : ownerCounts.length === 0 ? (
              <span className={calcStyles.small}>No client owners found.</span>
            ) : (
              <div className={styles.ovBars}>
                {ownerCounts.map((o) => (
                  <button
                    key={o.username}
                    type="button"
                    className={styles.ovBarRow}
                    onClick={() => {
                      setOwnerFilter([o.username]);
                      setView('list');
                    }}
                    title={`Show ${o.name}'s clients`}
                  >
                    <span className={styles.ovBarLabel}>{o.name}</span>
                    <span className={styles.ovBarTrack} aria-hidden="true">
                      <span className={styles.ovBarFill} style={{ width: `${(o.count / Math.max(1, ownerCounts[0].count)) * 100}%` }} />
                    </span>
                    <span className={styles.ovBarCount}>{o.count}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {view === 'list' && (
        <>
      <FilterBar>
        <SearchInput value={searchInput} onChange={(v) => setSearchInput(v)} placeholder="Search clients…" />
        <Dropdown
          multiselect
          value={companyFilter}
          onChange={(v) => setCompanyFilter(v)}
          placeholder="All companies"
          label="Company"
          options={distinctCompanies.map((c) => ({ value: c, label: c }))}
        />
        <Dropdown
          multiselect
          value={ownerFilter}
          onChange={(v) => setOwnerFilter(v)}
          placeholder="All owners"
          label="Owner"
          options={distinctOwners.map(([username, name]) => ({ value: username, label: name }))}
        />
        <Dropdown
          multiselect
          value={handlerNameFilter}
          onChange={(v) => setHandlerNameFilter(v)}
          placeholder="All product handlers"
          label="Handler"
          options={distinctHandlers.map((h) => ({ value: h, label: h }))}
        />
        <Dropdown
          multiselect
          value={productHandlerFilter}
          onChange={(v) => setProductHandlerFilter(v as HandlerFilter[])}
          placeholder="Handler: any"
          label="Handler"
          options={[
            { value: 'has', label: 'Has Product Handler' },
            { value: 'none', label: 'No Product Handler' },
          ]}
        />
        <Dropdown
          multiselect
          value={typeFilter}
          onChange={(v) => {
            setTypeFilter(v as TypeFilter[]);
            setActiveFilter('');
          }}
          placeholder="Type: any"
          label="Type"
          options={[
            { value: 'customer', label: 'Customers (have projects)' },
            { value: 'prospect', label: 'Prospects (lead only)' },
          ]}
        />
        <Dropdown
          multiselect
          value={outcomeFilter}
          onChange={(v) => setOutcomeFilter(v as OutcomeFilter[])}
          placeholder="Call outcome: any"
          label="Call outcome"
          options={[
            { value: 'not_called', label: 'Not called yet' },
            { value: 'suitable', label: 'Suitable' },
            { value: 'not_suitable', label: 'Not suitable' },
            { value: 'completed', label: 'Not interested' },
            { value: 'callback', label: 'Call back' },
          ]}
        />
        {/* Both dates in one captioned box, so it's clear which date the range filters on. */}
        <div className={styles.dateGroup} role="group" aria-labelledby="cm-created-date">
          <span id="cm-created-date" className={styles.dateGroupTitle}>Created date</span>
          <div className={styles.dateRange}>
            <Input auto type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} aria-label="Created from" title="Created from" />
            <span className={styles.dateSep}>to</span>
            <Input auto type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} aria-label="Created to" title="Created to" />
            {(dateFrom || dateTo) && (
              <button type="button" className={styles.dateClear} onClick={() => { setDateFrom(''); setDateTo(''); }} aria-label="Clear created date">
                ×
              </button>
            )}
          </div>
        </div>
        <Dropdown
          value={sortKey}
          onChange={(v) => setSortKey(v as SortKey)}
          clearable={false}
          label="Sort"
          ariaLabel="Sort clients"
          options={(Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({ value: k, label: SORT_LABEL[k] }))}
        />
        <CommonButton variant="secondary" leadingIcon={sortDesc ? <ArrowDown /> : <ArrowUp />} onClick={() => setSortDesc((v) => !v)}>
          {sortDesc ? 'Desc' : 'Asc'}
        </CommonButton>
      </FilterBar>

      {!loading && !loadFailed && (
        <div className={historyStyles.status}>
          {(stats?.totalClients ?? 0) ? `${total} of ${stats?.totalClients} client${stats?.totalClients === 1 ? '' : 's'} shown.` : ''}
        </div>
      )}

      {loading ? (
        <SkeletonTable rows={8} columns={columns.length} />
      ) : loadFailed ? (
        <ErrorState message="Could not load the client directory — check your connection and try again." onRetry={load} />
      ) : (
        <>
          <div className={styles.desktopOnly}>
            <Table
              columns={columns}
              rows={pageRows}
              rowKey={(c) => c.key}
              onRowClick={(c) => setDrawerKey(c.key)}
              // Fixed layout: every column has a width, so the whole table
              // fits the screen instead of scrolling sideways.
              tableClassName={`${historyStyles.tableFixed} ${styles.fitTable}`}
              empty={
                <EmptyState
                  icon={Users}
                  title={(stats?.totalClients ?? 0) === 0 ? 'No clients yet' : 'No clients match your search'}
                  message={(stats?.totalClients ?? 0) === 0 ? 'Clients appear here automatically as leads are captured and projects are created — or add one manually below.' : 'Try a different search or filter.'}
                  action={(stats?.totalClients ?? 0) === 0 ? <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setShowAddForm(true)}>Add Client</CommonButton> : undefined}
                />
              }
            />
          </div>

          <div className={styles.cardList}>
            {pageRows.length === 0 ? (
              <EmptyState
                icon={Users}
                title={(stats?.totalClients ?? 0) === 0 ? 'No clients yet' : 'No clients match your search'}
                message={(stats?.totalClients ?? 0) === 0 ? 'Clients appear here automatically as leads are captured and projects are created — or add one manually below.' : 'Try a different search or filter.'}
                action={(stats?.totalClients ?? 0) === 0 ? <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setShowAddForm(true)}>Add Client</CommonButton> : undefined}
              />
            ) : (
              pageRows.map((c) => {
                const primary = c.contacts[0];
                return (
                  <button key={c.key} type="button" className={styles.card} onClick={() => setDrawerKey(c.key)}>
                    <div className={styles.cardCompany}>{c.displayName}</div>
                    <div className={styles.primaryName}>{primary?.clientName || '-'}</div>
                    <div className={calcStyles.small}>{primary?.phone}{primary?.phone && primary?.email ? ' · ' : ''}{primary?.email}</div>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
                      <StatusBadge tone={isProspect(c) ? 'pending' : 'confirmed'} label={typeLabel(c)} />
                      {c.callOutcome && <StatusBadge tone={CALL_OUTCOME_TONE[c.callOutcome]} label={CALL_OUTCOME_LABEL[c.callOutcome]} />}
                    </div>
                    <div className={styles.cardMetaRow}>
                      <span>Owner: {ownerCell(c)}</span>
                    </div>
                    <div className={styles.cardMetaRow}>
                      {/* Same reason as the table's Projects cell: a prospect
                          has no project, so don't show it a count of zero. */}
                      <span>{c.projectCount === 0 ? 'No project yet' : `Projects: ${c.projectCount}`}</span>
                      <span>Handlers: {c.productHandlers.length}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <TablePager
            page={Math.min(page, totalPages)}
            pageSize={pageSize}
            total={total}
            noun="clients"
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

        </>
      )}

      {drawerClient && (
        <Drawer title={drawerClient.displayName} ariaLabel={`${drawerClient.displayName} details`} onClose={() => setDrawerKey(null)}>
          <ClientDetailDrawerBody client={drawerClient} />
        </Drawer>
      )}

      {showAddForm && (
        <Drawer title="Add Client" ariaLabel="Add a client manually" onClose={() => setShowAddForm(false)}>
          <form onSubmit={handleAddClient}>
            <Field label="Client Name">
              <Input value={addForm.clientName} onChange={(e) => setAddForm((f) => ({ ...f, clientName: e.target.value }))} autoFocus />
            </Field>
            <Field label="Company">
              <Input value={addForm.company} onChange={(e) => setAddForm((f) => ({ ...f, company: e.target.value }))} />
            </Field>
            <FieldRow>
              <Field label="Phone">
                <PhoneInput value={addForm.phone} onChange={(v) => setAddForm((f) => ({ ...f, phone: v }))} />
              </Field>
              <Field label="Email">
                <Input type="email" value={addForm.email} onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))} />
              </Field>
            </FieldRow>
            <Field label="Address">
              <Input value={addForm.address} onChange={(e) => setAddForm((f) => ({ ...f, address: e.target.value }))} />
            </Field>
            <div className={calcStyles.small} style={{ marginBottom: 12 }}>
              This just stores the contact's details here in Client Master — it does not create a Lead or enter the Lead Capture pipeline. It appears straight away as a Prospect, and merges into this same client if it later gets a project through Leads/Projects.
            </div>
            <SubmitButton disabled={adding}>{adding ? 'Adding…' : 'Add Client'}</SubmitButton>
          </form>
        </Drawer>
      )}
    </AppShell>
  );
}

function ClientDetailDrawerBody({ client }: { client: ClientMasterRow }) {
  const primary = client.contacts[0];
  const mostRecentProject = client.projects[0] as ClientProject | undefined;

  return (
    <div className={styles.drawerBody}>
      <section className={styles.drawerSection}>
        <div className={styles.drawerSectionTitle}>Type</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <StatusBadge tone={isProspect(client) ? 'pending' : 'confirmed'} label={typeLabel(client)} />
          {client.callOutcome && <StatusBadge tone={CALL_OUTCOME_TONE[client.callOutcome]} label={CALL_OUTCOME_LABEL[client.callOutcome]} />}
        </div>
        {isProspect(client) && (
          <div className={calcStyles.small} style={{ marginTop: 6 }}>
            {client.callOutcome === 'not_suitable'
              ? 'Called and ruled out — kept as a contact, not chased.'
              : client.callOutcome === 'callback'
                ? 'Waiting on a call back — no project until the call says suitable.'
                : 'Captured as a lead. A project is created only once a call marks it suitable.'}
          </div>
        )}
      </section>

      <section className={styles.drawerSection}>
        <div className={styles.drawerSectionTitle}>Primary Contact</div>
        <div className={styles.primaryName}>{primary?.clientName || '-'}</div>
        {primary?.phone && (isLikelyPhone(primary.phone) ? <a href={`tel:${primary.phone}`}>{primary.phone}</a> : <div>{primary.phone}</div>)}
        {primary?.email && (isLikelyEmail(primary.email) ? <a href={`mailto:${primary.email}`}>{primary.email}</a> : <div>{primary.email}</div>)}
        {client.contacts.length > 1 && (
          <div className={calcStyles.small} style={{ marginTop: 8 }}>
            +{client.contacts.length - 1} more contact{client.contacts.length > 2 ? 's' : ''}
            {client.contacts.slice(1).map((ct, i) => (
              <div key={i} style={{ marginTop: 4 }}>{ct.clientName}{ct.phone ? ` · ${ct.phone}` : ''}{ct.email ? ` · ${ct.email}` : ''}</div>
            ))}
          </div>
        )}
      </section>

      <section className={styles.drawerSection}>
        <div className={styles.drawerSectionTitle}>Client Owner</div>
        {client.owners.length === 0 ? <span className={calcStyles.small}>Unassigned</span> : client.owners.map((o) => <div key={o.id}>{o.name}</div>)}
      </section>

      <section className={styles.drawerSection}>
        <div className={styles.drawerSectionTitle}>Product Handlers</div>
        {client.productHandlers.length === 0 ? (
          <span className={calcStyles.small}>None recorded.</span>
        ) : (
          client.productHandlers.map((h, i) => (
            <div key={i} style={{ marginBottom: 6 }}>
              <div style={{ fontWeight: 600 }}>{h.product}</div>
              <div className={calcStyles.small}>{h.handledBy}</div>
            </div>
          ))
        )}
      </section>

      <section className={styles.drawerSection}>
        <div className={styles.drawerSectionTitle}>Projects ({client.projectCount})</div>
        {client.projects.length === 0 ? (
          <span className={calcStyles.small}>No project yet.</span>
        ) : (
          client.projects.map((p) => (
            <div key={p.id} style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <StatusBadge tone={STATUS_TONE[p.status]} label={STATUS_LABEL[p.status]} />
                <PriorityBadge tone={PRIORITY_TONE[p.priority]} label={PRIORITY_LABEL[p.priority]} />
              </div>
              <div className={calcStyles.small}>{STAGE_LABEL[p.stage] || p.stage} · Owner: {p.ownerName || '-'} · Created {formatDate(p.createdAt)}</div>
            </div>
          ))
        )}
      </section>

      {client.leadCount > 0 && (
        <section className={styles.drawerSection}>
          <div className={styles.drawerSectionTitle}>Leads ({client.leadCount})</div>
          {client.leads.map((l) => (
            <div key={l.id} style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 600 }}>{l.name || '-'}</span>
                <StatusBadge
                  tone={l.callOutcome ? CALL_OUTCOME_TONE[l.callOutcome] : 'not_started'}
                  label={CALL_OUTCOME_LABEL[l.callOutcome]}
                />
              </div>
              <div className={calcStyles.small}>
                Owner: {l.ownerName || 'Unassigned'} · Captured {formatDate(l.createdAt)}
                {l.calledAt ? ` · Called ${formatDate(l.calledAt)}` : ''}
                {l.callbackAt ? ` · Call back ${formatDate(l.callbackAt)}` : ''}
              </div>
            </div>
          ))}
        </section>
      )}

      <section className={styles.drawerSection}>
        <div className={styles.drawerSectionTitle}>Remarks</div>
        {client.remarks.length === 0 ? (
          <span className={calcStyles.small}>None.</span>
        ) : (
          client.remarks.map((r, i) => <div key={i} style={{ marginBottom: 6 }}>{r}</div>)
        )}
      </section>

      <section className={styles.drawerSection}>
        <div className={styles.drawerSectionTitle}>Default User</div>
        {client.owners.length === 0 ? <span className={calcStyles.small}>-</span> : client.owners.map((o) => <div key={o.id}>{o.username}</div>)}
      </section>

      {/* A prospect has no project page to open, but the drawer must still
          offer a way through to the record — otherwise the whole action row
          silently disappears for lead-only rows. */}
      <div className={styles.drawerActions}>
        {mostRecentProject ? (
          <>
            <CommonButton variant="secondary" href={`/projects/${mostRecentProject.id}`}>Open Client</CommonButton>
            <CommonButton variant="secondary" href={`/projects/${mostRecentProject.id}`}>Edit</CommonButton>
          </>
        ) : (
          <CommonButton variant="secondary" href="/leads">Open Lead</CommonButton>
        )}
      </div>
    </div>
  );
}
