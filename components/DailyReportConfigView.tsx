'use client';

import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CalendarDays,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  LucideIcon,
  Play,
  RotateCcw,
  Save,
  Settings2,
  ShieldAlert,
  TriangleAlert,
  UserMinus,
  XCircle
} from 'lucide-react';
import { DailyReportConfigRecord, DailyReportConfigResponse, DailyReportTemplateAssignment } from '@/lib/dailyReportTypes';
import { DailyReportTemplateKey } from '@/lib/dailyReportTemplates';
import AppShell from './AppShell';
import calcStyles from './calculator.module.css';
import historyStyles from './quotationHistory.module.css';
import styles from './dailyReport.module.css';
import s from '@/app/admin/settings/settingsPage.module.css';
import d from './dailyReportConfig.module.css';
import CommonButton from './ui/CommonButton';
import CommonChip from './ui/CommonChip';
import SearchInput from './ui/SearchInput';
import Select from './ui/Select';
import StatTile from './ui/StatTile';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { Skeleton, SkeletonForm } from './ui/Skeleton';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import { formatIstDateTime } from '@/lib/dailyReportTime';

// Daily Report Configuration — laid out like Application Settings: the areas
// on the left, the chosen area on the right, one save bar for every policy
// field.
//
// Department report formats save immediately per row (each change is its own
// PATCH, as before); everything else is policy, saved together via the bar.
//
// The scheduler's two switches are deliberately separate and both start in
// the safe position. Arming the scheduler with dry-run ON gives a full
// rehearsal — every reminder, warning and escalation is computed and logged,
// nothing is sent and no warning is recorded. Turning dry-run OFF is the
// single, explicit act that starts mailing real staff.

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SATURDAY = 6;
const ORDINALS = ['1st', '2nd', '3rd', '4th', '5th'];

type SectionKey = 'overview' | 'formats' | 'calendar' | 'deadlines' | 'warnings' | 'excused' | 'scheduler' | 'runs' | 'delivery';

const SECTIONS: { key: SectionKey; title: string; description: string; icon: LucideIcon }[] = [
  { key: 'overview', title: 'Overview', description: 'Is the module live, and is it ready', icon: LayoutDashboard },
  { key: 'formats', title: 'Report formats', description: 'Which format each department files', icon: FileSpreadsheet },
  { key: 'calendar', title: 'Working days', description: 'Weekdays, Saturdays off, holidays', icon: CalendarDays },
  { key: 'deadlines', title: 'Deadlines & reminders', description: 'Due time, reminders, auto-submit', icon: Clock },
  { key: 'warnings', title: 'Warnings & leave', description: 'HR threshold and leave rejections', icon: TriangleAlert },
  { key: 'excused', title: 'Excused people', description: 'Accounts that never file', icon: UserMinus },
  { key: 'scheduler', title: 'Scheduler', description: 'Master switch, dry run, manual runs', icon: Settings2 },
  { key: 'runs', title: 'Scheduler runs', description: 'Recent sweep history', icon: History },
  { key: 'delivery', title: 'Delivery log', description: 'Every notification processed', icon: BellRing }
];

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : formatIstDateTime(parsed);
}

interface SweepPreview {
  reportDates: string[];
  eligibleEmployees: number;
  byKind: Record<string, number>;
  dueNowTotal: number;
}

/** One setting: what it is (and why) on the left, the control on the right. */
function SettingRow({ label, help, htmlFor, stack, children }: { label: string; help?: ReactNode; htmlFor?: string; stack?: boolean; children: ReactNode }) {
  return (
    <div className={`${s.row} ${stack ? s.rowStack : ''}`}>
      <div className={s.rowText}>
        <label className={s.rowLabel} htmlFor={htmlFor}>
          {label}
        </label>
        {help && <p className={s.rowHelp}>{help}</p>}
      </div>
      <div className={s.rowControl}>{children}</div>
    </div>
  );
}

function Switch({ id, checked, onChange, onLabel = 'On', offLabel = 'Off' }: { id: string; checked: boolean; onChange: (v: boolean) => void; onLabel?: string; offLabel?: string }) {
  return (
    <label className={`${d.switch} ${checked ? d.switchOn : ''}`} htmlFor={id}>
      <input id={id} type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className={d.switchTrack} aria-hidden="true" />
      {checked ? onLabel : offLabel}
    </label>
  );
}

export default function DailyReportConfigView() {
  const toast = useToast();
  const confirm = useConfirm();

  const [data, setData] = useState<DailyReportConfigResponse | null>(null);
  const [config, setConfig] = useState<DailyReportConfigRecord | null>(null);
  const [holidaysText, setHolidaysText] = useState('');
  const [exemptIds, setExemptIds] = useState<string[]>([]);
  const [peopleSearch, setPeopleSearch] = useState('');
  const [preview, setPreview] = useState<SweepPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState('');
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState('');
  const [running, setRunning] = useState(false);
  const [section, setSection] = useState<SectionKey>('overview');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed('');
    try {
      const [configResponse, previewResponse] = await Promise.all([
        fetch('/api/admin/daily-report-config'),
        fetch('/api/admin/daily-report-config/sweep')
      ]);
      const body = await configResponse.json().catch(() => null);
      if (!configResponse.ok) throw new Error(body?.error || `Request failed (${configResponse.status})`);
      const next = body as DailyReportConfigResponse;
      setData(next);
      setConfig(next.config);
      setHolidaysText(next.config.holidays.join('\n'));
      setExemptIds(next.config.exempt_employee_ids);
      if (previewResponse.ok) setPreview(await previewResponse.json().catch(() => null));
    } catch (error) {
      setLoadFailed(error instanceof Error ? error.message : 'Could not load the daily report configuration.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function set<K extends keyof DailyReportConfigRecord>(key: K, value: DailyReportConfigRecord[K]) {
    setConfig((previous) => (previous ? { ...previous, [key]: value } : previous));
  }

  /** Which Saturdays of the month are currently marked off. */
  function saturdaysOff(): number[] {
    return (config?.off_nth_weekdays ?? []).filter((r) => r.weekday === SATURDAY).map((r) => r.nth);
  }

  function toggleSaturdayOff(nth: number) {
    setConfig((previous) => {
      if (!previous) return previous;
      const rules = previous.off_nth_weekdays ?? [];
      const on = rules.some((r) => r.weekday === SATURDAY && r.nth === nth);
      return {
        ...previous,
        off_nth_weekdays: on
          ? rules.filter((r) => !(r.weekday === SATURDAY && r.nth === nth))
          : [...rules, { nth, weekday: SATURDAY }].sort((a, b) => a.weekday - b.weekday || a.nth - b.nth)
      };
    });
  }

  function toggleDay(day: number) {
    setConfig((previous) => {
      if (!previous) return previous;
      const days = previous.working_days.includes(day)
        ? previous.working_days.filter((x) => x !== day)
        : [...previous.working_days, day].sort();
      return { ...previous, working_days: days };
    });
  }

  // Policy fields only — report formats save per row and never make the bar dirty.
  const dirty = useMemo(() => {
    if (!data || !config) return false;
    const savedExempt = [...data.config.exempt_employee_ids].sort().join(',');
    return (
      JSON.stringify({ ...config, holidays: [], exempt_employee_ids: [] }) !== JSON.stringify({ ...data.config, holidays: [], exempt_employee_ids: [] }) ||
      holidaysText !== data.config.holidays.join('\n') ||
      [...exemptIds].sort().join(',') !== savedExempt
    );
  }, [data, config, holidaysText, exemptIds]);

  function discard() {
    if (!data) return;
    setConfig(data.config);
    setHolidaysText(data.config.holidays.join('\n'));
    setExemptIds(data.config.exempt_employee_ids);
  }

  async function savePolicy() {
    if (!config) return;
    // Turning dry-run off is the moment real people start receiving mail, so
    // it is confirmed explicitly rather than being one checkbox among ten.
    if (data && data.config.dry_run && !config.dry_run) {
      const ok = await confirm({
        title: 'Send live notifications?',
        message:
          'Turning dry-run off means the next sweep will email employees reminders, record missed-report warnings, and escalate to HR for real. Make sure a dry run has produced the numbers you expect first.',
        confirmLabel: 'Yes, go live',
        danger: true
      });
      if (!ok) return;
    }

    setSavingPolicy(true);
    try {
      const response = await fetch('/api/admin/daily-report-config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config: {
            working_days: config.working_days,
            holidays: holidaysText.split('\n').map((line) => line.trim()).filter(Boolean),
            observe_holidays: config.observe_holidays,
            off_nth_weekdays: config.off_nth_weekdays,
            deadline_time: config.deadline_time,
            evening_reminder_time: config.evening_reminder_time,
            final_reminder_time: config.final_reminder_time,
            sales_auto_submit_time: config.sales_auto_submit_time,
            draft_auto_submit_time: config.draft_auto_submit_time,
            warning_threshold: config.warning_threshold,
            reconcile_window_days: config.reconcile_window_days,
            scheduler_enabled: config.scheduler_enabled,
            dry_run: config.dry_run,
            leave_rejection_policy: config.leave_rejection_policy,
            exempt_employee_ids: exemptIds
          }
        })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || `Could not save (${response.status})`);
      await load();
      toast.success('Daily report policy saved.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the policy.');
    } finally {
      setSavingPolicy(false);
    }
  }

  async function saveTemplate(assignment: DailyReportTemplateAssignment, patch: Partial<DailyReportTemplateAssignment>) {
    setSavingTemplate(assignment.department_id);
    try {
      const response = await fetch('/api/admin/daily-report-config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          template: {
            department_id: assignment.department_id,
            template_key: patch.template_key ?? assignment.template_key,
            status: patch.status ?? assignment.status,
            notes: patch.notes ?? assignment.notes
          }
        })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || `Could not save (${response.status})`);
      setData((previous) => (previous ? { ...previous, templates: body.templates } : previous));
      toast.success(`${assignment.department_name} updated.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update this department.');
    } finally {
      setSavingTemplate('');
    }
  }

  async function runSweep(dryRun: boolean) {
    if (!dryRun) {
      const ok = await confirm({
        title: 'Run the sweep now?',
        message:
          'This will send any reminders that are due, record missed-report warnings, and escalate to HR — for real. It is safe to run repeatedly: anything already sent is skipped.',
        confirmLabel: 'Run now',
        danger: true
      });
      if (!ok) return;
    }
    setRunning(true);
    try {
      const response = await fetch('/api/admin/daily-report-config/sweep', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || `Could not run the sweep (${response.status})`);
      await load();
      if (body.status === 'skipped') toast.info(body.reason || 'The scheduler is disabled, so nothing ran.');
      else
        toast.success(
          `${dryRun || body.stats?.dryRun ? 'Dry run' : 'Sweep'} finished: ${JSON.stringify(body.stats?.sent ?? {})}, ${body.stats?.warningsRecorded ?? 0} warnings, ${body.stats?.escalationsSent ?? 0} escalations.`
        );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not run the sweep.');
    } finally {
      setRunning(false);
    }
  }

  const title = 'Daily Report Configuration';
  const subtitle = 'Administration › report formats, working days, deadlines, warnings, and the reminder scheduler.';

  if (loadFailed && !data) {
    return (
      <AppShell title={title} subtitle={subtitle}>
        <ErrorState message={loadFailed || 'Could not load the daily report configuration.'} onRetry={load} />
      </AppShell>
    );
  }

  const ready = !!data && !!config;
  const active = SECTIONS.find((x) => x.key === section)!;

  // Live state of the scheduler, shown as a badge on its nav item.
  const schedulerBadge = !config
    ? null
    : !config.scheduler_enabled
      ? { label: 'Off', cls: d.navBadgeOff }
      : config.dry_run
        ? { label: 'Dry run', cls: d.navBadgeWarn }
        : { label: 'Live', cls: d.navBadgeLive };

  function renderSection(data: DailyReportConfigResponse, config: DailyReportConfigRecord) {
    const configuredCount = data.templates.filter((template) => template.status === 'active').length;
    const affectedEmployees = data.templates.filter((t) => t.status === 'active').reduce((sum, t) => sum + t.employee_count, 0);

    switch (section) {
      case 'overview':
        return (
          <>
            {/* Status first. An administrator opening this page needs to know
                whether the thing is live before they know anything else. */}
            <div
              className={`${styles.banner} ${
                !config.scheduler_enabled ? styles.bannerNotice : config.dry_run ? styles.bannerWarning : styles.bannerClear
              }`}
            >
              <span className={styles.bannerIcon}>
                {!config.scheduler_enabled ? <Settings2 size={17} /> : config.dry_run ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />}
              </span>
              <div className={styles.bannerBody}>
                <div className={styles.bannerHeadline}>
                  {!config.scheduler_enabled
                    ? 'Scheduler disabled — no reminders, warnings or escalations are being issued'
                    : config.dry_run
                      ? 'Scheduler armed, dry-run ON — everything is computed and logged, nothing is sent'
                      : 'Scheduler live — reminders, warnings and escalations are being sent'}
                </div>
              </div>
            </div>

            {config.scheduler_enabled && data.auto_sweep.missed_at && (
              <div className={`${styles.banner} ${styles.bannerWarning}`}>
                <span className={styles.bannerIcon}><AlertTriangle size={17} /></span>
                <div className={styles.bannerBody}>
                  <div className={styles.bannerHeadline}>
                    Automatic runs have stopped: nothing ran at {formatDateTime(data.auto_sweep.missed_at)}. Reminders and warnings are waiting — use Run Live Sweep under Scheduler to send them now.
                  </div>
                </div>
              </div>
            )}

            <div className={d.kpiGrid}>
              <StatTile value={configuredCount} label="Departments configured" />
              <StatTile value={data.templates.length - configuredCount} label="Not configured" tone={data.templates.length - configuredCount ? 'warning' : 'default'} />
              <StatTile value={affectedEmployees} label="Employees filing" />
              <StatTile value={preview?.dueNowTotal ?? 0} label="Events due now" tone={preview?.dueNowTotal ? 'info' : 'default'} />
            </div>

            <div className={s.group}>
              <h3 className={s.groupTitle}>Readiness</h3>
              <div className={d.checkList}>
                <div className={`${d.checkItem} ${data.auto_sweep.enabled && !data.auto_sweep.missed_at ? d.checkOk : d.checkBad}`}>
                  {data.auto_sweep.enabled && !data.auto_sweep.missed_at ? <CheckCircle2 aria-hidden="true" /> : <XCircle aria-hidden="true" />}
                  <span className={d.checkText}>
                    <span className={d.checkTitle}>Automatic runs</span>
                    <span className={d.checkDetail}>
                      {data.auto_sweep.enabled
                        ? 'Switched on for this server.'
                        : 'Switched off on this server by DAILY_REPORT_AUTO_SWEEP — only an external scheduler or a manual run will send anything.'}{' '}
                      {data.auto_sweep.last_run_at ? `Last automatic run: ${formatDateTime(data.auto_sweep.last_run_at)}.` : 'No automatic run yet.'}
                    </span>
                  </span>
                </div>
                <div className={`${d.checkItem} ${data.hr_recipients.length ? d.checkOk : d.checkBad}`}>
                  {data.hr_recipients.length ? <CheckCircle2 aria-hidden="true" /> : <XCircle aria-hidden="true" />}
                  <span className={d.checkText}>
                    <span className={d.checkTitle}>HR escalation recipients</span>
                    <span className={d.checkDetail}>
                      {data.hr_recipients.length
                        ? `Escalations go to ${data.hr_recipients.join(', ')}.`
                        : 'No HR manager is mapped in Department Master, so HR escalations have nowhere to go — set one before going live.'}
                    </span>
                  </span>
                </div>
                <div className={`${d.checkItem} ${data.templates.length - configuredCount === 0 ? d.checkOk : d.checkBad}`}>
                  {data.templates.length - configuredCount === 0 ? <CheckCircle2 aria-hidden="true" /> : <XCircle aria-hidden="true" />}
                  <span className={d.checkText}>
                    <span className={d.checkTitle}>Department formats</span>
                    <span className={d.checkDetail}>
                      {data.templates.length - configuredCount === 0
                        ? 'Every department has an active report format.'
                        : `${data.templates.length - configuredCount} department(s) expect no report yet — see Report formats.`}
                    </span>
                  </span>
                </div>
              </div>
            </div>
          </>
        );

      case 'formats':
        return (
          <>
            <div className={s.note}>
              A department set to <strong>Not configured</strong> expects no report: its employees receive no reminders and no missed-report warnings are
              recorded for them. That is the correct state for a department whose format has not been approved yet. Changes here save immediately.
            </div>
            <div className={historyStyles.tableWrap}>
              <table className={historyStyles.table}>
                <thead>
                  <tr>
                    <th>Department</th>
                    <th>Report format</th>
                    <th>Status</th>
                    <th>Employees</th>
                    <th>Managers notified</th>
                    <th>Notes</th>
                    <th>Last changed</th>
                  </tr>
                </thead>
                <tbody>
                  {data.templates.map((assignment) => (
                    <tr key={assignment.id}>
                      <td><strong>{assignment.department_name}</strong></td>
                      <td>
                        <Select
                          auto
                          value={assignment.template_key}
                          disabled={savingTemplate === assignment.department_id}
                          aria-label={`Report format for ${assignment.department_name}`}
                          onChange={(e) => saveTemplate(assignment, { template_key: e.target.value as DailyReportTemplateKey })}
                        >
                          {data.available_templates.map((template) => (
                            <option key={template.key} value={template.key}>{template.label}</option>
                          ))}
                        </Select>
                      </td>
                      <td>
                        {assignment.template_key === 'not_configured' ? (
                          <span className={`${styles.badge} ${styles.badgeNotConfigured}`}>Not configured</span>
                        ) : (
                          <Select
                            auto
                            value={assignment.status}
                            disabled={savingTemplate === assignment.department_id}
                            aria-label={`Status for ${assignment.department_name}`}
                            onChange={(e) => saveTemplate(assignment, { status: e.target.value as 'active' | 'not_configured' })}
                          >
                            <option value="active">Active</option>
                            <option value="not_configured">Not configured</option>
                          </Select>
                        )}
                      </td>
                      <td>{assignment.employee_count}</td>
                      <td>{assignment.manager_names.length ? assignment.manager_names.join(', ') : <span className={calcStyles.small}>None mapped</span>}</td>
                      <td>{assignment.notes || '—'}</td>
                      <td>
                        {assignment.updated_at ? formatDateTime(assignment.updated_at) : '—'}
                        {assignment.updated_by_name && <div className={calcStyles.small}>{assignment.updated_by_name}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        );

      case 'calendar':
        return (
          <>
            <div className={s.group}>
              <SettingRow
                label="Working days"
                help="A report is due at the deadline time on the next working day after its reporting date — so a Saturday report is due on Monday with Sunday switched off."
              >
                <div className={d.chipRow}>
                  {DAY_LABELS.map((label, day) => (
                    <CommonChip key={label} selected={config.working_days.includes(day)} onClick={() => toggleDay(day)}>
                      {label}
                    </CommonChip>
                  ))}
                </div>
              </SettingRow>
              <SettingRow
                label="Saturdays off each month"
                help={
                  config.working_days.includes(SATURDAY)
                    ? 'A Saturday marked here is treated exactly like a Sunday — no report, no reminder, and the Friday before it becomes due the following Monday. Months without a 5th Saturday simply skip that rule.'
                    : 'Saturday is not a working day at all, so there is nothing to switch off here.'
                }
              >
                <div className={d.chipRow}>
                  {ORDINALS.map((label, i) => {
                    const nth = i + 1;
                    return (
                      <CommonChip
                        key={label}
                        selected={saturdaysOff().includes(nth)}
                        disabled={!config.working_days.includes(SATURDAY)}
                        onClick={() => toggleSaturdayOff(nth)}
                      >
                        {label}
                      </CommonChip>
                    );
                  })}
                </div>
                {/* A rule for some other weekday can be set through the API; show
                    it rather than let it sit invisible behind a Saturday-only UI. */}
                {(config.off_nth_weekdays ?? []).some((r) => r.weekday !== SATURDAY) && (
                  <span className={s.muted}>
                    Also off:{' '}
                    {(config.off_nth_weekdays ?? [])
                      .filter((r) => r.weekday !== SATURDAY)
                      .map((r) => `${ORDINALS[r.nth - 1]} ${DAY_LABELS[r.weekday]}`)
                      .join(', ')}
                  </span>
                )}
              </SettingRow>
            </div>

            <div className={s.group}>
              <h3 className={s.groupTitle}>Public holidays</h3>
              <SettingRow
                label="Apply holiday list"
                htmlFor="observe-holidays"
                help="Off by default: public holidays count as working days until a holiday calendar has actually been curated. The list stays editable while this is off — it is simply not applied."
              >
                <Switch id="observe-holidays" checked={config.observe_holidays} onChange={(v) => set('observe_holidays', v)} onLabel="Holidays are non-working" offLabel="Not applied" />
              </SettingRow>
              <SettingRow stack label="Holiday dates" htmlFor="holidays" help="One YYYY-MM-DD per line.">
                <textarea id="holidays" className={calcStyles.formControl} rows={6} value={holidaysText} onChange={(e) => setHolidaysText(e.target.value)} placeholder={'2026-01-26\n2026-08-15'} />
                <div className={s.counter}>{holidaysText.split('\n').filter((t) => t.trim()).length} dates</div>
              </SettingRow>
            </div>
          </>
        );

      case 'deadlines':
        return (
          <>
            <div className={s.group}>
              <h3 className={s.groupTitle}>Deadline & reminders (IST)</h3>
              <SettingRow label="Deadline" htmlFor="deadline-time" help="Reports are due at this time on the next working day.">
                <input id="deadline-time" type="time" className={`${calcStyles.formControl} ${d.timeInput}`} value={config.deadline_time} onChange={(e) => set('deadline_time', e.target.value)} />
              </SettingRow>
              <SettingRow
                label="First reminder"
                htmlFor="evening-reminder"
                help="Sent on the reporting date itself — hours before the deadline, so it reaches people who are not late yet. Clear the field to turn it off; the final reminder and the missed-report warning are unaffected."
              >
                <input id="evening-reminder" type="time" className={`${calcStyles.formControl} ${d.timeInput}`} value={config.evening_reminder_time} onChange={(e) => set('evening_reminder_time', e.target.value)} />
              </SettingRow>
              <SettingRow label="Final reminder" htmlFor="final-reminder" help="Sent on the deadline day, before the deadline. Clear the field to turn it off.">
                <input id="final-reminder" type="time" className={`${calcStyles.formControl} ${d.timeInput}`} value={config.final_reminder_time} onChange={(e) => set('final_reminder_time', e.target.value)} />
              </SettingRow>
            </div>

            <div className={s.group}>
              <h3 className={s.groupTitle}>Auto-submit (next working day, IST)</h3>
              <SettingRow
                label="Sales / GEM-Sales auto-submit"
                htmlFor="sales-auto-submit"
                help={
                  <>
                    <strong>Blank (the default) means Sales submit their own reports.</strong> Their leads, quotations and POs are still filled in automatically.
                    {config.sales_auto_submit_time ? ' Set to a time, so a rep who has not submitted by then has it filed on their behalf.' : ''}
                  </>
                }
              >
                <input id="sales-auto-submit" type="time" className={`${calcStyles.formControl} ${d.timeInput}`} value={config.sales_auto_submit_time} onChange={(e) => set('sales_auto_submit_time', e.target.value)} />
              </SettingRow>
              <SettingRow
                label="Submit saved drafts"
                htmlFor="draft-auto-submit"
                help={
                  <>
                    <strong>Blank (the default) means nobody is auto-submitted.</strong> Set a time before the deadline and anyone with a saved draft has it
                    filed then — so they aren&apos;t warned for a report they filled in. Applies to every department; never fires without a draft and never
                    force-submits an incomplete one.
                  </>
                }
              >
                <input id="draft-auto-submit" type="time" className={`${calcStyles.formControl} ${d.timeInput}`} value={config.draft_auto_submit_time} onChange={(e) => set('draft_auto_submit_time', e.target.value)} />
              </SettingRow>
            </div>
          </>
        );

      case 'warnings':
        return (
          <div className={s.group}>
            <SettingRow
              label="Warnings that inform HR"
              htmlFor="threshold"
              help="Active warnings in a calendar month before HR is told. Warnings keep being recorded past this number; only one escalation is sent per employee per month."
            >
              <div className={s.suffixInput}>
                <input id="threshold" type="number" min={1} max={31} className={calcStyles.formControl} value={config.warning_threshold} onChange={(e) => set('warning_threshold', Number(e.target.value))} />
                <span className={s.suffix}>warnings / month</span>
              </div>
            </SettingRow>
            <SettingRow
              label="When HR rejects a leave claim"
              htmlFor="rejection-policy"
              help="Reinstating puts the date back in scope, so the sweep records a warning only if it is still unfiled and inside the reconcile window — no backdated warning for older dates."
            >
              <Select id="rejection-policy" value={config.leave_rejection_policy} onChange={(e) => set('leave_rejection_policy', e.target.value as 'reinstate' | 'waive')}>
                <option value="reinstate">Reinstate the reporting obligation</option>
                <option value="waive">Waive the obligation for that date</option>
              </Select>
            </SettingRow>
            <SettingRow
              label="Reconcile window"
              htmlFor="reconcile-window"
              help="How far back a sweep catches up after downtime. Bounded on purpose: a large value turns “the scheduler was off for a while” into a retroactive warning spree."
            >
              <div className={s.suffixInput}>
                <input id="reconcile-window" type="number" min={0} max={60} className={calcStyles.formControl} value={config.reconcile_window_days} onChange={(e) => set('reconcile_window_days', Number(e.target.value))} />
                <span className={s.suffix}>days</span>
              </div>
            </SettingRow>
          </div>
        );

      case 'excused': {
        // Super Admin is excluded from `data.employees` server-side, so a
        // hidden id in exempt_employee_ids silently isn't counted here —
        // intentional, so the number always matches what's shown.
        const resolvedExempt = data.employees.filter((e) => exemptIds.includes(e.id));
        const q = peopleSearch.trim().toLowerCase();
        const matching = data.employees.filter((e) => !q || `${e.name} ${e.username} ${e.department_name} ${e.role}`.toLowerCase().includes(q));
        return (
          <div className={s.group}>
            <SettingRow
              stack
              label="Excused from daily reports"
              help="These people get no form, no reminders and no missed-report warnings, and are left out of compliance figures. Use it for admin accounts, test logins, and roles that don't involve daily reporting. Super Admin accounts don't appear here."
            >
              <div className={s.chosen}>
                {resolvedExempt.length === 0 && <span className={s.muted}>Nobody is excused — everyone in a configured department files.</span>}
                {resolvedExempt.map((e) => (
                  <CommonChip
                    key={e.id}
                    size="sm"
                    tone="brand"
                    label={e.name}
                    removeLabel={`Remove ${e.name}`}
                    onRemove={() => setExemptIds((prev) => prev.filter((id) => id !== e.id))}
                  />
                ))}
              </div>
              <SearchInput value={peopleSearch} placeholder={`Search ${data.employees.length} accounts by name, username, department or role…`} aria-label="Search people" onChange={(v) => setPeopleSearch(v)} />
              <div className={s.people}>
                {matching.map((employee) => {
                  const on = exemptIds.includes(employee.id);
                  return (
                    <label key={employee.id} className={`${s.person} ${on ? s.personOn : ''}`}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(e) => setExemptIds((prev) => (e.target.checked ? [...prev, employee.id] : prev.filter((id) => id !== employee.id)))}
                      />
                      <span className={s.personName}>{employee.name}</span>
                      {/* Department AND role, because names collide. */}
                      <span className={d.personMeta}>
                        @{employee.username} · {employee.department_name || 'no department'} · {employee.role || '—'}
                      </span>
                    </label>
                  );
                })}
                {matching.length === 0 && <p className={s.muted} style={{ padding: '10px 12px' }}>Nobody matches that.</p>}
              </div>
              <div className={s.counter}>{resolvedExempt.length} excused</div>
            </SettingRow>
          </div>
        );
      }

      case 'scheduler':
        return (
          <>
            <div className={s.group}>
              <SettingRow
                label="Scheduler enabled"
                htmlFor="scheduler-enabled"
                help="The master switch. With this off nothing is issued by any path — including a manual run from this page."
              >
                <Switch id="scheduler-enabled" checked={config.scheduler_enabled} onChange={(v) => set('scheduler_enabled', v)} onLabel="Enabled" offLabel="Disabled" />
              </SettingRow>
              <SettingRow
                label="Dry run"
                htmlFor="dry-run"
                help="A faithful rehearsal: everything is worked out and logged, but nothing is sent and no warning is recorded. A rehearsed event is marked processed, so it won't be re-sent for real — switch this off on the day live sends should begin."
              >
                <Switch id="dry-run" checked={config.dry_run} onChange={(v) => set('dry_run', v)} onLabel="Compute & log only" offLabel="Live — sends for real" />
              </SettingRow>
            </div>

            <div className={s.group}>
              <h3 className={s.groupTitle}>Run now</h3>
              <SettingRow
                label="Manual sweep"
                help={dirty ? 'Save your changes first — a run uses the saved policy.' : 'Safe to run repeatedly: anything already sent is skipped.'}
              >
                <div className={d.runBar}>
                  <CommonButton variant="secondary" leadingIcon={<Play />} onClick={() => runSweep(true)} disabled={running || dirty}>
                    Run Dry Sweep
                  </CommonButton>
                  <CommonButton
                    variant="destructive"
                    leadingIcon={<ShieldAlert />}
                    onClick={() => runSweep(false)}
                    disabled={running || dirty || config.dry_run || !config.scheduler_enabled}
                  >
                    Run Live Sweep
                  </CommonButton>
                </div>
                {preview && (
                  <span className={d.previewLine}>
                    {preview.eligibleEmployees} employees · window {preview.reportDates[0] ?? '—'} to {preview.reportDates[preview.reportDates.length - 1] ?? '—'} ·{' '}
                    {Object.entries(preview.byKind).map(([kind, count]) => `${kind.replace('REMINDER_', '').toLowerCase()} ${count}`).join(', ') || 'nothing due'}
                  </span>
                )}
              </SettingRow>
            </div>

            <div className={s.group}>
              <h3 className={s.groupTitle}>External scheduler (optional)</h3>
              <SettingRow
                stack
                label="Scheduling this job"
                help="The server runs the sweep by itself at the times set in the policy. An external hourly call is an extra safety net; running both is safe, because anything already sent is skipped."
              >
                <code className={d.codeLine}>
                  {`0 * * * * curl -fsS -X POST -H "Authorization: Bearer $DAILY_REPORT_CRON_SECRET" \\\n  https://your-host${data.cron_hint.path}`}
                </code>
                {!data.cron_hint.configured && (
                  <span className={d.errorText}>
                    {data.cron_hint.secret_env} is not set in this deployment&apos;s environment, so that endpoint currently refuses every request.
                  </span>
                )}
              </SettingRow>
            </div>
          </>
        );

      case 'runs':
        return data.runs.length === 0 ? (
          <EmptyState icon={Settings2} title="The sweep has not run yet" message="Run a dry sweep from Scheduler, or wait for the scheduled call." />
        ) : (
          <div className={historyStyles.tableWrap}>
            <table className={historyStyles.table}>
              <thead>
                <tr><th>Started</th><th>Trigger</th><th>Mode</th><th>Status</th><th>Result</th><th>Error</th></tr>
              </thead>
              <tbody>
                {data.runs.map((run) => (
                  <tr key={run.id}>
                    <td>{formatDateTime(run.started_at)}</td>
                    <td>{run.trigger}</td>
                    <td>{run.dry_run ? <span className={`${styles.badge} ${styles.badgeDraft}`}>dry run</span> : <span className={`${styles.badge} ${styles.badgeSubmitted}`}>live</span>}</td>
                    <td>
                      <span className={`${styles.badge} ${run.status === 'ok' ? styles.badgeSubmitted : run.status === 'failed' ? styles.badgeMissing : styles.badgeLate}`}>
                        {run.status}
                      </span>
                    </td>
                    <td className={calcStyles.small}>
                      {(() => {
                        const stats = run.stats as { subjects?: number; sent?: Record<string, number>; warningsRecorded?: number; escalationsSent?: number; catchUp?: number };
                        if (!stats || typeof stats !== 'object') return '—';
                        const parts = [
                          typeof stats.subjects === 'number' ? `${stats.subjects} subjects` : '',
                          stats.sent && Object.keys(stats.sent).length ? Object.entries(stats.sent).map(([k, v]) => `${k.toLowerCase()} ${v}`).join(', ') : 'nothing sent',
                          stats.warningsRecorded ? `${stats.warningsRecorded} warnings` : '',
                          stats.escalationsSent ? `${stats.escalationsSent} escalations` : '',
                          stats.catchUp ? `${stats.catchUp} caught up late` : ''
                        ].filter(Boolean);
                        return parts.join(' · ') || '—';
                      })()}
                    </td>
                    <td className={calcStyles.small}>{run.error || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );

      case 'delivery':
        return (
          <>
            <div className={s.note}>
              Every reminder, warning and submission notice the module has processed, newest first. A row exists because the event was claimed — which is
              also what stops it being sent twice.
            </div>
            {data.recent_events.length === 0 ? (
              <EmptyState icon={Settings2} title="No notifications processed yet" message="Reminders and warnings appear here once the sweep has run." />
            ) : (
              <div className={historyStyles.tableWrap}>
                <table className={historyStyles.table}>
                  <thead>
                    <tr><th>Processed</th><th>Employee</th><th>Reporting date</th><th>Event</th><th>Status</th><th>Due at</th><th>Error</th></tr>
                  </thead>
                  <tbody>
                    {data.recent_events.map((event) => (
                      <tr key={event.id}>
                        <td>{formatDateTime(event.processed_at)}</td>
                        <td>{event.employee_name || '—'}</td>
                        <td>{event.report_date}</td>
                        <td>{event.event_key.replace(/_/g, ' ').toLowerCase()}</td>
                        <td>
                          <span className={`${styles.badge} ${event.status === 'sent' ? styles.badgeSubmitted : event.status === 'failed' ? styles.badgeMissing : styles.badgeDraft}`}>
                            {event.status}
                          </span>
                        </td>
                        <td>{formatDateTime(event.due_at)}</td>
                        <td className={calcStyles.small}>{event.error || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        );
    }
  }

  // Sections that only show data (no policy fields) don't need the save bar.
  const showSaveBar = section !== 'formats' && section !== 'runs' && section !== 'delivery' && section !== 'overview';

  // fillPage: the screen itself doesn't scroll — the section scrolls inside its panel.
  return (
    <AppShell fillPage title={title} subtitle={subtitle}>
      <div className={s.layout}>
        <nav className={s.nav} aria-label="Daily report configuration sections">
          {SECTIONS.map(({ key, title: navTitle, description, icon: Icon }) => (
            <button
              key={key}
              type="button"
              className={`${s.navItem} ${section === key ? s.navItemActive : ''}`}
              aria-current={section === key ? 'page' : undefined}
              onClick={() => setSection(key)}
            >
              <span className={s.navIcon} aria-hidden="true">
                <Icon />
              </span>
              <span className={s.navText}>
                <span className={s.navTitle}>{navTitle}</span>
                <span className={s.navDesc}>{description}</span>
              </span>
              {key === 'scheduler' && schedulerBadge && <span className={`${d.navBadge} ${schedulerBadge.cls}`}>{schedulerBadge.label}</span>}
            </button>
          ))}
        </nav>

        <section className={s.panel} aria-labelledby="drc-panel-title">
          <header className={s.panelHead}>
            <span className={s.panelIcon} aria-hidden="true">
              <active.icon />
            </span>
            <div>
              <h2 id="drc-panel-title" className={s.panelTitle}>{active.title}</h2>
              <p className={s.panelDesc}>{active.description}</p>
            </div>
          </header>

          <div className={s.panelBody}>
            {ready ? (
              renderSection(data!, config!)
            ) : (
              <div className={s.group}>
                <Skeleton width="30%" height={14} />
                <SkeletonForm fields={5} />
              </div>
            )}
          </div>

          {/* One save for every policy section. Shown on read-only sections too
              when something is unsaved, so a change is never silently left behind. */}
          {(showSaveBar || dirty) && (
            <footer className={`${s.saveBar} ${dirty ? s.saveBarDirty : ''}`}>
              <span className={s.saveState} aria-live="polite">
                {dirty ? 'You have unsaved changes' : 'All changes saved'}
              </span>
              <div className={s.saveActions}>
                <CommonButton variant="ghost" size="md" leadingIcon={<RotateCcw />} disabled={!dirty || savingPolicy} onClick={discard}>
                  Discard
                </CommonButton>
                <CommonButton variant="primary" size="md" leadingIcon={<Save />} disabled={!dirty || !ready} loading={savingPolicy} loadingLabel="Saving…" onClick={savePolicy}>
                  Save policy
                </CommonButton>
              </div>
            </footer>
          )}
        </section>
      </div>
    </AppShell>
  );
}
