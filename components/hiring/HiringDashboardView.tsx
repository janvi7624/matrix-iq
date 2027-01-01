'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BriefcaseBusiness, CalendarClock, CheckCircle2, ClipboardList, Inbox, Plus, Sparkles, UserCheck, XCircle } from 'lucide-react';
import AppShell from '@/components/AppShell';
import CommonButton from '@/components/ui/CommonButton';
import StatCard from '@/components/ui/StatCard';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import Table, { type TableColumn } from '@/components/ui/Table';
import { SkeletonStatCards, SkeletonTable } from '@/components/ui/Skeleton';
import type { HiringDashboard } from '@/lib/hiring/dashboard';
import type { HiringAccess } from '@/lib/hiring/access';
import { BAND_LABEL, SOURCE_LABEL, STAGE_LABEL, type Band, type Stage, type Thresholds } from '@/lib/hiring/pipeline';
import HiringNav from './HiringNav';
import { BandPill, ScoreValue, StagePill } from './Pills';
import { errorMessage, formatDate, hx, relativeTime } from './hiringApi';
import s from './hiring.module.css';

// Hiring Dashboard: the numbers HR acts on, each one a link into the
// candidate list filtered to exactly those people.

const SERIES = '#257de0'; // categorical slot 1 (validated) — every chart here is one series
const AXIS = { fontSize: 11, fill: 'var(--mx-slate-500, #64748b)' };

interface Payload {
  dashboard: HiringDashboard;
  thresholds: Thresholds;
  access: HiringAccess;
}

function CountTooltip({ active, payload, noun }: { active?: boolean; payload?: { payload: { label: string; count: number } }[]; noun: string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className={s.tooltip}>
      <div className={s.tooltipTitle}>{p.label}</div>
      {p.count} {noun}
      {p.count === 1 ? '' : 's'}
    </div>
  );
}

export default function HiringDashboardView({ access }: { access: HiringAccess }) {
  const router = useRouter();
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await hx<Payload>('/api/hr/hiring/dashboard');
      setData(res);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- every setState in load() follows an await
    load();
  }, [load]);

  const go = (qs: string) => router.push(`/hr/hiring/candidates${qs ? `?${qs}` : ''}`);
  return (
    <AppShell title="Hiring" subtitle="Jobs, applications and AI-assisted screening">
      <HiringNav
        access={access}
        action={access.canManageJobs ? <CommonButton size="sm" variant="primary" leadingIcon={<Plus size={16} />} href="/hr/hiring/jobs?new=1">New job</CommonButton> : undefined}
      />
      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : !data ? (
        <div className={s.stack}>
          <SkeletonStatCards count={8} />
          <SkeletonTable rows={5} columns={5} />
        </div>
      ) : (
        <DashboardBody data={data} go={go} open={(id) => router.push(`/hr/hiring/candidates/${id}`)} />
      )}
    </AppShell>
  );
}

function DashboardBody({ data, go, open }: { data: Payload; go: (qs: string) => void; open: (id: string) => void }) {
  const d = data.dashboard;
  const a = d.applications;
  const t = data.thresholds;
  const daily = d.daily.map((x) => ({ ...x, label: formatDate(x.day), short: new Date(`${x.day}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }) }));
  const stageRows = d.byStage.filter((x) => x.count > 0 || ['received', 'hr_review', 'shortlisted', 'interview', 'selected', 'hired'].includes(x.stage)).map((x) => ({ ...x, label: STAGE_LABEL[x.stage] }));
  const sourceRows = d.bySource.map((x) => ({ ...x, label: SOURCE_LABEL[x.source as keyof typeof SOURCE_LABEL] || x.source }));
  const bandCount = (b: Band | 'unscored') => d.byBand.find((x) => x.band === b)?.count ?? 0;

  if (!d.jobs.total && !a.total) {
    return (
      <EmptyState
        icon={BriefcaseBusiness}
        title="No jobs yet"
        message="Create a job, publish it, and share its application link or connect your website. Applications and AI screening results appear here."
      />
    );
  }

  const recentColumns: TableColumn<HiringDashboard['recent'][number]>[] = [
    { key: 'c', header: 'Candidate', render: (r) => <strong>{r.candidate}</strong> },
    { key: 'j', header: 'Job', render: (r) => r.job_title },
    { key: 's', header: 'Stage', render: (r) => <StagePill stage={r.stage} /> },
    { key: 'm', header: 'AI match', render: (r) => <span className={s.actions}><ScoreValue score={r.ai_score} /> <BandPill band={r.ai_band} /></span> },
    { key: 'a', header: 'Applied', render: (r) => <span className={s.muted}>{relativeTime(r.applied_at)}</span> }
  ];

  return (
    <div className={s.stack}>
      <div className={s.stats}>
        <StatCard label="Active jobs" value={d.jobs.active} sub={`${d.jobs.vacancies} open positions · ${d.jobs.draft} draft`} icon={<BriefcaseBusiness size={18} />} href="/hr/hiring/jobs?status=active" />
        <StatCard label="Applications" value={a.total} sub={`${a.last30} in the last 30 days`} icon={<Inbox size={18} />} onClick={() => go('')} />
        <StatCard label="Awaiting HR review" value={a.pendingReview} sub="Screened, needs a decision" tone="warning" icon={<ClipboardList size={18} />} onClick={() => go('stage=hr_review')} />
        <StatCard label="Shortlisted" value={a.shortlisted} icon={<UserCheck size={18} />} tone="info" onClick={() => go('stage=shortlisted')} />
        <StatCard label="In interviews" value={a.interview} sub={`${d.upcomingInterviews} upcoming interview${d.upcomingInterviews === 1 ? '' : 's'}`} icon={<CalendarClock size={18} />} tone="accent" onClick={() => go('stage=interview')} />
        <StatCard label="Selected / hired" value={a.selected + a.hired} sub={`${a.hired} hired`} icon={<CheckCircle2 size={18} />} tone="success" onClick={() => go('stage=selected')} />
        <StatCard label="Rejected" value={a.rejected} sub={`${a.onHold} on hold · ${a.withdrawn} withdrawn`} icon={<XCircle size={18} />} onClick={() => go('stage=rejected')} />
        <StatCard label="Average AI score" value={a.averageScore === null ? '—' : Math.round(a.averageScore)} sub={`${a.analyzed} analysed`} icon={<Sparkles size={18} />} onClick={() => go('sort=score_desc')} />
      </div>

      <section className={s.card} aria-labelledby="bands-title">
        <div className={s.cardHead}>
          <div>
            <h2 className={s.cardTitle} id="bands-title">Match quality</h2>
            <p className={s.cardSub}>
              The AI&apos;s advisory band for each candidate, or HR&apos;s where HR overrode it — {BAND_LABEL.strong} {t.strong}+ · {BAND_LABEL.potential} {t.potential}–{t.strong - 1} · {BAND_LABEL.low} below {t.potential}. HR makes every decision.
            </p>
          </div>
        </div>
        <div className={s.stats}>
          <StatCard size="compact" label={BAND_LABEL.strong} value={bandCount('strong')} tone="success" onClick={() => go('band=strong')} />
          <StatCard size="compact" label={BAND_LABEL.potential} value={bandCount('potential')} tone="warning" onClick={() => go('band=potential')} />
          <StatCard size="compact" label={BAND_LABEL.low} value={bandCount('low')} tone="danger" onClick={() => go('band=low')} />
          <StatCard size="compact" label="Not scored yet" value={bandCount('unscored')} onClick={() => go('band=unscored')} />
        </div>
      </section>

      <div className={s.grid2}>
        <section className={s.card} aria-labelledby="daily-title">
          <div className={s.cardHead}>
            <div>
              <h2 className={s.cardTitle} id="daily-title">Applications per day</h2>
              <p className={s.cardSub}>Last 30 days</p>
            </div>
          </div>
          <div className={s.chartBox} role="img" aria-label={`Applications per day for the last 30 days, ${a.last30} in total`}>
            <ResponsiveContainer>
              <BarChart data={daily} margin={{ top: 6, right: 6, bottom: 0, left: -18 }} barCategoryGap={2}>
                <CartesianGrid vertical={false} stroke="var(--mx-border, #e2e8f0)" />
                <XAxis dataKey="short" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={18} />
                <YAxis allowDecimals={false} tick={AXIS} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: 'var(--mx-slate-100, #f1f5f9)' }} content={<CountTooltip noun="application" />} />
                <Bar dataKey="count" fill={SERIES} radius={[4, 4, 0, 0]} maxBarSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className={s.card} aria-labelledby="stage-title">
          <div className={s.cardHead}>
            <div>
              <h2 className={s.cardTitle} id="stage-title">Pipeline</h2>
              <p className={s.cardSub}>Applications at each stage — click a bar to see them</p>
            </div>
          </div>
          <div className={s.chartBox}>
            <ResponsiveContainer>
              <BarChart data={stageRows} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 8 }} barCategoryGap={4}>
                <CartesianGrid horizontal={false} stroke="var(--mx-border, #e2e8f0)" />
                <XAxis type="number" allowDecimals={false} tick={AXIS} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="label" width={96} tick={AXIS} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: 'var(--mx-slate-100, #f1f5f9)' }} content={<CountTooltip noun="application" />} />
                <Bar dataKey="count" fill={SERIES} radius={[0, 4, 4, 0]} maxBarSize={18} cursor="pointer" onClick={(entry: unknown) => go(`stage=${(entry as { stage: Stage }).stage}`)} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      <div className={s.grid2}>
        <section className={s.card} aria-labelledby="jobs-title">
          <div className={s.cardHead}>
            <h2 className={s.cardTitle} id="jobs-title">Top jobs</h2>
          </div>
          {d.topJobs.length ? (
            <Table
              rows={d.topJobs}
              rowKey={(r) => r.id}
              onRowClick={(r) => go(`jobId=${r.id}`)}
              columns={[
                { key: 't', header: 'Job', render: (r) => <span><strong>{r.title}</strong> <span className={s.muted}>{r.job_code}</span></span> },
                { key: 'a', header: 'Applications', render: (r) => r.applications },
                { key: 's', header: 'Shortlisted', render: (r) => r.shortlisted },
                { key: 'v', header: 'Avg AI score', render: (r) => <ScoreValue score={r.avg_score} /> }
              ]}
            />
          ) : (
            <p className={s.muted}>No applications yet.</p>
          )}
        </section>

        <section className={s.card} aria-labelledby="source-title">
          <div className={s.cardHead}>
            <div>
              <h2 className={s.cardTitle} id="source-title">Where candidates come from</h2>
              <p className={s.cardSub}>Applications by source</p>
            </div>
          </div>
          {sourceRows.length ? (
            <div className={s.chartBox}>
              <ResponsiveContainer>
                <BarChart data={sourceRows} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 8 }} barCategoryGap={4}>
                  <CartesianGrid horizontal={false} stroke="var(--mx-border, #e2e8f0)" />
                  <XAxis type="number" allowDecimals={false} tick={AXIS} tickLine={false} axisLine={false} />
                  <YAxis type="category" dataKey="label" width={110} tick={AXIS} tickLine={false} axisLine={false} />
                  <Tooltip cursor={{ fill: 'var(--mx-slate-100, #f1f5f9)' }} content={<CountTooltip noun="application" />} />
                  <Bar dataKey="count" fill={SERIES} radius={[0, 4, 4, 0]} maxBarSize={18} cursor="pointer" onClick={(entry: unknown) => go(`source=${(entry as { source: string }).source}`)} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className={s.muted}>No applications yet.</p>
          )}
        </section>
      </div>

      <section className={s.card} aria-labelledby="recent-title">
        <div className={s.cardHead}>
          <h2 className={s.cardTitle} id="recent-title">Latest applications</h2>
          <button type="button" className={s.linkBtn} onClick={() => go('')}>View all</button>
        </div>
        <Table rows={d.recent} rowKey={(r) => r.id} columns={recentColumns} onRowClick={(r) => open(r.id)} empty={<p className={s.muted}>No applications yet.</p>} />
      </section>
    </div>
  );
}
