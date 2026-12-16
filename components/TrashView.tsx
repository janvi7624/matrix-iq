'use client';

import { useEffect, useState } from 'react';
import AppShell from './AppShell';
import styles from './quotationHistory.module.css';
import auditStyles from './auditLog.module.css';
import calcStyles from './calculator.module.css';
import trashStyles from './trash.module.css';
import Dropdown from './ui/Dropdown';
import CommonButton from './ui/CommonButton';
import Table, { TableColumn } from './ui/Table';
import TablePager from './ui/TablePager';
import { Skeleton, SkeletonTable } from './ui/Skeleton';
import { RefreshButton } from './ui/ListControls';
import { useConfirm } from './ui/ConfirmDialog';
import { useToast } from './ui/ToastProvider';
import { usePersistentFilter } from '@/lib/persistentFilter';

// Administration → Trash. Lists soft-deleted records of one allow-listed
// type (lib/trashRules.ts TRASH_TYPES) and lets Admin / Super Admin restore
// one or delete it permanently. Restore-only types (RESTORE_ONLY_TYPES —
// financial and approval records) can be restored but never purged, so the
// permanent-delete controls are hidden for them. This is the separate purge path: the list
// pages' own Delete buttons are untouched and still only soft-delete.

interface TypeSummary { key: string; label: string; count: number; purgeable: boolean }
interface TrashRow { id: string; name: string; deletedAt: string; createdAt: string; deletedBy: string; context: string }
interface TrashPage { type: string; label: string; rows: TrashRow[]; total: number; page: number; pageSize: number; purgeable: boolean }
interface Skipped { id: string; name: string; reason: string }

const PAGE_SIZES = [25, 50, 100] as const;

function formatDateTime(iso: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('en-IN');
}

async function readError(response: Response): Promise<string> {
  const data = await response.json().catch(() => null);
  return (data && typeof data.error === 'string' && data.error) || `Request failed (${response.status})`;
}

function fetchTypes(): Promise<TypeSummary[] | null> {
  return fetch('/api/admin/trash')
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => (data?.types as TypeSummary[]) ?? null)
    .catch(() => null);
}

function fetchPage(type: string, page: number, pageSize: number): Promise<TrashPage | null> {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  return fetch(`/api/admin/trash/${encodeURIComponent(type)}?${params.toString()}`)
    .then((r) => (r.ok ? (r.json() as Promise<TrashPage>) : null))
    .catch(() => null);
}

export default function TrashView() {
  const confirm = useConfirm();
  const toast = useToast();
  const [types, setTypes] = useState<TypeSummary[]>([]);
  const [type, setType] = usePersistentFilter('admin.trash.type', 'project');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePersistentFilter<number>('admin.trash.pageSize', 25);
  const [data, setData] = useState<TrashPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadedKey, setLoadedKey] = useState('');
  // Bumped after every restore/purge so both fetches below run again.
  const [tick, setTick] = useState(0);
  const [busyId, setBusyId] = useState('');
  const [days, setDays] = useState('30');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [skipped, setSkipped] = useState<Skipped[]>([]);

  const requestKey = [type, page, pageSize, tick].join('|');
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let cancelled = false;
    fetchTypes().then((list) => {
      if (!cancelled && list) setTypes(list);
    });
    return () => { cancelled = true; };
  }, [tick]);

  useEffect(() => {
    let cancelled = false;
    fetchPage(type, page, pageSize).then((result) => {
      if (cancelled) return;
      setData(result);
      setFailed(!result);
      setLoadedKey(requestKey);
    });
    return () => { cancelled = true; };
  }, [type, page, pageSize, requestKey]);

  const refresh = () => setTick((t) => t + 1);
  const current = types.find((t) => t.key === type);
  const typeLabel = current?.label ?? data?.label ?? 'records';
  const singular = typeLabel.toLowerCase().replace(/s$/, '');
  const purgeable = current?.purgeable ?? data?.purgeable ?? true;

  async function handleRestore(row: TrashRow) {
    const ok = await confirm({
      title: 'Restore this record?',
      message: `"${row.name}" will be taken out of the trash and appear again wherever ${typeLabel.toLowerCase()} are listed.`,
      confirmLabel: 'Restore'
    });
    if (!ok) return;
    setBusyId(row.id);
    try {
      const response = await fetch(`/api/admin/trash/${encodeURIComponent(type)}/${row.id}/restore`, { method: 'POST' });
      if (!response.ok) {
        toast.error(await readError(response));
        return;
      }
      toast.success(`Restored "${row.name}".`);
      refresh();
    } catch {
      toast.error('Could not reach the server. Try again.');
    } finally {
      setBusyId('');
    }
  }

  async function handlePurge(row: TrashRow) {
    const ok = await confirm({
      title: 'Delete permanently?',
      message: `"${row.name}" and its own details (notes, line items, comments, history) will be removed from the database for good. This cannot be undone — it cannot be restored afterwards. The action is recorded in the Audit Log.`,
      confirmLabel: 'Delete permanently',
      danger: true
    });
    if (!ok) return;
    setBusyId(row.id);
    try {
      const response = await fetch(`/api/admin/trash/${encodeURIComponent(type)}/${row.id}/purge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true })
      });
      if (!response.ok) {
        toast.error(await readError(response));
        return;
      }
      toast.success(`Permanently deleted "${row.name}".`);
      refresh();
    } catch {
      toast.error('Could not reach the server. Try again.');
    } finally {
      setBusyId('');
    }
  }

  async function handleBulkPurge() {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 0) {
      toast.error('Enter a whole number of days (0 or more).');
      return;
    }
    const ok = await confirm({
      title: `Permanently delete old ${typeLabel.toLowerCase()}?`,
      message: `Every ${singular} that was deleted more than ${n} day${n === 1 ? '' : 's'} ago will be removed from the database for good, together with its own details. This cannot be undone. Records that other live records still point to are skipped, not forced.`,
      confirmLabel: 'Delete permanently',
      danger: true
    });
    if (!ok) return;
    setBulkBusy(true);
    try {
      const response = await fetch(`/api/admin/trash/${encodeURIComponent(type)}/purge-older`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days: n, confirm: true })
      });
      if (!response.ok) {
        toast.error(await readError(response));
        return;
      }
      const result = (await response.json()) as { purged: unknown[]; skipped: Skipped[]; more: boolean };
      setSkipped(result.skipped ?? []);
      const parts = [`Permanently deleted ${result.purged.length}.`];
      if (result.skipped?.length) parts.push(`Skipped ${result.skipped.length} still in use.`);
      if (result.more) parts.push('More remain — run it again.');
      (result.purged.length ? toast.success : toast.info)(parts.join(' '));
      refresh();
    } catch {
      toast.error('Could not reach the server. Try again.');
    } finally {
      setBulkBusy(false);
    }
  }

  const columns: TableColumn<TrashRow>[] = [
    {
      key: 'name',
      header: 'Name',
      headerClassName: trashStyles.cName,
      render: (r) => (
        <div className={auditStyles.twoLine}>
          <span className={auditStyles.clamp2} title={r.name}>{r.name}</span>
          {r.context
            ? <span className={auditStyles.sub}>{r.context}</span>
            : <span className={auditStyles.entityId} title={r.id}>{r.id.slice(0, 8)}…</span>}
        </div>
      )
    },
    {
      key: 'deletedAt',
      header: 'Deleted at',
      render: (r) => (
        <div className={auditStyles.twoLine}>
          <span>{formatDateTime(r.deletedAt)}</span>
          <span className={auditStyles.sub}>Created {r.createdAt ? new Date(r.createdAt).toLocaleDateString('en-IN') : '-'}</span>
        </div>
      )
    },
    {
      key: 'deletedBy',
      header: 'Deleted by',
      render: (r) => (r.deletedBy ? <span>{r.deletedBy}</span> : <span className={auditStyles.muted} title="No delete entry in the audit log">Unknown</span>)
    },
    {
      key: 'actions',
      header: '',
      headerClassName: trashStyles.cActions,
      render: (r) => (
        <div className={trashStyles.actions}>
          <CommonButton variant="secondary" size="sm" disabled={!!busyId} loading={busyId === r.id} onClick={() => handleRestore(r)}>
            Restore
          </CommonButton>
          {purgeable && (
            <CommonButton variant="destructive" size="sm" disabled={!!busyId} onClick={() => handlePurge(r)}>
              Delete permanently
            </CommonButton>
          )}
        </div>
      )
    }
  ];

  const typeOptions = (types.length ? types : [{ key: type, label: typeLabel, count: 0, purgeable }]).map((t) => ({
    value: t.key,
    label: t.label,
    count: t.count
  }));

  return (
    <AppShell fillPage title="Trash" subtitle="Deleted records — restore them, or delete them permanently.">
      <div className={trashStyles.warning}>
        {purgeable
          ? 'Deleting from this page is permanent and cannot be undone. A record that other live records still point to cannot be deleted here — restore it, or remove those first. Every restore and permanent delete is recorded in the Audit Log.'
          : `${typeLabel} are kept for the record and can only be restored, never deleted permanently. Every restore is recorded in the Audit Log.`}
      </div>

      <div className={auditStyles.filterPanel}>
        <div className={auditStyles.filterGrid}>
          <label className={auditStyles.field}>
            <span className={auditStyles.label}>Record type</span>
            <Dropdown
              fullWidth
              searchable
              ariaLabel="Record type"
              value={type}
              onChange={(v) => {
                if (!v) return;
                setType(v);
                setPage(1);
                setSkipped([]);
              }}
              options={typeOptions}
            />
          </label>

          {purgeable && (
          <div className={auditStyles.field}>
            <span className={auditStyles.label}>Delete permanently if deleted more than</span>
            <div className={trashStyles.bulkRow}>
              <input
                type="number"
                min={0}
                step={1}
                className={`${calcStyles.formControl} ${trashStyles.daysInput}`}
                value={days}
                onChange={(e) => setDays(e.target.value)}
                aria-label="Days"
              />
              <span className={trashStyles.daysSuffix}>days ago</span>
              <CommonButton variant="destructive" size="sm" loading={bulkBusy} disabled={bulkBusy || !data?.total} onClick={handleBulkPurge}>
                Delete old {typeLabel.toLowerCase()}
              </CommonButton>
            </div>
          </div>
          )}
        </div>

        <div className={auditStyles.filterActions}>
          <span className={auditStyles.resultCount}>
            {loading
              ? <Skeleton inline width={90} height={14} />
              : failed
                ? 'Could not load deleted records. Try refreshing.'
                : `${(data?.total ?? 0).toLocaleString('en-IN')} deleted ${data?.total === 1 ? singular : typeLabel.toLowerCase()}`}
          </span>
          <RefreshButton onRefresh={refresh} pushRight />
        </div>
      </div>

      {skipped.length > 0 && (
        <div className={trashStyles.skipped}>
          <div className={trashStyles.skippedHead}>
            <span>{skipped.length} record{skipped.length === 1 ? ' was' : 's were'} skipped because something still depends on {skipped.length === 1 ? 'it' : 'them'}</span>
            <CommonButton variant="link" size="sm" onClick={() => setSkipped([])}>Dismiss</CommonButton>
          </div>
          <ul>
            {skipped.slice(0, 20).map((s) => (
              <li key={s.id}>{s.reason}</li>
            ))}
            {skipped.length > 20 && <li>…and {skipped.length - 20} more.</li>}
          </ul>
        </div>
      )}

      {loading && <SkeletonTable columns={columns.length} rows={8} />}
      {!loading && !failed && data && (
        <>
          <Table
            columns={columns}
            rows={data.rows}
            rowKey={(r) => r.id}
            tableClassName={auditStyles.fitTable}
            empty={<div className={styles.empty}>No deleted {typeLabel.toLowerCase()}. The trash is empty for this type.</div>}
          />
          <TablePager
            page={page}
            pageSize={pageSize}
            total={data.total}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
            noun={data.total === 1 ? 'record' : 'records'}
            sizes={PAGE_SIZES}
            allowAll={false}
          />
        </>
      )}
    </AppShell>
  );
}
