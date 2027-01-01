'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { BriefcaseBusiness, Plus } from 'lucide-react';
import AppShell from '@/components/AppShell';
import Table, { type TableColumn } from '@/components/ui/Table';
import TablePager, { usePagination } from '@/components/ui/TablePager';
import SearchInput from '@/components/ui/SearchInput';
import SegmentedToggle from '@/components/ui/SegmentedToggle';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import CommonButton from '@/components/ui/CommonButton';
import { SkeletonTable } from '@/components/ui/Skeleton';
import type { HiringAccess } from '@/lib/hiring/access';
import type { JobRecord } from '@/lib/hiring/jobStore';
import { EMPLOYMENT_TYPE_LABEL, WORK_MODE_LABEL, type JobStatus } from '@/lib/hiring/pipeline';
import HiringNav from './HiringNav';
import JobFormModal from './JobFormModal';
import { JobStatusPill } from './jobUi';
import { useHiringOptions } from './useHiringOptions';
import { errorMessage, formatDate, hx } from './hiringApi';
import s from './hiring.module.css';

type StatusFilter = 'all' | JobStatus;

export default function HiringJobsView({ access }: { access: HiringAccess }) {
  const router = useRouter();
  const params = useSearchParams();
  const [jobs, setJobs] = useState<JobRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const initialStatus = params.get('status');
  const [status, setStatus] = useState<StatusFilter>(initialStatus === 'active' || initialStatus === 'draft' || initialStatus === 'paused' || initialStatus === 'closed' ? initialStatus : 'all');
  const [creating, setCreating] = useState(params.get('new') === '1' && access.canManageJobs);
  const { options } = useHiringOptions();

  const load = useCallback(async () => {
    try {
      const res = await hx<{ jobs: JobRecord[] }>('/api/hr/hiring/jobs');
      setJobs(res.jobs);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- every setState in load() follows an await
    load();
  }, [load]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (jobs || []).filter((j) => (status === 'all' || j.status === status) && (!needle || `${j.title} ${j.job_code} ${j.department_name} ${j.location}`.toLowerCase().includes(needle)));
  }, [jobs, q, status]);
  const page = usePagination(shown, 25);
  const count = (st: JobStatus) => (jobs || []).filter((j) => j.status === st).length;

  const columns: TableColumn<JobRecord>[] = [
    {
      key: 'title',
      header: 'Job',
      render: (j) => (
        <div>
          <strong>{j.title}</strong>
          <div className={s.muted}>{j.job_code}{j.department_name ? ` · ${j.department_name}` : ''}</div>
        </div>
      )
    },
    { key: 'type', header: 'Type', render: (j) => <span className={s.small}>{EMPLOYMENT_TYPE_LABEL[j.employment_type]} · {WORK_MODE_LABEL[j.work_mode]}{j.location ? ` · ${j.location}` : ''}</span> },
    { key: 'status', header: 'Status', render: (j) => <JobStatusPill status={j.status} /> },
    { key: 'apps', header: 'Applications', render: (j) => <span>{j.applications}{j.new_applications ? <span className={s.muted}> · {j.new_applications} new</span> : null}</span> },
    { key: 'short', header: 'Shortlisted', render: (j) => j.shortlisted },
    { key: 'iv', header: 'Interviewing', render: (j) => j.interviewing },
    { key: 'hired', header: 'Hired', render: (j) => `${j.hired} / ${j.vacancies}` },
    { key: 'deadline', header: 'Deadline', render: (j) => <span className={s.small}>{formatDate(j.deadline)}</span> }
  ];

  return (
    <AppShell
      title="Jobs"
      subtitle="Create, publish and close job openings"
    >
      <HiringNav
        access={access}
        action={access.canManageJobs ? <CommonButton size="sm" variant="primary" leadingIcon={<Plus size={16} />} onClick={() => setCreating(true)} disabled={!options}>New job</CommonButton> : undefined}
      />
      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : !jobs ? (
        <SkeletonTable rows={6} columns={7} />
      ) : !jobs.length ? (
        <EmptyState
          icon={BriefcaseBusiness}
          title="No jobs yet"
          message={access.canManageJobs ? 'Create your first job opening. It starts as a draft; publish it to start receiving applications.' : 'No job openings are visible to you yet.'}
          action={access.canManageJobs ? <CommonButton variant="primary" leadingIcon={<Plus size={16} />} onClick={() => setCreating(true)} disabled={!options}>New job</CommonButton> : undefined}
        />
      ) : (
        <div className={s.stack}>
          <div className={s.toolbar}>
            <SegmentedToggle<StatusFilter>
              value={status}
              onChange={setStatus}
              options={[
                { value: 'all', label: `All (${jobs.length})` },
                { value: 'active', label: `Active (${count('active')})` },
                { value: 'draft', label: `Draft (${count('draft')})` },
                { value: 'paused', label: `Paused (${count('paused')})` },
                { value: 'closed', label: `Closed (${count('closed')})` }
              ]}
            />
            <div className={s.grow} />
            <SearchInput value={q} onChange={setQ} placeholder="Search jobs" size="sm" />
          </div>
          <Table rows={page.rows} rowKey={(j) => j.id} columns={columns} onRowClick={(j) => router.push(`/hr/hiring/jobs/${j.id}`)} empty={<p className={s.muted}>No jobs match.</p>} />
          <TablePager {...page.props} noun="jobs" />
        </div>
      )}
      {creating && options ? (
        <JobFormModal
          job={null}
          options={options}
          onClose={() => setCreating(false)}
          onSaved={(job) => {
            setCreating(false);
            router.push(`/hr/hiring/jobs/${job.id}`);
          }}
        />
      ) : null}
    </AppShell>
  );
}
