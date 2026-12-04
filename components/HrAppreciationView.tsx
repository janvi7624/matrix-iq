'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { Award, Plus } from 'lucide-react';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import { SkeletonTable } from './ui/Skeleton';
import t from './hrAppreciationList.module.css';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import StatTile from './ui/StatTile';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import SegmentedToggle from './ui/SegmentedToggle';
import Drawer from './ui/Drawer';
import Modal from './ui/Modal';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { RefreshButton } from './ui/ListControls';
import { useToast } from './ui/ToastProvider';
import styles from './hrAppreciation.module.css';
import Select from './ui/Select';

interface Savings {
  costSavingsPerMonth: string;
  timeSavingsValue: string;
  timeSavingsUnit: 'days' | 'hours' | 'mins' | '';
  energySavings: string;
  teamCostSavings: string;
  miscellaneous: string;
}

interface Row {
  id: string;
  employee_name: string;
  employee_department: string;
  nominated_by: string | null;
  nominated_by_name: string;
  task_given_date: string;
  task_deadline_date: string;
  task_completion_date: string;
  savings: Savings;
  description: string;
  attachment_url: string;
  reward_type: 'none' | 'certificate' | 'gift_voucher' | 'cash';
  reward_amount: number | null;
  status: 'pending' | 'approved' | 'rejected';
  hr_reviewer_name: string;
  hr_remarks: string;
  decided_at: string | null;
  created_at: string;
  // Server-computed: this is the viewer's own submission AND it's still
  // pending — see app/api/hr/appreciations/route.ts's GET. Once HR decides
  // it, this flips false and the edit/delete controls disappear.
  can_edit: boolean;
}

interface Employee {
  id: string;
  name: string;
  department: string;
  designation: string;
}

const REWARD_LABEL: Record<Row['reward_type'], string> = {
  none: 'No reward',
  certificate: 'Certificate',
  gift_voucher: 'Gift voucher',
  cash: 'Cash'
};

const STATUS_LABEL: Record<Row['status'], string> = { pending: 'Pending HR', approved: 'Approved', rejected: 'Rejected' };

const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const fmtReward = (r: Row) =>
  r.reward_type === 'none' ? 'None' : `${REWARD_LABEL[r.reward_type]}${r.reward_amount ? ` · ₹${r.reward_amount.toLocaleString('en-IN')}` : ''}`;

const EMPTY_SAVINGS: Savings = { costSavingsPerMonth: '', timeSavingsValue: '', timeSavingsUnit: '', energySavings: '', teamCostSavings: '', miscellaneous: '' };
const EMPTY_FORM = {
  employeeId: '',
  taskGivenDate: today(),
  taskDeadlineDate: '',
  taskCompletionDate: today(),
  savings: EMPTY_SAVINGS,
  description: '',
  attachmentUrl: ''
};

// A one-line summary of whichever Savings fields the manager actually
// filled in — the form never requires any of them, so a row with none at
// all should take up no space in the list.
function savingsSummary(s: Savings | undefined | null): string {
  if (!s) return '';
  const parts: string[] = [];
  if (s.costSavingsPerMonth) parts.push(`Cost: ₹${s.costSavingsPerMonth}/mo`);
  if (s.timeSavingsValue) parts.push(`Time: ${s.timeSavingsValue}${s.timeSavingsUnit ? ` ${s.timeSavingsUnit}` : ''}`);
  if (s.energySavings) parts.push(`Energy: ${s.energySavings}`);
  if (s.teamCostSavings) parts.push(`Team cost: ₹${s.teamCostSavings}`);
  if (s.miscellaneous) parts.push(s.miscellaneous);
  return parts.join(' · ');
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function initials(name: string): string {
  return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

export default function HrAppreciationView() {
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [isDecider, setIsDecider] = useState(false);
  const [canSubmit, setCanSubmit] = useState(false);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = usePersistentFilter<'pending' | 'approved' | 'rejected' | 'all'>('hr.appreciation.tab', 'all');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deciding, setDeciding] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [remarks, setRemarks] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await fetch('/api/hr/appreciations');
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || 'Could not load appreciations');
      setRows(data.rows || []);
      setIsDecider(!!data.isDecider);
      setCanSubmit(!!data.canSubmit);
      if (data.canSubmit) {
        const e = await fetch('/api/hr/appreciations/employees').then((r) => (r.ok ? r.json() : []));
        setEmployees(Array.isArray(e) ? e : []);
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not load appreciations');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const counts = useMemo(
    () => ({
      pending: rows.filter((r) => r.status === 'pending').length,
      approved: rows.filter((r) => r.status === 'approved').length,
      rejected: rows.filter((r) => r.status === 'rejected').length,
      all: rows.length
    }),
    [rows]
  );
  const [search, setSearch] = usePersistentFilter('hr.appreciation.search', '');
  const [monthFilter, setMonthFilter] = usePersistentFilter<string[]>('hr.appreciation.month', []);
  const [openId, setOpenId] = useState<string | null>(null);

  // Month of nomination, newest first.
  const monthOptions = useMemo(() => {
    const keys = [...new Set(rows.map((r) => (r.created_at || '').slice(0, 7)).filter(Boolean))].sort().reverse();
    return keys.map((k) => ({ value: k, label: `${MONTH_NAMES[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` }));
  }, [rows]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter((r) => tab === 'all' || r.status === tab)
      .filter((r) => !monthFilter.length || monthFilter.includes((r.created_at || '').slice(0, 7)))
      .filter((r) => !q || [r.employee_name, r.employee_department, r.nominated_by_name, r.description].some((v) => (v || '').toLowerCase().includes(q)))
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  }, [rows, tab, monthFilter, search]);

  const pager = usePagination(visible, 25);
  const rewardedCount = useMemo(() => rows.filter((r) => r.status === 'approved' && r.reward_type !== 'none').length, [rows]);

  async function uploadAttachment(file: File) {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('folder', 'appreciations');
      fd.append('files', file);
      const res = await fetch('/api/uploads', { method: 'POST', body: fd });
      if (!res.ok) throw new Error();
      const body: { urls: string[] } = await res.json();
      setForm((f) => ({ ...f, attachmentUrl: body.urls[0] || '' }));
    } catch {
      toast.error('Upload failed. Please try again.');
    } finally {
      setUploading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const url = editingId ? `/api/hr/appreciations/${editingId}` : '/api/hr/appreciations';
      const method = editingId ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form)
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error || (editingId ? 'Could not save changes' : 'Could not submit'));
        return;
      }
      toast.success(editingId ? 'Changes saved' : 'Appreciation sent to HR for approval');
      setForm({ ...EMPTY_FORM, taskGivenDate: today(), taskCompletionDate: today() });
      setShowForm(false);
      setEditingId(null);
      setOpenId(null);
      load();
    } finally {
      setSaving(false);
    }
  }

  function cancelForm() {
    setShowForm(false);
    setEditingId(null);
  }

  function startEdit(row: Row) {
    setEditingId(row.id);
    setForm({
      employeeId: '',
      taskGivenDate: row.task_given_date,
      taskDeadlineDate: row.task_deadline_date,
      taskCompletionDate: row.task_completion_date,
      savings: row.savings || EMPTY_SAVINGS,
      description: row.description,
      attachmentUrl: row.attachment_url
    });
    setShowForm(true);
  }

  async function handleDelete(row: Row) {
    if (!confirm(`Delete this appreciation for ${row.employee_name}? This cannot be undone.`)) return;
    setDeletingId(row.id);
    try {
      const res = await fetch(`/api/hr/appreciations/${row.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error || 'Could not delete');
        return;
      }
      toast.success('Deleted');
      setOpenId(null);
      load();
    } finally {
      setDeletingId(null);
    }
  }

  async function decide(row: Row, decision: 'approved' | 'rejected') {
    const remark = (remarks[row.id] || '').trim();
    if (decision === 'rejected' && !remark) {
      toast.error('Add a remark explaining the rejection');
      return;
    }
    setDeciding(row.id);
    try {
      const res = await fetch(`/api/hr/appreciations/${row.id}/decision`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision, remarks: remark })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error || 'Could not save the decision');
        return;
      }
      toast.success(decision === 'approved' ? `Approved — ${row.employee_name} has been notified` : 'Rejected — the manager has been notified');
      load();
    } finally {
      setDeciding(null);
    }
  }

  function setSavings(patch: Partial<Savings>) {
    setForm((f) => ({ ...f, savings: { ...f.savings, ...patch } }));
  }

  const columns: TableColumn<Row>[] = [
    {
      key: 'employee',
      header: 'Employee',
      render: (r) => (
        <div className={t.person}>
          <span className={t.avatar} aria-hidden="true">{initials(r.employee_name)}</span>
          <span className={t.personText}>
            <span className={t.name}>{r.employee_name}</span>
            <span className={t.sub}>{r.employee_department || '—'}</span>
          </span>
        </div>
      )
    },
    {
      key: 'achievement',
      header: 'Achievement',
      render: (r) => (
        <div className={t.personText}>
          <span className={t.desc} title={r.description}>{r.description}</span>
          {savingsSummary(r.savings) && <span className={t.sub} title={savingsSummary(r.savings)}>{savingsSummary(r.savings)}</span>}
        </div>
      )
    },
    {
      key: 'task',
      header: 'Task',
      render: (r) => (
        <div className={t.personText}>
          <span className={t.strong}>Done {fmtDate(r.task_completion_date)}</span>
          <span className={t.sub}>
            {fmtDate(r.task_given_date)} → {fmtDate(r.task_deadline_date)}
          </span>
        </div>
      )
    },
    {
      key: 'nominated',
      header: 'Nominated by',
      render: (r) => (
        <div className={t.personText}>
          <span className={t.strong}>{r.nominated_by_name}</span>
          <span className={t.sub}>{fmtDate(r.created_at)}</span>
        </div>
      )
    },
    { key: 'reward', header: 'Reward', render: (r) => (r.reward_type === 'none' ? <span className={t.muted}>—</span> : <span className={t.reward}>{fmtReward(r)}</span>) },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <span className={`${t.pill} ${t[`pill_${r.status}`]}`}>{STATUS_LABEL[r.status]}</span>
    },
    {
      key: 'open',
      header: '',
      render: (r) => (
        <CommonButton variant="link" size="sm" onClick={(e) => { e.stopPropagation(); setOpenId(r.id); }}>
          {isDecider && r.status === 'pending' ? 'Review' : 'View'}
        </CommonButton>
      )
    }
  ];

  const open = openId ? rows.find((r) => r.id === openId) ?? null : null;

  return (
    <AppShell
      fillPage
      title="Employee Appreciation"
      subtitle={isDecider ? 'Review appreciations submitted by managers. Approved ones are announced on the dashboard.' : 'Recognise great work in your team. HR reviews every appreciation before it is announced.'}
    >
      <div className={t.tabRow}>
        <SegmentedToggle<typeof tab>
          value={tab}
          onChange={setTab}
          options={(['all', 'pending', 'approved', 'rejected'] as const).map((k) => ({
            value: k,
            label: `${k === 'all' ? 'All' : STATUS_LABEL[k]} (${counts[k]})`
          }))}
        />
      </div>

      <div className={t.statRow}>
        <StatTile value={counts.all} label="Appreciations" tone="brand" />
        <StatTile value={counts.pending} label="Pending HR" tone={counts.pending ? 'warning' : 'default'} />
        <StatTile value={counts.approved} label="Approved" tone="success" />
        <StatTile value={rewardedCount} label="Rewarded" tone="info" />
      </div>

      <FilterBar>
        <SearchInput value={search} onChange={(v) => setSearch(v)} placeholder="Search employee, department, nominator, description…" />
        <Dropdown multiselect value={monthFilter} onChange={setMonthFilter} options={monthOptions} placeholder="All months" label="Month" />
        <RefreshButton onRefresh={load} pushRight />
        {canSubmit && (
          <CommonButton
            variant="primary"
            leadingIcon={<Plus />}
            onClick={() => {
              setEditingId(null);
              setForm({ ...EMPTY_FORM, taskGivenDate: today(), taskCompletionDate: today() });
              setShowForm(true);
            }}
          >
            Appreciate an employee
          </CommonButton>
        )}
      </FilterBar>

      {loading && rows.length === 0 ? (
        <SkeletonTable columns={7} rows={6} />
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={load} />
      ) : (
        <>
          <Table
            columns={columns}
            rows={pager.rows}
            rowKey={(r) => r.id}
            onRowClick={(r) => setOpenId(r.id)}
            empty={
              <EmptyState
                icon={Award}
                title={rows.length === 0 ? 'No appreciations yet' : tab === 'pending' ? 'Nothing waiting for review' : 'No appreciations match'}
                message={rows.length === 0 ? 'Appreciations submitted by managers appear here.' : 'Try a different tab, month or search.'}
              />
            }
          />
          <TablePager {...pager.props} noun="appreciations" />
        </>
      )}

      {open && (
        <Drawer title="Appreciation" ariaLabel={`Appreciation for ${open.employee_name}`} onClose={() => setOpenId(null)}>
          <div className={t.drawerBody}>
            <div className={t.drawerHead}>
              <span className={`${t.avatar} ${t.avatarLg}`} aria-hidden="true">{initials(open.employee_name)}</span>
              <div className={t.personText}>
                <span className={t.name}>{open.employee_name}</span>
                <span className={t.sub}>{open.employee_department || '—'}</span>
              </div>
              <span className={`${t.pill} ${t[`pill_${open.status}`]} ${t.pushRight}`}>{STATUS_LABEL[open.status]}</span>
            </div>

            <div className={t.block}>
              <div className={t.blockLabel}>What they did</div>
              <div className={t.blockText}>{open.description}</div>
            </div>

            <div className={t.factGrid}>
              <div className={t.fact}><span className={t.blockLabel}>Task given</span><span className={t.strong}>{fmtDate(open.task_given_date)}</span></div>
              <div className={t.fact}><span className={t.blockLabel}>Deadline</span><span className={t.strong}>{fmtDate(open.task_deadline_date)}</span></div>
              <div className={t.fact}><span className={t.blockLabel}>Completed</span><span className={t.strong}>{fmtDate(open.task_completion_date)}</span></div>
              <div className={t.fact}><span className={t.blockLabel}>Reward</span><span className={t.strong}>{fmtReward(open)}</span></div>
            </div>

            {savingsSummary(open.savings) && (
              <div className={t.block}>
                <div className={t.blockLabel}>Savings</div>
                <div className={t.blockText}>{savingsSummary(open.savings)}</div>
              </div>
            )}

            <div className={t.block}>
              <div className={t.blockLabel}>Nomination</div>
              <div className={t.blockText}>
                By {open.nominated_by_name} on {fmtDate(open.created_at)}
                {open.attachment_url && (
                  <>
                    {' · '}
                    <a href={open.attachment_url} target="_blank" rel="noreferrer" className={t.link}>
                      View attachment
                    </a>
                  </>
                )}
              </div>
            </div>

            {open.status !== 'pending' && (
              <div className={t.block}>
                <div className={t.blockLabel}>HR decision</div>
                <div className={t.blockText}>
                  {STATUS_LABEL[open.status]} by {open.hr_reviewer_name || 'HR'} on {fmtDate(open.decided_at)}
                  {open.hr_remarks ? ` — “${open.hr_remarks}”` : ''}
                </div>
              </div>
            )}

            {open.can_edit && (
              <div className={t.actions}>
                <CommonButton variant="secondary" size="sm" onClick={() => { setOpenId(null); startEdit(open); }} disabled={deletingId === open.id}>
                  Edit
                </CommonButton>
                <CommonButton variant="destructive" size="sm" loading={deletingId === open.id} loadingLabel="Deleting…" onClick={() => handleDelete(open)}>
                  Delete
                </CommonButton>
              </div>
            )}

            {isDecider && open.status === 'pending' && (
              <div className={t.block}>
                <div className={t.blockLabel}>Your decision</div>
                <textarea
                  className={t.remark}
                  rows={3}
                  placeholder="Remarks (required to reject)"
                  value={remarks[open.id] || ''}
                  onChange={(e) => setRemarks({ ...remarks, [open.id]: e.target.value })}
                />
                <div className={t.actions}>
                  <CommonButton variant="destructive" size="sm" disabled={deciding === open.id} onClick={() => decide(open, 'rejected')}>
                    Reject
                  </CommonButton>
                  <CommonButton variant="success" size="sm" disabled={deciding === open.id} onClick={() => decide(open, 'approved')}>
                    Approve
                  </CommonButton>
                </div>
              </div>
            )}
          </div>
        </Drawer>
      )}

      {showForm && (
        <Modal
          title={editingId ? 'Edit appreciation' : 'Appreciate an employee'}
          ariaLabel={editingId ? 'Edit appreciation' : 'New appreciation'}
          size="wide"
          onClose={cancelForm}
          dismissible={!saving}
          footer={
            <>
              <CommonButton variant="secondary" onClick={cancelForm} disabled={saving}>
                Cancel
              </CommonButton>
              <CommonButton type="submit" form="appreciation-form" variant="primary" disabled={saving || uploading}>
                {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Submit to HR'}
              </CommonButton>
            </>
          }
        >
          <form id="appreciation-form" onSubmit={submit}>
          <div className={styles.grid}>
            {!editingId && (
              <label className={styles.field}>
                <span>Employee *</span>
                <Select value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} required>
                  <option value="">Select employee…</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name}
                      {emp.department ? ` — ${emp.department}` : ''}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <label className={styles.field}>
              <span>Task given date *</span>
              <input
                type="date"
                max={today()}
                value={form.taskGivenDate}
                onChange={(e) => setForm({ ...form, taskGivenDate: e.target.value })}
                required
              />
            </label>
            <label className={styles.field}>
              <span>Task deadline date *</span>
              <input
                type="date"
                min={form.taskGivenDate || undefined}
                value={form.taskDeadlineDate}
                onChange={(e) => setForm({ ...form, taskDeadlineDate: e.target.value })}
                required
              />
            </label>
            <label className={styles.field}>
              <span>Task completion date *</span>
              <input
                type="date"
                min={form.taskGivenDate || undefined}
                max={today()}
                value={form.taskCompletionDate}
                onChange={(e) => setForm({ ...form, taskCompletionDate: e.target.value })}
                required
              />
            </label>
            <label className={styles.field}>
              <span>Attachment (optional)</span>
              <input type="file" onChange={(e) => e.target.files?.[0] && uploadAttachment(e.target.files[0])} disabled={uploading} />
              {uploading && <small>Uploading…</small>}
              {form.attachmentUrl && !uploading && <small>Attached ✓</small>}
            </label>
          </div>

          <div className={styles.savingsPanel}>
            <div className={styles.savingsTitle}>Savings (optional)</div>
            <div className={styles.grid}>
              <label className={styles.field}>
                <span>Cost Savings</span>
                <div className={styles.inlineUnit}>
                  <span className={styles.inlineUnitPrefix}>₹</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={form.savings.costSavingsPerMonth}
                    onChange={(e) => setSavings({ costSavingsPerMonth: e.target.value })}
                    placeholder="e.g. 5000"
                  />
                  <span className={styles.inlineUnitSuffix}>per month</span>
                </div>
              </label>
              <label className={styles.field}>
                <span>Time Savings</span>
                <div className={styles.inlineUnit}>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={form.savings.timeSavingsValue}
                    onChange={(e) =>
                      setSavings({
                        timeSavingsValue: e.target.value,
                        timeSavingsUnit: e.target.value ? form.savings.timeSavingsUnit || 'hours' : ''
                      })
                    }
                    placeholder="e.g. 3"
                  />
                  <div className={styles.unitToggle} role="radiogroup" aria-label="Time unit">
                    {(['mins', 'hours', 'days'] as const).map((u) => (
                      <button
                        key={u}
                        type="button"
                        role="radio"
                        aria-checked={(form.savings.timeSavingsUnit || 'hours') === u}
                        className={`${styles.unitBtn} ${(form.savings.timeSavingsUnit || 'hours') === u ? styles.unitBtnActive : ''}`}
                        onClick={() => setSavings({ timeSavingsUnit: u })}
                      >
                        {u === 'mins' ? 'Minutes' : u === 'hours' ? 'Hours' : 'Days'}
                      </button>
                    ))}
                  </div>
                </div>
              </label>
              <label className={styles.field}>
                <span>Energy Savings</span>
                <input type="text" value={form.savings.energySavings} onChange={(e) => setSavings({ energySavings: e.target.value })} placeholder="e.g. 12 units/day" />
              </label>
              <label className={styles.field}>
                <span>Team Cost Savings</span>
                <div className={styles.inlineUnit}>
                  <span className={styles.inlineUnitPrefix}>₹</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={form.savings.teamCostSavings}
                    onChange={(e) => setSavings({ teamCostSavings: e.target.value })}
                    placeholder="e.g. 15000"
                  />
                </div>
              </label>
              <label className={`${styles.field} ${styles.full}`}>
                <span>Miscellaneous</span>
                <input type="text" value={form.savings.miscellaneous} onChange={(e) => setSavings({ miscellaneous: e.target.value })} placeholder="Any other saving worth noting…" />
              </label>
            </div>
          </div>

          <label className={`${styles.field} ${styles.full}`}>
            <span>What did they do? *</span>
            <textarea rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Describe the achievement and its impact…" required minLength={10} />
          </label>
          </form>
        </Modal>
      )}
    </AppShell>
  );
}
