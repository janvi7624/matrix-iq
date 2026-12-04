'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { PartnerRecord } from '@/lib/types';
import { PARTNER_STAGE_LABEL, PARTNER_STAGE_STEPS, PartnerProjectStage } from '@/lib/partnerProjectStages';
import { PROJECT_DEPARTMENT_LABEL } from '@/lib/projectDepartmentOptions';
import { OPPORTUNITY_TYPE_LABEL, OpportunityType } from '@/lib/projectLeadOptions';
import { awaitingSide, buildPartnerReviewThread } from '@/lib/partnerReviewThread';
import { usePersistentFilter } from '@/lib/persistentFilter';
import PartnerReviewThread from './PartnerReviewThread';
import PartnerShell from './PartnerShell';
import CommonButton from './ui/CommonButton';
import PageBackButton from './ui/PageBackButton';
import { Skeleton, SkeletonDetail, SkeletonTable } from './ui/Skeleton';
import historyStyles from './quotationHistory.module.css';
import calcStyles from './calculator.module.css';
import sp from './salesProjectDetail.module.css';
import rd from './tmsRecordDetail.module.css';
import sd from './supportTicketDetail.module.css';
import pp from './partnerProjectDetail.module.css';
import Table, { TableColumn } from './ui/Table';
import EmptyState from './ui/EmptyState';
import { AlertTriangle, CalendarDays, Check, Clock, MessageSquare, Pencil, Receipt, Send, User, Wallet, XCircle } from 'lucide-react';

interface TimelineEntry {
  at: string;
  label: string;
  remarks: string;
}

interface PartnerProjectDetail {
  id: string;
  reference: string;
  project_name: string;
  client_name: string;
  company: string;
  city: string;
  state: string;
  address: string;
  phone: string;
  email: string;
  contact_person: string;
  alt_contact_phone: string;
  opportunity_type: string;
  priority: string;
  expected_closing_date: string;
  status: string;
  departments: string[];
  submitted_value: number | '';
  expected_timeline: string;
  stage: PartnerProjectStage;
  stage_label: string;
  progress_percent: number;
  action_required: boolean;
  submission_status: string;
  review_remarks: string;
  salesperson_name: string;
  submitted_at: string;
  last_activity_at: string;
  timeline: TimelineEntry[];
  notes: TimelineEntry[];
}

interface SharedQuotation {
  id: string;
  quotation_number: string;
  status: string;
  total: number;
  shared_at: string;
  project_id: string;
}

interface PartnerDemo {
  id: string;
  company: string;
  status_label: string;
  requested_date: string;
  scheduled_at: string;
  project_id: string;
}

type Tab = 'overview' | 'timeline' | 'quotations' | 'demos';

const STATUS_LABEL: Record<string, string> = {
  active: 'Active',
  on_hold: 'On Hold',
  won: 'Won',
  lost: 'Lost'
};

function money(n: number | ''): string {
  return typeof n === 'number' && n > 0 ? `₹${n.toLocaleString('en-IN')}` : '—';
}

function date(value: string): string {
  return value ? new Date(value).toLocaleDateString('en-IN') : '—';
}

/** Read-only field, styled to match the internal Overview form's inputs. */
function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className={rd.fact}>
      <dt>{label}</dt>
      <dd title={value || undefined}>{value || '—'}</dd>
    </div>
  );
}

/**
 * One editable field in the revision form.
 *
 * Mirrors the read-only Field above it so the editor reads as the same form
 * the partner originally filled in, rather than as a different screen.
 */
function EditField({
  label,
  value,
  onChange,
  type = 'text'
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
}) {
  return (
    <div className={calcStyles.field}>
      <label className={calcStyles.label}>{label}</label>
      <input
        type={type}
        className={calcStyles.formControl}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        {...(type === 'number' ? { min: '0' } : {})}
      />
    </div>
  );
}

export default function PartnerProjectDetailView({ projectId, partner }: { projectId: string; partner: PartnerRecord }) {
  const [project, setProject] = useState<PartnerProjectDetail | null>(null);
  const [quotations, setQuotations] = useState<SharedQuotation[]>([]);
  const [demos, setDemos] = useState<PartnerDemo[]>([]);
  const [tab, setTab] = usePersistentFilter<Tab>('partner.projectDetail.tab', 'overview');
  const [status, setStatus] = useState('Loading...');
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  // Null until the partner opens the editor. Seeded from the project then,
  // not on load, so a background refresh can never overwrite what they are
  // part-way through typing.
  const [edits, setEdits] = useState<Record<string, string> | null>(null);
  const [quotationsLoaded, setQuotationsLoaded] = useState(false);
  const [demosLoaded, setDemosLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/partner/projects/${projectId}`);
      if (!response.ok) {
        setStatus(response.status === 404 ? 'This project could not be found.' : 'Could not load this project.');
        return;
      }
      setProject(await response.json());
      setStatus('');
    } catch {
      setStatus('Could not reach the server.');
    }
  }, [projectId]);

  useEffect(() => {
    load();
    // The related tabs read the partner's own lists and filter to this
    // project — both are already partner-scoped server-side, so no extra
    // authorization surface is introduced by reusing them.
    fetch('/api/partner/quotations')
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: SharedQuotation[]) => setQuotations(rows.filter((q) => q.project_id === projectId)))
      .catch(() => setQuotations([]))
      .finally(() => setQuotationsLoaded(true));
    fetch('/api/partner/demos')
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: PartnerDemo[]) => setDemos(rows.filter((d) => d.project_id === projectId)))
      .catch(() => setDemos([]))
      .finally(() => setDemosLoaded(true));
  }, [load, projectId]);

  function openEditor() {
    if (!project) return;
    setError('');
    setEdits({
      project_name: project.project_name ?? '',
      client_name: project.client_name ?? '',
      company: project.company ?? '',
      contact_person: project.contact_person ?? '',
      phone: project.phone ?? '',
      alt_contact_phone: project.alt_contact_phone ?? '',
      email: project.email ?? '',
      address: project.address ?? '',
      city: project.city ?? '',
      state: project.state ?? '',
      expected_closing_date: project.expected_closing_date ?? '',
      partner_expected_timeline: project.expected_timeline ?? '',
      partner_submitted_value: project.submitted_value === '' ? '' : String(project.submitted_value)
      // remarks is deliberately absent: the editor has no field for it, and
      // seeding it here would post an empty string that wipes the
      // description the partner wrote at submission. Absent means untouched.
    });
  }

  async function sendRevision(event: FormEvent) {
    event.preventDefault();
    if (!edits) return;
    setError('');
    setSending(true);
    try {
      // Only the edited fields go up. Everything the editor does not cover —
      // departments, priority, attachments — is left untouched server-side
      // rather than posted back as empty.
      const response = await fetch(`/api/partner/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...edits, message: reply })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setError(body?.error || 'Could not save your changes.');
        return;
      }
      setEdits(null);
      setReply('');
      await load();
    } catch {
      setError('Could not reach the server.');
    } finally {
      setSending(false);
    }
  }

  async function sendReply(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSending(true);
    try {
      const response = await fetch(`/api/partner/projects/${projectId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: reply })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setError(body?.error || 'Could not send your reply.');
        return;
      }
      setReply('');
      await load();
    } catch {
      setError('Could not reach the server.');
    } finally {
      setSending(false);
    }
  }

  if (!project) {
    return (
      <PartnerShell title="Project" subtitle="" partnerName={partner.company_name} partnerCode={partner.partner_code}>
        <div className={rd.topBar}>
          <PageBackButton fallbackRoute="/partner/projects" rootRoute="/partner" />
        </div>
        {status === 'Loading...' ? (
          <SkeletonDetail panels={2} pairs={6} withTopRow={false} />
        ) : (
          <div className={historyStyles.status}>{status}</div>
        )}
      </PartnerShell>
    );
  }

  const currentStep = PARTNER_STAGE_STEPS.indexOf(project.stage);
  const activity = [...project.timeline, ...project.notes].sort((a, b) => (a.at < b.at ? 1 : -1));
  // The same thread the sales reviewer reads, built by the same function —
  // so neither side can describe the exchange differently from the other.
  const reviewThread = buildPartnerReviewThread({ timeline: project.timeline, notes: project.notes });
  const sharedTotal = quotations.reduce((sum, q) => sum + (Number(q.total) || 0), 0);
  const progress = Math.max(0, Math.min(100, Number(project.progress_percent) || 0));
  const statusLabel = STATUS_LABEL[project.status] ?? project.status ?? '—';
  const statusTone = project.status === 'won' ? sp.pillSuccess : project.status === 'lost' ? sp.pillDanger : project.status === 'on_hold' ? sp.pillNeutral : sp.pillInfo;

  const quotationColumns: TableColumn<SharedQuotation>[] = [
    { key: 'no', header: 'Quotation', render: (q) => <span className={rd.code}>{q.quotation_number}</span> },
    { key: 'status', header: 'Status', render: (q) => <span className={`${sp.pillNeutral} ${pp.cap}`}>{q.status}</span> },
    { key: 'total', header: 'Total', render: (q) => <strong className={pp.num}>{money(q.total)}</strong> },
    { key: 'shared', header: 'Shared', render: (q) => date(q.shared_at) },
    { key: 'open', header: '', render: () => <CommonButton href="/partner/quotations" variant="link" size="sm">Open</CommonButton> }
  ];
  const demoColumns: TableColumn<PartnerDemo>[] = [
    { key: 'company', header: 'Customer', render: (d) => <strong>{d.company}</strong> },
    { key: 'status', header: 'Status', render: (d) => <span className={sp.pillInfo}>{d.status_label}</span> },
    { key: 'req', header: 'Requested for', render: (d) => date(d.requested_date) },
    { key: 'conf', header: 'Confirmed', render: (d) => (d.scheduled_at ? new Date(d.scheduled_at).toLocaleString('en-IN') : <span className={rd.muted}>Not yet confirmed</span>) }
  ];

  return (
    <PartnerShell
      title={project.company || project.client_name || 'Project'}
      subtitle={`${project.reference} — your submission with our sales team`}
      partnerName={partner.company_name}
      partnerCode={partner.partner_code}
    >
      <div className={rd.topBar}>
        <PageBackButton fallbackRoute="/partner/projects" rootRoute="/partner" />
        {project.action_required && <span className={rd.pendingPill}><AlertTriangle size={13} aria-hidden="true" /> Waiting on you</span>}
      </div>

      {error && !project.action_required && (
        <div className={`${rd.banner} ${rd.bannerDanger}`} role="alert">
          <XCircle size={18} aria-hidden="true" />
          <div className={rd.bannerText}><strong>{error}</strong></div>
        </div>
      )}

      {/* ---- Hero: what it is, who is on it, how far ---- */}
      <section className={sp.hero}>
        <div className={sp.heroMain}>
          <div className={sp.heroTitleRow}>
            <h2 className={sp.heroTitle}>{project.project_name || project.company}</h2>
            <span className={`${sp.stagePill} ${statusTone}`}>{statusLabel}</span>
            <span className={sp.pillNeutral}>{project.reference}</span>
          </div>
          <dl className={sp.heroFacts}>
            <div><dt>Customer</dt><dd>{project.company || project.client_name || '—'}</dd></div>
            <div><dt>Your contact</dt><dd>{project.salesperson_name || 'Not yet assigned'}</dd></div>
            <div><dt>Stage</dt><dd>{project.stage_label}</dd></div>
            <div><dt>Submitted</dt><dd>{date(project.submitted_at)}</dd></div>
          </dl>
        </div>
        <div
          className={`${sp.ring} ${project.status === 'lost' ? sp.ringLost : project.status === 'won' ? sp.ringWon : ''}`}
          style={{ ['--pct' as string]: `${progress}` }}
          role="img"
          aria-label={`${progress}% progress`}
        >
          <span className={sp.ringValue}>{progress}%</span>
          <span className={sp.ringLabel}>Progress</span>
        </div>
      </section>

      {/* ---- Stage path ---- */}
      <section className={sp.pipeline}>
        {currentStep >= 0 ? (
          <ol className={sp.steps}>
            {PARTNER_STAGE_STEPS.map((step, i) => {
              const state = i < currentStep ? 'done' : i === currentStep ? 'current' : 'todo';
              return (
                <li key={step} className={`${sp.step} ${sp[`step_${state}`]}`}>
                  <span className={sp.stepDot}>{state === 'done' ? <Check size={12} /> : i + 1}</span>
                  <span className={sp.stepLabel}>{PARTNER_STAGE_LABEL[step]}</span>
                </li>
              );
            })}
          </ol>
        ) : (
          /* Terminal and exception states are not steps — the stepper would
             imply a position on a path this project has left. */
          <span className={sp.lostLine}>{project.stage_label}</span>
        )}
      </section>

      {/* The whole exchange, not just the latest remark. */}
      <PartnerReviewThread
        entries={reviewThread}
        partnerLabel={partner.company_name}
        waitingOn={awaitingSide(project.submission_status)}
        viewerSide="partner"
      />

      {/* ---- Key facts (no internal staffing info) ---- */}
      <div className={sp.factGrid}>
        <div className={sp.factCard}>
          <span className={sp.factLabel}><User size={14} aria-hidden="true" /> Customer details</span>
          <strong className={sp.factValueSm}>{project.client_name || project.company || '—'}</strong>
          <span className={sp.factSub}>{[project.phone, project.email].filter(Boolean).join(' · ') || '—'}</span>
        </div>
        <div className={sp.factCard}>
          <span className={sp.factLabel}><Receipt size={14} aria-hidden="true" /> Quotations shared</span>
          <strong className={sp.factValue}>{!quotationsLoaded ? <Skeleton width={64} height={20} /> : quotations.length ? money(sharedTotal) : '—'}</strong>
          <span className={sp.factSub}>{quotations.length} shared with you</span>
        </div>
        <div className={sp.factCard}>
          <span className={sp.factLabel}><Wallet size={14} aria-hidden="true" /> Your estimate</span>
          <strong className={sp.factValue}>{money(project.submitted_value)}</strong>
          <span className={sp.factSub}>As submitted by you</span>
        </div>
        <div className={sp.factCard}>
          <span className={sp.factLabel}><CalendarDays size={14} aria-hidden="true" /> Expected closure</span>
          <strong className={sp.factValue}>{date(project.expected_closing_date)}</strong>
          <span className={sp.factSub}>{project.expected_timeline || 'No timeline given'}</span>
        </div>
        <div className={sp.factCard}>
          <span className={sp.factLabel}><Clock size={14} aria-hidden="true" /> Last activity</span>
          <strong className={sp.factValue}>{date(project.last_activity_at)}</strong>
          <span className={sp.factSub}>Submitted {date(project.submitted_at)}</span>
        </div>
      </div>

      {project.action_required && (
        <form className={`${rd.panel} ${rd.panelAction} ${pp.actionForm}`} onSubmit={edits ? sendRevision : sendReply}>
          <h3 className={rd.panelTitle}><MessageSquare size={16} aria-hidden="true" /> We need a little more information</h3>
          {error && (
            <div className={`${rd.banner} ${rd.bannerDanger}`} role="alert">
              <XCircle size={18} aria-hidden="true" />
              <div className={rd.bannerText}><strong>{error}</strong></div>
            </div>
          )}

          {edits ? (
            <>
              <p className={rd.hint}>Correct whatever needs correcting. We record exactly which fields changed, so our team can see what you updated.</p>
              <div className={pp.editGrid}>
                <EditField label="Project Name" value={edits.project_name} onChange={(v) => setEdits({ ...edits, project_name: v })} />
                <EditField label="Client Representative Name" value={edits.client_name} onChange={(v) => setEdits({ ...edits, client_name: v })} />
                <EditField label="Company" value={edits.company} onChange={(v) => setEdits({ ...edits, company: v })} />
                <EditField label="Contact Person" value={edits.contact_person} onChange={(v) => setEdits({ ...edits, contact_person: v })} />
                <EditField label="Phone" value={edits.phone} onChange={(v) => setEdits({ ...edits, phone: v })} />
                <EditField label="Alternate Contact Phone" value={edits.alt_contact_phone} onChange={(v) => setEdits({ ...edits, alt_contact_phone: v })} />
                <EditField label="Email" type="email" value={edits.email} onChange={(v) => setEdits({ ...edits, email: v })} />
                <EditField label="Address" value={edits.address} onChange={(v) => setEdits({ ...edits, address: v })} />
                <EditField label="City" value={edits.city} onChange={(v) => setEdits({ ...edits, city: v })} />
                <EditField label="State" value={edits.state} onChange={(v) => setEdits({ ...edits, state: v })} />
                <EditField
                  label="Expected Closing Date"
                  type="date"
                  value={edits.expected_closing_date ? edits.expected_closing_date.slice(0, 10) : ''}
                  onChange={(v) => setEdits({ ...edits, expected_closing_date: v })}
                />
                <EditField label="Expected Timeline" value={edits.partner_expected_timeline} onChange={(v) => setEdits({ ...edits, partner_expected_timeline: v })} />
                <EditField label="Approx. Project Price (₹)" type="number" value={edits.partner_submitted_value} onChange={(v) => setEdits({ ...edits, partner_submitted_value: v })} />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Message to our sales team (optional)</label>
                <textarea className={calcStyles.formControl} rows={3} value={reply} onChange={(e) => setReply(e.target.value)} />
              </div>
              <div className={pp.formButtons}>
                <CommonButton variant="secondary" disabled={sending} onClick={() => { setEdits(null); setError(''); }}>Cancel</CommonButton>
                <CommonButton type="submit" variant="primary" leadingIcon={<Send />} loading={sending} loadingLabel="Sending…">Save changes &amp; send back</CommonButton>
              </div>
            </>
          ) : (
            <>
              <p className={rd.hint}>Reply below, or update the project details if something needs correcting. Either way it goes straight back into our review queue.</p>
              <textarea className={calcStyles.formControl} rows={4} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Write your reply…" required />
              <div className={pp.formButtons}>
                <CommonButton variant="secondary" leadingIcon={<Pencil />} onClick={openEditor}>Edit project details</CommonButton>
                <CommonButton type="submit" variant="primary" leadingIcon={<Send />} loading={sending} loadingLabel="Sending…">Send reply</CommonButton>
              </div>
            </>
          )}
        </form>
      )}

      {/* Tabs — trimmed to what a partner has any stake in. */}
      <div className={sp.tabBar} role="tablist" aria-label="Project sections">
        {([
          ['overview', 'Overview', 0],
          ['timeline', 'Timeline', activity.length],
          ['quotations', 'Quotations', quotations.length],
          ['demos', 'Demo', demos.length]
        ] as [Tab, string, number][]).map(([key, label, n]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={`${sp.tab} ${tab === key ? sp.tabActive : ''}`} onClick={() => setTab(key)}>
            {label}
            {n ? <span className={sp.tabCount}>{n}</span> : null}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <section className={rd.panel}>
          <dl className={pp.overviewGrid}>
            <Field label="Project Name" value={project.project_name} />
            <Field label="Client Representative Name" value={project.client_name} />
            <Field label="Company" value={project.company} />
            <Field label="Phone" value={project.phone} />
            <Field label="Email" value={project.email} />
            <Field label="Address" value={project.address} />
            <Field label="State" value={project.state} />
            <Field label="City" value={project.city} />
            <Field label="Alternate Contact Name" value={project.contact_person} />
            <Field label="Alternate Contact Phone" value={project.alt_contact_phone} />
            <Field label="Opportunity Type" value={OPPORTUNITY_TYPE_LABEL[project.opportunity_type as OpportunityType] ?? project.opportunity_type} />
            <Field label="Department" value={project.departments.map((d) => PROJECT_DEPARTMENT_LABEL[d as keyof typeof PROJECT_DEPARTMENT_LABEL] ?? d).join(', ')} />
            <Field label="Priority" value={project.priority ? project.priority[0].toUpperCase() + project.priority.slice(1) : ''} />
            <Field label="Status" value={statusLabel} />
            <Field label="Current stage" value={project.stage_label} />
            <Field label="Expected closing date" value={date(project.expected_closing_date)} />
            <Field label="Expected timeline" value={project.expected_timeline} />
            <Field label="Approx. Project Price (₹)" value={money(project.submitted_value)} />
          </dl>
          <p className={rd.hint}>
            {project.action_required
              ? 'These are the details you submitted. Our sales team has asked for changes, so you can edit them above.'
              : 'These are the details you submitted. To change anything, speak to your contact — our team keeps the project record from here.'}
          </p>
        </section>
      )}

      {tab === 'timeline' && (
        <section className={rd.panel}>
          {activity.length === 0 ? (
            <p className={rd.muted}>No updates to show yet. Progress on this project will appear here.</p>
          ) : (
            <ol className={sd.timeline}>
              {activity.map((entry, i) => (
                <li key={`${entry.at}-${i}`} className={sd.tlItem}>
                  <span className={sd.tlDot} aria-hidden="true" />
                  <div className={sd.tlBody}>
                    <span className={sd.tlChange}><strong>{entry.label}</strong></span>
                    {entry.remarks && <p className={rd.text}>{entry.remarks}</p>}
                    <span className={sd.tlTime}>{date(entry.at)}</span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      {tab === 'quotations' && !quotationsLoaded && <SkeletonTable columns={5} rows={4} />}
      {tab === 'quotations' && quotationsLoaded && (
        <Table
          columns={quotationColumns}
          rows={quotations}
          rowKey={(q) => q.id}
          empty={<EmptyState icon={Receipt} title="No quotations shared yet" message="Your contact shares them here when they are ready." />}
        />
      )}

      {tab === 'demos' && !demosLoaded && <SkeletonTable columns={4} rows={4} />}
      {tab === 'demos' && demosLoaded && (
        <Table
          columns={demoColumns}
          rows={demos}
          rowKey={(d) => d.id}
          empty={<EmptyState icon={CalendarDays} title="No demo requested" message="You can request one from the Demo Requests page." />}
        />
      )}
    </PartnerShell>
  );
}
