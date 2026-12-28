'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from '@/components/ui/AppLink';
import { CalendarClock } from 'lucide-react';
import AppShell from '@/components/AppShell';
import SegmentedToggle from '@/components/ui/SegmentedToggle';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { SkeletonList } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import type { HiringAccess } from '@/lib/hiring/access';
import type { InterviewRecord } from '@/lib/hiring/interviewStore';
import type { InterviewStatus } from '@/lib/hiring/pipeline';
import HiringNav from './HiringNav';
import { StagePill } from './Pills';
import { InterviewCard, InterviewModal } from './interviewUi';
import { useHiringOptions } from './useHiringOptions';
import { errorMessage, hx } from './hiringApi';
import s from './hiring.module.css';

type Scope = 'upcoming' | 'past' | 'all';

function dayKey(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

export default function HiringInterviewsView({ access }: { access: HiringAccess }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { options } = useHiringOptions();
  const [scope, setScope] = useState<Scope>('upcoming');
  const interviewer = access.level === 'interviewer';
  const [mine, setMine] = useState(interviewer);
  const [list, setList] = useState<InterviewRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rescheduling, setRescheduling] = useState<InterviewRecord | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await hx<{ interviews: InterviewRecord[] }>(`/api/hr/hiring/interviews?scope=${scope}${mine ? '&mine=1' : ''}`);
      setList(res.interviews);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [scope, mine]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- every setState in load() follows an await
    load();
  }, [load]);

  const groups = useMemo(() => {
    const m = new Map<string, InterviewRecord[]>();
    for (const iv of list || []) {
      const k = dayKey(iv.scheduled_at);
      m.set(k, [...(m.get(k) || []), iv]);
    }
    return [...m.entries()];
  }, [list]);

  async function setStatus(iv: InterviewRecord, status: InterviewStatus) {
    if (!(await confirm({ message: status === 'cancelled' ? 'Cancel this interview?' : status === 'no_show' ? 'Record that the candidate did not attend?' : 'Mark this interview completed?', danger: status === 'cancelled' }))) return;
    try {
      await hx(`/api/hr/hiring/interviews/${iv.id}`, { method: 'PATCH', json: { status } });
      toast.success('Interview updated');
      await load();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  return (
    <AppShell title={interviewer ? 'My interviews' : 'Interviews'} subtitle={interviewer ? 'Approve or reject candidates after your round, or ask HR to reschedule' : 'Scheduled interviews and interviewer decisions'}>
      <HiringNav access={access} />
      <div className={s.stack}>
        <div className={s.toolbar}>
          <SegmentedToggle<Scope>
            value={scope}
            onChange={setScope}
            options={[
              { value: 'upcoming', label: 'Upcoming' },
              { value: 'past', label: 'Past & completed' },
              { value: 'all', label: 'All' }
            ]}
          />
          {!interviewer ? (
            <label className={s.check}>
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only interviews I am on
            </label>
          ) : null}
        </div>
        {error ? (
          <ErrorState message={error} onRetry={load} />
        ) : !list ? (
          <SkeletonList rows={4} />
        ) : !list.length ? (
          <EmptyState icon={CalendarClock} title={scope === 'upcoming' ? 'No upcoming interviews' : 'No interviews'} message={interviewer ? 'HR will add you to interviews here.' : "Interviews are scheduled from a candidate's profile."} />
        ) : (
          groups.map(([day, items]) => (
            <section key={day} className={s.stack} style={{ gap: 8 }}>
              <h2 className={s.cardTitle}>{day}</h2>
              {items.map((iv) => (
                <div key={iv.id} className={s.card} style={{ padding: 12 }}>
                  <div className={s.krow} style={{ marginBottom: 8 }}>
                    <span>
                      <Link href={`/hr/hiring/candidates/${iv.application_id}`} className={s.kname}>{iv.candidate_name}</Link>{' '}
                      <span className={s.muted}>{iv.job_title} · {iv.job_code}</span>
                    </span>
                    {!interviewer ? <StagePill stage={iv.stage} /> : null}
                  </div>
                  <InterviewCard
                    interview={iv}
                    viewerId={access.userId}
                    canManage={access.canDecide}
                    showAll={!interviewer}
                    onChanged={async (msg) => {
                      toast.success(msg);
                      await load();
                    }}
                    onReschedule={access.canDecide ? setRescheduling : undefined}
                    onStatus={access.canDecide ? setStatus : undefined}
                  />
                </div>
              ))}
            </section>
          ))
        )}
      </div>
      {rescheduling ? (
        <InterviewModal
          applicationId={rescheduling.application_id}
          interview={rescheduling}
          people={(options?.users || []).map((u) => ({ id: u.id, name: u.name, designation: u.designation }))}
          candidateEmail=""
          onClose={() => setRescheduling(null)}
          onSaved={async (msg) => {
            setRescheduling(null);
            toast.success(msg);
            await load();
          }}
        />
      ) : null}
    </AppShell>
  );
}
