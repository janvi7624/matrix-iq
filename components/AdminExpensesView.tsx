'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from './AppShell';
import { useToast } from './ui/ToastProvider';
import AdminExpenseBulkForm from './AdminExpenseBulkForm';
import { Plus, Check, Pencil, Send, Trash2, Wallet } from 'lucide-react';
import CommonButton from './ui/CommonButton';
import historyStyles from './quotationHistory.module.css';
import styles from './adminExpenses.module.css';
import { SkeletonTable } from './ui/Skeleton';
import RowActions from './ui/RowActions';
import TablePager, { usePagination } from './ui/TablePager';
import StatTile from './ui/StatTile';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import EmptyState from './ui/EmptyState';
import { usePersistentFilter } from '@/lib/persistentFilter';

export interface UserOption { id: string; username: string; name: string }

export interface AdminEntry {
  batchId: string;
  date: string;
  check_out_date: string;
  description: string;
  from_location: string;
  to_location: string;
  total_amount: number;
  split_count: number;
  per_person: number;
  employees: { id: string; name: string }[];
  created_at: string;
  // 'draft' — saved but not submitted: not in the approver's or Accounts'
  // queue, and excluded from the totals below until it is submitted.
  approval_status: 'draft' | 'pending_approval' | 'approved';
  approved_by_name: string;
  approved_at: string;
}

// Must match APPROVER_USERNAME in lib/adminExpenseAccess.ts — only this
// person sees the Approve action, since it's a named-approver requirement
// rather than a role check.
const APPROVER_USERNAME = 'hardik.acharya';

// Whole days between two DATEONLY ('YYYY-MM-DD') strings — used both for
// Hotel's "N night(s)" hint and a return flight's "same-day return" /
// "returns after N day(s)" hint, so either date-range's split amount has
// obvious context instead of just a bare range.
function daysBetween(start: string, end: string): number {
  if (!start || !end) return 0;
  const ms = new Date(end + 'T00:00:00').getTime() - new Date(start + 'T00:00:00').getTime();
  return Math.max(0, Math.round(ms / 86400000));
}

// Hotel says "nights stayed"; a return flight says "same-day return" or how
// many days later it comes back — same underlying day-diff, different words
// depending on which type of date range this is.
function dateRangeHint(description: string, days: number): string {
  if (description === 'Hotel') return `${days} night${days === 1 ? '' : 's'}`;
  if (days === 0) return 'Same-day return';
  return `Returns after ${days} day${days === 1 ? '' : 's'}`;
}

const EXPENSE_TYPES = ['Hotel', 'Visa Expense', 'Bus Ticket', 'Train Ticket', 'Flight Ticket', 'Other Expense'];
// Everything except 'Other Expense' itself — used to tell "this row's
// description IS one of the fixed types" from "this row's description is
// actually a custom label someone typed under Other Expense" (the DB just
// stores whatever was typed as `description`, there's no separate is_other
// flag).
const KNOWN_TYPES = EXPENSE_TYPES.filter((t) => t !== 'Other Expense');

function formatDate(iso: string): string {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); } catch { return iso; }
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Badge colour class for an expense type (custom 'Other' labels fall back to neutral). */
function typeClass(description: string): string {
  switch (description) {
    case 'Hotel': return styles.typeHotel;
    case 'Visa Expense': return styles.typeVisa;
    case 'Flight Ticket': return styles.typeFlight;
    case 'Train Ticket': return styles.typeTrain;
    case 'Bus Ticket': return styles.typeBus;
    default: return styles.typeOther;
  }
}

function formatCurrency(n: number): string {
  return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function AdminExpensesView({ currentUser }: { currentUser: { username: string } }) {
  const toast = useToast();
  const router = useRouter();
  const isApprover = currentUser.username === APPROVER_USERNAME;
  const [entries, setEntries] = useState<AdminEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [approving, setApproving] = useState<string | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [search, setSearch] = usePersistentFilter('adminExpenses.list.search', '');
  const [monthFilter, setMonthFilter] = usePersistentFilter<string[]>('adminExpenses.list.month', []);
  const [typeFilter, setTypeFilter] = usePersistentFilter<string[]>('adminExpenses.list.type', []);
  const [statusFilter, setStatusFilter] = usePersistentFilter<string[]>('adminExpenses.list.status', []);

  // Month of the expense itself (its date), newest first.
  const monthOptions = useMemo(() => {
    const keys = [...new Set(entries.map((e) => (e.date || '').slice(0, 7)).filter(Boolean))].sort().reverse();
    return keys.map((k) => ({ value: k, label: `${MONTH_NAMES[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` }));
  }, [entries]);

  // Fixed types, plus any custom "Other" label grouped under Other Expense.
  const typeOptions = useMemo(() => {
    const present = new Set(entries.map((e) => (KNOWN_TYPES.includes(e.description) ? e.description : 'Other Expense')));
    return EXPENSE_TYPES.filter((t) => present.has(t)).map((t) => ({ value: t, label: t }));
  }, [entries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    // Newest expense date first; same date → most recently added first.
    const sorted = [...entries].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created_at || '').localeCompare(a.created_at || ''));
    return sorted.filter((e) => {
      if (monthFilter.length && !monthFilter.includes((e.date || '').slice(0, 7))) return false;
      const type = KNOWN_TYPES.includes(e.description) ? e.description : 'Other Expense';
      if (typeFilter.length && !typeFilter.includes(type)) return false;
      if (statusFilter.length && !statusFilter.includes(e.approval_status)) return false;
      if (!q) return true;
      return [e.description, e.from_location, e.to_location, ...e.employees.map((x) => x.name)]
        .some((v) => (v || '').toLowerCase().includes(q));
    });
  }, [entries, search, monthFilter, typeFilter, statusFilter]);

  // Rows per page + page number for the table footer (components/ui/TablePager).
  const pager = usePagination(filtered, 25);

  // Tiles follow the filters, so picking a month shows that month's totals.
  // Drafts aren't spend yet — they're counted on their own, not in the totals.
  const stats = useMemo(() => {
    const people = new Set<string>();
    const submitted = filtered.filter((e) => e.approval_status !== 'draft');
    submitted.forEach((e) => e.employees.forEach((x) => people.add(x.id)));
    return {
      entries: submitted.length,
      total: submitted.reduce((sum, e) => sum + (e.total_amount || 0), 0),
      pending: submitted.filter((e) => e.approval_status === 'pending_approval').length,
      drafts: filtered.length - submitted.length,
      people: people.size
    };
  }, [filtered]);

  const fetchEntries = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin-expenses');
      const data = await res.json();
      if (res.ok) {
        setEntries(data.entries || []);
      } else {
        console.error('Failed to fetch admin expenses:', data.error);
      }
    } catch (err) { console.error('Admin expenses fetch error:', err); }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchEntries();
  }, [fetchEntries]);

  async function handleDelete(batchId: string) {
    if (!confirm('Delete this expense entry? This will remove the split amounts from all employees.')) return;
    setDeleting(batchId);
    try {
      const res = await fetch(`/api/admin-expenses?batchId=${encodeURIComponent(batchId)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) { toast.error(data.error || 'Failed to delete'); return; }
      toast.success(data.message || 'Deleted');
      fetchEntries();
    } catch { toast.error('Network error'); }
    finally { setDeleting(null); }
  }

  async function handleApprove(batchId: string) {
    setApproving(batchId);
    try {
      const res = await fetch(`/api/admin-expenses/${encodeURIComponent(batchId)}/approve`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) { toast.error(data.error || 'Failed to approve'); return; }
      toast.success(data.message || 'Approved');
      fetchEntries();
    } catch { toast.error('Network error'); }
    finally { setApproving(null); }
  }

  return (
    <AppShell title="Admin Expenses" subtitle="Add hotel & ticket expenses split across employees">
      <div className={`${styles.pageWrap} ${bulkOpen ? '' : 'mx-fill-page'}`}>
        <div className={styles.statRow}>
          <StatTile value={stats.entries} label={stats.drafts ? `Expense entries (+${stats.drafts} draft${stats.drafts === 1 ? '' : 's'})` : 'Expense entries'} tone="brand" />
          <StatTile value={formatCurrency(stats.total)} label="Total amount" tone="info" />
          <StatTile value={stats.pending} label="Pending approval" tone={stats.pending ? 'warning' : 'default'} />
          <StatTile value={stats.people} label="Employees covered" />
        </div>

        <FilterBar>
          <SearchInput value={search} onChange={(v) => setSearch(v)} placeholder="Search type, location, employee…" />
          <Dropdown multiselect value={monthFilter} onChange={setMonthFilter} options={monthOptions} placeholder="All months" label="Month" />
          <Dropdown multiselect value={typeFilter} onChange={setTypeFilter} options={typeOptions} placeholder="All types" label="Type" />
          <Dropdown
            multiselect
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: 'draft', label: 'Draft' },
              { value: 'pending_approval', label: 'Pending Approval' },
              { value: 'approved', label: 'Approved' }
            ]}
            placeholder="All statuses"
            label="Status"
          />
          <span className={styles.toolbarGrow} />
          <div className={styles.toolbarActions}>
            {/* Same pair of entry points reimbursement and Office Operation
                offer: one expense gets its own page, several are entered
                inline here. */}
            <CommonButton variant="secondary" size="md" leadingIcon={bulkOpen ? undefined : <Plus />} onClick={() => setBulkOpen((v) => !v)}>
              {bulkOpen ? 'Cancel' : 'Add Multiple'}
            </CommonButton>
            <CommonButton variant="primary" size="md" leadingIcon={<Plus />} onClick={() => router.push('/admin-expenses/new')}>
              Add Expense
            </CommonButton>
          </div>
        </FilterBar>

        {bulkOpen && (
          <AdminExpenseBulkForm onClose={() => setBulkOpen(false)} onSaved={() => fetchEntries()} />
        )}

        {loading ? (
          <SkeletonTable columns={9} rows={6} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Wallet}
            title={entries.length === 0 ? 'No admin expenses yet' : 'No expenses match'}
            message={entries.length === 0 ? 'Click “Add Expense” to record a hotel, ticket or other expense split across employees.' : 'Try a different month, type, status or search.'}
          />
        ) : (
          <>
          <div className={`${historyStyles.tableWrap} ${styles.actionsStickyWrap}`}>
            <table className={historyStyles.table}>
              <thead>
                <tr>
                  <th className={styles.colDate}>Date</th>
                  <th className={styles.colType}>Type</th>
                  <th className={styles.colRoute}>Location / Route</th>
                  <th className={styles.colTotal}>Total (₹)</th>
                  <th className={styles.colEmployees}>Employees</th>
                  <th className={styles.colPerPerson}>Per Person (₹)</th>
                  <th className={styles.colAdded}>Added</th>
                  <th className={styles.colStatus}>Status</th>
                  <th className={styles.colActions}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pager.rows.map((entry) => (
                  <tr key={entry.batchId}>
                    <td className={styles.dateCell}>
                      {/* Any type can carry a check_out_date now (Hotel's
                          own check-out, or a return flight's return date) —
                          both get the same range + day-count treatment. */}
                      {entry.check_out_date ? (
                        <>
                          {formatDate(entry.date)} → {formatDate(entry.check_out_date)}
                          <div className={styles.fieldHint}>{dateRangeHint(entry.description, daysBetween(entry.date, entry.check_out_date))}</div>
                        </>
                      ) : (
                        formatDate(entry.date)
                      )}
                    </td>
                    <td>
                      <span className={`${styles.typeBadge} ${typeClass(entry.description)}`}>
                        {entry.description}
                      </span>
                    </td>
                    <td>
                      <div className={styles.routeCell}>
                        <span className={styles.routeMain}>
                          {entry.to_location ? `${entry.from_location} → ${entry.to_location}` : (entry.from_location || '—')}
                        </span>
                        {entry.split_count > 1 && <span className={styles.routeSub}>Split {entry.split_count} ways</span>}
                      </div>
                    </td>
                    <td className={`${styles.boldCell} ${styles.nowrap}`}>{formatCurrency(entry.total_amount)}</td>
                    <td className={styles.colEmployees}>
                      {/* Collapsed by default (row stays single-line, no
                          horizontal scroll) — hovering the row swaps to the
                          full list via pure CSS (tr:hover below), no click
                          or popover needed. */}
                      <div className={styles.employeeCollapsed}>
                        {entry.employees.slice(0, 2).map((emp) => (
                          <span key={emp.id} className={styles.employeeBadge}>
                            {emp.name}
                          </span>
                        ))}
                        {entry.employees.length > 2 && (
                          <span className={styles.employeeMoreText}>+{entry.employees.length - 2}</span>
                        )}
                      </div>
                      <div className={styles.employeeExpanded}>
                        {entry.employees.map((emp) => (
                          <span key={emp.id} className={styles.employeeBadge}>
                            {emp.name}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className={`${styles.perPersonCell} ${styles.nowrap}`}>{formatCurrency(entry.per_person)}</td>
                    <td className={styles.addedCell}>
                      {formatDate(entry.created_at)}
                    </td>
                    <td>
                      {entry.approval_status === 'draft' ? (
                        <span className={`${styles.typeBadge} ${styles.statusDraft}`} title="Saved as a draft — nobody has been notified">Draft</span>
                      ) : entry.approval_status === 'pending_approval' ? (
                        <span className={`${styles.typeBadge} ${styles.statusPending}`}>Pending Approval</span>
                      ) : (
                        <span className={`${styles.typeBadge} ${styles.statusApproved}`} title={entry.approved_by_name ? `Approved by ${entry.approved_by_name}` : undefined}>
                          Approved
                        </span>
                      )}
                    </td>
                    <td className={styles.colActions}>
                      <RowActions
                        label={`Actions for ${entry.batchId}`}
                        actions={[
                          {
                            key: 'approve', pinned: true,
                            label: approving === entry.batchId ? 'Approving…' : 'Approve',
                            icon: <Check />,
                            hidden: !(isApprover && entry.approval_status === 'pending_approval'),
                            disabled: approving === entry.batchId,
                            variant: 'success',
                            onClick: () => handleApprove(entry.batchId)
                          },
                          {
                            // A draft is submitted from its edit page, where
                            // the full validation and "Don't notify" live.
                            key: 'submit', pinned: true,
                            label: 'Submit',
                            icon: <Send />,
                            hidden: entry.approval_status !== 'draft',
                            onClick: () => router.push(`/admin-expenses/${encodeURIComponent(entry.batchId)}/edit`)
                          },
                          {
                            key: 'edit',
                            label: 'Edit',
                            icon: <Pencil />,
                            onClick: () => router.push(`/admin-expenses/${encodeURIComponent(entry.batchId)}/edit`)
                          },
                          {
                            key: 'delete',
                            label: deleting === entry.batchId ? 'Deleting…' : 'Delete',
                            icon: <Trash2 />,
                            destructive: true,
                            disabled: deleting === entry.batchId,
                            onClick: () => handleDelete(entry.batchId)
                          }
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TablePager {...pager.props} noun="expenses" />
          </>
        )}
      </div>
    </AppShell>
  );
}
