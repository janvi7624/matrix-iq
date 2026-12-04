'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { useRouter } from 'next/navigation';
import Link from '@/components/ui/AppLink';
import { ProjectRecord, TravelScheduleRecord, UserRole } from '@/lib/types';
import { TRAVEL_STATUS_LABEL, TRAVEL_STATUS_TONE, travelPendingLabel } from '@/lib/travelLabels';
import AppShell from './AppShell';
import StatusBadge from './ui/StatusBadge';
import { useToast } from './ui/ToastProvider';
import TravelScheduleForm, { EMPTY_TRAVEL_EXTRA_FIELDS, travelExtraFieldsToPayload } from './TravelScheduleForm';
import ProjectSelect from './ui/ProjectSelect';
import { Download, Plane, Plus } from 'lucide-react';
import CommonButton from './ui/CommonButton';
import CommonChip from './ui/CommonChip';
import calcStyles from './calculator.module.css';
import styles from './travelScheduleView.module.css';
import { SkeletonTable } from './ui/Skeleton';
import { fetchCached, OPTIONS_TTL_MS } from '@/lib/fetchCached';
import { RefreshButton } from './ui/ListControls';
import Select from './ui/Select';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import StatTile from './ui/StatTile';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';

interface UserOption {
  id: string;
  username: string;
  name: string;
}

const EMPTY_FORM = {
  origin: '', destination: '', startDate: '', endDate: '',
  requiredArrivalTime: '', expectedDepartureTime: '',
  linkedClient: '', projectIds: [] as string[],
  companionIds: [] as string[],
  ...EMPTY_TRAVEL_EXTRA_FIELDS
};

function projectLabel(p: ProjectRecord): string {
  return `${p.client_name || ''}${p.company ? ` — ${p.company}` : ''}`;
}

function formatDate(iso: string): string {
  if (!iso) return '-';
  try { return new Date(iso).toLocaleDateString('en-IN'); } catch { return iso; }
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function daysBetween(start: string, end: string): number {
  if (!start || !end) return 0;
  const ms = new Date(end.slice(0, 10) + 'T00:00:00').getTime() - new Date(start.slice(0, 10) + 'T00:00:00').getTime();
  return Math.max(0, Math.round(ms / 86400000));
}

interface TravelScheduleViewProps {
  currentUser: { username: string; role: UserRole };
}

export default function TravelScheduleView({ currentUser }: TravelScheduleViewProps) {
  const toast = useToast();
  const router = useRouter();
  const [records, setRecords] = useState<TravelScheduleRecord[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState('Loading...');
  const [form, setForm] = useState(EMPTY_FORM);
  const [creating, setCreating] = useState(false);
  const [showForm, setShowForm] = useState(false);

  async function load() {
    setStatus('Loading...');
    try {
      const response = await fetch('/api/travel-schedule');
      if (!response.ok) throw new Error(String(response.status));
      const data: TravelScheduleRecord[] = await response.json();
      setRecords(data);
      setStatus(data.length ? `${data.length} request${data.length === 1 ? '' : 's'} found.` : '');
      setLoaded(true);
    } catch {
      setStatus('Could not reach the travel schedule API. Try refreshing.');
    }
  }

  useEffect(() => {
    load();
    fetchCached('/api/users/lite').then(setUsers).catch(() => setUsers([]));
    fetchCached('/api/projects', OPTIONS_TTL_MS).then(setProjects).catch(() => setProjects([]));
  }, []);

  const [search, setSearch] = usePersistentFilter('travel.list.search', '');
  const [statusFilter, setStatusFilter] = usePersistentFilter<string[]>('travel.list.status', []);
  const [monthFilter, setMonthFilter] = usePersistentFilter<string[]>('travel.list.month', []);

  const monthOptions = useMemo(() => {
    const keys = [...new Set(records.map((r) => (r.start_date || '').slice(0, 7)).filter(Boolean))].sort().reverse();
    return keys.map((k) => ({ value: k, label: `${MONTH_NAMES[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` }));
  }, [records]);

  const statusOptions = useMemo(
    () => [...new Set(records.map((r) => r.status))].map((s) => ({ value: s, label: travelPendingLabel(s) })),
    [records]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    // Latest travel date first.
    const sorted = [...records].sort((a, b) => (b.start_date || '').localeCompare(a.start_date || ''));
    return sorted.filter((r) => {
      if (statusFilter.length && !statusFilter.includes(r.status)) return false;
      if (monthFilter.length && !monthFilter.includes((r.start_date || '').slice(0, 7))) return false;
      if (!q) return true;
      return [r.request_code, r.origin, r.destination, r.purpose, r.created_by, ...(r.companion_names || [])]
        .some((v) => (v || '').toLowerCase().includes(q));
    });
  }, [records, search, statusFilter, monthFilter]);

  const pager = usePagination(filtered, 25);

  const stats = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    return {
      inProgress: records.filter((r) => !['completed', 'draft', 'changes_requested'].includes(r.status)).length,
      changes: records.filter((r) => r.status === 'changes_requested').length,
      upcoming: records.filter((r) => (r.start_date || '') >= today && r.status !== 'completed').length,
      completed: records.filter((r) => r.status === 'completed').length
    };
  }, [records]);

  const columns: TableColumn<TravelScheduleRecord>[] = [
    {
      key: 'trip',
      header: 'Trip',
      render: (r) => (
        <div className={styles.tripCell}>
          <span className={styles.tripRoute}>
            {r.origin || '—'} <span className={styles.tripArrow}>→</span> {r.destination}
          </span>
          <span className={styles.tripSub}>
            <Link href={`/travel-schedule/${r.id}`} className={styles.brandLink} onClick={(e) => e.stopPropagation()}>
              {r.request_code || '—'}
            </Link>
            {r.purpose ? ` · ${r.purpose}` : ''}
          </span>
        </div>
      )
    },
    {
      key: 'dates',
      header: 'Dates',
      render: (r) => (
        <div className={styles.tripCell}>
          <span className={styles.dateMain}>
            {formatDate(r.start_date)}
            {r.end_date && r.end_date !== r.start_date ? ` – ${formatDate(r.end_date)}` : ''}
          </span>
          {r.end_date && r.end_date !== r.start_date && (
            <span className={styles.tripSub}>{daysBetween(r.start_date, r.end_date) + 1} days</span>
          )}
        </div>
      )
    },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge tone={TRAVEL_STATUS_TONE[r.status] || 'pending'} label={travelPendingLabel(r.status)} /> },
    {
      key: 'people',
      header: 'Travellers',
      render: (r) => (
        <div className={styles.tripCell}>
          <span className={styles.dateMain}>{r.created_by}</span>
          {r.companion_names && r.companion_names.length > 0 && (
            <span className={styles.tripSub} title={r.companion_names.join(', ')}>
              + {r.companion_names.length === 1 ? r.companion_names[0] : `${r.companion_names.length} companions`}
            </span>
          )}
        </div>
      )
    },
    {
      key: 'tickets',
      header: 'Tickets',
      render: (r) =>
        r.ticket_documents && r.ticket_documents.length > 0 ? (
          <div className={styles.ticketRow}>
            {r.ticket_documents.map((url, i) => {
              const ext = url.split('.').pop() || '';
              const project = (r.project_name || '').replace(/[^a-zA-Z0-9]/g, '');
              const person = (r.created_by || '').replace(/[^a-zA-Z0-9.]/g, '');
              const from = (r.origin || '').replace(/[^a-zA-Z0-9]/g, '');
              const to = (r.destination || '').replace(/[^a-zA-Z0-9]/g, '');
              const fileName = `${project || 'NoProject'}_${person}_${from}_${to}_Ticket${r.ticket_documents.length > 1 ? i + 1 : ''}.${ext}`;
              return (
                <a key={url} href={url} target="_blank" rel="noreferrer" download={fileName} className={styles.ticketLink} onClick={(e) => e.stopPropagation()}>
                  <Download aria-hidden="true" />
                  {r.ticket_documents.length === 1 ? 'Ticket' : `Ticket ${i + 1}`}
                </a>
              );
            })}
          </div>
        ) : (
          <span className={styles.mutedDash}>Not booked</span>
        )
    },
    {
      key: 'view',
      header: '',
      render: (r) => (
        <CommonButton href={`/travel-schedule/${r.id}`} variant="link" size="sm" onClick={(e) => e.stopPropagation()}>
          View
        </CommonButton>
      )
    }
  ];

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!form.destination.trim() || !form.startDate) {
      toast.error('Destination and start date are required.');
      return;
    }
    if (form.endDate && form.endDate < form.startDate) {
      toast.error('Departure date cannot be before the arrival date.');
      return;
    }
    setCreating(true);
    try {
      const response = await fetch('/api/travel-schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, ...travelExtraFieldsToPayload(form) })
      });
      if (!response.ok) throw new Error(String(response.status));
      setForm(EMPTY_FORM);
      setShowForm(false);
      await load();
      toast.success('Travel request created.');
    } catch {
      toast.error('Could not save this travel request. Please try again.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <AppShell fillPage={!showForm} title="Travel Schedule" subtitle="Manage employee travel requests and approvals.">
      <div className={styles.statRow}>
        <StatTile value={records.length} label="Travel requests" tone="brand" />
        <StatTile value={stats.inProgress} label="In approval / booking" tone={stats.inProgress ? 'info' : 'default'} />
        <StatTile value={stats.upcoming} label="Upcoming trips" tone={stats.upcoming ? 'warning' : 'default'} />
        <StatTile value={stats.changes} label="Changes requested" tone={stats.changes ? 'danger' : 'default'} />
      </div>

      <FilterBar>
        <SearchInput value={search} onChange={(v) => setSearch(v)} placeholder="Search code, place, purpose, traveller…" />
        <Dropdown multiselect value={statusFilter} onChange={setStatusFilter} options={statusOptions} placeholder="All statuses" label="Status" />
        <Dropdown multiselect value={monthFilter} onChange={setMonthFilter} options={monthOptions} placeholder="All months" label="Month" />
        <RefreshButton onRefresh={load} pushRight />
        <CommonButton variant={showForm ? 'secondary' : 'primary'} size="md" leadingIcon={showForm ? undefined : <Plus />} onClick={() => setShowForm((v) => !v)}>
          {showForm ? 'Cancel' : 'New Travel Request'}
        </CommonButton>
      </FilterBar>

      {showForm && (
        <>
          <form className={`${calcStyles.sectionPanel} ${styles.form}`} onSubmit={handleCreate}>
            <h2 className={styles.formTitle}>New Travel Request</h2>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Origin *</label>
                <input className={calcStyles.formControl} value={form.origin} onChange={(e) => setForm((f) => ({ ...f, origin: e.target.value }))} required />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Destination *</label>
                <input className={calcStyles.formControl} value={form.destination} onChange={(e) => setForm((f) => ({ ...f, destination: e.target.value }))} required />
              </div>
            </div>
            <h3 className={styles.subHeading}>When do you need to reach the destination?</h3>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Arrival Date *</label>
                <input type="date" className={calcStyles.formControl} value={form.startDate} onChange={(e) => { const startDate = e.target.value; setForm((f) => ({ ...f, startDate, endDate: f.endDate && startDate && f.endDate < startDate ? '' : f.endDate })); }} required />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Arrival Time</label>
                <input type="time" className={calcStyles.formControl} value={form.requiredArrivalTime} onChange={(e) => setForm((f) => ({ ...f, requiredArrivalTime: e.target.value }))} />
              </div>
            </div>
            <h3 className={styles.subHeading}>When do you want to leave the destination?</h3>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Departure Date</label>
                <input type="date" className={calcStyles.formControl} min={form.startDate || undefined} value={form.endDate} onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))} />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Departure Time</label>
                <input type="time" className={calcStyles.formControl} value={form.expectedDepartureTime} onChange={(e) => setForm((f) => ({ ...f, expectedDepartureTime: e.target.value }))} />
              </div>
            </div>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Project(s)</label>
                {form.projectIds.length > 0 && (
                  <div className={styles.companionPillRow}>
                    {form.projectIds.map((id) => {
                      const project = projects.find((p) => p.id === id);
                      return (
                        <CommonChip
                          key={id}
                          size="sm"
                          label={project ? projectLabel(project) : id}
                          removeLabel={`Remove ${project ? projectLabel(project) : id}`}
                          onRemove={() => setForm((f) => ({ ...f, projectIds: f.projectIds.filter((c) => c !== id) }))}
                        />
                      );
                    })}
                  </div>
                )}
                <ProjectSelect
                  value=""
                  placeholder="— Add a project to visit —"
                  onChange={(projectId, project) => {
                    if (!projectId || form.projectIds.includes(projectId)) return;
                    if (project) setProjects((prev) => (prev.some((p) => p.id === project.id) ? prev : [project, ...prev]));
                    setForm((f) => ({
                      ...f,
                      projectIds: [...f.projectIds, projectId],
                      linkedClient: f.projectIds.length === 0 ? (project?.company || project?.client_name || f.linkedClient) : f.linkedClient
                    }));
                  }}
                />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Linked Client</label>
                <input className={calcStyles.formControl} value={form.linkedClient} onChange={(e) => setForm((f) => ({ ...f, linkedClient: e.target.value }))} />
              </div>
            </div>
            <TravelScheduleForm
              value={form}
              onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
              requesterOrigin={form.origin}
              requesterDestination={form.destination}
              requesterTravelDate={form.startDate}
            />
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Travel Companions</label>
              <Select
                value=""
                onChange={(e) => {
                  const id = e.target.value;
                  if (id && !form.companionIds.includes(id)) {
                    setForm((f) => ({ ...f, companionIds: [...f.companionIds, id] }));
                  }
                }}
              >
                <option value="">— Add companion —</option>
                {users.filter((u) => u.username !== currentUser.username && !form.companionIds.includes(u.id)).map((u) => (
                  <option key={u.id} value={u.id}>{u.name || u.username}</option>
                ))}
              </Select>
              {form.companionIds.length > 0 && (
                <div className={styles.companionPillRow}>
                  {form.companionIds.map((id) => {
                    const user = users.find((u) => u.id === id);
                    return (
                      <CommonChip
                        key={id}
                        size="sm"
                        label={user?.name || user?.username || id}
                        removeLabel={`Remove ${user?.name || user?.username || id}`}
                        onRemove={() => setForm((f) => ({ ...f, companionIds: f.companionIds.filter((c) => c !== id) }))}
                      />
                    );
                  })}
                </div>
              )}
            </div>
            <div className={styles.formFooter}>
              <CommonButton type="button" variant="secondary" size="md" disabled={creating} onClick={() => setShowForm(false)}>Cancel</CommonButton>
              <CommonButton type="submit" variant="primary" size="md" disabled={creating}>
                {creating ? 'Saving…' : 'Create Travel Request'}
              </CommonButton>
            </div>
          </form>
        </>
      )}

      {!loaded && status === 'Loading...' ? (
        <SkeletonTable columns={8} rows={6} />
      ) : !loaded ? (
        <ErrorState message={status} onRetry={load} />
      ) : (
        <>
          <Table
            columns={columns}
            rows={pager.rows}
            rowKey={(r) => r.id}
            onRowClick={(r) => router.push(`/travel-schedule/${r.id}`)}
            empty={
              <EmptyState
                icon={Plane}
                title={records.length === 0 ? 'No travel requests yet' : 'No requests match'}
                message={records.length === 0 ? 'Create a travel request to get it approved and booked.' : 'Try a different search, status or month.'}
              />
            }
          />
          <TablePager {...pager.props} noun="requests" />
        </>
      )}
    </AppShell>
  );
}
