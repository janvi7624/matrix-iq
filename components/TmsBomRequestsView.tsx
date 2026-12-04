'use client';

import { FormEvent, MouseEvent, useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import Link from '@/components/ui/AppLink';
import { FileText, Plus } from 'lucide-react';
import { TmsBomRequestRecord, TmsBomRequestStatus, TmsProjectRecord, UserRole } from '@/lib/types';
import { TMS_BOM_STATUS_LABEL, TMS_BOM_STATUS_TONE } from '@/lib/tmsLabels';
import { bomPendingWithLabel } from '@/lib/tmsBomApprovalChain';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import StatTile from './ui/StatTile';
import TablePager, { usePagination } from './ui/TablePager';
import bs from './tmsBomRequests.module.css';
import StatusBadge from './ui/StatusBadge';
import Modal from './ui/Modal';
import { useToast } from './ui/ToastProvider';
import { SkeletonTable } from './ui/Skeleton';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { Field, FieldRow } from './ui/Field';
import Input from './ui/Input';
import Select from './ui/Select';
import Textarea from './ui/Textarea';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown, { inSelection } from './ui/Dropdown';
import Table, { TableColumn } from './ui/Table';
import { ClearFiltersButton, RefreshButton } from './ui/ListControls';

const EMPTY_FORM = {
  projectId: '',
  itemName: '',
  itemDescription: '',
  partNumber: '',
  quantity: '1',
  specification: '',
  preferredBrand: '',
  estimatedCost: '',
  requiredDate: '',
  remarks: ''
};

type Bucket = 'all' | 'draft' | 'review' | 'approved' | 'done' | 'rejected';

const fmtDate = (iso: string) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

interface TmsBomRequestsViewProps {
  currentUser: { username: string; role: UserRole };
}

export default function TmsBomRequestsView({ currentUser }: TmsBomRequestsViewProps) {
  void currentUser;
  const toast = useToast();
  const [records, setRecords] = useState<TmsBomRequestRecord[]>([]);
  const [projects, setProjects] = useState<TmsProjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState('Loading...');
  // Opened straight from a project hub — see the form initializer below.
  const [showForm, setShowForm] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('new') === '1';
  });
  // Opened straight from a project hub: /tms/bom-requests?new=1&projectId=<id>.
  // See TmsTasksView for why this reads the URL directly rather than using
  // useSearchParams().
  const [form, setForm] = useState(() => {
    if (typeof window === 'undefined') return EMPTY_FORM;
    const requested = new URLSearchParams(window.location.search).get('projectId') ?? '';
    return requested ? { ...EMPTY_FORM, projectId: requested } : EMPTY_FORM;
  });
  const [creating, setCreating] = useState(false);

  const [fProject, setFProject] = usePersistentFilter<string[]>('tms.bomRequests.project', []);
  const [fStatus, setFStatus] = usePersistentFilter<TmsBomRequestStatus[]>('tms.bomRequests.status', []);
  const [fSearch, setFSearch] = usePersistentFilter('tms.bomRequests.search', '');
  const [bucket, setBucket] = usePersistentFilter<Bucket>('tms.bomRequests.bucket', 'all');

  async function load() {
    setStatus('Loading...');
    setLoading(true);
    setLoadFailed(false);
    try {
      const [recordsRes, projectsRes] = await Promise.all([fetch('/api/tms/bom-requests'), fetch('/api/tms/projects')]);
      if (!recordsRes.ok) throw new Error(String(recordsRes.status));
      const data: TmsBomRequestRecord[] = await recordsRes.json();
      setRecords(data);
      if (projectsRes.ok) setProjects(await projectsRes.json());
      setStatus(data.length ? `${data.length} request${data.length === 1 ? '' : 's'} found.` : '');
    } catch {
      setStatus('Could not reach the TMS API. Try refreshing.');
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const filtered = useMemo(() => {
    const q = fSearch.trim().toLowerCase();
    return records.filter((r) => {
      if (!inSelection(String(r.project_id), fProject)) return false;
      if (!inSelection(r.status, fStatus)) return false;
      if (q && ![r.bom_request_code, r.item_name, r.part_number].some((v) => (v || '').toLowerCase().includes(q))) return false;
      return true;
    });
  }, [records, fProject, fStatus, fSearch]);

  async function handleCreate(e: FormEvent | MouseEvent, submit: boolean) {
    e.preventDefault();
    if (!form.projectId || !form.itemName.trim()) {
      toast.error('Project and item name are required.');
      return;
    }
    setCreating(true);
    try {
      const response = await fetch('/api/tms/bom-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, quantity: Number(form.quantity) || 1, estimatedCost: Number(form.estimatedCost) || 0, submit })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || String(response.status));
      }
      setForm(EMPTY_FORM);
      setShowForm(false);
      await load();
      toast.success(submit ? 'BOM request submitted.' : 'BOM request saved as draft.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create this BOM request.');
    } finally {
      setCreating(false);
    }
  }

  // Tile buckets — each one filters the table.
  const BUCKETS: Record<Exclude<Bucket, 'all'>, TmsBomRequestStatus[]> = {
    draft: ['draft'],
    review: ['submitted', 'under_review'],
    approved: ['approved', 'admin_approved', 'finance_approved', 'payment_done', 'sent_for_procurement'],
    done: ['received', 'completed'],
    rejected: ['rejected']
  };
  const bucketCount = (b: Exclude<Bucket, 'all'>) => records.filter((r) => BUCKETS[b].includes(r.status)).length;
  const visible = bucket === 'all' ? filtered : filtered.filter((r) => BUCKETS[bucket].includes(r.status));
  const pager = usePagination(visible, 25);
  const pick = (b: Bucket) => setBucket((cur) => (cur === b && b !== 'all' ? 'all' : b));
  const firstLoad = loading && records.length === 0;
  const v = (n: number) => (firstLoad ? '…' : n);
  const filtersActive = !!(fSearch || fProject.length || fStatus.length || bucket !== 'all');

  function closeForm() {
    if (creating) return;
    setShowForm(false);
  }

  const columns: TableColumn<TmsBomRequestRecord>[] = [
    {
      key: 'request',
      header: 'Request',
      headerClassName: bs.cCode,
      render: (r) => (
        <div className={bs.twoLine}>
          <Link href={`/tms/bom-requests/${r.id}`} className={bs.code}>{r.bom_request_code}</Link>
          <span className={bs.sub}>{fmtDate(r.created_at)}</span>
        </div>
      )
    },
    {
      key: 'item',
      header: 'Item',
      headerClassName: bs.cItem,
      render: (r) => (
        <div className={bs.twoLine}>
          <span className={bs.title} title={r.item_name}>{r.item_name}</span>
          <span className={bs.sub} title={r.part_number}>{r.part_number || '—'}</span>
        </div>
      )
    },
    { key: 'project', header: 'Project', headerClassName: bs.cProject, cellClassName: bs.clip, render: (r) => <span title={r.project_name}>{r.project_name}</span> },
    { key: 'qty', header: 'Qty', headerClassName: bs.cQty, cellClassName: bs.num, render: (r) => r.quantity },
    { key: 'requestedBy', header: 'Requested by', headerClassName: bs.cBy, cellClassName: bs.clip, render: (r) => r.requested_by_name || <span className={bs.muted}>—</span> },
    {
      key: 'status',
      header: 'Status',
      headerClassName: bs.cStatus,
      render: (r) => <StatusBadge tone={TMS_BOM_STATUS_TONE[r.status]} label={TMS_BOM_STATUS_LABEL[r.status]} />
    },
    // Who it is sitting on now — same helper as the detail page's chain.
    {
      key: 'pendingWith',
      header: 'Pending with',
      headerClassName: bs.cPending,
      cellClassName: bs.clip,
      render: (r) => {
        const who = bomPendingWithLabel(r, r.finance_stage_enabled !== false).replace(/^Pending: /, '');
        return who ? <span className={bs.pending} title={who}>{who}</span> : <span className={bs.muted}>—</span>;
      }
    },
    { key: 'actions', header: '', headerClassName: bs.cAction, render: (r) => <CommonButton variant="link" size="sm" href={`/tms/bom-requests/${r.id}`}>View</CommonButton> }
  ];

  return (
    <AppShell fillPage={!loadFailed} title="BOM Request" subtitle="Bill of materials requests, review, and approval.">
      <div className={bs.statRow}>
        <StatTile label="All requests" value={v(records.length)} onClick={() => pick('all')} active={bucket === 'all'} />
        <StatTile label="Draft" value={v(bucketCount('draft'))} onClick={() => pick('draft')} active={bucket === 'draft'} />
        <StatTile label="Awaiting review" value={v(bucketCount('review'))} tone={bucketCount('review') ? 'warning' : 'default'} onClick={() => pick('review')} active={bucket === 'review'} />
        <StatTile label="Approved" value={v(bucketCount('approved'))} tone="info" onClick={() => pick('approved')} active={bucket === 'approved'} />
        <StatTile label="Received / done" value={v(bucketCount('done'))} tone="success" onClick={() => pick('done')} active={bucket === 'done'} />
        <StatTile label="Rejected" value={v(bucketCount('rejected'))} tone={bucketCount('rejected') ? 'danger' : 'default'} onClick={() => pick('rejected')} active={bucket === 'rejected'} />
      </div>

      <FilterBar>
        <SearchInput placeholder="Search request code, item, part number…" value={fSearch} onChange={(val) => setFSearch(val)} />
        <Dropdown
          multiple
          value={fProject}
          onChange={setFProject}
          placeholder="All projects"
          label="Project"
          options={projects.map((p) => ({ value: String(p.id), label: p.name }))}
        />
        <Dropdown<TmsBomRequestStatus>
          multiple
          value={fStatus}
          onChange={setFStatus}
          placeholder="All statuses"
          label="Status"
          options={(Object.keys(TMS_BOM_STATUS_LABEL) as TmsBomRequestStatus[]).map((s) => ({ value: s, label: TMS_BOM_STATUS_LABEL[s] }))}
        />
        <ClearFiltersButton visible={filtersActive} onClear={() => { setFSearch(''); setFProject([]); setFStatus([]); setBucket('all'); }} />
        <span className={bs.grow} />
        <RefreshButton onRefresh={load} loading={loading} label="Refresh BOM requests" />
        <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setShowForm(true)}>New BOM Request</CommonButton>
      </FilterBar>

      {firstLoad ? (
        <SkeletonTable columns={columns.length} rows={8} />
      ) : loadFailed ? (
        <ErrorState message="Could not load BOM requests — check your connection and try again." onRetry={load} />
      ) : (
        <>
          <Table
            columns={columns}
            rows={pager.rows}
            rowKey={(r) => r.id}
            tableClassName={bs.fitTable}
            empty={
              <EmptyState
                icon={FileText}
                title={records.length === 0 ? 'No BOM requests yet' : 'No requests match'}
                message={records.length === 0 ? 'Create a request to start tracking material requirements.' : 'Try another tile or clear the filters.'}
              />
            }
          />
          <TablePager {...pager.props} noun="requests" />
        </>
      )}

      {showForm && (
        <Modal
          title="New BOM request"
          ariaLabel="Create a BOM request"
          size="wide"
          onClose={closeForm}
          dismissible={!creating}
          footer={
            <>
              <CommonButton variant="secondary" onClick={closeForm} disabled={creating}>Cancel</CommonButton>
              <CommonButton variant="secondary" disabled={creating} onClick={(e) => handleCreate(e, false)}>
                {creating ? 'Saving…' : 'Save as draft'}
              </CommonButton>
              <CommonButton variant="primary" disabled={creating} onClick={(e) => handleCreate(e, true)}>
                {creating ? 'Submitting…' : 'Submit for review'}
              </CommonButton>
            </>
          }
        >
          <form className={bs.form} onSubmit={(e) => handleCreate(e, true)}>
            <FieldRow>
              <Field label="Project *">
                <Select value={form.projectId} onChange={(e) => setForm((f) => ({ ...f, projectId: e.target.value }))} required>
                  <option value="">Select project</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.project_code} — {p.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Item name *">
                <Input value={form.itemName} onChange={(e) => setForm((f) => ({ ...f, itemName: e.target.value }))} required autoFocus />
              </Field>
            </FieldRow>
            <FieldRow>
              <Field label="Part number / Model">
                <Input value={form.partNumber} onChange={(e) => setForm((f) => ({ ...f, partNumber: e.target.value }))} />
              </Field>
              <Field label="Preferred brand / OEM">
                <Input value={form.preferredBrand} onChange={(e) => setForm((f) => ({ ...f, preferredBrand: e.target.value }))} />
              </Field>
            </FieldRow>
            <FieldRow>
              <Field label="Quantity">
                <Input type="number" min="1" value={form.quantity} onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))} />
              </Field>
              <Field label="Estimated cost (₹)">
                <Input type="number" min="0" value={form.estimatedCost} onChange={(e) => setForm((f) => ({ ...f, estimatedCost: e.target.value }))} />
              </Field>
              <Field label="Required date">
                <Input type="date" value={form.requiredDate} onChange={(e) => setForm((f) => ({ ...f, requiredDate: e.target.value }))} />
              </Field>
            </FieldRow>
            <Field label="Specification">
              <Textarea rows={2} value={form.specification} onChange={(e) => setForm((f) => ({ ...f, specification: e.target.value }))} />
            </Field>
            <FieldRow>
              <Field label="Item description">
                <Textarea rows={2} value={form.itemDescription} onChange={(e) => setForm((f) => ({ ...f, itemDescription: e.target.value }))} />
              </Field>
              <Field label="Remarks">
                <Textarea rows={2} value={form.remarks} onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))} />
              </Field>
            </FieldRow>
          </form>
        </Modal>
      )}
    </AppShell>
  );
}
