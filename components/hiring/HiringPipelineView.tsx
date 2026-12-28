'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from '@/components/ui/AppLink';
import { useRouter, useSearchParams } from 'next/navigation';
import AppShell from '@/components/AppShell';
import Dropdown from '@/components/ui/Dropdown';
import ErrorState from '@/components/ui/ErrorState';
import SearchInput from '@/components/ui/SearchInput';
import { SkeletonCards } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/ToastProvider';
import type { HiringAccess } from '@/lib/hiring/access';
import type { ApplicationListResult, ApplicationListRow } from '@/lib/hiring/applicationStore';
import { MAIN_PATH, STAGE_LABEL, canTransition, type Stage } from '@/lib/hiring/pipeline';
import HiringNav from './HiringNav';
import StageModal from './StageModal';
import { BandPill, ScoreValue } from './Pills';
import { useHiringOptions } from './useHiringOptions';
import { errorMessage, hx, relativeTime } from './hiringApi';
import s from './hiring.module.css';

// Kanban of the pipeline. HR drags a card to another stage; the move goes
// through the same dialog (internal note, optional candidate email) and the
// same transition rules as the candidate profile. Others see it read-only.

const PAGE = 200;

export default function HiringPipelineView({ access }: { access: HiringAccess }) {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const { options } = useHiringOptions();
  const [jobId, setJobId] = useState(params.get('jobId') || '');
  const [q, setQ] = useState('');
  const [showClosed, setShowClosed] = useState(false);
  const [rows, setRows] = useState<ApplicationListRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<Stage | null>(null);
  const [move, setMove] = useState<{ row: ApplicationListRow; to: Stage } | null>(null);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ pageSize: String(PAGE), sort: 'score_desc' });
      if (jobId) qs.set('jobId', jobId);
      if (q) qs.set('q', q);
      if (!showClosed) qs.set('stage', 'open');
      const r = await hx<ApplicationListResult>(`/api/hr/hiring/applications?${qs.toString()}`);
      setRows(r.rows);
      setTotal(r.total);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [jobId, q, showClosed]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- every setState in load() follows an await
    load();
  }, [load]);

  const columns: Stage[] = useMemo(() => (showClosed ? [...MAIN_PATH, 'on_hold', 'rejected', 'withdrawn'] : [...MAIN_PATH.filter((x) => x !== 'hired'), 'on_hold']), [showClosed]);
  const byStage = useMemo(() => {
    const m = new Map<Stage, ApplicationListRow[]>();
    for (const c of columns) m.set(c, []);
    for (const r of rows || []) m.get(r.stage)?.push(r);
    return m;
  }, [rows, columns]);

  const dragging = rows?.find((r) => r.id === dragId) || null;

  function drop(to: Stage) {
    setOver(null);
    const row = dragging;
    setDragId(null);
    if (!row || row.stage === to) return;
    if (!canTransition(row.stage, to)) {
      toast.error(`A candidate in ${STAGE_LABEL[row.stage]} cannot be moved to ${STAGE_LABEL[to]}.`);
      return;
    }
    if (to === 'interview') {
      toast.info('Schedule the interview from the candidate profile — it moves them to Interview.');
      router.push(`/hr/hiring/candidates/${row.id}`);
      return;
    }
    setMove({ row, to });
  }

  return (
    <AppShell title="Pipeline" subtitle={access.canDecide ? 'Drag a candidate to move them to the next stage' : 'Where every candidate stands'} fillPage>
      <HiringNav access={access} />
      <div className={s.stack}>
        <div className={s.toolbar}>
          <Dropdown size="sm" placeholder="All jobs" value={jobId} onChange={setJobId} options={(options?.jobs || []).map((j) => ({ value: j.id, label: `${j.title} (${j.job_code})` }))} clearable searchable ariaLabel="Job" />
          <SearchInput value={q} onChange={setQ} placeholder="Search candidates" debounceMs={300} size="sm" />
          <label className={s.check}>
            <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show hired, rejected and withdrawn
          </label>
          <div className={s.grow} />
          {rows && total > rows.length ? <span className={s.muted}>Showing the top {rows.length} of {total} by AI score — filter by job to see all.</span> : null}
        </div>
        {error ? (
          <ErrorState message={error} onRetry={load} />
        ) : !rows ? (
          <SkeletonCards count={6} />
        ) : (
          <div className={s.board}>
            {columns.map((st) => {
              const list = byStage.get(st) || [];
              const allowed = dragging ? canTransition(dragging.stage, st) : false;
              return (
                <div
                  key={st}
                  className={`${s.column} ${over === st && allowed ? s.columnOver : ''}`}
                  onDragOver={(e) => {
                    if (!dragging || !allowed) return;
                    e.preventDefault();
                    setOver(st);
                  }}
                  onDragLeave={() => setOver((o) => (o === st ? null : o))}
                  onDrop={(e) => {
                    e.preventDefault();
                    drop(st);
                  }}
                  aria-label={`${STAGE_LABEL[st]}: ${list.length}`}
                >
                  <div className={s.columnHead}>
                    <span>{STAGE_LABEL[st]}</span>
                    <span className={s.muted}>{list.length}</span>
                  </div>
                  {list.map((r) => (
                    <Link
                      key={r.id}
                      href={`/hr/hiring/candidates/${r.id}`}
                      className={`${s.kcard} ${dragId === r.id ? s.kcardDragging : ''}`}
                      draggable={access.canDecide}
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', r.id);
                        setDragId(r.id);
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setOver(null);
                      }}
                    >
                      <div className={s.krow}>
                        <span className={s.kname}>{r.candidate_name}</span>
                        <ScoreValue score={r.ai_score} />
                      </div>
                      <span className={s.muted}>{r.job_title}</span>
                      <div className={s.krow}>
                        <BandPill band={r.ai_band} override={r.hr_recommendation} />
                        <span className={s.muted}>{relativeTime(r.applied_at)}</span>
                      </div>
                    </Link>
                  ))}
                  {!list.length ? <span className={s.muted} style={{ padding: '4px' }}>No candidates</span> : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {move ? (
        <StageModal
          application={{ id: move.row.id, stage: move.row.stage, ai_score: move.row.ai_score, candidate: { name: move.row.candidate_name, email: move.row.email } }}
          to={move.to}
          onClose={() => setMove(null)}
          onDone={async (msg) => {
            setMove(null);
            toast.success(msg);
            await load();
          }}
        />
      ) : null}
    </AppShell>
  );
}
