'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from '@/components/ui/AppLink';
import { CalendarPlus, Download, ExternalLink, FileText, Mail, Phone, RefreshCw, ShieldAlert, Sparkles, Trash2 } from 'lucide-react';
import AppShell from '@/components/AppShell';
import PageBackButton from '@/components/ui/PageBackButton';
import rd from '@/components/tmsRecordDetail.module.css';
import Modal, { ModalCancelButton, ModalOkButton } from '@/components/ui/Modal';
import CommonButton from '@/components/ui/CommonButton';
import ErrorState from '@/components/ui/ErrorState';
import { SkeletonDetail } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import type { HiringAccess } from '@/lib/hiring/access';
import type { ApplicationDetail } from '@/lib/hiring/applicationStore';
import type { InterviewRecord } from '@/lib/hiring/interviewStore';
import {
  AI_ADVISORY_NOTE,
  AI_STATUS_LABEL,
  BANDS,
  BAND_LABEL,
  DECISION_LABEL,
  EMAIL_KIND_LABEL,
  SOURCE_LABEL,
  STAGE_LABEL,
  allowedTransitions,
  decisionOf,
  type Band,
  type CandidateEmailKind,
  type InterviewStatus,
  type Stage,
  type Thresholds
} from '@/lib/hiring/pipeline';
import HiringNav from './HiringNav';
import { BandPill, Pill, ScoreValue, StagePill } from './Pills';
import { InterviewCard, InterviewModal } from './interviewUi';
import StageModal, { STAGE_ACTION } from './StageModal';
import { useHiringOptions } from './useHiringOptions';
import { errorMessage, formatDate, formatDateTime, hx, relativeTime } from './hiringApi';
import s from './hiring.module.css';

interface Payload {
  application: ApplicationDetail;
  interviews: InterviewRecord[];
  access: HiringAccess;
  thresholds: Thresholds;
}

type Tab = 'overview' | 'analysis' | 'resume' | 'interviews' | 'notes' | 'activity' | 'emails' | 'other';


const RING_BG: Record<Band, string> = { strong: 'var(--mx-green-200, #bbf7d0)', potential: 'var(--mx-amber-200, #fde68a)', low: 'var(--mx-red-200, #fecaca)' };
const RING_EDGE: Record<Band, string> = { strong: 'var(--mx-green-600, #16a34a)', potential: 'var(--mx-amber-500, #f59e0b)', low: '#dc2626' };
const RING_FG: Record<Band, string> = { strong: 'var(--mx-green-800, #166534)', potential: 'var(--mx-amber-800, #92400e)', low: 'var(--mx-red-800, #991b1b)' };

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
}

function ScoreBar({ label, value }: { label: string; value: number }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className={s.bar}>
      <span>{label}</span>
      <div className={s.barTrack} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-label={`${label} score`}>
        <div className={s.barFill} style={{ width: `${v}%` }} />
      </div>
      <span className={s.barValue}>{v}</span>
    </div>
  );
}

function BulletList({ items, empty }: { items: string[]; empty: string }) {
  if (!items.length) return <p className={s.muted}>{empty}</p>;
  return (
    <ul className={s.list}>
      {items.map((x, i) => (
        <li key={i}>{x}</li>
      ))}
    </ul>
  );
}

export default function CandidateProfileView({ access, applicationId }: { access: HiringAccess; applicationId: string }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { options } = useHiringOptions();
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [stageTo, setStageTo] = useState<Stage | null>(null);
  const [overriding, setOverriding] = useState(false);
  const [scheduling, setScheduling] = useState<InterviewRecord | 'new' | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await hx<Payload>(`/api/hr/hiring/applications/${applicationId}`);
      setData(res);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [applicationId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- every setState in load() follows an await
    load();
  }, [load]);

  // While the AI is still working, look again every few seconds.
  const aiStatus = data?.application.ai_status;
  useEffect(() => {
    if (aiStatus !== 'pending' && aiStatus !== 'processing') return;
    const t = setTimeout(() => void load(), 5000);
    return () => clearTimeout(t);
  }, [aiStatus, load, data]);

  async function rerun() {
    if (!(await confirm({ title: 'Re-run AI analysis', message: 'Analyse this resume again against the current job description? The new result replaces the current one; earlier results stay in the history.', confirmLabel: 'Re-run' }))) return;
    setAnalyzing(true);
    try {
      const r = await hx<{ status: string; reason: string; score?: number }>(`/api/hr/hiring/applications/${applicationId}/analyze`, { method: 'POST' });
      if (r.status === 'completed') toast.success(`Analysis complete — score ${r.score}`);
      else toast.error(r.reason || `Analysis ${r.status}`);
      await load();
      setTab('analysis');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setAnalyzing(false);
    }
  }

  async function setInterviewStatus(iv: InterviewRecord, status: InterviewStatus) {
    const labels: Record<InterviewStatus, string> = { completed: 'Mark this interview completed?', no_show: 'Record that the candidate did not attend?', cancelled: 'Cancel this interview? Interviewers are not emailed automatically — tell them yourself.', scheduled: '' };
    if (!(await confirm({ message: labels[status], danger: status === 'cancelled' }))) return;
    try {
      await hx(`/api/hr/hiring/interviews/${iv.id}`, { method: 'PATCH', json: { status } });
      toast.success('Interview updated');
      await load();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  async function interviewChanged(message: string) {
    toast.success(message);
    await load();
  }

  // Interviewers come here from their interview list and go back there.
  const back = access.level === 'interviewer' ? { route: '/hr/hiring/interviews', label: 'Back to interviews' } : { route: '/hr/hiring/candidates', label: 'Back to candidates' };

  if (error) {
    return (
      <AppShell title="Candidate" subtitle="">
        <HiringNav access={access} />
        <div className={rd.topBar}>
          <PageBackButton fallbackRoute={back.route} label={back.label} />
        </div>
        <ErrorState message={error} onRetry={load} />
      </AppShell>
    );
  }
  if (!data) {
    return (
      <AppShell title="Candidate" subtitle="Loading…">
        <HiringNav access={access} />
        <div className={rd.topBar}>
          <PageBackButton fallbackRoute={back.route} label={back.label} />
        </div>
        <SkeletonDetail />
      </AppShell>
    );
  }

  const a = data.application;
  const c = a.candidate;
  const canDecide = data.access.canDecide;
  const next = allowedTransitions(a.stage);
  const shownBand = a.hr_recommendation || a.ai_band;
  const people = (options?.users || []).map((u) => ({ id: u.id, name: u.name, designation: u.designation }));

  if (data.access.level === 'interviewer') {
    return (
      <InterviewerProfile
        data={data}
        applicationId={applicationId}
        back={back}
        onChanged={interviewChanged}
      />
    );
  }

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: 'overview', label: 'Overview' },
    { key: 'analysis', label: 'AI analysis' },
    { key: 'resume', label: 'Resume' },
    { key: 'interviews', label: 'Interviews', count: data.interviews.length },
    { key: 'notes', label: 'Notes', count: a.notes.length },
    { key: 'activity', label: 'Activity' },
    { key: 'emails', label: 'Emails', count: a.emails.length },
    { key: 'other', label: 'Other applications', count: a.other_applications.length }
  ];

  return (
    <AppShell title={c.name || 'Candidate'} subtitle={`${a.job.title} · ${a.job.job_code}`}>
      <HiringNav access={data.access} />
      <div className={rd.topBar}>
        <PageBackButton fallbackRoute={back.route} label={back.label} />
      </div>
      <div className={s.stack}>
        <section className={s.card}>
          <div className={s.profileHead}>
            <div className={s.avatar} aria-hidden>{initials(c.name) || '?'}</div>
            <div style={{ flex: 1, minWidth: 240 }}>
              <h1 className={s.profileName}>{c.name}</h1>
              <p className={s.muted} style={{ fontSize: 13 }}>
                {[c.current_title, c.current_company, c.total_experience !== null ? `${c.total_experience} years experience` : '', c.location].filter(Boolean).join(' · ') || '—'}
              </p>
              <div className={s.actions} style={{ marginTop: 8, gap: 14 }}>
                <a className={s.small} href={`mailto:${c.email}`}><Mail size={13} aria-hidden /> {c.email}</a>
                {c.phone ? <a className={s.small} href={`tel:${c.phone}`}><Phone size={13} aria-hidden /> {c.phone}</a> : null}
                {c.linkedin_url ? <a className={s.small} href={c.linkedin_url} target="_blank" rel="noopener noreferrer">LinkedIn <ExternalLink size={11} aria-hidden /></a> : null}
                {c.portfolio_url ? <a className={s.small} href={c.portfolio_url} target="_blank" rel="noopener noreferrer">Portfolio <ExternalLink size={11} aria-hidden /></a> : null}
              </div>
              <div className={s.actions} style={{ marginTop: 10 }}>
                <StagePill stage={a.stage} />
                <BandPill band={a.ai_band} override={a.hr_recommendation} />
                <span className={s.muted}>
                  Applied {formatDateTime(a.applied_at)} via {SOURCE_LABEL[a.source] || a.source}
                  {a.connector_name ? ` (${a.connector_name})` : ''} · <Link href={`/hr/hiring/jobs/${a.job.id}`}>{a.job.title}</Link>
                </span>
              </div>
            </div>
            <div className={s.scoreRing} style={{
                background: shownBand ? RING_BG[shownBand] : 'var(--mx-slate-100)',
                color: shownBand ? RING_FG[shownBand] : 'var(--mx-slate-600)',
                boxShadow: `inset 0 0 0 3px ${shownBand ? RING_EDGE[shownBand] : 'var(--mx-slate-300, #cbd5e1)'}`
              }} title="AI overall match score (advisory)">
              {a.ai_score === null ? '—' : Math.round(a.ai_score)}
            </div>
          </div>
          {canDecide ? (
            <div className={s.actions} style={{ marginTop: 14, borderTop: '1px solid var(--mx-border)', paddingTop: 12 }}>
              {next
                .filter((st) => st !== 'interview')
                .map((st) => (
                  <CommonButton
                    key={st}
                    size="sm"
                    variant={st === 'rejected' ? 'destructive' : st === 'shortlisted' || st === 'selected' || st === 'hired' ? 'primary' : 'outlined'}
                    onClick={() => setStageTo(st)}
                  >
                    {STAGE_ACTION[st] || STAGE_LABEL[st]}
                  </CommonButton>
                ))}
              {next.includes('interview') || a.stage === 'interview' ? (
                <CommonButton size="sm" variant="outlined" leadingIcon={<CalendarPlus size={14} />} onClick={() => setScheduling('new')} disabled={!options}>
                  Schedule interview
                </CommonButton>
              ) : null}
              <CommonButton size="sm" variant="ghost" leadingIcon={<ShieldAlert size={14} />} onClick={() => setOverriding(true)}>
                Override AI
              </CommonButton>
              <CommonButton size="sm" variant="ghost" leadingIcon={<RefreshCw size={14} />} onClick={rerun} loading={analyzing} disabled={analyzing || a.ai_status === 'processing'}>
                Re-run AI
              </CommonButton>
            </div>
          ) : null}
        </section>

        <div>
          <div className={s.tabs} role="tablist">
            {tabs.map((t) => (
              <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={`${s.tab} ${tab === t.key ? s.tabActive : ''}`} onClick={() => setTab(t.key)}>
                {t.label}
                {t.count ? <span className={s.tabCount}>{t.count}</span> : null}
              </button>
            ))}
          </div>

          {tab === 'overview' ? <Overview a={a} interviews={data.interviews} thresholds={data.thresholds} onTab={setTab} /> : null}
          {tab === 'analysis' ? <AnalysisTab a={a} thresholds={data.thresholds} /> : null}
          {tab === 'resume' ? <ResumeTab a={a} applicationId={applicationId} /> : null}
          {tab === 'interviews' ? (
            <section className={s.card}>
              <div className={s.cardHead}>
                <h2 className={s.cardTitle}>Interviews</h2>
                {canDecide ? (
                  <CommonButton size="sm" variant="outlined" leadingIcon={<CalendarPlus size={14} />} onClick={() => setScheduling('new')} disabled={!options || ['rejected', 'withdrawn', 'hired'].includes(a.stage)}>
                    Schedule interview
                  </CommonButton>
                ) : null}
              </div>
              {data.interviews.length ? (
                <div className={s.stack} style={{ gap: 10 }}>
                  {data.interviews.map((iv) => (
                    <InterviewCard
                      key={iv.id}
                      interview={iv}
                      viewerId={data.access.userId}
                      canManage={canDecide}
                      onChanged={interviewChanged}
                      onReschedule={(x) => setScheduling(x)}
                      onStatus={setInterviewStatus}
                    />
                  ))}
                </div>
              ) : (
                <p className={s.muted}>No interviews scheduled.</p>
              )}
            </section>
          ) : null}
          {tab === 'notes' ? <NotesTab a={a} access={data.access} onChanged={load} /> : null}
          {tab === 'activity' ? <ActivityTab a={a} /> : null}
          {tab === 'emails' ? <EmailsTab a={a} /> : null}
          {tab === 'other' ? (
            <section className={s.card}>
              <h2 className={s.cardTitle} style={{ marginBottom: 10 }}>Other applications from {c.first_name || c.name}</h2>
              {a.other_applications.length ? (
                <ul className={s.timeline}>
                  {a.other_applications.map((o) => (
                    <li key={o.id}>
                      <div>
                        <Link className={s.timeTitle} href={`/hr/hiring/candidates/${o.id}`}>{o.job_title}</Link> <span className={s.muted}>{o.job_code}</span>
                        <div className={s.actions} style={{ marginTop: 4 }}>
                          <StagePill stage={o.stage} /> <ScoreValue score={o.ai_score} /> <span className={s.timeMeta}>Applied {formatDate(o.applied_at)}</span>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={s.muted}>This is their only application you can see.</p>
              )}
            </section>
          ) : null}
        </div>
      </div>

      {stageTo ? (
        <StageModal
          application={a}
          to={stageTo}
          onClose={() => setStageTo(null)}
          onDone={async (msg) => {
            setStageTo(null);
            toast.success(msg);
            await load();
          }}
        />
      ) : null}
      {overriding ? (
        <OverrideModal
          application={a}
          onClose={() => setOverriding(false)}
          onDone={async () => {
            setOverriding(false);
            toast.success('Recommendation updated');
            await load();
          }}
        />
      ) : null}
      {scheduling ? (
        <InterviewModal
          applicationId={applicationId}
          interview={scheduling === 'new' ? null : scheduling}
          people={people}
          candidateEmail={c.email}
          onClose={() => setScheduling(null)}
          onSaved={async (msg) => {
            setScheduling(null);
            toast.success(msg);
            setTab('interviews');
            await load();
          }}
        />
      ) : null}
    </AppShell>
  );
}

/**
 * What an interviewer sees of a candidate: who they are meeting, for which
 * job, the resume, and their own interview rounds with Approve / Reject /
 * Request reschedule. No AI score, contact details, pipeline or HR actions —
 * the API does not send those to interviewers either (interviewerView).
 */
function InterviewerProfile({
  data,
  applicationId,
  back,
  onChanged
}: {
  data: Payload;
  applicationId: string;
  back: { route: string; label: string };
  onChanged: (message: string) => Promise<void>;
}) {
  const a = data.application;
  const c = a.candidate;
  return (
    <AppShell title={c.name || 'Candidate'} subtitle={`${a.job.title} · ${a.job.job_code}`}>
      <HiringNav access={data.access} />
      <div className={rd.topBar}>
        <PageBackButton fallbackRoute={back.route} label={back.label} />
      </div>
      <div className={s.stack}>
        <section className={s.card}>
          <div className={s.profileHead}>
            <div className={s.avatar} aria-hidden>{initials(c.name) || '?'}</div>
            <div style={{ flex: 1, minWidth: 240 }}>
              <h1 className={s.profileName}>{c.name}</h1>
              <p className={s.muted} style={{ fontSize: 13 }}>
                {[c.current_title, c.current_company, c.total_experience !== null ? `${c.total_experience} years experience` : ''].filter(Boolean).join(' · ') || '—'}
              </p>
              <p className={s.muted} style={{ marginTop: 6 }}>
                Interviewing for <strong>{a.job.title}</strong> · {a.job.job_code}{a.job.department ? ` · ${a.job.department}` : ''}
              </p>
              {c.skills.length ? <p className={s.small} style={{ marginTop: 6 }}>Skills: {c.skills.join(', ')}</p> : null}
            </div>
          </div>
        </section>

        <section className={s.card}>
          <div className={s.cardHead}>
            <h2 className={s.cardTitle}>Your interviews</h2>
          </div>
          {data.interviews.length ? (
            <div className={s.stack} style={{ gap: 10 }}>
              {data.interviews.map((iv) => (
                <InterviewCard key={iv.id} interview={iv} viewerId={data.access.userId} canManage={false} showAll={false} onChanged={onChanged} />
              ))}
            </div>
          ) : (
            <p className={s.muted}>You are not on any interview for this candidate.</p>
          )}
        </section>

        <ResumeTab a={a} applicationId={applicationId} />
      </div>
    </AppShell>
  );
}

function AiStatusNotice({ a }: { a: ApplicationDetail }) {
  if (a.ai_status === 'completed') return null;
  const busy = a.ai_status === 'pending' || a.ai_status === 'processing';
  return (
    <div className={`${s.notice} ${a.ai_status === 'failed' ? s.noticeDanger : a.ai_status === 'skipped' ? s.noticeWarn : ''}`} role="status">
      <strong>{AI_STATUS_LABEL[a.ai_status] || a.ai_status}.</strong>{' '}
      {busy ? 'The resume is being analysed — this page refreshes automatically.' : a.ai_error || 'No AI analysis is available for this application.'}
    </div>
  );
}

/** HR's at-a-glance view of what interviewers answered and any open reschedule request. */
function InterviewDecisions({ interviews, onTab }: { interviews: InterviewRecord[]; onTab: (t: Tab) => void }) {
  const rows = interviews.flatMap((iv) =>
    iv.interviewers
      .filter((p) => p.submitted_at || (p.reschedule && iv.status === 'scheduled'))
      .map((p) => ({ iv, p, decision: p.recommendation ? decisionOf(p.recommendation) : '' }))
  );
  if (!rows.length) return null;
  return (
    <section className={s.card}>
      <div className={s.cardHead}>
        <h2 className={s.cardTitle}>Interviewer decisions</h2>
        <button type="button" className={s.linkBtn} onClick={() => onTab('interviews')}>All interviews</button>
      </div>
      <ul className={s.list} style={{ gap: 8 }}>
        {rows.map(({ iv, p, decision }) => (
          <li key={`${iv.id}-${p.user_id}`}>
            <strong>{p.name}</strong> <span className={s.muted}>· {iv.round_name}</span>{' '}
            {decision ? <Pill tone={decision === 'rejected' ? 'danger' : 'success'}>{DECISION_LABEL[decision]}</Pill> : null}{' '}
            {p.reschedule && iv.status === 'scheduled' ? <Pill tone="warning">Asked to reschedule → {formatDateTime(p.reschedule.proposed_at)}</Pill> : null}
            {p.feedback ? <p className={s.prose} style={{ marginTop: 4 }}>{p.feedback}</p> : null}
            {p.reschedule && iv.status === 'scheduled' && p.reschedule.note ? <p className={s.muted} style={{ marginTop: 4 }}>{p.reschedule.note}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Overview({ a, interviews, thresholds, onTab }: { a: ApplicationDetail; interviews: InterviewRecord[]; thresholds: Thresholds; onTab: (t: Tab) => void }) {
  const an = a.analysis;
  const answers = a.answers as Record<string, unknown>;
  const skills = a.candidate.skills.length ? a.candidate.skills : Array.isArray(answers.skills) ? (answers.skills as string[]) : [];
  return (
    <div className={s.split}>
      <div className={s.stack}>
        <InterviewDecisions interviews={interviews} onTab={onTab} />
        <AiStatusNotice a={a} />
        {an ? (
          <section className={s.card}>
            <div className={s.cardHead}>
              <div>
                <h2 className={s.cardTitle}><Sparkles size={14} aria-hidden /> AI summary</h2>
                <p className={s.cardSub}>{AI_ADVISORY_NOTE}</p>
              </div>
              <button type="button" className={s.linkBtn} onClick={() => onTab('analysis')}>Full analysis</button>
            </div>
            <p className={s.prose}>{an.summary}</p>
            <div className={s.bars} style={{ marginTop: 14 }}>
              <ScoreBar label="Skills" value={an.skills_score} />
              <ScoreBar label="Experience" value={an.experience_score} />
              <ScoreBar label="Qualifications" value={an.qualification_score} />
            </div>
            <p className={s.muted} style={{ marginTop: 10 }}>
              {BAND_LABEL.strong} {thresholds.strong}+ · {BAND_LABEL.potential} {thresholds.potential}–{thresholds.strong - 1} · {BAND_LABEL.low} below {thresholds.potential}
            </p>
          </section>
        ) : null}
        {a.hr_recommendation ? (
          <div className={`${s.notice} ${s.noticeWarn}`}>
            <strong>HR override: {BAND_LABEL[a.hr_recommendation]}</strong> — {a.hr_override_reason}
            <div className={s.muted}>by {a.hr_override_by_name || 'HR'} · {formatDateTime(a.hr_override_at)}</div>
          </div>
        ) : null}
        {a.cover_letter ? (
          <section className={s.card}>
            <h2 className={s.cardTitle} style={{ marginBottom: 8 }}>Cover letter</h2>
            <p className={s.prose}>{a.cover_letter}</p>
          </section>
        ) : null}
        {typeof answers.experience_summary === 'string' && answers.experience_summary ? (
          <section className={s.card}>
            <h2 className={s.cardTitle} style={{ marginBottom: 8 }}>Experience summary (from the application)</h2>
            <p className={s.prose}>{answers.experience_summary}</p>
          </section>
        ) : null}
      </div>
      <section className={s.card}>
        <dl className={s.kv}>
          <dt>Stage</dt>
          <dd>{STAGE_LABEL[a.stage]} <span className={s.muted}>since {relativeTime(a.stage_changed_at)}</span></dd>
          <dt>Experience</dt>
          <dd>{a.candidate.total_experience !== null ? `${a.candidate.total_experience} years` : '—'}</dd>
          <dt>Qualification</dt>
          <dd>{a.candidate.highest_qualification || '—'}</dd>
          <dt>Notice period</dt>
          <dd>{a.notice_period || '—'}</dd>
          <dt>Expected salary</dt>
          <dd>{a.expected_salary || '—'}</dd>
          <dt>Source</dt>
          <dd>{SOURCE_LABEL[a.source] || a.source}{a.connector_name ? ` — ${a.connector_name}` : ''}</dd>
          {a.decided_at ? (
            <>
              <dt>Decided by</dt>
              <dd>{a.decided_by_name || '—'} · {formatDateTime(a.decided_at)}</dd>
            </>
          ) : null}
        </dl>
        {skills.length ? (
          <>
            <h3 className={s.cardTitle} style={{ margin: '16px 0 8px' }}>Skills</h3>
            <div className={s.chips}>{skills.map((k) => <span key={k} className={s.chip}>{k}</span>)}</div>
          </>
        ) : null}
      </section>
    </div>
  );
}

function AnalysisTab({ a, thresholds }: { a: ApplicationDetail; thresholds: Thresholds }) {
  const an = a.analysis;
  if (!an) {
    return (
      <div className={s.stack}>
        <AiStatusNotice a={a} />
        <div className={s.notice}>{AI_ADVISORY_NOTE}</div>
      </div>
    );
  }
  return (
    <div className={s.stack}>
      <div className={s.notice}>{AI_ADVISORY_NOTE}</div>
      <div className={s.grid2}>
        <section className={s.card}>
          <div className={s.cardHead}>
            <div>
              <h2 className={s.cardTitle}>Match scores</h2>
              <p className={s.cardSub}>
                Overall {Math.round(an.overall_score)} — <span style={{ color: RING_FG[an.band] }}>{BAND_LABEL[an.band]}</span> (Strong {thresholds.strong}+, Potential {thresholds.potential}+)
              </p>
            </div>
          </div>
          <div className={s.bars}>
            <ScoreBar label="Overall" value={an.overall_score} />
            <ScoreBar label="Skills" value={an.skills_score} />
            <ScoreBar label="Experience" value={an.experience_score} />
            <ScoreBar label="Qualifications" value={an.qualification_score} />
          </div>
          {an.scoring && typeof an.scoring === 'object' && 'weights' in an.scoring ? (
            <p className={s.muted} style={{ marginTop: 10 }}>
              Overall = weighted: skills {(an.scoring as { weights: { skills: number } }).weights.skills}%, experience {(an.scoring as { weights: { experience: number } }).weights.experience}%, qualifications {(an.scoring as { weights: { qualification: number } }).weights.qualification}%.
            </p>
          ) : null}
        </section>
        <section className={s.card}>
          <h2 className={s.cardTitle} style={{ marginBottom: 8 }}>Summary</h2>
          <p className={s.prose}>{an.summary}</p>
          {an.recommendation ? (
            <>
              <h3 className={s.cardTitle} style={{ margin: '14px 0 6px' }}>AI recommendation (advisory)</h3>
              <p className={s.prose}>{an.recommendation}</p>
            </>
          ) : null}
        </section>
      </div>
      <div className={s.grid2}>
        <section className={s.card}>
          <h2 className={s.cardTitle} style={{ marginBottom: 8 }}>Matching skills</h2>
          {an.matched_skills.length ? <div className={s.chips}>{an.matched_skills.map((k) => <span key={k} className={`${s.chip} ${s.chipGood}`}>{k}</span>)}</div> : <p className={s.muted}>None found.</p>}
          <h2 className={s.cardTitle} style={{ margin: '14px 0 8px' }}>Missing skills</h2>
          {an.missing_skills.length ? <div className={s.chips}>{an.missing_skills.map((k) => <span key={k} className={`${s.chip} ${s.chipBad}`}>{k}</span>)}</div> : <p className={s.muted}>No required skills missing.</p>}
        </section>
        <section className={s.card}>
          <h2 className={s.cardTitle} style={{ marginBottom: 8 }}>Strengths</h2>
          <BulletList items={an.strengths} empty="None noted." />
        </section>
        <section className={s.card}>
          <h2 className={s.cardTitle} style={{ marginBottom: 8 }}>Experience gaps</h2>
          <BulletList items={an.experience_gaps} empty="None noted." />
        </section>
        <section className={s.card}>
          <h2 className={s.cardTitle} style={{ marginBottom: 8 }}>Points to verify</h2>
          <BulletList items={an.concerns} empty="None noted." />
        </section>
      </div>
      <section className={s.card}>
        <h2 className={s.cardTitle} style={{ marginBottom: 8 }}>Analysis history</h2>
        <ul className={s.timeline}>
          {a.analysis_history.map((h) => (
            <li key={h.id}>
              <div>
                <span className={s.timeTitle}>{Math.round(h.overall_score)} — {BAND_LABEL[h.band]}</span>
                {h.id === an.id ? <> <Pill tone="info">Current</Pill></> : null}
                <div className={s.timeMeta}>{formatDateTime(h.created_at)} · {h.provider} {h.model}</div>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function ResumeTab({ a, applicationId }: { a: ApplicationDetail; applicationId: string }) {
  const isPdf = a.resume_mime === 'application/pdf' || /\.pdf$/i.test(a.resume_name);
  return (
    <section className={s.card}>
      <div className={s.cardHead}>
        <div>
          <h2 className={s.cardTitle}><FileText size={14} aria-hidden /> {a.resume_name || 'Resume'}</h2>
          <p className={s.cardSub}>{a.resume_size ? `${(a.resume_size / 1024).toFixed(0)} KB` : ''} · Text extracted for preview and AI screening</p>
        </div>
        <div className={s.actions}>
          {isPdf ? (
            <CommonButton size="sm" variant="outlined" native href={`/api/hr/hiring/applications/${applicationId}/resume`} target="_blank" rel="noopener" leadingIcon={<ExternalLink size={14} />}>
              Open PDF
            </CommonButton>
          ) : null}
          <CommonButton size="sm" variant="outlined" native href={`/api/hr/hiring/applications/${applicationId}/resume?download=1`} leadingIcon={<Download size={14} />}>
            Download
          </CommonButton>
        </div>
      </div>
      {a.resume_text ? <div className={s.resume}>{a.resume_text}</div> : <p className={s.muted}>No text could be read from this file (it may be a scanned image). Open or download the original.</p>}
    </section>
  );
}

function NotesTab({ a, access, onChanged }: { a: ApplicationDetail; access: HiringAccess; onChanged: () => Promise<void> }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  async function add() {
    if (!body.trim()) return;
    setBusy(true);
    try {
      await hx(`/api/hr/hiring/applications/${a.id}/notes`, { method: 'POST', json: { body } });
      setBody('');
      await onChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    if (!(await confirm({ message: 'Delete this note?', danger: true, confirmLabel: 'Delete' }))) return;
    try {
      await hx(`/api/hr/hiring/applications/${a.id}/notes/${id}`, { method: 'DELETE' });
      await onChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }
  return (
    <section className={s.card}>
      <div className={s.form}>
        <label className={s.field}>
          Add a note
          <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} rows={3} placeholder="Visible to HR, the hiring manager and this candidate's interviewers" />
        </label>
        <div>
          <CommonButton size="sm" variant="primary" onClick={add} disabled={busy || !body.trim()}>{busy ? 'Saving…' : 'Add note'}</CommonButton>
        </div>
      </div>
      <ul className={s.timeline} style={{ marginTop: 16 }}>
        {a.notes.map((n) => (
          <li key={n.id}>
            <div>
              <div className={s.timeMeta}>
                <strong>{n.author}</strong> · {formatDateTime(n.at)}
                {n.author_id === access.userId || access.canDecide ? (
                  <>
                    {' '}
                    <button type="button" className={s.linkBtn} onClick={() => remove(n.id)} aria-label="Delete note"><Trash2 size={12} /></button>
                  </>
                ) : null}
              </div>
              <p className={s.prose}>{n.body}</p>
            </div>
          </li>
        ))}
      </ul>
      {!a.notes.length ? <p className={s.muted}>No notes yet.</p> : null}
    </section>
  );
}

function ActivityTab({ a }: { a: ApplicationDetail }) {
  return (
    <div className={s.grid2}>
      <section className={s.card}>
        <h2 className={s.cardTitle} style={{ marginBottom: 10 }}>Status history</h2>
        <ul className={s.timeline}>
          {a.history.map((h) => (
            <li key={h.id}>
              <div>
                <div className={s.timeTitle}>
                  {h.from_stage ? `${STAGE_LABEL[h.from_stage as Stage] || h.from_stage} → ` : ''}
                  {STAGE_LABEL[h.to_stage]}
                </div>
                <div className={s.timeMeta}>{h.by} · {formatDateTime(h.at)}</div>
                {h.note ? <p className={s.prose} style={{ marginTop: 4 }}>{h.note}</p> : null}
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section className={s.card}>
        <h2 className={s.cardTitle} style={{ marginBottom: 10 }}>Activity</h2>
        <ul className={s.timeline}>
          {a.activities.map((x) => (
            <li key={x.id}>
              <div>
                <div className={s.timeTitle}>{x.title}</div>
                <div className={s.timeMeta}>{x.by} · {formatDateTime(x.at)}</div>
                {x.detail ? <p className={s.prose} style={{ marginTop: 4, fontSize: 12 }}>{x.detail}</p> : null}
              </div>
            </li>
          ))}
        </ul>
        {!a.activities.length ? <p className={s.muted}>No activity yet.</p> : null}
      </section>
    </div>
  );
}

function EmailsTab({ a }: { a: ApplicationDetail }) {
  return (
    <section className={s.card}>
      <h2 className={s.cardTitle} style={{ marginBottom: 10 }}>Emails to the candidate</h2>
      {a.emails.length ? (
        <ul className={s.timeline}>
          {a.emails.map((e) => (
            <li key={e.id}>
              <div>
                <div className={s.timeTitle}>
                  {EMAIL_KIND_LABEL[e.kind as CandidateEmailKind] || e.kind}{' '}
                  <Pill tone={e.status === 'sent' ? 'success' : e.status === 'failed' ? 'danger' : 'neutral'}>{e.status === 'sent' ? 'Sent' : e.status === 'failed' ? 'Failed' : 'Not sent'}</Pill>
                </div>
                <div className={s.timeMeta}>“{e.subject}” to {e.to_email} · {e.by} · {formatDateTime(e.at)}</div>
                {e.error ? <div className={s.error}>{e.error}</div> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className={s.muted}>No emails sent yet. Decision emails go out only when HR chooses to send them.</p>
      )}
    </section>
  );
}

function OverrideModal({ application, onClose, onDone }: { application: ApplicationDetail; onClose: () => void; onDone: () => void }) {
  const [band, setBand] = useState<Band | ''>(application.hr_recommendation || '');
  const [reason, setReason] = useState(application.hr_override_reason || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await hx(`/api/hr/hiring/applications/${application.id}/override`, { method: 'POST', json: { band, reason } });
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Override the AI recommendation"
      ariaLabel="Override the AI recommendation"
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          <ModalCancelButton onClick={onClose} disabled={busy}>Cancel</ModalCancelButton>
          <ModalOkButton onClick={save} disabled={busy}>{busy ? 'Saving…' : band ? 'Save override' : 'Clear override'}</ModalOkButton>
        </>
      }
    >
      <div className={s.form}>
        {error ? <div className={`${s.notice} ${s.noticeDanger}`} role="alert">{error}</div> : null}
        <p className={s.muted}>
          The AI rated this candidate {application.ai_band ? <strong style={{ color: RING_FG[application.ai_band] }}>{BAND_LABEL[application.ai_band]}</strong> : 'not scored'}
          {application.ai_score !== null ? ` (${Math.round(application.ai_score)})` : ''}. Your recommendation replaces it in lists and filters; the AI result stays on record.
        </p>
        <label className={s.field}>
          HR recommendation
          <select value={band} onChange={(e) => setBand(e.target.value as Band | '')}>
            <option value="">No override (use the AI result)</option>
            {BANDS.map((b) => (
              <option key={b} value={b}>{BAND_LABEL[b]}</option>
            ))}
          </select>
        </label>
        {band ? (
          <label className={s.field}>
            Reason *
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} rows={3} placeholder="What the AI missed or got wrong" />
          </label>
        ) : null}
      </div>
    </Modal>
  );
}
