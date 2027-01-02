'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Building2,
  CalendarCheck,
  CircleCheckBig,
  FileText,
  Hash,
  LayoutGrid,
  PackageCheck,
  Paperclip,
  Rows3,
  ShieldCheck,
  UserCheck,
  Wrench
} from 'lucide-react';
import AppShell from './AppShell';
import StatTile from './ui/StatTile';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import CommonButton from './ui/CommonButton';
import { SkeletonTable } from './ui/Skeleton';
import { ClearFiltersButton, RefreshButton } from './ui/ListControls';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { friendlyFileName } from '@/lib/format';
import { TmsProjectRecord } from '@/lib/types';
import {
  completedDepartmentOptions,
  completedYearOptions,
  filterCompletedRows,
  formatCompletedDate as fmtDate,
  inBucket,
  serialTotal,
  toCompletedRow,
  type CompletedBucket as Bucket,
  type CompletedRow as Row
} from '@/lib/tmsCompletedProjects';
import cp from './tmsCompletedProjects.module.css';

// The Technical side's delivery record — every closed TMS project with what
// was actually handed over, captured at closing by the Completion & Handover
// form (components/TmsProjectCompletion.tsx, stored on
// tms_projects.completion_details).
//
// This replaces "My Sold Projects" in the technical nav: that page is scoped
// to deals the VIEWER sold, which never means anything to a technician, team
// lead or technical manager. Scoping comes from the API
// (/api/tms/completed-projects → tmsProjectStore.list), so reach here matches
// /tms/projects exactly. Read-only: every card links to the project page,
// which is where editing lives.

// Row shaping, bucketing and filtering live in lib/tmsCompletedProjects.ts —
// pure, and asserted against fixtures in tests/unit/tmsCompletedProjects.test.ts.
type Layout = 'cards' | 'table';

export default function TmsCompletedProjectsView() {
  const router = useRouter();
  const [projects, setProjects] = useState<TmsProjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = usePersistentFilter('tms.completedProjects.search', '');
  const [fDept, setFDept] = usePersistentFilter<string[]>('tms.completedProjects.dept', []);
  const [fYear, setFYear] = usePersistentFilter<string[]>('tms.completedProjects.year', []);
  const [bucket, setBucket] = usePersistentFilter<Bucket>('tms.completedProjects.bucket', 'all');
  const [layout, setLayout] = usePersistentFilter<Layout>('tms.completedProjects.layout', 'cards');

  // The fetch itself — no state, so it can be called from an effect body
  // without updating React state synchronously (react-hooks/set-state-in-effect).
  // Every setState below happens in a promise callback instead, which is the
  // "subscribe, then setState when the external system answers" shape the
  // rule is asking for.
  const fetchProjects = useCallback(async (): Promise<TmsProjectRecord[]> => {
    let res: Response;
    try {
      res = await fetch('/api/tms/completed-projects');
    } catch {
      throw new Error('Could not reach the server.');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || 'Could not load completed projects.');
    return (data?.projects || []) as TmsProjectRecord[];
  }, []);

  // First load. `loading` already starts true and `error` already starts '',
  // so the initial run has nothing to set up front — which is exactly why no
  // setState is needed in the effect body. `alive` drops a response that
  // arrives after unmount instead of setting state on a dead component.
  useEffect(() => {
    let alive = true;
    fetchProjects()
      .then((list) => {
        if (!alive) return;
        setProjects(list);
        setLoaded(true);
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : 'Could not load completed projects.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [fetchProjects]);

  // Refresh / retry — user-initiated, so the spinner and the cleared error
  // are set up front exactly as before.
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setProjects(await fetchProjects());
      setLoaded(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Could not load completed projects.');
    } finally {
      setLoading(false);
    }
  }, [fetchProjects]);

  const rows: Row[] = useMemo(() => projects.map(toCompletedRow), [projects]);
  const departments = useMemo(() => completedDepartmentOptions(rows), [rows]);
  const years = useMemo(() => completedYearOptions(rows), [rows]);
  const visible = useMemo(
    () => filterCompletedRows(rows, { search, departments: fDept, years: fYear, bucket }),
    [rows, search, fDept, fYear, bucket]
  );

  const pager = usePagination(visible, layout === 'cards' ? 12 : 25);
  const count = (b: Bucket) => rows.filter((r) => inBucket(r, b)).length;
  const v = (n: number) => (loaded ? n : '…');
  const pick = (b: Bucket) => setBucket((cur) => (cur === b && b !== 'all' ? 'all' : b));
  const filtersActive = !!(search || fDept.length || fYear.length || bucket !== 'all');
  const serials = serialTotal(rows);
  const open = (r: Row) => router.push(`/tms/projects/${r.project.id}`);

  const columns: TableColumn<Row>[] = [
    {
      key: 'project',
      header: 'Project',
      headerClassName: cp.cProject,
      render: (r) => (
        <div className={cp.twoLine}>
          <span className={cp.rowTitle} title={r.project.name}>
            {r.project.project_code && <span className={cp.code}>{r.project.project_code}</span>}
            {r.project.name}
          </span>
          <span className={cp.rowSub} title={r.project.client_name}>{r.project.client_name || '—'}</span>
        </div>
      )
    },
    {
      key: 'dept',
      header: 'Department',
      headerClassName: cp.cDept,
      cellClassName: cp.clip,
      render: (r) => <span title={r.departments.join(', ')}>{r.departments.join(', ') || '—'}</span>
    },
    {
      key: 'delivered',
      header: 'Delivered',
      headerClassName: cp.cDate,
      render: (r) => (
        <div className={cp.twoLine}>
          <span>{fmtDate(r.closed)}</span>
          {r.days !== null && <span className={cp.rowSub}>{r.days} day{r.days === 1 ? '' : 's'}</span>}
        </div>
      )
    },
    {
      key: 'products',
      header: 'Products',
      headerClassName: cp.cProducts,
      cellClassName: cp.clip,
      render: (r) =>
        r.products.length ? <span title={r.products.join(', ')}>{r.products.join(', ')}</span> : <span className={cp.muted}>Not recorded</span>
    },
    {
      key: 'install',
      header: 'Installation',
      headerClassName: cp.cInstall,
      render: (r) =>
        !r.completion ? (
          <span className={cp.muted}>—</span>
        ) : r.completion.installationRequired ? (
          fmtDate(r.completion.installationDate)
        ) : (
          <span className={cp.muted}>Delivery only</span>
        )
    },
    {
      key: 'warranty',
      header: 'Warranty',
      headerClassName: cp.cWarranty,
      render: (r) =>
        r.completion?.warranty ? <span className={cp.okText}>{r.completion.warrantyTenure}</span> : <span className={cp.muted}>No</span>
    },
    {
      key: 'view',
      header: '',
      headerClassName: cp.cAction,
      render: (r) => (
        <CommonButton variant="link" size="sm" href={`/tms/projects/${r.project.id}`}>
          Open
        </CommonButton>
      )
    }
  ];

  return (
    <AppShell
      fillPage={!(error && !loaded)}
      title="Completed Projects"
      subtitle="Every technical project delivered and handed over — with what went out, who signed for it, and the warranty that followed."
    >
      {error && !loaded ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <>
          <div className={cp.statRow}>
            <StatTile label="Completed projects" value={v(rows.length)} icon={<CircleCheckBig size={18} />} tone="success" onClick={() => pick('all')} active={bucket === 'all'} />
            <StatTile label="Installed on site" value={v(count('installed'))} icon={<Wrench size={18} />} tone="info" onClick={() => pick('installed')} active={bucket === 'installed'} />
            <StatTile label="Under warranty" value={v(count('warranty'))} icon={<ShieldCheck size={18} />} tone="accent" onClick={() => pick('warranty')} active={bucket === 'warranty'} />
            <StatTile label="Units serialised" value={v(serials)} icon={<Hash size={18} />} />
            <StatTile
              label="Handover record missing"
              value={v(count('noRecord'))}
              icon={<FileText size={18} />}
              tone={count('noRecord') ? 'warning' : 'default'}
              onClick={() => pick('noRecord')}
              active={bucket === 'noRecord'}
            />
          </div>

          <FilterBar>
            <SearchInput placeholder="Search code, project, client, product or contact…" value={search} onChange={(val) => setSearch(val)} />
            {departments.length > 1 && (
              <Dropdown multiple value={fDept} onChange={setFDept} placeholder="All departments" label="Department" options={departments.map((d) => ({ value: d, label: d }))} />
            )}
            {years.length > 1 && (
              <Dropdown multiple value={fYear} onChange={setFYear} placeholder="All years" label="Delivered in" options={years.map((y) => ({ value: y, label: y }))} />
            )}
            <ClearFiltersButton
              visible={filtersActive}
              onClear={() => {
                setSearch('');
                setFDept([]);
                setFYear([]);
                setBucket('all');
              }}
            />
            <div className={cp.layoutToggle} role="group" aria-label="Layout">
              <button type="button" className={layout === 'cards' ? cp.layoutOn : cp.layoutBtn} aria-pressed={layout === 'cards'} onClick={() => setLayout('cards')}>
                <LayoutGrid size={14} /> Cards
              </button>
              <button type="button" className={layout === 'table' ? cp.layoutOn : cp.layoutBtn} aria-pressed={layout === 'table'} onClick={() => setLayout('table')}>
                <Rows3 size={14} /> Table
              </button>
            </div>
            <RefreshButton onRefresh={load} loading={loading} label="Refresh completed projects" pushRight />
          </FilterBar>

          {loading && !loaded ? (
            <SkeletonTable columns={7} rows={6} />
          ) : visible.length === 0 ? (
            <EmptyState
              icon={PackageCheck}
              title={rows.length === 0 ? 'No project has been closed yet' : 'No projects match'}
              message={
                rows.length === 0
                  ? 'A project lands here the moment it is marked completed — together with the Completion & Handover record captured at closing.'
                  : 'Try another tile, or clear the filters.'
              }
            />
          ) : layout === 'table' ? (
            <>
              <Table columns={columns} rows={pager.rows} rowKey={(r) => r.project.id} onRowClick={open} tableClassName={cp.fitTable} />
              <TablePager {...pager.props} noun="projects" />
            </>
          ) : (
            <>
              <div className={cp.grid}>
                {pager.rows.map((r) => (
                  <ProjectCard key={r.project.id} row={r} onOpen={() => open(r)} />
                ))}
              </div>
              <TablePager {...pager.props} noun="projects" />
            </>
          )}
        </>
      )}
    </AppShell>
  );
}

function ProjectCard({ row, onOpen }: { row: Row; onOpen: () => void }) {
  const { project, completion, closed, days, departments, products, handedTo } = row;
  const shownProducts = products.slice(0, 4);
  const moreProducts = products.length - shownProducts.length;

  return (
    <article className={cp.card} onClick={onOpen} role="link" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}>
      <header className={cp.cardTop}>
        <div className={cp.cardCodeRow}>
          {project.project_code && <span className={cp.code}>{project.project_code}</span>}
          <span className={cp.deliveredPill}><CircleCheckBig size={12} /> Delivered</span>
        </div>
        <h3 className={cp.cardName} title={project.name}>{project.name}</h3>
        <p className={cp.cardClient}><Building2 size={13} /> <span title={project.client_name}>{project.client_name || 'No client recorded'}</span></p>
      </header>

      <div className={cp.deptRow}>
        {departments.length ? departments.map((d) => <span key={d} className={cp.deptChip}>{d}</span>) : <span className={cp.muted}>No department</span>}
      </div>

      <div className={cp.closedBand}>
        <div>
          <span className={cp.bandLabel}><CalendarCheck size={12} /> Delivered on</span>
          <span className={cp.bandValue}>{fmtDate(closed)}</span>
        </div>
        <div className={cp.bandRight}>
          <span className={cp.bandLabel}>Took</span>
          <span className={cp.bandValue}>{days === null ? '—' : `${days} day${days === 1 ? '' : 's'}`}</span>
        </div>
      </div>

      {completion ? (
        <>
          <div className={cp.factGrid}>
            <div className={cp.fact}>
              <span className={cp.factLabel}><Wrench size={12} /> Installation</span>
              <span className={cp.factValue}>{completion.installationRequired ? fmtDate(completion.installationDate) : 'Delivery only'}</span>
            </div>
            <div className={cp.fact}>
              <span className={cp.factLabel}><ShieldCheck size={12} /> Warranty</span>
              <span className={completion.warranty ? `${cp.factValue} ${cp.okText}` : cp.factValue}>
                {completion.warranty ? completion.warrantyTenure : 'None'}
              </span>
            </div>
            <div className={cp.fact}>
              <span className={cp.factLabel}><Hash size={12} /> Serials</span>
              <span className={cp.factValue}>{completion.serials.length || '—'}</span>
            </div>
            <div className={cp.fact}>
              <span className={cp.factLabel}><FileText size={12} /> Reports</span>
              <span className={cp.factValue}>{completion.reports.length || '—'}</span>
            </div>
          </div>

          <div className={cp.block}>
            <span className={cp.blockLabel}><PackageCheck size={12} /> Handed over</span>
            {shownProducts.length ? (
              <div className={cp.chipWrap}>
                {shownProducts.map((p) => <span key={p} className={cp.productChip} title={p}>{p}</span>)}
                {moreProducts > 0 && <span className={cp.moreChip}>+{moreProducts} more</span>}
              </div>
            ) : (
              <span className={cp.muted}>Not recorded</span>
            )}
          </div>

          {completion.reports.length > 0 && (
            <div className={cp.block}>
              <span className={cp.blockLabel}><Paperclip size={12} /> Attachments</span>
              <ul className={cp.fileList}>
                {completion.reports.slice(0, 3).map((u) => {
                  const name = friendlyFileName(u);
                  return (
                    <li key={u}>
                      {/* The whole card is a link; a file opens itself instead. */}
                      <a href={u} target="_blank" rel="noopener noreferrer" className={cp.fileLink} title={name} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                        <FileText size={14} /> <span>{name}</span>
                      </a>
                    </li>
                  );
                })}
              </ul>
              {completion.reports.length > 3 && <span className={cp.footMeta}>+{completion.reports.length - 3} more inside the project</span>}
            </div>
          )}

          <footer className={cp.cardFoot}>
            <span className={cp.footItem} title={handedTo || undefined}>
              <UserCheck size={13} /> {handedTo || 'No handover contact'}
            </span>
            <span className={cp.footMeta}>
              Closed by {completion.submittedByName || completion.submittedBy || '—'}
            </span>
          </footer>
        </>
      ) : (
        <div className={cp.noRecord}>
          <FileText size={14} />
          <div>
            <b>No handover record</b>
            <span>This project was closed before the Completion &amp; Handover form existed, or the record was never filled in.</span>
          </div>
        </div>
      )}
    </article>
  );
}
