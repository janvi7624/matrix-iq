'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PublicUser } from '@/lib/types';
import AppShell from '@/components/AppShell';
import CommonButton from '@/components/ui/CommonButton';
import PageBackButton from '@/components/ui/PageBackButton';
import historyStyles from '@/components/quotationHistory.module.css';
import p from './performanceReviewPage.module.css';
import { SkeletonDetail, SkeletonStatCards } from '@/components/ui/Skeleton';
import { reviewScopeNote, reviewSectionsFor } from '@/lib/performanceReviewScope';
import Dropdown from '@/components/ui/Dropdown';
import SegmentedToggle from '@/components/ui/SegmentedToggle';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { addPoweredByFooter } from '@/lib/documentBranding';
import { Download, FileText, FolderKanban, Info, ListChecks, LucideIcon, MapPin, Megaphone, MessageSquare, PhoneCall, Presentation, Printer, Target, Truck, UserSearch, Wrench } from 'lucide-react';

interface PerformanceReview {
  user: { username: string; name: string; department: string; designation: string; employeeId: string; joiningDate: string; role: string };
  crm: { totalLeads: number; qualifiedLeads: number; lostLeads: number; wonLeads: number; unattendedLeads: number };
  sales: { quotationsCreated: number; quotationsRevised: number; quotationsConverted: number };
  projects: { activeProjects: number; completedProjects: number };
  siteVisits: { total: number };
  demo: { scheduled: number; completed: number; cancelled: number };
  followUps: { pending: number; completed: number; overdue: number };
  dc: { pending: number; closed: number };
  customerResponse: { positive: number; negative: number; pending: number };
  tasks: { total: number; completed: number; pending: number };
  generalTasks: { total: number; completed: number; pending: number; declined: number; reworkRequired: number };
  marketing: { raised: number; assigned: number; completed: number; open: number; overdue: number };
  timeline: { at: string; action: string; remarks: string }[];
  charts: { weekly: { bucket: string; count: number }[]; monthly: { bucket: string; count: number }[]; yearly: { bucket: string; count: number }[] };
}

function formatDateTime(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('en-IN');
  } catch {
    return iso;
  }
}

function formatDate(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('en-IN');
  } catch {
    return iso;
  }
}

type MetricItem = { label: string; value: number; tone?: 'good' | 'bad' | 'warn' };

/** One metric group as a card: a big total, then each figure with a share-of-total bar. */
function MetricCard({ title, icon: Icon, total, items }: { title: string; icon: LucideIcon; total?: number; items: MetricItem[] }) {
  const base = total ?? Math.max(1, ...items.map((i) => i.value));
  return (
    <section className={p.metricCard}>
      <header className={p.metricHead}>
        <span className={p.metricIcon} aria-hidden="true"><Icon size={16} /></span>
        <h3 className={p.metricTitle}>{title}</h3>
        {total !== undefined && <span className={p.metricTotal}>{total}</span>}
      </header>
      <div className={p.metricRows}>
        {items.map((item) => (
          <div key={item.label} className={p.metricRow}>
            <span className={p.metricLabel}>{item.label}</span>
            <span className={p.metricBar} aria-hidden="true">
              <span
                className={`${p.metricFill} ${item.tone === 'good' ? p.fillGood : item.tone === 'bad' ? p.fillBad : item.tone === 'warn' ? p.fillWarn : ''}`}
                style={{ width: `${base > 0 ? Math.min(100, (item.value / base) * 100) : 0}%` }}
              />
            </span>
            <span className={p.metricValue}>{item.value}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function TrendChart({ data }: { data: { bucket: string; count: number }[] }) {
  if (data.length === 0) return <div className={p.chartEmpty}>No activity recorded yet.</div>;
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--mx-border)" vertical={false} />
        <XAxis dataKey="bucket" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
        <Tooltip cursor={{ fill: 'var(--mx-surface-sunken)' }} />
        <Bar dataKey="count" name="Activities" fill="var(--mx-brand)" radius={[6, 6, 0, 0]} maxBarSize={40} />
      </BarChart>
    </ResponsiveContainer>
  );
}

function initials(name: string): string {
  return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

const TIMELINE_STEP = 15;

async function exportReviewPdf(review: PerformanceReview) {
  // Scoped identically to the page. A PDF listing a sales block the screen
  // never showed would be the version that gets forwarded to the employee.
  const shown = new Set(reviewSectionsFor(review.user));
  const [{ default: jsPDF }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF();
  let y = 16;

  doc.setFontSize(16);
  doc.text(`Performance Review — ${review.user.name}`, 14, y);
  y += 8;
  doc.setFontSize(10);
  doc.text(`${review.user.designation || '-'} · ${review.user.department || '-'} · Generated ${new Date().toLocaleString('en-IN')}`, 14, y);
  y += 10;

  const section = (title: string, rows: [string, string | number][]) => {
    doc.setFontSize(12);
    doc.text(title, 14, y);
    y += 4;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (doc as any).autoTable({ startY: y, head: [['Metric', 'Value']], body: rows, theme: 'striped', headStyles: { fillColor: [220, 38, 38] }, margin: { left: 14, right: 14 }, styles: { fontSize: 9 } });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = (doc as any).lastAutoTable.finalY + 10;
  };

  if (shown.has('crm')) {
    section('CRM Metrics', [
      ['Total Leads', review.crm.totalLeads],
      ['Qualified Leads', review.crm.qualifiedLeads],
      ['Lost Leads', review.crm.lostLeads],
      ['Won Leads', review.crm.wonLeads],
      ['Unattended Leads', review.crm.unattendedLeads]
    ]);
  }
  if (shown.has('sales')) {
    section('Sales Metrics', [
      ['Quotations Created', review.sales.quotationsCreated],
      ['Quotations Revised', review.sales.quotationsRevised],
      ['Quotations Converted', review.sales.quotationsConverted]
    ]);
  }
  if (shown.has('projects') || shown.has('siteVisits') || shown.has('demo')) {
    section('Projects / Site Visits / Demo', [
      ...(shown.has('projects') ? [['Active Projects', review.projects.activeProjects], ['Completed Projects', review.projects.completedProjects]] as [string, number][] : []),
      ...(shown.has('siteVisits') ? [['Total Site Visits', review.siteVisits.total]] as [string, number][] : []),
      ...(shown.has('demo') ? [['Demos Scheduled', review.demo.scheduled], ['Demos Completed', review.demo.completed], ['Demos Cancelled', review.demo.cancelled]] as [string, number][] : [])
    ]);
  }
  if (shown.has('followUps') || shown.has('dc') || shown.has('customerResponse')) {
    section('Follow-ups / DC / Customer Response', [
      ...(shown.has('followUps') ? [['Follow-ups Pending', review.followUps.pending], ['Follow-ups Completed', review.followUps.completed], ['Follow-ups Overdue', review.followUps.overdue]] as [string, number][] : []),
      ...(shown.has('dc') ? [['DC Pending', review.dc.pending], ['DC Closed', review.dc.closed]] as [string, number][] : []),
      ...(shown.has('customerResponse') ? [['Customer Response Positive', review.customerResponse.positive], ['Customer Response Negative', review.customerResponse.negative], ['Customer Response Pending', review.customerResponse.pending]] as [string, number][] : [])
    ]);
  }
  if (shown.has('tms')) {
    section('Technical Tasks', [
      ['Total Assigned', review.tasks.total],
      ['Completed', review.tasks.completed],
      ['Open', review.tasks.pending]
    ]);
  }
  if (shown.has('marketing')) {
    section('Marketing Requests', [
      ['Raised', review.marketing.raised],
      ['Assigned', review.marketing.assigned],
      ['Completed', review.marketing.completed],
      ['Open', review.marketing.open],
      ['Overdue', review.marketing.overdue]
    ]);
  }
  if (shown.has('tasks')) {
    section('Planner Tasks', [
      ['Total Assigned', review.generalTasks.total],
      ['Completed', review.generalTasks.completed],
      ['Open', review.generalTasks.pending],
      ['Declined', review.generalTasks.declined],
      ['Rework Required', review.generalTasks.reworkRequired]
    ]);
  }

  doc.setFontSize(12);
  doc.text('Recent Activity Timeline', 14, y);
  y += 4;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (doc as any).autoTable({
    startY: y,
    head: [['Date', 'Action', 'Remarks']],
    body: review.timeline.slice(0, 25).map((t) => [formatDateTime(t.at), t.action, t.remarks || '-']),
    theme: 'striped',
    headStyles: { fillColor: [220, 38, 38] },
    margin: { left: 14, right: 14 },
    styles: { fontSize: 8 }
  });

  addPoweredByFooter(doc);
  doc.save(`performance-review-${review.user.username}.pdf`);
}

function PerformanceReviewPageContent() {
  const searchParams = useSearchParams();
  const [users, setUsers] = useState<PublicUser[]>([]);
  // Lets a profile page (app/admin/users/[id]) deep-link straight into one
  // employee's review via ?user=<username> instead of the manual dropdown.
  const [selected, setSelected] = useState(() => searchParams.get('user') || '');
  const [review, setReview] = useState<PerformanceReview | null>(null);
  const [status, setStatus] = useState('');

  // Which measures apply to the employee currently selected. Derived on every
  // render rather than stored, so it can never lag behind the loaded review
  // the way a second piece of state would.
  const sections = review ? reviewSectionsFor(review.user) : [];
  const shows = (section: string) => sections.includes(section as (typeof sections)[number]);
  const scopeNote = review ? reviewScopeNote(review.user) : '';

  useEffect(() => {
    fetch('/api/admin/users')
      .then((r) => (r.ok ? r.json() : []))
      .then((data: PublicUser[]) => setUsers(data))
      .catch(() => setUsers([]));
  }, []);

  useEffect(() => {
    if (!selected) {
      setReview(null);
      return;
    }
    setStatus('Loading review…');
    setReview(null);
    fetch(`/api/admin/performance-review/${selected}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: PerformanceReview | null) => {
        setReview(data);
        setStatus(data ? '' : 'Could not load this employee’s review.');
      })
      .catch(() => setStatus('Could not reach the server.'));
  }, [selected]);

  const [chartRange, setChartRange] = useState<'weekly' | 'monthly' | 'yearly'>('monthly');
  const [timelineShown, setTimelineShown] = useState(TIMELINE_STEP);

  const employeeOptions = users.map((u) => ({
    value: u.username,
    label: u.name || u.username,
    description: `${u.username} · ${u.designation || u.role}${u.department ? ` · ${u.department}` : ''}`
  }));

  return (
    <AppShell title="Performance Review" subtitle="Administration › a full performance dashboard for one employee at a time.">
      <div className={p.topBar}>
        <PageBackButton fallbackRoute="/admin/users" />
        <Dropdown
          searchable
          value={selected}
          onChange={(v) => { setSelected(v); setTimelineShown(TIMELINE_STEP); }}
          options={employeeOptions}
          placeholder="Select an employee…"
          label="Employee"
          className={p.employeePicker}
        />
        {review && (
          <div className={p.topActions}>
            <CommonButton variant="secondary" leadingIcon={<Download />} onClick={() => exportReviewPdf(review)}>Export PDF</CommonButton>
            <CommonButton variant="secondary" leadingIcon={<Printer />} onClick={() => window.print()}>Print</CommonButton>
          </div>
        )}
      </div>

      {!selected ? (
        <EmptyState icon={UserSearch} title="Pick an employee to review" message="Choose someone above to see their leads, quotations, tasks, activity trend and timeline in one place." />
      ) : status === 'Loading review…' ? (
        <div className={p.stack}>
          <SkeletonDetail panels={1} pairs={6} withTopRow={false} />
          <SkeletonStatCards count={4} withIcon={false} />
        </div>
      ) : status ? (
        <ErrorState message={status} />
      ) : review ? (
        <div className={p.stack}>
          {/* Who this is. */}
          <section className={p.profile}>
            <span className={p.avatar} aria-hidden="true">{initials(review.user.name)}</span>
            <div className={p.profileText}>
              <h2 className={p.profileName}>{review.user.name}</h2>
              <div className={p.profileMeta}>
                {[review.user.designation, review.user.department].filter(Boolean).join(' · ') || '—'}
              </div>
            </div>
            <dl className={p.facts}>
              <div className={p.fact}><dt>Employee ID</dt><dd>{review.user.employeeId || '—'}</dd></div>
              <div className={p.fact}><dt>Joined</dt><dd>{formatDate(review.user.joiningDate)}</dd></div>
              <div className={p.fact}><dt>Role</dt><dd className={p.cap}>{review.user.role || '—'}</dd></div>
              <div className={p.fact}><dt>Reporting manager</dt><dd className={p.muted}>Not tracked yet</dd></div>
            </dl>
          </section>

          {/* Which measures apply to this person — an engineer reviewed on
              "Quotations Created: 0" reads as underperformance rather than
              as a metric that was never theirs. See
              lib/performanceReviewScope.ts. */}
          {scopeNote && (
            <div className={p.scopeNote}>
              <Info size={15} aria-hidden="true" />
              <span>{scopeNote}</span>
            </div>
          )}

          <div className={p.metricGrid}>
            {shows('crm') && (
              <MetricCard title="CRM" icon={Target} total={review.crm.totalLeads} items={[
                { label: 'Qualified', value: review.crm.qualifiedLeads },
                { label: 'Won', value: review.crm.wonLeads, tone: 'good' },
                { label: 'Lost', value: review.crm.lostLeads, tone: 'bad' },
                { label: 'Unattended', value: review.crm.unattendedLeads, tone: 'warn' }
              ]} />
            )}
            {shows('sales') && (
              <MetricCard title="Sales" icon={FileText} total={review.sales.quotationsCreated} items={[
                { label: 'Revised', value: review.sales.quotationsRevised },
                { label: 'Converted', value: review.sales.quotationsConverted, tone: 'good' }
              ]} />
            )}
            {shows('projects') && (
              <MetricCard title="Projects" icon={FolderKanban} total={review.projects.activeProjects + review.projects.completedProjects} items={[
                { label: 'Active', value: review.projects.activeProjects },
                { label: 'Completed', value: review.projects.completedProjects, tone: 'good' }
              ]} />
            )}
            {/* TMS tasks were assembled by the API but never rendered here,
                which left a technical person's review with nothing of their
                actual work on it. */}
            {shows('tms') && (
              <MetricCard title="Technical tasks" icon={Wrench} total={review.tasks.total} items={[
                { label: 'Completed', value: review.tasks.completed, tone: 'good' },
                { label: 'Open', value: review.tasks.pending, tone: 'warn' }
              ]} />
            )}
            {shows('marketing') && (
              <MetricCard title="Marketing requests" icon={Megaphone} items={[
                { label: 'Raised', value: review.marketing.raised },
                { label: 'Assigned', value: review.marketing.assigned },
                { label: 'Completed', value: review.marketing.completed, tone: 'good' },
                { label: 'Open', value: review.marketing.open, tone: 'warn' },
                { label: 'Overdue', value: review.marketing.overdue, tone: 'bad' }
              ]} />
            )}
            {shows('tasks') && (
              <MetricCard title="Planner tasks" icon={ListChecks} total={review.generalTasks.total} items={[
                { label: 'Completed', value: review.generalTasks.completed, tone: 'good' },
                { label: 'Open', value: review.generalTasks.pending, tone: 'warn' },
                { label: 'Declined', value: review.generalTasks.declined, tone: 'bad' },
                { label: 'Rework required', value: review.generalTasks.reworkRequired, tone: 'bad' }
              ]} />
            )}
            {shows('siteVisits') && (
              <MetricCard title="Site visits" icon={MapPin} total={review.siteVisits.total} items={[]} />
            )}
            {shows('demo') && (
              <MetricCard title="Demos" icon={Presentation} total={review.demo.scheduled} items={[
                { label: 'Completed', value: review.demo.completed, tone: 'good' },
                { label: 'Cancelled', value: review.demo.cancelled, tone: 'bad' }
              ]} />
            )}
            {shows('followUps') && (
              <MetricCard title="Follow-ups" icon={PhoneCall} total={review.followUps.pending + review.followUps.completed} items={[
                { label: 'Completed', value: review.followUps.completed, tone: 'good' },
                { label: 'Pending', value: review.followUps.pending, tone: 'warn' },
                { label: 'Overdue', value: review.followUps.overdue, tone: 'bad' }
              ]} />
            )}
            {shows('dc') && (
              <MetricCard title="DC activities" icon={Truck} total={review.dc.pending + review.dc.closed} items={[
                { label: 'Pending', value: review.dc.pending, tone: 'warn' },
                { label: 'Closed', value: review.dc.closed, tone: 'good' }
              ]} />
            )}
            {shows('customerResponse') && (
              <MetricCard title="Customer response" icon={MessageSquare} total={review.customerResponse.positive + review.customerResponse.negative + review.customerResponse.pending} items={[
                { label: 'Positive', value: review.customerResponse.positive, tone: 'good' },
                { label: 'Negative', value: review.customerResponse.negative, tone: 'bad' },
                { label: 'Pending', value: review.customerResponse.pending, tone: 'warn' }
              ]} />
            )}
          </div>

          <div className={p.lowerGrid}>
            <section className={p.panel}>
              <header className={p.panelHead}>
                <h3 className={p.panelTitle}>Activity trend</h3>
                <SegmentedToggle<'weekly' | 'monthly' | 'yearly'>
                  value={chartRange}
                  onChange={setChartRange}
                  options={[
                    { value: 'weekly', label: 'Weekly' },
                    { value: 'monthly', label: 'Monthly' },
                    { value: 'yearly', label: 'Yearly' }
                  ]}
                />
              </header>
              <TrendChart data={review.charts[chartRange]} />
            </section>

            <section className={p.panel}>
              <header className={p.panelHead}>
                <h3 className={p.panelTitle}>Activity timeline</h3>
                <span className={p.panelCount}>{review.timeline.length}</span>
              </header>
              {review.timeline.length === 0 ? (
                <div className={p.chartEmpty}>No activity recorded yet.</div>
              ) : (
                <>
                  <ol className={p.timeline}>
                    {review.timeline.slice(0, timelineShown).map((t, idx) => (
                      <li key={idx} className={p.timelineItem}>
                        <span className={p.timelineDot} aria-hidden="true" />
                        <div className={p.timelineBody}>
                          <div className={p.timelineAction}>{t.action}</div>
                          {t.remarks && <div className={p.timelineRemarks}>{t.remarks}</div>}
                          <div className={p.timelineWhen}>{formatDateTime(t.at)}</div>
                        </div>
                      </li>
                    ))}
                  </ol>
                  {review.timeline.length > timelineShown && (
                    <CommonButton variant="ghost" size="sm" onClick={() => setTimelineShown((n) => n + TIMELINE_STEP)}>
                      Show more ({review.timeline.length - timelineShown} left)
                    </CommonButton>
                  )}
                </>
              )}
            </section>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}

export default function PerformanceReviewPage() {
  return (
    <Suspense fallback={<div className={historyStyles.body} />}>
      <PerformanceReviewPageContent />
    </Suspense>
  );
}
