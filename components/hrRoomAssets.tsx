'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Clock, DoorOpen, Package, Pencil, Plus, Trash2, X } from 'lucide-react';
import CommonButton from './ui/CommonButton';
import Dropdown, { DropdownOption } from './ui/Dropdown';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import FilterBar from './ui/FilterBar';
import Modal from './ui/Modal';
import SearchInput from './ui/SearchInput';
import StatTile from './ui/StatTile';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import { RefreshButton } from './ui/ListControls';
import { SkeletonForm, SkeletonTable } from './ui/Skeleton';
import { useConfirm } from './ui/ConfirmDialog';
import { useToast } from './ui/ToastProvider';
import s from './hrAssets.module.css';
import rd from './tmsRecordDetail.module.css';
import { api, errorText } from './hrAssetForm';
import { OfficeReportFields } from './HrAssetExport';
import { EMPTY_OFFICE_FILTERS, filterRoomAssets, hasFilters, type OfficeReportFilters } from '@/lib/assetReport';
import { formatAssetDate } from '@/lib/assetShared';
import {
  MAX_OTHER_NAME,
  MAX_ROOM_NAME,
  MAX_ROOM_QUANTITY,
  ROOM_ITEM_KINDS,
  ROOM_ITEM_LABEL,
  ROOM_ITEM_TYPES,
  ROOM_REPORT_HEADERS,
  roomItemKey,
  roomItemName,
  roomKindLabel,
  roomReportRow,
  type AssetRoom,
  type RoomAssetRecord,
  type RoomAssets,
  type RoomItemType
} from '@/lib/assetRooms';
import { ROOM_CHANGE_LABEL, type RoomChangeRequest } from '@/lib/roomChangeShared';

type Pending = { pending?: boolean; message?: string } | null;

// The office side of HR → Assets Management: the "Office" half of the Assign
// assets page (RoomAssignForm) and the Office Assets tab (RoomAssetsTab).

const OFFICE_TAB = '/hr/assets?tab=office';

export const roomOptions = (data: RoomAssets): DropdownOption[] =>
  data.rooms.map((room) => {
    const total = data.items.reduce((n, i) => (i.room_id === room.id ? n + i.quantity : n), 0);
    return { value: room.id, label: room.name, description: total ? `${total} item${total === 1 ? '' : 's'}` : 'No items yet' };
  });

// ---------------------------------------------------------------------------
// One item: what it is, which kind, how many

interface RoomLine {
  key: string;
  itemType: RoomItemType | '';
  itemKind: string;
  otherName: string;
  quantity: string;
}

let lineSeq = 0;
const newRoomLine = (patch: Partial<RoomLine> = {}): RoomLine => ({ key: `room-line-${++lineSeq}`, itemType: '', itemKind: '', otherName: '', quantity: '', ...patch });

const linePayload = (l: RoomLine) => ({ itemType: l.itemType, itemKind: l.itemKind, otherName: l.otherName, quantity: Number(l.quantity) });

/** What still has to be chosen, or ''. The browser checks the typed fields itself. */
const lineProblem = (l: RoomLine): string => {
  if (!l.itemType) return 'Choose the item';
  return ROOM_ITEM_KINDS[l.itemType] && !l.itemKind ? `Choose the ${ROOM_ITEM_LABEL[l.itemType]} type` : '';
};

const ITEM_OPTIONS: DropdownOption<RoomItemType>[] = ROOM_ITEM_TYPES.map((value) => ({ value, label: ROOM_ITEM_LABEL[value] }));

function RoomLineFields({ line, onChange, hint }: { line: RoomLine; onChange: (patch: Partial<RoomLine>) => void; hint?: string }) {
  const kinds = line.itemType ? ROOM_ITEM_KINDS[line.itemType] : undefined;
  return (
    <div className={s.grid}>
      <label className={s.field}>
        <span>Item *</span>
        <Dropdown value={line.itemType} onChange={(itemType) => onChange({ itemType, itemKind: '', otherName: '' })} options={ITEM_OPTIONS} placeholder="Select item…" clearable={false} fullWidth required />
      </label>
      {line.itemType && kinds && (
        <label className={s.field}>
          <span>{ROOM_ITEM_LABEL[line.itemType]} type *</span>
          <Dropdown value={line.itemKind} onChange={(itemKind) => onChange({ itemKind })} options={[...kinds]} placeholder="Select type…" clearable={false} fullWidth required />
        </label>
      )}
      {line.itemType === 'other' && (
        <label className={s.field}>
          <span>Item name *</span>
          <input value={line.otherName} maxLength={MAX_OTHER_NAME} onChange={(e) => onChange({ otherName: e.target.value })} placeholder="e.g. Whiteboard" required />
        </label>
      )}
      {line.itemType && (!kinds || line.itemKind) && (
        <label className={s.field}>
          <span>No. of count *</span>
          <input type="number" inputMode="numeric" min={1} max={MAX_ROOM_QUANTITY} step={1} value={line.quantity} onChange={(e) => onChange({ quantity: e.target.value })} placeholder="e.g. 4" required />
          {hint && <small className={s.muted}>{hint}</small>}
        </label>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Add or rename a room — only a name

function RoomModal({ room, onClose, onSaved }: { room: AssetRoom | null; onClose: () => void; onSaved: (room: AssetRoom) => void }) {
  const toast = useToast();
  const [name, setName] = useState(room?.name ?? '');
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return toast.error('Enter the room name');
    setSaving(true);
    try {
      const saved = await api<AssetRoom & Pending>(room ? `/api/hr/assets/rooms/${room.id}` : '/api/hr/assets/rooms', { method: room ? 'PATCH' : 'POST', body: JSON.stringify({ name }) });
      if (saved?.pending && room) {
        toast.info(saved.message || 'Sent for approval');
        onSaved(room);
        return;
      }
      toast.success(room ? 'Room renamed' : `${saved.name} added`);
      onSaved(saved);
    } catch (err) {
      toast.error(errorText(err));
      setSaving(false);
    }
  }

  const title = room ? 'Rename room' : 'Add room';
  return (
    <Modal
      title={title}
      ariaLabel={title}
      onClose={onClose}
      dismissible={!saving}
      footer={
        <>
          <CommonButton variant="secondary" onClick={onClose} disabled={saving}>Cancel</CommonButton>
          <CommonButton type="submit" form="asset-room-form" variant="primary" loading={saving} loadingLabel="Saving…">{room ? 'Save' : 'Add room'}</CommonButton>
        </>
      }
    >
      <form id="asset-room-form" onSubmit={submit}>
        <label className={s.field}>
          <span>Room name *</span>
          <input value={name} maxLength={MAX_ROOM_NAME} onChange={(e) => setName(e.target.value)} placeholder="e.g. Conference Room" required autoFocus />
        </label>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

/** The rooms and their items; `data` is null until the first load. */
export function useRoomAssets() {
  const [data, setData] = useState<RoomAssets | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      setData(await api<RoomAssets>('/api/hr/assets/rooms'));
      setError('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);
  const refresh = useCallback(() => {
    setLoading(true);
    load();
  }, [load]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- every setState in load() follows an await
    load();
  }, [load]);

  return { data, error, loading, load, refresh };
}

/** Assign assets → Office: pick or add a room, then list what goes in it. */
export function RoomAssignForm({ initialRoomId }: { initialRoomId: string }) {
  const router = useRouter();
  const toast = useToast();
  const { data, error, load, refresh } = useRoomAssets();
  const [pickedRoomId, setRoomId] = useState(initialRoomId);
  const [lines, setLines] = useState<RoomLine[]>(() => [newRoomLine()]);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);

  if (error) return <ErrorState message={error} onRetry={refresh} />;
  if (!data) return <SkeletonForm fields={4} />;

  // A stale ?room= (since deleted) just leaves the picker empty.
  const roomId = data.rooms.some((r) => r.id === pickedRoomId) ? pickedRoomId : '';
  const updateLine = (key: string, patch: Partial<RoomLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  /** "Already 4 here — will be 6", so adding to an existing item is no surprise. */
  function existingHint(line: RoomLine): string | undefined {
    if (!roomId || !line.itemType) return undefined;
    const key = roomItemKey(line.itemType, line.itemKind, line.otherName);
    const existing = data?.items.find((i) => i.room_id === roomId && roomItemKey(i.item_type, i.item_kind, i.other_name) === key);
    if (!existing) return undefined;
    const added = Number(line.quantity);
    return `Already ${existing.quantity} in this room${added > 0 ? ` — will become ${existing.quantity + added}` : ''}`;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!roomId) return toast.error('Choose a room');
    const problem = lines.map(lineProblem).find(Boolean);
    if (problem) return toast.error(problem);
    setSaving(true);
    try {
      await api('/api/hr/assets/room-items', { method: 'POST', body: JSON.stringify({ roomId, items: lines.map(linePayload) }) });
      toast.success(`Assets assigned to ${data?.rooms.find((r) => r.id === roomId)?.name ?? 'the room'}`);
      router.push(OFFICE_TAB);
    } catch (err) {
      toast.error(errorText(err));
      setSaving(false);
    }
  }

  return (
    <>
      <form onSubmit={submit} className={s.page}>
        <section className={rd.panel}>
          <h3 className={rd.panelTitle}>
            <DoorOpen size={16} aria-hidden="true" /> Room
          </h3>
          <div className={s.roomPick}>
            <label className={s.field}>
              <span>Room *</span>
              <Dropdown value={roomId} onChange={setRoomId} options={roomOptions(data)} placeholder={data.rooms.length ? 'Select room…' : 'No rooms yet — add the first one'} disabled={!data.rooms.length} fullWidth required />
            </label>
            <CommonButton variant="secondary" leadingIcon={<Plus />} onClick={() => setAdding(true)}>
              Add room
            </CommonButton>
          </div>
        </section>

        <section className={rd.panel}>
          <h3 className={rd.panelTitle}>
            <Package size={16} aria-hidden="true" /> Assets
          </h3>
          {lines.map((line, i) => (
            <div key={line.key} className={s.assetLine}>
              <div className={s.assetLineHead}>
                <span>Asset {i + 1}</span>
                {lines.length > 1 && (
                  <CommonButton variant="ghost" size="sm" iconOnly aria-label={`Remove asset ${i + 1}`} title="Remove" onClick={() => setLines((ls) => ls.filter((l) => l.key !== line.key))}>
                    <Trash2 />
                  </CommonButton>
                )}
              </div>
              <RoomLineFields line={line} onChange={(patch) => updateLine(line.key, patch)} hint={existingHint(line)} />
            </div>
          ))}
          <div>
            <CommonButton variant="secondary" size="sm" leadingIcon={<Plus />} onClick={() => setLines((ls) => [...ls, newRoomLine()])}>
              Add another asset
            </CommonButton>
          </div>
        </section>

        <div className={s.pageActions}>
          <CommonButton variant="secondary" onClick={() => router.push(OFFICE_TAB)} disabled={saving}>
            Cancel
          </CommonButton>
          <CommonButton type="submit" variant="primary" leadingIcon={<Check />} loading={saving} loadingLabel="Saving…">
            {lines.length > 1 ? `Assign ${lines.length} assets` : 'Assign asset'}
          </CommonButton>
        </div>
      </form>

      {/* Outside the form: a submit inside the dialog must not submit the page. */}
      {adding && (
        <RoomModal
          room={null}
          onClose={() => setAdding(false)}
          onSaved={async (room) => {
            await load();
            setRoomId(room.id);
            setAdding(false);
          }}
        />
      )}
    </>
  );
}

/** Assets Report → Office Assets: every item in every room. */
export function RoomAssetsReport({ filters, onChange }: { filters: OfficeReportFilters; onChange: (filters: OfficeReportFilters) => void }) {
  const { data, error, loading, refresh } = useRoomAssets();
  const rows = useMemo(() => filterRoomAssets(data?.items ?? [], filters).map((record, index) => ({ record, cells: roomReportRow(record, index) })), [data, filters]);
  const pager = usePagination(rows);

  if (error && !data) return <ErrorState message={error} onRetry={refresh} />;
  if (!data) return <SkeletonTable columns={8} rows={6} />;

  const total = rows.reduce((n, { record }) => n + record.quantity, 0);
  const columns: TableColumn<(typeof rows)[number]>[] = ROOM_REPORT_HEADERS.map((header, col) => ({
    key: header,
    header,
    cellClassName: col >= 6 ? s.nowrap : undefined,
    render: ({ cells }) => cells[col] || <span className={s.muted}>—</span>
  }));

  return (
    <>
      <FilterBar>
        <OfficeReportFields rooms={roomOptions(data)} filters={filters} onChange={(patch) => onChange({ ...filters, ...patch })} />
        {hasFilters(filters) && (
          <CommonButton variant="link" size="sm" onClick={() => onChange(EMPTY_OFFICE_FILTERS)}>
            Clear filters
          </CommonButton>
        )}
        <RefreshButton onRefresh={refresh} loading={loading} pushRight />
      </FilterBar>

      {rows.length > 0 && <div className={s.sectionTitle}>Total count: {total}</div>}

      <Table
        columns={columns}
        rows={pager.rows}
        rowKey={({ record }) => record.id}
        empty={<EmptyState icon={DoorOpen} title={data.items.length ? 'No office assets match these filters' : 'No office assets yet'} message="The report lists everything assigned to the office rooms." />}
      />
      <TablePager {...pager.props} noun="items" />
    </>
  );
}

/** The Office Assets tab: what stands in each room. */
export function RoomAssetsTab({ canApprove }: { canApprove: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const { data, error, loading, load, refresh } = useRoomAssets();
  const [pickedRoomId, setRoomId] = useState('');
  const [search, setSearch] = useState('');
  const [roomForm, setRoomForm] = useState<{ room: AssetRoom | null } | null>(null);
  const [editing, setEditing] = useState<{ record: RoomAssetRecord; line: RoomLine } | null>(null);
  const [saving, setSaving] = useState(false);
  const [requests, setRequests] = useState<RoomChangeRequest[]>([]);
  const loadRequests = useCallback(async () => {
    try {
      setRequests((await api<{ requests: RoomChangeRequest[] }>('/api/hr/assets/room-requests')).requests);
    } catch {
      /* the panel just stays empty */
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- setState follows an await
    loadRequests();
  }, [loadRequests]);
  const pendingFor = (targetId: string) => requests.find((q) => q.status === 'pending' && (q.item_id ?? q.room_id) === targetId);

  const room = data?.rooms.find((r) => r.id === pickedRoomId);
  const roomId = room?.id ?? '';
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.items ?? []).filter(
      (i) => (!roomId || i.room_id === roomId) && (!q || [i.room_name, roomItemName(i), roomKindLabel(i.item_type, i.item_kind)].some((v) => v.toLowerCase().includes(q)))
    );
  }, [data, roomId, search]);
  const pager = usePagination(rows);

  if (error && !data) return <ErrorState message={error} onRetry={refresh} />;
  if (!data) return <SkeletonTable columns={6} rows={6} />;

  const count = (...types: RoomItemType[]) => data.items.reduce((n, i) => (types.includes(i.item_type) ? n + i.quantity : n), 0);

  async function remove(url: string, title: string, message: string, done: string) {
    if (!(await confirm({ title, message, confirmLabel: 'Delete', danger: true }))) return;
    try {
      const res = await api<Pending>(url, { method: 'DELETE' });
      if (res?.pending) toast.info(res.message || 'Sent for approval');
      else toast.success(done);
      await Promise.all([load(), loadRequests()]);
    } catch (err) {
      toast.error(errorText(err));
    }
  }

  async function submitEdit(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const problem = lineProblem(editing.line);
    if (problem) return toast.error(problem);
    setSaving(true);
    try {
      const res = await api<Pending>(`/api/hr/assets/room-items/${editing.record.id}`, { method: 'PATCH', body: JSON.stringify(linePayload(editing.line)) });
      if (res?.pending) toast.info(res.message || 'Sent for approval');
      else toast.success('Office asset updated');
      setEditing(null);
      await Promise.all([load(), loadRequests()]);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  const columns: TableColumn<RoomAssetRecord>[] = [
    { key: 'room', header: 'Room', render: (r) => <span className={s.strong}>{r.room_name}</span> },
    { key: 'item', header: 'Item', render: (r) => <span className={s.strong}>{roomItemName(r)}</span> },
    { key: 'type', header: 'Type', render: (r) => roomKindLabel(r.item_type, r.item_kind) || <span className={s.muted}>—</span> },
    { key: 'count', header: 'Count', render: (r) => <span className={`${s.pill} ${s.pill_dept}`}>{r.quantity}</span> },
    { key: 'by', header: 'Added By', render: (r) => r.created_by_name || <span className={s.muted}>—</span> },
    { key: 'updated', header: 'Last Updated', cellClassName: s.nowrap, render: (r) => formatAssetDate(r.updated_at) },
    {
      key: 'actions',
      header: '',
      render: (r) =>
        pendingFor(r.id) ? (
          <span className={`${s.pill} ${s.pill_dept}`} title={pendingFor(r.id)?.summary}><Clock size={12} aria-hidden="true" /> Awaiting approval</span>
        ) : (
        <div className={s.rowActions}>
          <CommonButton
            variant="ghost"
            size="sm"
            iconOnly
            className={s.actEdit}
            aria-label={`Edit ${roomItemName(r)} in ${r.room_name}`}
            title="Edit"
            onClick={() => setEditing({ record: r, line: newRoomLine({ itemType: r.item_type, itemKind: r.item_kind, otherName: r.other_name, quantity: String(r.quantity) }) })}
          >
            <Pencil />
          </CommonButton>
          <CommonButton
            variant="ghost"
            size="sm"
            iconOnly
            className={s.actDelete}
            aria-label={`Delete ${roomItemName(r)} in ${r.room_name}`}
            title="Delete"
            onClick={() => remove(`/api/hr/assets/room-items/${r.id}`, canApprove ? 'Delete this office asset?' : 'Request to delete?', `${r.quantity} × ${roomItemName(r)} will be removed from ${r.room_name}.${canApprove ? '' : ' Admin / HR manager must approve.'}`, 'Office asset deleted')}
          >
            <Trash2 />
          </CommonButton>
        </div>
        )
    }
  ];

  return (
    <>
      <div className={s.statRow}>
        <StatTile value={data.rooms.length} label="Rooms" tone="brand" />
        <StatTile value={count('table', 'chair')} label="Tables and chairs" tone="success" />
        <StatTile value={count('ac')} label="ACs" tone="info" />
        <StatTile value={count('rack', 'light', 'other')} label="Racks, lights and other" tone="default" />
      </div>

      <FilterBar>
        <Dropdown value={roomId} onChange={setRoomId} options={roomOptions(data)} placeholder="All rooms" label="Room" clearable />
        <SearchInput value={search} onChange={setSearch} placeholder="Search room or item…" />
        <RefreshButton onRefresh={refresh} loading={loading} pushRight />
        <CommonButton variant="secondary" leadingIcon={<DoorOpen />} onClick={() => setRoomForm({ room: null })}>
          Add room
        </CommonButton>
        <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => router.push(`/hr/assets/new?for=office${roomId ? `&room=${encodeURIComponent(roomId)}` : ''}`)}>
          Assign assets
        </CommonButton>
      </FilterBar>

      {room && (
        <div className={s.roomBar}>
          <span className={s.sectionTitle}><DoorOpen size={16} aria-hidden="true" /> {room.name}</span>
          <div className={s.rowActions}>
            {pendingFor(room.id) ? (
              <span className={`${s.pill} ${s.pill_dept}`} title={pendingFor(room.id)?.summary}><Clock size={12} aria-hidden="true" /> Awaiting approval</span>
            ) : (
              <>
                <CommonButton variant="link" size="sm" onClick={() => setRoomForm({ room })}>Rename</CommonButton>
                <CommonButton variant="link" size="sm" onClick={() => {
                  const n = data.items.filter((i) => i.room_id === room.id).length;
                  const msg = !n ? `${room.name} has no items and will be deleted.` : canApprove ? `${room.name} and its ${n} item${n === 1 ? '' : 's'} will be deleted.` : `${room.name} has ${n} item${n === 1 ? '' : 's'} — admin / HR manager must approve.`;
                  remove(`/api/hr/assets/rooms/${room.id}`, n && !canApprove ? 'Request room delete?' : 'Delete this room?', msg, 'Room deleted');
                }}>
                  Delete room
                </CommonButton>
              </>
            )}
          </div>
        </div>
      )}

      <RoomRequestsPanel requests={requests} canApprove={canApprove} onDone={() => Promise.all([load(), loadRequests()])} />

      <Table
        columns={columns}
        rows={pager.rows}
        rowKey={(r) => r.id}
        empty={
          <EmptyState
            icon={DoorOpen}
            title={room && !search ? `Nothing assigned to ${room.name} yet` : data.items.length ? 'No office assets match' : 'No office assets yet'}
            message={'Use "Assign assets" to put tables, chairs, ACs and other items in a room.'}
          />
        }
      />
      <TablePager {...pager.props} noun="items" />

      {roomForm && (
        <RoomModal
          room={roomForm.room}
          onClose={() => setRoomForm(null)}
          onSaved={async (saved) => {
            await load();
            setRoomId(saved.id);
            setRoomForm(null);
          }}
        />
      )}

      {editing && (
        <Modal
          title={`Edit item in ${editing.record.room_name}`}
          ariaLabel="Edit office asset"
          size="wide"
          onClose={() => setEditing(null)}
          dismissible={!saving}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setEditing(null)} disabled={saving}>Cancel</CommonButton>
              <CommonButton type="submit" form="room-asset-edit-form" variant="primary" loading={saving} loadingLabel="Saving…">Save changes</CommonButton>
            </>
          }
        >
          <form id="room-asset-edit-form" onSubmit={submitEdit}>
            <RoomLineFields line={editing.line} onChange={(patch) => setEditing({ ...editing, line: { ...editing.line, ...patch } })} />
          </form>
        </Modal>
      )}
    </>
  );
}

/** Office changes waiting for an admin / HR manager. Approvers act; others see their status. */
function RoomRequestsPanel({ requests, canApprove, onDone }: { requests: RoomChangeRequest[]; canApprove: boolean; onDone: () => Promise<unknown> }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [rejecting, setRejecting] = useState<RoomChangeRequest | null>(null);
  const [remark, setRemark] = useState('');
  const pending = requests.filter((q) => q.status === 'pending');
  if (!pending.length) return null;

  async function decide(q: RoomChangeRequest, decision: 'approved' | 'rejected', why = '') {
    setBusy(q.id);
    try {
      await api(`/api/hr/assets/room-requests/${q.id}`, { method: 'POST', body: JSON.stringify({ decision, remark: why }) });
      toast.success(decision === 'approved' ? 'Approved and applied' : 'Rejected');
      setRejecting(null);
      setRemark('');
      await onDone();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy('');
    }
  }

  return (
    <section className={rd.panel}>
      <h3 className={rd.panelTitle}>
        <Clock size={16} aria-hidden="true" /> {canApprove ? 'Waiting for your approval' : 'Awaiting approval'} ({pending.length})
      </h3>
      {pending.map((q) => (
        <div key={q.id} className={s.roomBar} style={{ marginBottom: 8 }}>
          <div>
            <span className={`${s.pill} ${s.pill_dept}`}>{ROOM_CHANGE_LABEL[q.kind]}</span> <span className={s.strong}>{q.summary}</span>
            <div className={s.muted}>{q.requested_by_name || 'Someone'} · {formatAssetDate(q.created_at)}</div>
          </div>
          {canApprove && (
            <div className={s.rowActions}>
              <CommonButton variant="secondary" size="sm" leadingIcon={<X />} disabled={!!busy} onClick={() => setRejecting(q)}>Reject</CommonButton>
              <CommonButton variant="primary" size="sm" leadingIcon={<Check />} loading={busy === q.id} onClick={() => decide(q, 'approved')}>Approve</CommonButton>
            </div>
          )}
        </div>
      ))}
      {rejecting && (
        <Modal
          title="Reject request"
          ariaLabel="Reject request"
          onClose={() => setRejecting(null)}
          dismissible={!busy}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setRejecting(null)} disabled={!!busy}>Cancel</CommonButton>
              <CommonButton variant="destructiveSolid" loading={!!busy} disabled={!remark.trim()} onClick={() => decide(rejecting, 'rejected', remark)}>Reject</CommonButton>
            </>
          }
        >
          <p className={s.muted} style={{ marginBottom: 8 }}>{rejecting.summary}</p>
          <label className={s.field}>
            <span>Reason *</span>
            <input value={remark} maxLength={500} onChange={(e) => setRemark(e.target.value)} placeholder="Why is this rejected?" autoFocus />
          </label>
        </Modal>
      )}
    </section>
  );
}
