'use client';

import { useEffect, useMemo, useState } from 'react';
import { CustomModuleDef, CustomModuleRecord, UserRole } from '@/lib/types';
import { BRAND } from '@/lib/branding';
import { Download, Inbox, Plus, Printer, Check, Pencil, Trash2, X } from 'lucide-react';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import SearchInput from './ui/SearchInput';
import CustomFieldInput from './CustomFieldInput';
import historyStyles from './quotationHistory.module.css';
import calcStyles from './calculator.module.css';
import cm from './customModuleView.module.css';
import StatTile from './ui/StatTile';
import FilterBar from './ui/FilterBar';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import Modal from './ui/Modal';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import { SkeletonPage } from './ui/Skeleton';
import RowActions from './ui/RowActions';
import { RefreshButton } from './ui/ListControls';
import { usePersistentFilter } from '@/lib/persistentFilter';

const STATUS_LABEL: Record<CustomModuleRecord['status'], string> = {
  active: 'Active',
  pending_approval: 'Pending Approval',
  approved: 'Approved',
  rejected: 'Rejected'
};

interface CustomModuleViewProps {
  moduleKey: string;
}

export default function CustomModuleView({ moduleKey }: CustomModuleViewProps) {
  const [module_, setModule] = useState<CustomModuleDef | null>(null);
  const [records, setRecords] = useState<CustomModuleRecord[]>([]);
  const [status, setStatus] = useState('Loading...');
  const [loadError, setLoadError] = useState(false);
  const [currentRole, setCurrentRole] = useState<UserRole | null>(null);
  const [currentUsername, setCurrentUsername] = useState('');
  const [q, setQ] = usePersistentFilter(`customModule.${moduleKey}.search`, '');
  const [formOpen, setFormOpen] = useState(false);
  const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
  const [formValues, setFormValues] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const toast = useToast();
  const confirm = useConfirm();

  async function load() {
    setStatus('Loading...');
    try {
      const [defRes, recordsRes] = await Promise.all([fetch(`/api/custom-modules/${moduleKey}`), fetch(`/api/custom-modules/${moduleKey}/records`)]);
      if (!defRes.ok) {
        setLoadError(true);
        setStatus('This module was not found, is disabled, or you do not have access to it.');
        return;
      }
      const def: CustomModuleDef = await defRes.json();
      const recs: CustomModuleRecord[] = recordsRes.ok ? await recordsRes.json() : [];
      setModule(def);
      setRecords(recs);
      setStatus(recs.length ? `${recs.length} record(s).` : 'No records yet.');
    } catch {
      setLoadError(true);
      setStatus('Could not reach the server.');
    }
  }

  useEffect(() => {
    load();
    fetch('/api/auth/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((me) => {
        setCurrentRole(me?.role || null);
        setCurrentUsername(me?.username || '');
      })
      .catch(() => setCurrentRole(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleKey]);

  const isPrivileged = currentRole === 'admin' || currentRole === 'superadmin' || currentRole === 'manager';
  const isApprover = Boolean(module_?.requiresApproval && module_.approverRole && currentRole === module_.approverRole);

  const visibleRecords = useMemo(() => {
    if (!q.trim()) return records;
    const needle = q.trim().toLowerCase();
    return records.filter((r) => JSON.stringify(r.values).toLowerCase().includes(needle) || r.created_by.toLowerCase().includes(needle));
  }, [records, q]);

  function openCreate() {
    if (!module_) return;
    setEditingRecordId(null);
    setFormValues({});
    setFormError('');
    setFormOpen(true);
  }

  function openEdit(record: CustomModuleRecord) {
    setEditingRecordId(record.id);
    setFormValues(record.values);
    setFormError('');
    setFormOpen(true);
  }

  async function handleSubmit() {
    if (!module_) return;
    setFormError('');
    const missing = module_.fields.filter((f) => f.required && (formValues[f.id] === undefined || formValues[f.id] === '' || (Array.isArray(formValues[f.id]) && (formValues[f.id] as unknown[]).length === 0)));
    if (missing.length > 0) {
      setFormError(`Required: ${missing.map((f) => f.label).join(', ')}`);
      return;
    }
    setSaving(true);
    try {
      const url = editingRecordId ? `/api/custom-modules/${moduleKey}/records/${editingRecordId}` : `/api/custom-modules/${moduleKey}/records`;
      const response = await fetch(url, {
        method: editingRecordId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: formValues })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setFormError(body?.error || 'Could not save this record.');
        return;
      }
      setFormOpen(false);
      await load();
    } catch {
      setFormError('Could not reach the server.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDecision(record: CustomModuleRecord, action: 'approve' | 'reject') {
    const response = await fetch(`/api/custom-modules/${moduleKey}/records/${record.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action })
    });
    if (!response.ok) {
      toast.error('Could not record your decision.');
      return;
    }
    await load();
  }

  async function handleDelete(record: CustomModuleRecord) {
    if (!(await confirm({ message: 'Delete this record? This cannot be undone.', danger: true }))) return;
    const response = await fetch(`/api/custom-modules/${moduleKey}/records/${record.id}`, { method: 'DELETE' });
    if (!response.ok) {
      toast.error('Could not delete this record.');
      return;
    }
    await load();
  }

  const [bucket, setBucket] = usePersistentFilter<'all' | 'mine' | 'pending_approval' | 'approved' | 'rejected'>(`customModule.${moduleKey}.bucket`, 'all');
  const bucketRows = useMemo(
    () =>
      visibleRecords.filter((r) =>
        bucket === 'all' ? true : bucket === 'mine' ? r.created_by === currentUsername : r.status === bucket
      ),
    [visibleRecords, bucket, currentUsername]
  );
  const pager = usePagination(bucketRows, 25);
  const count = (b: typeof bucket) => records.filter((r) => (b === 'all' ? true : b === 'mine' ? r.created_by === currentUsername : r.status === b)).length;
  const pick = (b: typeof bucket) => setBucket((cur) => (cur === b && b !== 'all' ? 'all' : b));
  const fmtValue = (v: unknown) => (Array.isArray(v) ? v.join(', ') : v === undefined || v === null || v === '' ? '' : String(v));

  if (loadError) {
    return (
      <AppShell title={BRAND.appName} subtitle="">
        <ErrorState message={status} onRetry={() => { setLoadError(false); load(); }} />
      </AppShell>
    );
  }

  const columns: TableColumn<CustomModuleRecord>[] = module_
    ? [
        ...module_.fields.map((f, i) => ({
          key: f.id,
          header: f.label,
          cellClassName: cm.clip,
          render: (r: CustomModuleRecord) => {
            const text = fmtValue(r.values[f.id]);
            if (!text) return <span className={cm.muted}>—</span>;
            return i === 0 ? <strong className={cm.first} title={text}>{text}</strong> : <span title={text}>{text}</span>;
          }
        })),
        ...(module_.requiresApproval
          ? [{ key: '__status', header: 'Status', headerClassName: cm.cStatus, render: (r: CustomModuleRecord) => <span className={`${cm.pill} ${cm[`st_${r.status}`]}`}>{STATUS_LABEL[r.status]}</span> }]
          : []),
        {
          key: '__by',
          header: 'Created',
          headerClassName: cm.cBy,
          render: (r: CustomModuleRecord) => (
            <div className={cm.twoLine}>
              <span className={cm.clip}>{r.created_by}</span>
              <span className={cm.sub}>{r.created_at ? new Date(r.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : ''}</span>
            </div>
          )
        },
        {
          key: '__actions',
          header: '',
          headerClassName: cm.cActions,
          render: (r: CustomModuleRecord) => {
            const canEdit = isPrivileged || r.created_by === currentUsername;
            const canDecide = r.status === 'pending_approval' && (isPrivileged || isApprover);
            return (
              <RowActions
                label="Record actions"
                actions={[
                  { key: 'edit', label: 'Edit', icon: <Pencil />, hidden: !canEdit, onClick: () => openEdit(r) },
                  { key: 'approve', pinned: true, label: 'Approve', icon: <Check />, variant: 'success', hidden: !canDecide, onClick: () => handleDecision(r, 'approve') },
                  { key: 'reject', pinned: true, label: 'Reject', icon: <X />, destructive: true, hidden: !canDecide, onClick: () => handleDecision(r, 'reject') },
                  { key: 'delete', label: 'Delete', icon: <Trash2 />, destructive: true, hidden: !isPrivileged, onClick: () => handleDelete(r) }
                ]}
              />
            );
          }
        }
      ]
    : [];

  return (
    <AppShell fillPage title={`${module_?.icon ?? ''} ${module_?.name || '...'}`} subtitle="Custom module — created from the UI, no code involved.">
      {!module_ && <SkeletonPage columns={5} />}
      {module_ && (
        <>
          <div className={cm.statRow}>
            <StatTile value={records.length} label="All records" onClick={() => pick('all')} active={bucket === 'all'} />
            <StatTile value={count('mine')} label="Created by me" tone="info" onClick={() => pick('mine')} active={bucket === 'mine'} />
            {module_.requiresApproval && (
              <>
                <StatTile value={count('pending_approval')} label="Pending approval" tone={count('pending_approval') ? 'warning' : 'default'} onClick={() => pick('pending_approval')} active={bucket === 'pending_approval'} />
                <StatTile value={count('approved')} label="Approved" tone="success" onClick={() => pick('approved')} active={bucket === 'approved'} />
                <StatTile value={count('rejected')} label="Rejected" tone={count('rejected') ? 'danger' : 'default'} onClick={() => pick('rejected')} active={bucket === 'rejected'} />
              </>
            )}
          </div>

          <FilterBar>
            <SearchInput placeholder={`Search ${module_.name.toLowerCase()}…`} value={q} onChange={(v) => setQ(v)} />
            <span className={cm.grow} />
            <RefreshButton onRefresh={load} label="Refresh records" />
            <CommonButton variant="secondary" leadingIcon={<Printer />} onClick={() => window.print()}>Print</CommonButton>
            <CommonButton variant="secondary" leadingIcon={<Download />} href={`/api/custom-modules/${moduleKey}/records/export.csv`} native>Export CSV</CommonButton>
            <CommonButton variant="primary" leadingIcon={<Plus />} onClick={openCreate}>New record</CommonButton>
          </FilterBar>

          <Table
            columns={columns}
            rows={pager.rows}
            rowKey={(r) => r.id}
            tableClassName={cm.fitTable}
            rowClassName={(r) => (r.status === 'pending_approval' ? cm.rowPending : undefined)}
            empty={
              <EmptyState
                icon={Inbox}
                title={records.length === 0 ? 'No records yet' : 'No records match'}
                message={records.length === 0 ? 'Add the first record with New record.' : 'Try another tile or clear the search.'}
              />
            }
          />
          <TablePager {...pager.props} noun="records" />

          {formOpen && (
            <Modal
              title={editingRecordId ? 'Edit record' : `New ${module_.name} record`}
              ariaLabel={editingRecordId ? 'Edit record' : 'New record'}
              size="wide"
              onClose={() => !saving && setFormOpen(false)}
              dismissible={!saving}
              footer={
                <>
                  <CommonButton variant="secondary" onClick={() => setFormOpen(false)} disabled={saving}>Cancel</CommonButton>
                  <CommonButton variant="primary" leadingIcon={<Check />} loading={saving} loadingLabel="Saving…" onClick={handleSubmit}>Save</CommonButton>
                </>
              }
            >
              {formError && <div className={historyStyles.loginError}>{formError}</div>}
              <div className={cm.formGrid}>
                {module_.fields.map((field) => (
                  <div className={calcStyles.field} key={field.id}>
                    <label className={calcStyles.label}>{field.label}{field.required && ' *'}</label>
                    <CustomFieldInput field={field} value={formValues[field.id]} onChange={(v) => setFormValues((prev) => ({ ...prev, [field.id]: v }))} />
                  </div>
                ))}
              </div>
            </Modal>
          )}
        </>
      )}
    </AppShell>
  );
}
