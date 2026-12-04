'use client';

import { useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { FileText, Pencil, Plus, Save, Target as TargetIcon } from 'lucide-react';
import AppShell from './AppShell';
import Table from './ui/Table';
import StatusBadge, { StatusTone } from './ui/StatusBadge';
import CommonButton from './ui/CommonButton';
import ErrorState from './ui/ErrorState';
import EmptyState from './ui/EmptyState';
import { SkeletonStatCards, SkeletonTable } from './ui/Skeleton';
import { useToast } from './ui/ToastProvider';
import TargetDrilldownModal from './TargetDrilldownModal';
import TargetFormDialog from './TargetFormDialog';
import StatTile from './ui/StatTile';
import { currentFiscalYear, fiscalYearOptions, listPeriodOptions, periodContainingDate, TargetPeriodType } from '@/lib/targetPeriod';
import { formatMoney } from '@/lib/format';
import calcStyles from './calculator.module.css';
import historyStyles from './quotationHistory.module.css';
import styles from './targetDetails.module.css';
import { RefreshButton } from './ui/ListControls';
import Select from './ui/Select';
import TablePager, { usePagination } from './ui/TablePager';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import SegmentedToggle from './ui/SegmentedToggle';

const PERIOD_TYPE_LABEL: Record<TargetPeriodType, string> = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  half_yearly: 'Half-Yearly',
  annual: 'Annual'
};

const TARGET_STATUS_LABEL: Record<string, string> = {
  not_started: 'Not Started',
  on_track: 'On Track',
  at_risk: 'At Risk',
  achieved: 'Achieved',
  exceeded: 'Exceeded'
};

interface EmployeeRow {
  employeeId: string;
  username: string;
  name: string;
  designation: string;
  targetId: string | null;
  targetAmount: number;
  achievedAmount: number;
  achievementPercent: number;
  status: string;
  updatedAt: string;
}

interface TargetsPayload {
  periodType: TargetPeriodType;
  fiscalYear: string;
  periodKey: string;
  periodStart: string;
  periodEnd: string;
  displayPeriod: string;
  summary: {
    totalTarget: number;
    totalAchieved: number;
    achievementPercent: number;
    employeeCount: number;
    exceededCount: number;
    achievedCount: number;
    onTrackCount: number;
    atRiskCount: number;
    notStartedCount: number;
  };
  employees: EmployeeRow[];
}

interface WeeklyQuotation {
  id: string;
  quotationNumber: string;
  clientName: string;
  status: string;
  total: number;
  project: { id: string; label: string; stage: string; status: string } | null;
}

export default function TargetDetailsView() {
  const toast = useToast();
  const [tab, setTab] = usePersistentFilter<'overview' | 'weekly'>('targets.main.tab', 'overview');

  const [periodType, setPeriodType] = usePersistentFilter<TargetPeriodType>('targets.main.periodType', 'monthly');
  const [fiscalYear, setFiscalYear] = usePersistentFilter('targets.main.fiscalYear', currentFiscalYear());
  const [periodKey, setPeriodKey] = usePersistentFilter('targets.main.periodKey', () => periodContainingDate('monthly').periodKey);

  const [data, setData] = useState<TargetsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const [drilldown, setDrilldown] = useState<{ employeeId: string; name: string } | null>(null);
  // No period on this — the form always edits the fiscal year's 12 months,
  // whichever period the table is currently filtered to, because the months
  // are the only figures that are entered (lib/targetRollup.ts).
  const [formTarget, setFormTarget] = useState<{ employeeId: string; name: string } | null>(null);

  const periodOptions = useMemo(() => listPeriodOptions(periodType, fiscalYear), [periodType, fiscalYear]);

  // Switching period type resets to "the period containing today" rather
  // than leaving a stale key from the previous type around.
  function handlePeriodTypeChange(next: TargetPeriodType) {
    setPeriodType(next);
    setPeriodKey(periodContainingDate(next).periodKey);
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    const params = new URLSearchParams({ periodType, fiscalYear, periodKey });
    fetch(`/api/targets?${params.toString()}`)
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((json: TargetsPayload) => {
        if (!cancelled) setData(json);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [periodType, fiscalYear, periodKey, reloadKey]);

  const load = () => setReloadKey((k) => k + 1);

  return (
    <AppShell
      fillPage={tab === 'overview'}
      title="Target Details"
      subtitle={data?.displayPeriod ? `Sales Team targets vs achievement — showing ${data.displayPeriod}` : 'Sales Team targets vs achievement, by period.'}
    >
      <div className={styles.tabBar}>
        <SegmentedToggle<'overview' | 'weekly'>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'overview', label: 'Overview' },
            { value: 'weekly', label: 'Weekly Update' }
          ]}
        />
      </div>

      <FilterBar>
        <span className={historyStyles.filterDateGroup}>
          <label className={historyStyles.filterDateGroupLabel} htmlFor="targetPeriodType">View by</label>
          <Select auto id="targetPeriodType" value={periodType} onChange={(e) => handlePeriodTypeChange(e.target.value as TargetPeriodType)}>
            {(Object.keys(PERIOD_TYPE_LABEL) as TargetPeriodType[]).map((pt) => (
              <option key={pt} value={pt}>{PERIOD_TYPE_LABEL[pt]}</option>
            ))}
          </Select>
        </span>
        <span className={historyStyles.filterDateGroup}>
          <label className={historyStyles.filterDateGroupLabel} htmlFor="targetFiscalYear">Year</label>
          <Select auto id="targetFiscalYear" value={fiscalYear} onChange={(e) => setFiscalYear(e.target.value)}>
            {fiscalYearOptions().map((fy) => (
              <option key={fy} value={fy}>FY {fy}</option>
            ))}
          </Select>
        </span>
        {periodType !== 'annual' && (
          <span className={historyStyles.filterDateGroup}>
            <label className={historyStyles.filterDateGroupLabel} htmlFor="targetPeriodKey">Period</label>
            <Select auto id="targetPeriodKey" value={periodKey} onChange={(e) => setPeriodKey(e.target.value)}>
              {periodOptions.map((p) => (
                <option key={p.key} value={p.key}>{p.label}</option>
              ))}
            </Select>
          </span>
        )}
        <RefreshButton onRefresh={load} loading={loading} pushRight />
      </FilterBar>

      {loading ? (
        tab === 'overview' ? (
          <>
            <SkeletonStatCards count={4} withIcon={false} />
            <SkeletonTable columns={7} rows={6} />
          </>
        ) : (
          <SkeletonTable columns={4} rows={6} />
        )
      ) : loadFailed ? (
        <ErrorState message="Could not load Target Details — check your connection and try again." onRetry={load} />
      ) : !data ? null : tab === 'overview' ? (
        <OverviewTab
          data={data}
          onOpenDrilldown={(employeeId, name) => setDrilldown({ employeeId, name })}
          onOpenForm={(row) => setFormTarget({ employeeId: row.employeeId, name: row.name })}
        />
      ) : (
        <WeeklyUpdateTab data={data} periodType={periodType} fiscalYear={fiscalYear} periodKey={periodKey} toast={toast} onChanged={load} />
      )}

      {drilldown && (
        <TargetDrilldownModal
          employeeId={drilldown.employeeId}
          employeeName={drilldown.name}
          periodType={periodType}
          fiscalYear={fiscalYear}
          periodKey={periodKey}
          onClose={() => setDrilldown(null)}
        />
      )}

      {formTarget && (
        <TargetFormDialog
          employeeId={formTarget.employeeId}
          employeeName={formTarget.name}
          defaultFiscalYear={fiscalYear}
          onClose={() => setFormTarget(null)}
          onSaved={(saved) => {
            setFormTarget(null);
            // Follow the target to wherever it was saved. The dialog can save
            // to a different period type than the page is showing, and the
            // list query matches period_type AND period_start exactly
            // (lib/salesTargetStore.ts listSalesTargets), so landing back on
            // the old period shows the new target nowhere at all.
            setPeriodType(saved.periodType);
            setFiscalYear(saved.fiscalYear);
            setPeriodKey(saved.periodKey);
            // Bumped as well as the three above: if the target was saved to
            // the period already on screen, none of those setters change
            // anything and the fetch effect would not re-run, leaving the new
            // figure off the page.
            load();
          }}
        />
      )}
    </AppShell>
  );
}

function initials(name: string): string {
  return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

/** Achievement bar: green at/over target, amber partway, red when at risk. */
function ProgressBar({ percent, status }: { percent: number; status?: string }) {
  const tone = status === 'at_risk' ? styles.fillBad : percent >= 100 ? styles.fillGood : styles.fillMid;
  return (
    <span className={styles.progressTrack} aria-hidden="true">
      <span className={`${styles.progressFill} ${tone}`} style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
    </span>
  );
}

function OverviewTab({
  data,
  onOpenDrilldown,
  onOpenForm
}: {
  data: TargetsPayload;
  onOpenDrilldown: (employeeId: string, name: string) => void;
  onOpenForm: (row: EmployeeRow) => void;
}) {
  const { summary } = data;
  const [search, setSearch] = usePersistentFilter('targets.overview.search', '');
  const [statusFilter, setStatusFilter] = usePersistentFilter<string[]>('targets.overview.status', []);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.employees
      .filter((r) => !statusFilter.length || statusFilter.includes(r.status))
      .filter((r) => !q || `${r.name} ${r.username} ${r.designation}`.toLowerCase().includes(q))
      // Who needs attention first: people with a target, lowest achievement first.
      .sort((a, b) => Number(!a.targetId) - Number(!b.targetId) || a.achievementPercent - b.achievementPercent);
  }, [data.employees, search, statusFilter]);

  const pager = usePagination(rows, 25);
  const remaining = Math.max(0, summary.totalTarget - summary.totalAchieved);

  return (
    <>
      {/* One slim strip — the table below gets the screen. */}
      <div className={styles.tileRow}>
        <StatTile label="Total target" value={formatMoney(summary.totalTarget)} tone="info" />
        <StatTile label="Achieved" value={formatMoney(summary.totalAchieved)} tone="success" />
        <StatTile label="Remaining" value={formatMoney(remaining)} tone="warning" />
        <StatTile label="Achievement %" value={`${summary.achievementPercent}%`} tone="brand" />
        <StatTile label="Achieved / exceeded" value={summary.achievedCount + summary.exceededCount} tone="success" onClick={() => setStatusFilter(['achieved', 'exceeded'])} />
        <StatTile label="At risk" value={summary.atRiskCount} tone={summary.atRiskCount ? 'danger' : 'default'} onClick={() => setStatusFilter(['at_risk'])} />
      </div>

      <FilterBar>
        <SearchInput value={search} onChange={(v) => setSearch(v)} placeholder="Search employee…" />
        <Dropdown
          multiselect
          value={statusFilter}
          onChange={setStatusFilter}
          options={Object.entries(TARGET_STATUS_LABEL).map(([value, label]) => ({ value, label }))}
          placeholder="All statuses"
          label="Status"
        />
      </FilterBar>

      <Table
        columns={[
          {
            key: 'employee',
            header: 'Employee',
            render: (row: EmployeeRow) => (
              <button type="button" className={styles.personBtn} onClick={() => onOpenDrilldown(row.employeeId, row.name)}>
                <span className={styles.avatar} aria-hidden="true">{initials(row.name)}</span>
                <span className={styles.personText}>
                  <span className={styles.personName}>{row.name}</span>
                  <span className={styles.personSub}>{row.designation || `@${row.username}`}</span>
                </span>
              </button>
            )
          },
          { key: 'target', header: 'Target', headerClassName: styles.num, cellClassName: styles.num, render: (row: EmployeeRow) => (row.targetId ? formatMoney(row.targetAmount) : <span className={styles.muted}>Not set</span>) },
          {
            key: 'achievement',
            header: 'Achievement',
            render: (row: EmployeeRow) => (
              <div className={styles.achCell}>
                <div className={styles.achTop}>
                  <span className={styles.achAmount}>{formatMoney(row.achievedAmount)}</span>
                  {row.targetId && <span className={styles.achPercent}>{row.achievementPercent}%</span>}
                </div>
                {row.targetId && <ProgressBar percent={row.achievementPercent} status={row.status} />}
              </div>
            )
          },
          { key: 'remaining', header: 'Remaining', headerClassName: styles.num, cellClassName: styles.num, render: (row: EmployeeRow) => (row.targetId ? formatMoney(Math.max(0, row.targetAmount - row.achievedAmount)) : '—') },
          {
            key: 'status',
            header: 'Status',
            render: (row: EmployeeRow) => (
              <StatusBadge tone={row.status === 'achieved' ? 'won' : (row.status as StatusTone)} label={TARGET_STATUS_LABEL[row.status] || row.status} />
            )
          },
          { key: 'updatedAt', header: 'Updated', render: (row: EmployeeRow) => <span className={styles.muted}>{row.updatedAt ? new Date(row.updatedAt).toLocaleDateString('en-IN') : '—'}</span> },
          {
            key: 'actions',
            header: '',
            render: (row: EmployeeRow) => (
              <CommonButton variant={row.targetId ? 'ghost' : 'primary'} size="sm" leadingIcon={row.targetId ? <Pencil /> : <Plus />} onClick={() => onOpenForm(row)}>
                {row.targetId ? 'Edit' : 'Set target'}
              </CommonButton>
            )
          }
        ]}
        rows={pager.rows}
        rowKey={(row) => row.employeeId}
        empty={
          <EmptyState
            icon={TargetIcon}
            title={data.employees.length === 0 ? 'No Sales Team employees found' : 'No employees match'}
            message={data.employees.length === 0 ? 'Add employees to the Sales or GEM - Sales department to manage their targets here.' : 'Try a different search or status.'}
          />
        }
      />
      <TablePager {...pager.props} noun="employees" />
    </>
  );
}

function WeeklyUpdateTab({
  data,
  periodType,
  fiscalYear,
  periodKey,
  toast,
  onChanged
}: {
  data: TargetsPayload;
  periodType: TargetPeriodType;
  fiscalYear: string;
  periodKey: string;
  toast: ReturnType<typeof useToast>;
  onChanged: () => void;
}) {
  const [employeeId, setEmployeeId] = useState(data.employees[0]?.employeeId ?? '');
  const [quotations, setQuotations] = useState<WeeklyQuotation[] | null>(null);
  const [notes, setNotes] = useState('');
  const [targetId, setTargetId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!employeeId) {
      setQuotations([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ employeeId, periodType, fiscalYear, periodKey });
    fetch(`/api/targets/weekly-update?${params.toString()}`)
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((json: { target: { id: string | null; notes: string }; quotations: WeeklyQuotation[] }) => {
        if (cancelled) return;
        setQuotations(json.quotations);
        setNotes(json.target.notes || '');
        setTargetId(json.target.id);
      })
      .catch(() => {
        if (!cancelled) setError('Could not load this employee’s quotations for the selected period.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [employeeId, periodType, fiscalYear, periodKey]);

  async function flipStatus(quotationId: string, status: string) {
    setBusyId(quotationId);
    try {
      const response = await fetch('/api/targets/weekly-update', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'quotation_status', quotationId, status, periodType, fiscalYear, periodKey })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(body.error || 'Could not update this quotation’s status.');
        return;
      }
      setQuotations(body.quotations);
      toast.success('Quotation status updated.');
      onChanged();
    } catch {
      toast.error('Could not reach the server. Please try again.');
    } finally {
      setBusyId(null);
    }
  }

  async function saveNotes() {
    if (!targetId) {
      toast.error('Set a target for this employee and period before adding notes.');
      return;
    }
    try {
      const response = await fetch('/api/targets/weekly-update', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'notes', targetId, notes })
      });
      if (!response.ok) throw new Error();
      toast.success('Notes saved.');
    } catch {
      toast.error('Could not save notes. Please try again.');
    }
  }

  const selectedRow = data.employees.find((e) => e.employeeId === employeeId) ?? null;

  return (
    <div className={styles.weeklyStack}>
      <div className={styles.weeklyTop}>
        <Dropdown
          searchable
          value={employeeId}
          onChange={(v) => setEmployeeId(v)}
          options={data.employees.map((e) => ({ value: e.employeeId, label: e.name, description: e.designation || e.username }))}
          placeholder="Select an employee…"
          label="Employee"
          className={styles.employeePicker}
        />
        {selectedRow && (
          <div className={styles.weeklySummary}>
            <span className={styles.avatar} aria-hidden="true">{initials(selectedRow.name)}</span>
            <div className={styles.weeklyFigures}>
              <span className={styles.personSub}>
                {selectedRow.targetId ? `${formatMoney(selectedRow.achievedAmount)} of ${formatMoney(selectedRow.targetAmount)}` : 'No target set for this period'}
              </span>
              {selectedRow.targetId && <ProgressBar percent={selectedRow.achievementPercent} status={selectedRow.status} />}
            </div>
            {selectedRow.targetId && <span className={styles.achPercent}>{selectedRow.achievementPercent}%</span>}
          </div>
        )}
      </div>

      {loading ? (
        <SkeletonTable columns={4} rows={4} />
      ) : error ? (
        <ErrorState message={error} />
      ) : (
        <>
          <Table
            columns={[
              { key: 'quotationNumber', header: 'Billing / Quotation Ref', render: (q: WeeklyQuotation) => <span className={styles.personName}>{q.quotationNumber}</span> },
              { key: 'clientProject', header: 'Client / Project', render: (q: WeeklyQuotation) => q.project?.label || q.clientName || '—' },
              { key: 'total', header: 'Amount', headerClassName: styles.num, cellClassName: styles.num, render: (q: WeeklyQuotation) => formatMoney(q.total) },
              {
                key: 'status',
                header: 'Sales Status',
                render: (q: WeeklyQuotation) => (
                  <Select
                    dropdownSize="sm"
                    auto
                    value={q.status}
                    disabled={busyId === q.id}
                    onChange={(e) => flipStatus(q.id, e.target.value)}
                  >
                    <option value="draft">Draft</option>
                    <option value="sent">Sent</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                  </Select>
                )
              }
            ]}
            rows={quotations ?? []}
            rowKey={(q) => q.id}
            empty={<EmptyState icon={FileText} title="No quotations this period" message="No quotations recorded for this employee in the selected period." />}
          />

          <section className={styles.notesCard}>
            <label className={styles.notesLabel} htmlFor="target-notes">Notes for this period</label>
            <textarea
              id="target-notes"
              className={calcStyles.formControl}
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Following up with Acme Corp on Thursday"
            />
            <div className={styles.notesActions}>
              {!targetId && <span className={styles.muted}>Set a target for this period to add notes.</span>}
              <CommonButton variant="primary" size="sm" leadingIcon={<Save />} onClick={saveNotes} disabled={!targetId}>
                Save notes
              </CommonButton>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
