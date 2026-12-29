'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { CalendarOff, CheckCircle2, Paperclip, ShieldAlert, XCircle } from 'lucide-react';
import { DailyReportLeaveClaimRecord, DailyReportWarningGroup } from '@/lib/dailyReportTypes';
import { earlierActiveWarnings, finalActiveWarning, finalWarningHeadline } from '@/lib/dailyReportWarningView';
import AppShell from './AppShell';
import calcStyles from './calculator.module.css';
import r from './hrDailyReportReview.module.css';
import styles from './dailyReport.module.css';
import CommonButton from './ui/CommonButton';
import Input from './ui/Input';
import Textarea from './ui/Textarea';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import { setListParam } from '@/lib/listParam';
import DailyReportPdfExport from './DailyReportPdfExport';
import StatTile from './ui/StatTile';
import Modal, { ModalCancelButton, ModalOkButton } from './ui/Modal';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { SkeletonTable } from './ui/Skeleton';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import Drawer from './ui/Drawer';
import { SegmentedButton } from './ui/SegmentedToggle';
import { useToast } from './ui/ToastProvider';
import { useAutoRefresh } from '@/lib/useAutoRefresh';
import { formatIstDate, formatIstDateTime } from '@/lib/dailyReportTime';
import RowActions from './ui/RowActions';
import { RefreshButton } from './ui/ListControls';

// HR Daily Report Review — two tabs, because HR does two distinct jobs here:
// decide leave exemptions, and review or waive missed-report warnings.
//
// Both decisions require a written reason, and nothing is ever deleted: a
// waived warning stays on screen, struck through and attributed, and is only
// excluded from the active count that drives escalation. That is both the
// stated requirement and what makes the record defensible months later.

type Tab = 'leave' | 'warnings';

function formatDate(value: string): string {
  return value ? formatIstDate(value) : '—';
}

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : formatIstDateTime(parsed);
}

function istMonth(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function initials(name: string): string {
  return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

const PATTERN_LABEL: Record<string, string> = {
  none: '—',
  single: 'One day',
  consecutive: 'Consecutive days',
  scattered: 'Scattered days'
};

interface ClaimDialog {
  claim: DailyReportLeaveClaimRecord;
  decision: 'APPROVED' | 'REJECTED';
}

interface WaiveDialog {
  warningId: string;
  employeeName: string;
  reportDate: string;
}

export default function HrDailyReportReviewView({ initialTab }: { initialTab?: string }) {
  const toast = useToast();
  const [tab, setTab] = usePersistentFilter<Tab>('hr.dailyReports.tab', initialTab === 'warnings' ? 'warnings' : 'leave');
  // The remembered tab must not win over the one a notification or email link asks for.
  useEffect(() => {
    if (initialTab === 'warnings' || initialTab === 'leave') setTab(initialTab);
  }, [initialTab, setTab]);

  // Multi-select: an empty list means every status.
  const [claimStatus, setClaimStatus] = usePersistentFilter<string[]>('hr.dailyReports.claimStatus', ['PENDING']);
  const [claimSearch, setClaimSearch] = usePersistentFilter('hr.dailyReports.claimSearch', '');
  const [claims, setClaims] = useState<DailyReportLeaveClaimRecord[]>([]);
  const [claimTotal, setClaimTotal] = useState(0);

  const [month, setMonth] = usePersistentFilter('hr.dailyReports.warningMonth', istMonth());
  // Defaults to the people who have reached the threshold, because that is
  // the only group this tab can act on. Showing everyone with a single
  // missed report put a person on warning 1 of 4 next to a person who had
  // run out of them, which buried the ones needing a decision.
  const [warningView, setWarningView] = usePersistentFilter('hr.dailyReports.warningView', 'escalated');
  const [actionDialog, setActionDialog] = useState<{ escalationId: string; employeeName: string; monthKey: string } | null>(null);
  const [actionNote, setActionNote] = useState('');
  const [warningSearch, setWarningSearch] = usePersistentFilter('hr.dailyReports.warningSearch', '');
  const [groups, setGroups] = useState<DailyReportWarningGroup[]>([]);
  const [threshold, setThreshold] = useState(3);

  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState('');
  const [claimDialog, setClaimDialog] = useState<ClaimDialog | null>(null);
  const [waiveDialog, setWaiveDialog] = useState<WaiveDialog | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [claimMonth, setClaimMonth] = usePersistentFilter<string[]>('hr.dailyReports.claimMonth', []);
  const [openGroupKey, setOpenGroupKey] = useState<string | null>(null);

  // Leave claims: month filter (by reporting date) and newest date first.
  const claimMonthOptions = useMemo(() => {
    const keys = [...new Set(claims.map((c) => (c.report_date || '').slice(0, 7)).filter(Boolean))].sort().reverse();
    return keys.map((k) => ({ value: k, label: `${MONTH_NAMES[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` }));
  }, [claims]);
  const shownClaims = useMemo(
    () =>
      [...claims]
        .filter((c) => !claimMonth.length || claimMonth.includes((c.report_date || '').slice(0, 7)))
        .sort((a, b) => (b.report_date || '').localeCompare(a.report_date || '')),
    [claims, claimMonth]
  );
  const claimPager = usePagination(shownClaims, 25);

  // Warnings: unactioned escalations first, then most active warnings.
  const shownGroups = useMemo(
    () =>
      [...groups].sort(
        (a, b) =>
          Number(b.hr_escalated && !b.hr_action_taken_at) - Number(a.hr_escalated && !a.hr_action_taken_at) ||
          b.active_warnings - a.active_warnings
      ),
    [groups]
  );
  const warningPager = usePagination(shownGroups, 25);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed('');
    try {
      if (tab === 'leave') {
        const params = new URLSearchParams();
        setListParam(params, 'status', claimStatus);
        if (claimSearch.trim()) params.set('search', claimSearch.trim());
        const response = await fetch(`/api/daily-reports/hr/leave-claims?${params.toString()}`);
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
        setClaims(body.claims ?? []);
        setClaimTotal(body.total ?? 0);
      } else {
        const params = new URLSearchParams({ month, view: warningView });
        if (warningSearch.trim()) params.set('search', warningSearch.trim());
        const response = await fetch(`/api/daily-reports/hr/warnings?${params.toString()}`);
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
        setGroups(body.groups ?? []);
        setThreshold(body.threshold ?? 3);
      }
    } catch (error) {
      setLoadFailed(error instanceof Error ? error.message : 'Could not load this page.');
    } finally {
      setLoading(false);
    }
  }, [tab, claimStatus, claimSearch, month, warningView, warningSearch]);

  useEffect(() => {
    load();
  }, [load]);

  useAutoRefresh(load, { enabled: !claimDialog && !waiveDialog && !actionDialog && !openGroupKey && !loading });

  async function decideClaim() {
    if (!claimDialog) return;
    if (!reason.trim()) return toast.error('Record a reason for this decision.');
    setSaving(true);
    try {
      const response = await fetch(`/api/daily-reports/hr/leave-claims/${claimDialog.claim.id}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: claimDialog.decision, reason: reason.trim() })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || `Could not record this decision (${response.status})`);
      setClaimDialog(null);
      setReason('');
      await load();
      toast.success(
        claimDialog.decision === 'APPROVED'
          ? body?.waivedWarningId
            ? 'Leave approved, and the warning already recorded for that date has been waived.'
            : 'Leave approved. That date is exempt.'
          : body?.rejectionOutcome === 'waived'
            ? 'Leave rejected, and the reporting obligation for that date has been waived per policy.'
            : 'Leave rejected. The report for that date is still expected.'
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not record this decision.');
    } finally {
      setSaving(false);
    }
  }

  async function waive() {
    if (!waiveDialog) return;
    if (!reason.trim()) return toast.error('A reason is required to waive a warning.');
    setSaving(true);
    try {
      const response = await fetch(`/api/daily-reports/hr/warnings/${waiveDialog.warningId}/waive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || `Could not waive this warning (${response.status})`);
      setWaiveDialog(null);
      setReason('');
      await load();
      toast.success('Warning waived. It stays in the history but no longer counts towards escalation.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not waive this warning.');
    } finally {
      setSaving(false);
    }
  }

  // Clearing an escalation is NOT waiving a warning — HR may well decide the
  // warnings stand. This records that they dealt with it, and is what stops
  // the two-day reminders going to the HR manager.
  async function recordAction() {
    if (!actionDialog) return;
    if (!actionNote.trim()) return toast.error('Record what action was taken.');
    setSaving(true);
    try {
      const response = await fetch(`/api/daily-reports/hr/escalations/${actionDialog.escalationId}/acknowledge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: actionNote.trim() })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || `Could not record this action (${response.status})`);
      setActionDialog(null);
      setActionNote('');
      await load();
      toast.success('Action recorded. The HR manager will no longer be reminded about this one.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not record this action.');
    } finally {
      setSaving(false);
    }
  }

  const title = 'Daily Report Review';
  const subtitle = 'HR › leave claims and missed-report warnings.';

  const pendingCount = claims.filter((claim) => claim.status === 'PENDING').length;
  const approvedCount = claims.filter((claim) => claim.status === 'APPROVED').length;
  const rejectedCount = claims.filter((claim) => claim.status === 'REJECTED').length;
  const escalatedGroups = groups.filter((group) => group.hr_escalated).length;
  const totalActive = groups.reduce((sum, group) => sum + group.active_warnings, 0);

  const openGroup = openGroupKey ? groups.find((g) => `${g.employee_id}-${g.month_key}` === openGroupKey) ?? null : null;

  const claimColumns: TableColumn<DailyReportLeaveClaimRecord>[] = [
    {
      key: 'employee',
      header: 'Employee',
      render: (claim) => (
        <div className={r.person}>
          <span className={r.avatar} aria-hidden="true">{initials(claim.employee_name)}</span>
          <span className={r.personText}>
            <span className={r.name}>{claim.employee_name}</span>
            <span className={r.sub}>{claim.department_name || '—'}</span>
          </span>
        </div>
      )
    },
    {
      key: 'date',
      header: 'Reporting date',
      render: (claim) => (
        <div className={r.personText}>
          <span className={r.name}>{formatDate(claim.report_date)}</span>
          <span className={r.sub}>Claimed {formatDateTime(claim.created_at)}</span>
        </div>
      )
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (claim) => (
        <div className={r.reasonCell}>
          <span className={r.reasonText} title={claim.reason}>{claim.reason}</span>
          {claim.attachments.length > 0 && (
            <span className={r.attachRow}>
              {claim.attachments.map((attachment) => (
                <a
                  key={attachment.path}
                  href={`/api/uploads/file/${attachment.path}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={r.attach}
                  onClick={(e) => e.stopPropagation()}
                >
                  <Paperclip aria-hidden="true" /> {attachment.name}
                </a>
              ))}
            </span>
          )}
        </div>
      )
    },
    {
      key: 'status',
      header: 'Status',
      render: (claim) => (
        <span className={`${r.pill} ${claim.status === 'APPROVED' ? r.pillOk : claim.status === 'REJECTED' ? r.pillBad : r.pillWarn}`}>
          {claim.status === 'PENDING' ? 'Pending' : claim.status === 'APPROVED' ? 'Approved' : 'Rejected'}
        </span>
      )
    },
    {
      key: 'decision',
      header: 'Decision',
      render: (claim) =>
        claim.status === 'PENDING' ? (
          <span className={r.muted}>Awaiting HR</span>
        ) : (
          <div className={r.personText}>
            <span className={r.name}>{claim.reviewed_by_name || '—'}</span>
            <span className={r.sub} title={claim.decision_reason || ''}>
              {formatDateTime(claim.reviewed_at)}
              {claim.decision_reason ? ` · ${claim.decision_reason}` : ''}
            </span>
          </div>
        )
    },
    {
      key: 'actions',
      header: '',
      render: (claim) =>
        claim.status === 'PENDING' ? (
          <RowActions
            label="Claim actions"
            actions={[
              {
                key: 'approve', pinned: true,
                label: 'Approve',
                icon: <CheckCircle2 />,
                onClick: () => {
                  setReason('');
                  setClaimDialog({ claim, decision: 'APPROVED' });
                }
              },
              {
                key: 'reject', pinned: true,
                label: 'Reject',
                icon: <XCircle />,
                destructive: true,
                onClick: () => {
                  setReason('');
                  setClaimDialog({ claim, decision: 'REJECTED' });
                }
              }
            ]}
          />
        ) : null
    }
  ];

  const warningColumns: TableColumn<DailyReportWarningGroup>[] = [
    {
      key: 'employee',
      header: 'Employee',
      render: (g) => (
        <div className={r.person}>
          <span className={r.avatar} aria-hidden="true">{initials(g.employee_name)}</span>
          <span className={r.personText}>
            <span className={r.name}>{g.employee_name}</span>
            <span className={r.sub}>{g.department_name || '—'}</span>
          </span>
        </div>
      )
    },
    {
      key: 'active',
      header: 'Active warnings',
      render: (g) => {
        const pct = Math.min(100, Math.round((g.active_warnings / Math.max(1, threshold)) * 100));
        return (
          <div className={r.meter} title={`${g.active_warnings} of ${threshold} before escalation`}>
            <div className={r.meterTrack}>
              <div className={`${r.meterFill} ${g.active_warnings >= threshold ? r.meterFull : ''}`} style={{ width: `${pct}%` }} />
            </div>
            <span className={r.meterText}>{g.active_warnings} / {threshold}</span>
          </div>
        );
      }
    },
    { key: 'pattern', header: 'Pattern', render: (g) => <span className={r.sub}>{PATTERN_LABEL[g.pattern] ?? g.pattern}</span> },
    {
      key: 'latest',
      header: 'Latest warning',
      render: (g) => {
        const final = finalActiveWarning(g.warnings);
        return final ? <span className={r.name}>{formatDate(final.report_date)}</span> : <span className={r.muted}>All waived</span>;
      }
    },
    {
      key: 'escalation',
      header: 'Escalation',
      render: (g) =>
        !g.hr_escalated ? (
          <span className={r.muted}>Not escalated</span>
        ) : g.hr_action_taken_at ? (
          <span className={`${r.pill} ${r.pillOk}`}>Actioned</span>
        ) : (
          <div className={r.personText}>
            <span className={`${r.pill} ${r.pillBad}`}>Action pending</span>
            {g.hr_reminders_sent > 0 && <span className={r.sub}>Manager reminded {g.hr_reminders_sent}×</span>}
          </div>
        )
    },
    { key: 'waived', header: 'Waived', headerClassName: r.num, cellClassName: r.num, render: (g) => g.waived_warnings || <span className={r.muted}>0</span> },
    {
      key: 'open',
      header: '',
      render: (g) => (
        <CommonButton variant="link" size="sm" onClick={(e) => { e.stopPropagation(); setOpenGroupKey(`${g.employee_id}-${g.month_key}`); }}>
          Review
        </CommonButton>
      )
    }
  ];

  return (
    <AppShell title={title} subtitle={subtitle} fillPage={!loadFailed}>
      <div className={styles.tabRow} role="tablist" aria-label="Daily report review sections">
        <SegmentedButton active={tab === 'leave'} onClick={() => setTab('leave')} role="tab" aria-selected={tab === 'leave'}>
          Leave Claims
        </SegmentedButton>
        <SegmentedButton active={tab === 'warnings'} onClick={() => setTab('warnings')} role="tab" aria-selected={tab === 'warnings'}>
          Warnings
        </SegmentedButton>
        <span className={r.tabActions}>
          {/* Server decides scope: HR manager / admin get every employee. */}
          <DailyReportPdfExport mode="team" label="All Employees Reports PDF" />
        </span>
      </div>

      {loadFailed ? (
        <ErrorState message={loadFailed} onRetry={load} />
      ) : tab === 'leave' ? (
        <>
          <div className={r.statRow}>
            <StatTile value={claimTotal} label="Claims in this view" tone="brand" />
            <StatTile value={pendingCount} label="Awaiting your decision" tone={pendingCount ? 'warning' : 'default'} />
            <StatTile value={approvedCount} label="Approved" tone="success" />
            <StatTile value={rejectedCount} label="Rejected" tone={rejectedCount ? 'danger' : 'default'} />
          </div>

          <FilterBar>
            <SearchInput value={claimSearch} placeholder="Search employee…" onChange={(v) => setClaimSearch(v)} aria-label="Search employee" />
            <Dropdown
              multiselect
              value={claimStatus}
              onChange={setClaimStatus}
              placeholder="All statuses"
              label="Status"
              ariaLabel="Claim status"
              options={[
                { value: 'PENDING', label: 'Pending' },
                { value: 'APPROVED', label: 'Approved' },
                { value: 'REJECTED', label: 'Rejected' }
              ]}
            />
            <Dropdown multiselect value={claimMonth} onChange={setClaimMonth} options={claimMonthOptions} placeholder="All months" label="Month" />
            <RefreshButton onRefresh={load} loading={loading} label="Refresh leave claims" pushRight />
          </FilterBar>

          {loading && !claims.length ? (
            <SkeletonTable columns={6} rows={6} />
          ) : (
            <>
              <Table
                columns={claimColumns}
                rows={claimPager.rows}
                rowKey={(claim) => claim.id}
                empty={
                  <EmptyState
                    icon={CalendarOff}
                    title={claimStatus.length === 1 && claimStatus[0] === 'PENDING' ? 'No leave claims awaiting a decision' : 'No leave claims match this filter'}
                    message="When an employee marks a reporting date as leave, the claim appears here for approval."
                  />
                }
              />
              <TablePager {...claimPager.props} noun="claims" />
            </>
          )}
        </>
      ) : (
        <>
          <div className={r.statRow}>
            <StatTile
              value={groups.length}
              label={warningView === 'escalated' ? 'Needing your action' : 'Employees in this view'}
              tone={warningView === 'escalated' && groups.length ? 'danger' : 'brand'}
            />
            <StatTile value={totalActive} label="Active warnings" tone={totalActive ? 'danger' : 'default'} />
            <StatTile value={escalatedGroups} label="Escalated to HR" tone={escalatedGroups ? 'warning' : 'default'} />
            <StatTile value={threshold} label="Escalation threshold" />
          </div>

          <FilterBar>
            <SearchInput value={warningSearch} placeholder="Search employee…" onChange={(v) => setWarningSearch(v)} aria-label="Search employee" />
            <Input type="month" auto value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Reporting month" />
            <Dropdown
              value={warningView}
              onChange={(v) => setWarningView(v || 'escalated')}
              clearable={false}
              ariaLabel="Warning view"
              options={[
                { value: 'escalated', label: 'Needs action — final warning reached' },
                { value: 'active', label: 'Everyone with any active warning' },
                { value: 'all', label: 'All, including fully waived' }
              ]}
            />
            <RefreshButton onRefresh={load} loading={loading} label="Refresh warnings" pushRight />
          </FilterBar>

          {loading && !groups.length ? (
            <SkeletonTable columns={7} rows={5} />
          ) : (
            <>
              <Table
                columns={warningColumns}
                rows={warningPager.rows}
                rowKey={(g) => `${g.employee_id}-${g.month_key}`}
                onRowClick={(g) => setOpenGroupKey(`${g.employee_id}-${g.month_key}`)}
                rowClassName={(g) => (g.hr_escalated && !g.hr_action_taken_at ? r.rowAlert : undefined)}
                empty={
                  <EmptyState
                    icon={ShieldAlert}
                    title={warningView === 'escalated' ? 'Nobody has reached the warning limit this month' : 'No missed-report warnings for this month'}
                    message={
                      warningView === 'escalated'
                        ? `Nothing needs your decision. Employees below ${threshold} warnings are not shown here — switch the filter above to see them.`
                        : 'Warnings are recorded when a reporting deadline passes with no report and no leave claim.'
                    }
                  />
                }
              />
              <TablePager {...warningPager.props} noun="employees" />
            </>
          )}
        </>
      )}

      {openGroup && (
        <Drawer
          title={`${openGroup.employee_name} — ${openGroup.month_key}`}
          ariaLabel={`Warnings for ${openGroup.employee_name}`}
          onClose={() => setOpenGroupKey(null)}
        >
          {(() => {
            const group = openGroup;
            const final = finalActiveWarning(group.warnings);
            const earlier = earlierActiveWarnings(group.warnings);
            return (
              <div className={r.drawerBody}>
                <div className={r.drawerHead}>
                  <span className={`${r.avatar} ${r.avatarLg}`} aria-hidden="true">{initials(group.employee_name)}</span>
                  <div className={r.personText}>
                    <span className={r.name}>{group.employee_name}</span>
                    <span className={r.sub}>
                      {group.department_name || '—'} · {PATTERN_LABEL[group.pattern] ?? group.pattern}
                      {group.hr_escalated_at && ` · escalated ${formatDateTime(group.hr_escalated_at)}`}
                    </span>
                  </div>
                </div>

                <div className={r.block}>
                  <div className={r.blockLabel}>Latest warning</div>
                  {final ? (
                    <>
                      <div className={r.blockText}>{finalWarningHeadline(group, threshold)}</div>
                      <div className={r.chipRow}>
                        <CommonButton
                          variant="outlined"
                          size="sm"
                          onClick={() => {
                            setReason('');
                            setWaiveDialog({ warningId: final.id, employeeName: group.employee_name, reportDate: final.report_date });
                          }}
                        >
                          {formatDate(final.report_date)} · waive
                        </CommonButton>
                      </div>
                    </>
                  ) : (
                    <div className={r.blockText}>Every warning this month has been waived — nothing to action.</div>
                  )}
                </div>

                {/* Waiving an EARLIER date is how an employee is brought back
                    under the threshold, so the run-up stays reachable. */}
                {earlier.length > 0 && (
                  <div className={r.block}>
                    <div className={r.blockLabel}>{earlier.length} earlier {earlier.length === 1 ? 'warning' : 'warnings'} this month</div>
                    <div className={r.chipRow}>
                      {earlier.map((warning) => (
                        <CommonButton
                          key={warning.id}
                          variant="outlined"
                          size="sm"
                          onClick={() => {
                            setReason('');
                            setWaiveDialog({ warningId: warning.id, employeeName: group.employee_name, reportDate: warning.report_date });
                          }}
                        >
                          {formatDate(warning.report_date)} · waive
                        </CommonButton>
                      ))}
                    </div>
                  </div>
                )}

                {/* The escalation's own state is separate from the warnings:
                    HR can decide the warnings STAND and still have acted. */}
                {group.hr_escalated && group.escalation_id && (
                  <div className={r.block}>
                    <div className={r.blockLabel}>HR escalation</div>
                    {group.hr_action_taken_at ? (
                      <div className={r.blockText}>
                        Actioned{group.hr_action_by_name ? ` by ${group.hr_action_by_name}` : ''} on {formatDateTime(group.hr_action_taken_at)}
                        {group.hr_action_note ? ` — ${group.hr_action_note}` : ''}
                      </div>
                    ) : (
                      <>
                        <div className={r.blockText}>
                          Action pending{group.hr_escalated_at ? ` since ${formatDateTime(group.hr_escalated_at)}` : ''}
                          {group.hr_reminders_sent > 0 && ` · manager reminded ${group.hr_reminders_sent}×`}
                        </div>
                        <div className={r.chipRow}>
                          <CommonButton
                            variant="primary"
                            size="sm"
                            onClick={() => {
                              setActionNote('');
                              setActionDialog({ escalationId: group.escalation_id, employeeName: group.employee_name, monthKey: group.month_key });
                            }}
                          >
                            Record action
                          </CommonButton>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* "Who waived this and why" is the first question asked when
                    a waiver is queried later. */}
                {group.waived_warnings > 0 && (
                  <div className={r.block}>
                    <div className={r.blockLabel}>{group.waived_warnings} waived this month</div>
                    <ul className={r.waivedList}>
                      {group.warnings
                        .filter((warning) => warning.status === 'WAIVED')
                        .map((warning) => (
                          <li key={warning.id}>
                            <strong>{formatDate(warning.report_date)}</strong> waived{warning.waived_by_name ? ` by ${warning.waived_by_name}` : ''}
                            {warning.waived_at ? ` on ${formatDateTime(warning.waived_at)}` : ''}
                            {warning.waiver_reason ? ` — ${warning.waiver_reason}` : ''}
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
              </div>
            );
          })()}
        </Drawer>
      )}

      {claimDialog && (
        <Modal
          title={`${claimDialog.decision === 'APPROVED' ? 'Approve' : 'Reject'} leave claim — ${claimDialog.claim.employee_name}`}
          ariaLabel="Record a decision on this leave claim"
          onClose={() => setClaimDialog(null)}
          dismissible={!saving}
          footer={
            <>
              <ModalCancelButton onClick={() => setClaimDialog(null)} disabled={saving}>Cancel</ModalCancelButton>
              <ModalOkButton onClick={decideClaim} disabled={saving}>
                {saving ? 'Recording…' : claimDialog.decision === 'APPROVED' ? 'Approve' : 'Reject'}
              </ModalOkButton>
            </>
          }
        >
          <p className={styles.sectionHint}>
            {formatDate(claimDialog.claim.report_date)} · {claimDialog.claim.reason}
          </p>
          <p className={styles.sectionHint}>
            {claimDialog.decision === 'APPROVED'
              ? 'Approving exempts this reporting date and waives any missed-report warning already recorded for it.'
              : 'Rejecting means the report for this date is expected again. Whether a warning is then recorded follows the rejection policy set in Daily Report Configuration — no backdated warning is created here.'}
          </p>
          <div className={calcStyles.field}>
            <label className={calcStyles.label} htmlFor="decision-reason">Reason *</label>
            <Textarea
              id="decision-reason"
              rows={3}
              maxLength={2000}
              value={reason}
              placeholder={claimDialog.decision === 'APPROVED' ? 'e.g. Approved sick leave on record for this date.' : 'e.g. No leave was approved for this date.'}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </Modal>
      )}

      {actionDialog && (
        <Modal
          title={`Record HR action — ${actionDialog.employeeName}, ${actionDialog.monthKey}`}
          ariaLabel="Record the action HR took on this escalation"
          onClose={() => setActionDialog(null)}
          dismissible={!saving}
          footer={
            <>
              <ModalCancelButton onClick={() => setActionDialog(null)} disabled={saving}>Cancel</ModalCancelButton>
              <ModalOkButton onClick={recordAction} disabled={saving || !actionNote.trim()}>
                {saving ? 'Saving…' : 'Record Action'}
              </ModalOkButton>
            </>
          }
        >
          <div className={`${styles.banner} ${styles.bannerNotice}`}>
            <span className={styles.bannerIcon}><ShieldAlert size={17} /></span>
            <div className={styles.bannerBody}>
              <div className={styles.bannerHeadline}>This closes the escalation, not the warnings</div>
              <div className={styles.bannerDetail}>
                The warnings stay exactly as they are — waive them separately if that is the right call. Recording an action here says HR
                has dealt with it, and stops the reminders to the HR manager.
              </div>
            </div>
          </div>
          <div className={calcStyles.field}>
            <label className={calcStyles.label} htmlFor="hr-action-note">
              What was done <span className={calcStyles.small}>(required)</span>
            </label>
            <Textarea
              id="hr-action-note"
              value={actionNote}
              onChange={(e) => setActionNote(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="e.g. Spoken to him and his manager on 31 Oct; reports to be filed daily from Monday"
              disabled={saving}
            />
          </div>
        </Modal>
      )}

      {waiveDialog && (
        <Modal
          title={`Waive warning — ${waiveDialog.employeeName}, ${formatDate(waiveDialog.reportDate)}`}
          ariaLabel="Waive a missed-report warning"
          onClose={() => setWaiveDialog(null)}
          dismissible={!saving}
          footer={
            <>
              <ModalCancelButton onClick={() => setWaiveDialog(null)} disabled={saving}>Cancel</ModalCancelButton>
              <ModalOkButton onClick={waive} disabled={saving}>{saving ? 'Waiving…' : 'Waive Warning'}</ModalOkButton>
            </>
          }
        >
          <p className={styles.sectionHint}>
            The warning stays visible in this employee&apos;s history, marked as waived and attributed to you, and stops counting towards the HR
            escalation threshold. Warnings are never deleted.
          </p>
          <div className={calcStyles.field}>
            <label className={calcStyles.label} htmlFor="waive-reason">Reason *</label>
            <Textarea
              id="waive-reason"
              rows={3}
              maxLength={2000}
              value={reason}
              placeholder="e.g. Employee was on approved leave; claim raised late."
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </Modal>
      )}
    </AppShell>
  );
}
