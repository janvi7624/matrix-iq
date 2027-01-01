'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Plus, Users } from 'lucide-react';
import AppShell from '@/components/AppShell';
import Table, { type TableColumn } from '@/components/ui/Table';
import TablePager from '@/components/ui/TablePager';
import SearchInput from '@/components/ui/SearchInput';
import Dropdown from '@/components/ui/Dropdown';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import CommonButton from '@/components/ui/CommonButton';
import { SkeletonTable } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/ToastProvider';
import type { HiringAccess } from '@/lib/hiring/access';
import type { ApplicationListResult, ApplicationListRow } from '@/lib/hiring/applicationStore';
import { AI_STATUS_LABEL, BANDS, BAND_LABEL, SOURCES, SOURCE_LABEL, STAGES, STAGE_LABEL } from '@/lib/hiring/pipeline';
import HiringNav from './HiringNav';
import AddCandidateModal from './AddCandidateModal';
import { BandPill, Pill, ScoreValue, StagePill } from './Pills';
import { useHiringOptions } from './useHiringOptions';
import { errorMessage, hx, relativeTime } from './hiringApi';
import s from './hiring.module.css';

// The candidate list — every application the viewer may see, Zoho-style:
// search, filters, sort and paging on the server; filters live in the URL so
// a dashboard tile or a shared link opens exactly the same list.

const FILTER_KEYS = ['q', 'jobId', 'stage', 'band', 'source', 'aiStatus', 'from', 'to', 'sort'] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

const SORT_OPTIONS = [
  { value: 'applied_desc', label: 'Newest first' },
  { value: 'applied_asc', label: 'Oldest first' },
  { value: 'score_desc', label: 'Highest AI score' },
  { value: 'score_asc', label: 'Lowest AI score' },
  { value: 'name_asc', label: 'Name A–Z' },
  { value: 'stage', label: 'Pipeline stage' }
];

export default function HiringCandidatesView({ access }: { access: HiringAccess }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const toast = useToast();
  const { options } = useHiringOptions();
  const [result, setResult] = useState<ApplicationListResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);

  const filters = useMemo(() => {
    const f = {} as Record<FilterKey, string>;
    for (const k of FILTER_KEYS) f[k] = params.get(k) || '';
    return f;
  }, [params]);

  const setParams = useCallback(
    (patch: Record<string, string | number>) => {
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === '' || v === undefined) next.delete(k);
        else next.set(k, String(v));
      }
      if (!('page' in patch)) next.delete('page');
      setLoading(true);
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, pathname, router]
  );

  const query = params.toString();
  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams(query);
      if (!qs.get('pageSize')) qs.set('pageSize', '25');
      const res = await hx<ApplicationListResult>(`/api/hr/hiring/applications?${qs.toString()}`);
      setResult(res);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [query]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- every setState in load() follows an await
    load();
  }, [load]);

  const activeFilters = FILTER_KEYS.filter((k) => k !== 'sort' && k !== 'q' && filters[k]).length + (filters.q ? 1 : 0);

  const columns: TableColumn<ApplicationListRow>[] = [
    {
      key: 'name',
      header: 'Candidate',
      render: (r) => (
        <div>
          <strong>{r.candidate_name}</strong>
          <div className={s.muted}>{[r.current_title, r.total_experience !== null ? `${r.total_experience} yrs` : '', r.location].filter(Boolean).join(' · ') || r.email}</div>
        </div>
      )
    },
    { key: 'job', header: 'Job', render: (r) => <div><span>{r.job_title}</span><div className={s.muted}>{r.job_code}</div></div> },
    {
      key: 'score',
      header: 'AI score',
      render: (r) =>
        r.ai_status === 'completed' || r.ai_score !== null ? (
          <ScoreValue score={r.ai_score} />
        ) : (
          <Pill tone={r.ai_status === 'failed' ? 'danger' : r.ai_status === 'skipped' ? 'neutral' : 'info'}>{AI_STATUS_LABEL[r.ai_status as keyof typeof AI_STATUS_LABEL] || r.ai_status}</Pill>
        )
    },
    { key: 'band', header: 'Match', render: (r) => <BandPill band={r.ai_band} override={r.hr_recommendation} /> },
    { key: 'stage', header: 'Stage', render: (r) => <StagePill stage={r.stage} /> },
    { key: 'source', header: 'Source', render: (r) => <span className={s.small}>{SOURCE_LABEL[r.source] || r.source}</span> },
    { key: 'applied', header: 'Applied', render: (r) => <span className={s.small} title={new Date(r.applied_at).toLocaleString('en-IN')}>{relativeTime(r.applied_at)}</span> }
  ];

  const jobOptions = (options?.jobs || []).map((j) => ({ value: j.id, label: `${j.title} (${j.job_code})` }));
  const stageOptions = [{ value: 'open', label: 'All open (not rejected / withdrawn / hired)' }, ...STAGES.map((st) => ({ value: st, label: STAGE_LABEL[st] }))];
  const bandOptions = [...BANDS.map((b) => ({ value: b, label: BAND_LABEL[b] })), { value: 'unscored', label: 'Not scored' }];
  const sourceOptions = SOURCES.map((x) => ({ value: x, label: SOURCE_LABEL[x] }));
  const aiOptions = Object.entries(AI_STATUS_LABEL).map(([value, label]) => ({ value, label }));

  return (
    <AppShell
      title="Candidates"
      subtitle="Every application, with its AI screening and pipeline stage"
    >
      <HiringNav
        access={access}
        action={access.canDecide ? <CommonButton size="sm" variant="primary" leadingIcon={<Plus size={16} />} onClick={() => setAdding(true)} disabled={!options}>Add candidate</CommonButton> : undefined}
      />
      <div className={s.stack}>
        <div className={s.toolbar}>
          <SearchInput value={filters.q} onChange={(v) => setParams({ q: v })} placeholder="Search name, email, phone, title" debounceMs={300} size="sm" loading={loading} />
          <Dropdown size="sm" placeholder="All jobs" value={filters.jobId} onChange={(v) => setParams({ jobId: v })} options={jobOptions} clearable searchable ariaLabel="Job" />
          <Dropdown size="sm" placeholder="All stages" value={filters.stage} onChange={(v) => setParams({ stage: v })} options={stageOptions} clearable ariaLabel="Stage" />
          <Dropdown size="sm" placeholder="Any match" value={filters.band} onChange={(v) => setParams({ band: v })} options={bandOptions} clearable ariaLabel="AI match" />
          <Dropdown size="sm" placeholder="Any source" value={filters.source} onChange={(v) => setParams({ source: v })} options={sourceOptions} clearable ariaLabel="Source" />
          <Dropdown size="sm" placeholder="Any AI status" value={filters.aiStatus} onChange={(v) => setParams({ aiStatus: v })} options={aiOptions} clearable ariaLabel="AI status" />
          <label className={s.field} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <span className={s.srOnly}>Applied from</span>
            <input type="date" value={filters.from} onChange={(e) => setParams({ from: e.target.value })} aria-label="Applied from" />
            <span className={s.muted}>to</span>
            <input type="date" value={filters.to} onChange={(e) => setParams({ to: e.target.value })} aria-label="Applied to" />
          </label>
          <div className={s.grow} />
          <Dropdown size="sm" value={filters.sort || 'applied_desc'} onChange={(v) => setParams({ sort: v === 'applied_desc' ? '' : v })} options={SORT_OPTIONS} ariaLabel="Sort" />
          {activeFilters ? (
            <CommonButton size="sm" variant="ghost" onClick={() => router.replace(pathname)}>Clear filters</CommonButton>
          ) : null}
        </div>

        {error ? (
          <ErrorState message={error} onRetry={load} />
        ) : !result ? (
          <SkeletonTable rows={8} columns={7} />
        ) : !result.total && !activeFilters ? (
          <EmptyState
            icon={Users}
            title="No candidates yet"
            message="Applications from the careers page, your website and candidates HR adds appear here, each screened by AI for HR to review."
            action={access.canDecide ? <CommonButton variant="primary" leadingIcon={<Plus size={16} />} onClick={() => setAdding(true)} disabled={!options}>Add candidate</CommonButton> : undefined}
          />
        ) : (
          <>
            <Table rows={result.rows} rowKey={(r) => r.id} columns={columns} onRowClick={(r) => router.push(`/hr/hiring/candidates/${r.id}`)} empty={<p className={s.muted}>No candidates match these filters.</p>} />
            <TablePager
              page={result.page}
              pageSize={result.pageSize}
              total={result.total}
              noun="candidates"
              allowAll={false}
              onPageChange={(p) => setParams({ page: p })}
              onPageSizeChange={(size) => setParams({ pageSize: size, page: '' })}
            />
          </>
        )}
      </div>
      {adding && options ? (
        <AddCandidateModal
          options={options}
          defaultJobId={filters.jobId}
          onClose={() => setAdding(false)}
          onAdded={(id) => {
            setAdding(false);
            toast.success('Candidate added — AI screening has started');
            router.push(`/hr/hiring/candidates/${id}`);
          }}
        />
      ) : null}
    </AppShell>
  );
}
