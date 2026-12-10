'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import Link from '@/components/ui/AppLink';
import { Check, HelpCircle, Plus, ShoppingCart, User, X } from 'lucide-react';
import { TmsProcurementRecord, TmsProjectRecord, TmsPurchaseStatus, UserRole } from '@/lib/types';
import { TMS_DELIVERY_STATUS_LABEL, TMS_PURCHASE_STATUS_LABEL, TMS_PURCHASE_STATUS_TONE } from '@/lib/tmsLabels';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import StatTile from './ui/StatTile';
import TablePager, { usePagination } from './ui/TablePager';
import pc from './tmsProcurement.module.css';
import StatusBadge from './ui/StatusBadge';
import Modal from './ui/Modal';
import { useToast } from './ui/ToastProvider';
import { SkeletonTable } from './ui/Skeleton';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { Field, FieldRow } from './ui/Field';
import Input from './ui/Input';
import Select from './ui/Select';
import Dropdown, { inSelection } from './ui/Dropdown';
import SearchInput from './ui/SearchInput';
import Textarea from './ui/Textarea';
import FilterBar from './ui/FilterBar';
import Table, { TableColumn } from './ui/Table';
import { ClearFiltersButton, RefreshButton } from './ui/ListControls';
import DecisionModal from './ui/DecisionModal';
import { PROCUREMENT_GUIDE, canDecideProcurement, decisionPatch, waitingOn, type ProcurementPeople } from '@/lib/tmsProcurementFlow';

const EMPTY_FORM = { projectId: '', itemName: '', partNumber: '', quantity: '1', vendor: '', estimatedCost: '', requiredDate: '', remarks: '' };

type Bucket = 'all' | 'mine' | 'pending' | 'approval' | 'ordered' | 'delivery' | 'received';

const fmtDate = (iso: string) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

interface TmsProcurementViewProps {
  currentUser: { id: string; username: string; role: UserRole };
}

export default function TmsProcurementView({ currentUser }: TmsProcurementViewProps) {
  const toast = useToast();
  // Approve / reject straight from the list — no need to open each record.
  const [deciding, setDeciding] = useState<{ record: TmsProcurementRecord; decision: 'approve' | 'reject' } | null>(null);
  const [decisionRemark, setDecisionRemark] = useState('');
  const [decisionBusy, setDecisionBusy] = useState(false);

  async function confirmDecision() {
    if (!deciding) return;
    setDecisionBusy(true);
    try {
      const body = decisionPatch(deciding.record, deciding.decision, decisionRemark, currentUser.username, new Date().toISOString().slice(0, 10));
      const res = await fetch(`/api/tms/procurement/${deciding.record.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || String(res.status));
      }
      toast.success(deciding.decision === 'approve' ? `${deciding.record.procurement_code} approved.` : `${deciding.record.procurement_code} rejected.`);
      setDeciding(null);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the decision.');
    } finally {
      setDecisionBusy(false);
    }
  }
  const openDecision = (record: TmsProcurementRecord, decision: 'approve' | 'reject') => {
    setDecisionRemark('');
    setDeciding({ record, decision });
  };
  const [records, setRecords] = useState<TmsProcurementRecord[]>([]);
  const [projects, setProjects] = useState<TmsProjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState('Loading...');
  // Opened straight from a project hub:
  // /tms/procurement?new=1&projectId=<id>. Read once from the URL rather
  // than useSearchParams(), which would force this view behind a Suspense
  // boundary for one-time deep-link support — same approach as TmsTasksView.
  const [showForm, setShowForm] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('new') === '1';
  });
  const [form, setForm] = useState(() => {
    if (typeof window === 'undefined') return EMPTY_FORM;
    const requested = new URLSearchParams(window.location.search).get('projectId') ?? '';
    return requested ? { ...EMPTY_FORM, projectId: requested } : EMPTY_FORM;
  });
  const [creating, setCreating] = useState(false);

  const [fProject, setFProject] = usePersistentFilter<string[]>('tms.procurement.project', []);
  const [fStatus, setFStatus] = usePersistentFilter<TmsPurchaseStatus[]>('tms.procurement.status', []);
  const [fSearch, setFSearch] = usePersistentFilter('tms.procurement.search', '');
  const [bucket, setBucket] = usePersistentFilter<Bucket>('tms.procurement.bucket', 'all');

  async function load() {
    setStatus('Loading...');
    setLoading(true);
    setLoadFailed(false);
    try {
      const [recordsRes, projectsRes] = await Promise.all([fetch('/api/tms/procurement'), fetch('/api/tms/projects')]);
      if (!recordsRes.ok) throw new Error(String(recordsRes.status));
      const data: TmsProcurementRecord[] = await recordsRes.json();
      setRecords(data);
      if (projectsRes.ok) setProjects(await projectsRes.json());
      setStatus(data.length ? `${data.length} record${data.length === 1 ? '' : 's'} found.` : '');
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
      if (!inSelection(r.project_id, fProject)) return false;
      if (!inSelection(r.purchase_status, fStatus)) return false;
      if (q && ![r.procurement_code, r.item_name, r.vendor].some((v) => (v || '').toLowerCase().includes(q))) return false;
      return true;
    });
  }, [records, fProject, fStatus, fSearch]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!form.projectId || !form.itemName.trim()) {
      toast.error('Project and item name are required.');
      return;
    }
    setCreating(true);
    try {
      const response = await fetch('/api/tms/procurement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, quantity: Number(form.quantity) || 1, estimatedCost: Number(form.estimatedCost) || 0 })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || String(response.status));
      }
      setForm(EMPTY_FORM);
      setShowForm(false);
      await load();
      toast.success('Procurement record created.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create this record.');
    } finally {
      setCreating(false);
    }
  }

  // Who approves each record: its project's manager.
  const peopleFor = (r: TmsProcurementRecord): ProcurementPeople => {
    const p = projects.find((x) => x.id === r.project_id);
    return { approverId: p?.project_manager_id ?? '', approverName: p?.project_manager_name ?? '' };
  };
  const canDecide = (r: TmsProcurementRecord) => canDecideProcurement(currentUser, peopleFor(r));
  const isMyApproval = (r: TmsProcurementRecord) => r.purchase_status === 'approval_pending' && peopleFor(r).approverId === currentUser.id;
  const [showGuide, setShowGuide] = usePersistentFilter('tms.procurement.guide', true);

  // Tile buckets — each one filters the table.
  const inBucket = (r: TmsProcurementRecord, b: Bucket): boolean => {
    switch (b) {
      case 'mine': return isMyApproval(r);
      case 'pending': return ['requested', 'quotation_required', 'quotation_received'].includes(r.purchase_status);
      case 'approval': return r.purchase_status === 'approval_pending';
      case 'ordered': return r.purchase_status === 'approved' || r.purchase_status === 'po_created' || r.purchase_status === 'ordered';
      case 'delivery': return r.purchase_status !== 'cancelled' && (r.delivery_status === 'pending' || r.delivery_status === 'partially_received') && (r.purchase_status === 'ordered' || r.purchase_status === 'po_created');
      case 'received': return r.delivery_status === 'received';
      default: return true;
    }
  };
  const count = (b: Bucket) => records.filter((r) => inBucket(r, b)).length;
  const visible = bucket === 'all' ? filtered : filtered.filter((r) => inBucket(r, bucket));
  const pager = usePagination(visible, 25);
  const pick = (b: Bucket) => setBucket((cur) => (cur === b && b !== 'all' ? 'all' : b));
  const firstLoad = loading && records.length === 0;
  const v = (n: number) => (firstLoad ? '…' : n);
  const filtersActive = !!(fSearch || fProject.length || fStatus.length || bucket !== 'all');
  const today = new Date().toISOString().slice(0, 10);

  function closeForm() {
    if (creating) return;
    setShowForm(false);
  }

  const columns: TableColumn<TmsProcurementRecord>[] = [
    {
      key: 'procurement',
      header: 'Procurement',
      headerClassName: pc.cCode,
      render: (r) => (
        <div className={pc.twoLine}>
          <Link href={`/tms/procurement/${r.id}`} className={pc.code}>{r.procurement_code}</Link>
          <span className={pc.sub}>{fmtDate(r.created_at)}</span>
        </div>
      )
    },
    {
      key: 'item',
      header: 'Item',
      headerClassName: pc.cItem,
      render: (r) => (
        <div className={pc.twoLine}>
          <span className={pc.title} title={r.item_name}>{r.item_name}</span>
          <span className={pc.sub} title={r.project_name}>{r.project_name}</span>
        </div>
      )
    },
    { key: 'qty', header: 'Qty', headerClassName: pc.cQty, cellClassName: pc.num, render: (r) => r.quantity },
    { key: 'vendor', header: 'Vendor', headerClassName: pc.cVendor, cellClassName: pc.clip, render: (r) => (r.vendor ? <span title={r.vendor}>{r.vendor}</span> : <span className={pc.muted}>—</span>) },
    {
      key: 'bomRequest',
      header: 'From BOM',
      headerClassName: pc.cBom,
      render: (r) => (r.bom_request_id ? <Link href={`/tms/bom-requests/${r.bom_request_id}`} className={pc.code}>{r.bom_request_code || 'View BOM'}</Link> : <span className={pc.muted}>Direct</span>)
    },
    {
      key: 'needed',
      header: 'Needed by',
      headerClassName: pc.cDate,
      render: (r) => {
        const late = !!r.required_date && r.required_date < today && r.delivery_status !== 'received' && r.purchase_status !== 'cancelled';
        return r.required_date ? (
          <div className={pc.twoLine}>
            <span className={late ? pc.danger : undefined}>{fmtDate(r.required_date)}</span>
            {late && <span className={pc.tagDanger}>Late</span>}
          </div>
        ) : <span className={pc.muted}>—</span>;
      }
    },
    {
      key: 'purchaseStatus',
      header: 'Status',
      headerClassName: pc.cStatus,
      render: (r) => (
        <div className={pc.twoLine}>
          <StatusBadge tone={TMS_PURCHASE_STATUS_TONE[r.purchase_status]} label={TMS_PURCHASE_STATUS_LABEL[r.purchase_status]} />
          {r.payment_status === 'paid' ? <span className={pc.sub}>Vendor paid</span> : ['approved', 'po_created', 'ordered'].includes(r.purchase_status) ? <span className={pc.sub}>Payment: with Accounts</span> : null}
          {r.delivery_status && r.delivery_status !== 'pending' && (
            <span className={pc.sub}>Delivery: {TMS_DELIVERY_STATUS_LABEL[r.delivery_status]}</span>
          )}
        </div>
      )
    },
    {
      key: 'waiting',
      header: 'Waiting on',
      headerClassName: pc.cWaiting,
      render: (r) => {
        const w = waitingOn(r, peopleFor(r));
        if (!w) return <span className={pc.muted}>{r.purchase_status === 'cancelled' ? 'Closed' : 'Done'}</span>;
        const me = w.isApproval && peopleFor(r).approverId === currentUser.id;
        return (
          <div className={pc.twoLine}>
            <span className={me ? pc.waitMe : w.isApproval ? pc.waitPerson : undefined}>{me ? 'You' : w.who}</span>
            <span className={pc.sub}>{w.what}</span>
          </div>
        );
      }
    },
    {
      key: 'actions',
      header: '',
      headerClassName: pc.cAction,
      render: (r) =>
        r.purchase_status === 'approval_pending' && canDecide(r) ? (
          <div className={pc.rowDecide}>
            <CommonButton variant="success" size="sm" leadingIcon={<Check size={14} />} onClick={() => openDecision(r, 'approve')} aria-label={`Approve ${r.procurement_code}`}>
              Approve
            </CommonButton>
            <CommonButton variant="destructive" size="sm" iconOnly leadingIcon={<X size={14} />} onClick={() => openDecision(r, 'reject')} aria-label={`Reject ${r.procurement_code}`} title="Reject" />
          </div>
        ) : (
          <CommonButton variant="link" size="sm" href={`/tms/procurement/${r.id}`}>View</CommonButton>
        )
    }
  ];

  return (
    <AppShell fillPage={!loadFailed} title="Procurement" subtitle="Purchase and delivery tracking from approved BOM requests.">
      {showGuide ? (
        <section className={pc.guide} aria-label="How procurement works">
          <div className={pc.guideHead}>
            <HelpCircle size={16} aria-hidden="true" />
            <strong>How procurement works — who does what, and where</strong>
            <span className={pc.grow} />
            <CommonButton variant="link" size="sm" onClick={() => setShowGuide(false)}>Hide</CommonButton>
          </div>
          <ol className={pc.guideSteps}>
            {PROCUREMENT_GUIDE.map((g) => (
              <li key={g.step}>
                <strong>{g.step}</strong>
                <span className={pc.guideWho}><User size={12} aria-hidden="true" /> {g.who}</span>
                <span className={pc.guideWhere}>{g.where}</span>
              </li>
            ))}
          </ol>
          <p className={pc.guideWhere}>
            Need something bought? Start at <Link href="/tms/bom-requests" className={pc.code}>BOM Requests</Link>. Purchases are approved by the
            project manager of that project — if it says &ldquo;not set on project&rdquo;, ask an admin to set the project manager.
          </p>
        </section>
      ) : (
        <div className={pc.guideCollapsed}>
          <CommonButton variant="link" size="sm" leadingIcon={<HelpCircle size={14} />} onClick={() => setShowGuide(true)}>How procurement works</CommonButton>
        </div>
      )}
      <div className={pc.statRow}>
        <StatTile label="Waiting on me" value={v(count('mine'))} tone={count('mine') ? 'warning' : 'default'} onClick={() => pick('mine')} active={bucket === 'mine'} />
        <StatTile label="All records" value={v(records.length)} onClick={() => pick('all')} active={bucket === 'all'} />
        <StatTile label="Pending" value={v(count('pending'))} tone="brand" onClick={() => pick('pending')} active={bucket === 'pending'} />
        <StatTile label="All approvals pending" value={v(count('approval'))} tone={count('approval') ? 'warning' : 'default'} onClick={() => pick('approval')} active={bucket === 'approval'} />
        <StatTile label="Approved / ordered" value={v(count('ordered'))} tone="info" onClick={() => pick('ordered')} active={bucket === 'ordered'} />
        <StatTile label="Awaiting delivery" value={v(count('delivery'))} tone={count('delivery') ? 'danger' : 'default'} onClick={() => pick('delivery')} active={bucket === 'delivery'} />
        <StatTile label="Received" value={v(count('received'))} tone="success" onClick={() => pick('received')} active={bucket === 'received'} />
      </div>

      <FilterBar>
        <SearchInput placeholder="Search procurement code, item, vendor…" value={fSearch} onChange={(val) => setFSearch(val)} />
        <Dropdown
          multiple
          value={fProject}
          onChange={setFProject}
          placeholder="All projects"
          label="Project"
          options={projects.map((p) => ({ value: p.id, label: p.name }))}
        />
        <Dropdown<TmsPurchaseStatus>
          multiple
          value={fStatus}
          onChange={setFStatus}
          placeholder="All purchase statuses"
          label="Status"
          options={(Object.keys(TMS_PURCHASE_STATUS_LABEL) as TmsPurchaseStatus[]).map((s) => ({ value: s, label: TMS_PURCHASE_STATUS_LABEL[s] }))}
        />
        <ClearFiltersButton visible={filtersActive} onClear={() => { setFSearch(''); setFProject([]); setFStatus([]); setBucket('all'); }} />
        <span className={pc.grow} />
        <RefreshButton onRefresh={load} loading={loading} label="Refresh procurement" />
        <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setShowForm(true)}>New Procurement Entry</CommonButton>
      </FilterBar>

      {firstLoad ? (
        <SkeletonTable rows={8} columns={columns.length} />
      ) : loadFailed ? (
        <ErrorState message="Could not load procurement records — check your connection and try again." onRetry={load} />
      ) : (
        <>
          <Table
            columns={columns}
            rows={pager.rows}
            rowKey={(r) => r.id}
            tableClassName={pc.fitTable}
            empty={
              <EmptyState
                icon={ShoppingCart}
                title={records.length === 0 ? 'No procurement records yet' : 'No records match'}
                message={records.length === 0 ? 'Approved BOM requests sent to procurement will appear here, or add one manually.' : 'Try another tile or clear the filters.'}
              />
            }
          />
          <TablePager {...pager.props} noun="records" />
        </>
      )}

      {showForm && (
        <Modal
          title="New procurement entry"
          ariaLabel="Create a procurement entry"
          size="wide"
          onClose={closeForm}
          dismissible={!creating}
          footer={
            <>
              <CommonButton variant="secondary" onClick={closeForm} disabled={creating}>Cancel</CommonButton>
              <CommonButton type="submit" form="procurement-form" variant="primary" leadingIcon={<Plus />} loading={creating} loadingLabel="Creating…">Create record</CommonButton>
            </>
          }
        >
          <form id="procurement-form" onSubmit={handleCreate}>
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
              <Field label="Vendor / OEM">
                <Input value={form.vendor} onChange={(e) => setForm((f) => ({ ...f, vendor: e.target.value }))} />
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
            <Field label="Remarks">
              <Textarea rows={2} value={form.remarks} onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))} />
            </Field>
          </form>
        </Modal>
      )}
      {deciding && (
        <DecisionModal
          decision={deciding.decision}
          title={`${deciding.decision === 'approve' ? 'Approve' : 'Reject'} ${deciding.record.procurement_code}?`}
          summary={[
            { label: 'Item', value: `${deciding.record.item_name} × ${deciding.record.quantity}` },
            { label: 'Project', value: deciding.record.project_name },
            { label: 'Vendor', value: deciding.record.vendor },
            { label: 'Cost', value: (deciding.record.quoted_cost || deciding.record.estimated_cost) ? `₹${(deciding.record.quoted_cost || deciding.record.estimated_cost).toLocaleString('en-IN')}` : '' }
          ]}
          remark={decisionRemark}
          onRemarkChange={setDecisionRemark}
          busy={decisionBusy}
          onConfirm={confirmDecision}
          onClose={() => setDeciding(null)}
        />
      )}
    </AppShell>
  );
}
