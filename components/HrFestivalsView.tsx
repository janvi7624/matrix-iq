'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { CalendarHeart, Pencil, Plus, Trash2 } from 'lucide-react';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import { SkeletonTable } from './ui/Skeleton';
import calcStyles from './calculator.module.css';
import RowActions from './ui/RowActions';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import StatTile from './ui/StatTile';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import SegmentedToggle from './ui/SegmentedToggle';
import Modal from './ui/Modal';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import FestivalCampaignsView from './FestivalCampaignsView';
import f from './festivals.module.css';

interface FestivalRecord {
  id: string;
  key: string;
  name: string;
  date: string;
  greeting: string;
  provisional: boolean;
}

type Tab = 'calendar' | 'emails';
type When = 'upcoming' | 'past' | 'all';

const EMPTY_FORM = { key: '', name: '', date: '', greeting: '', provisional: false };

function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function formatDate(value: string): string {
  if (!value) return '—';
  const d = new Date(value + 'T00:00:00');
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', weekday: 'short' });
}

function daysAway(date: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((new Date(date + 'T00:00:00').getTime() - today.getTime()) / 86_400_000);
}

// HR's own management screen for the company-wide Indian festival greeting
// calendar (see lib/festivalStore.ts) — add next year's confirmed dates,
// fix a wrong one, or remove a festival the company doesn't want to
// greet for, without needing a code change or a deploy. The second tab is
// the client festival email review (components/FestivalCampaignsView.tsx).
export default function HrFestivalsView() {
  const [tab, setTab] = usePersistentFilter<Tab>('hr.festivals.tab', 'calendar');
  const [festivals, setFestivals] = useState<FestivalRecord[]>([]);
  const [status, setStatus] = useState('Loading…');
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = usePersistentFilter('hr.festivals.search', '');
  const [when, setWhen] = usePersistentFilter<When>('hr.festivals.when', 'upcoming');
  const [yearFilter, setYearFilter] = usePersistentFilter<string[]>('hr.festivals.year', []);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/hr/festivals');
      if (!response.ok) {
        setStatus(response.status === 403 ? 'You do not have access to manage festival greetings.' : 'Could not load the festival list.');
        setFestivals([]);
        return;
      }
      const data: FestivalRecord[] = await response.json();
      setFestivals(data);
      setStatus('');
    } catch {
      setStatus('Could not reach the server.');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function startAdd() {
    setEditId(null);
    setForm(EMPTY_FORM);
    setError('');
    setShowForm(true);
  }

  function startEdit(fest: FestivalRecord) {
    setEditId(fest.id);
    setForm({ key: fest.key, name: fest.name, date: fest.date, greeting: fest.greeting, provisional: fest.provisional });
    setError('');
    setShowForm(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const url = editId ? `/api/hr/festivals/${editId}` : '/api/hr/festivals';
      const method = editId ? 'PATCH' : 'POST';
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({ error: 'Could not save the festival.' }));
        setError(body.error || 'Could not save the festival.');
        return;
      }
      setShowForm(false);
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string, name: string) {
    if (!confirm(`Remove "${name}" from the festival calendar? This cannot be undone.`)) return;
    const response = await fetch(`/api/hr/festivals/${id}`, { method: 'DELETE' });
    if (response.ok) await load();
  }

  const today = new Date().toISOString().slice(0, 10);

  const yearOptions = useMemo(
    () => [...new Set(festivals.map((x) => (x.date || '').slice(0, 4)).filter(Boolean))].sort().map((y) => ({ value: y, label: y })),
    [festivals]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = festivals.filter((x) => {
      if (when === 'upcoming' && x.date < today) return false;
      if (when === 'past' && x.date >= today) return false;
      if (yearFilter.length && !yearFilter.includes(x.date.slice(0, 4))) return false;
      return !q || `${x.name} ${x.key} ${x.greeting}`.toLowerCase().includes(q);
    });
    // Upcoming reads soonest first; past reads most recent first.
    return list.sort((a, b) => (when === 'past' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)));
  }, [festivals, search, when, yearFilter, today]);

  const pager = usePagination(filtered, 25);

  const stats = useMemo(() => {
    const upcoming = festivals.filter((x) => x.date >= today);
    const next = [...upcoming].sort((a, b) => a.date.localeCompare(b.date))[0];
    return {
      total: festivals.length,
      upcoming: upcoming.length,
      provisional: upcoming.filter((x) => x.provisional).length,
      next
    };
  }, [festivals, today]);

  const columns: TableColumn<FestivalRecord>[] = [
    {
      key: 'festival',
      header: 'Festival',
      render: (x) => (
        <div className={f.nameCell}>
          <span className={f.name}>{x.name}</span>
          <span className={f.mono}>{x.key}</span>
        </div>
      )
    },
    {
      key: 'date',
      header: 'Date',
      render: (x) => {
        const away = daysAway(x.date);
        return (
          <div className={f.nameCell}>
            <span className={f.name}>{formatDate(x.date)}</span>
            <span className={f.sub}>{away === 0 ? 'Today' : away > 0 ? `in ${away} day${away === 1 ? '' : 's'}` : `${-away} day${away === -1 ? '' : 's'} ago`}</span>
          </div>
        );
      }
    },
    { key: 'greeting', header: 'Greeting', render: (x) => <span className={f.greeting} title={x.greeting}>{x.greeting}</span> },
    {
      key: 'status',
      header: 'Status',
      render: (x) => (
        <div className={f.pillRow}>
          {x.date === today && <span className={`${f.pill} ${f.pillOk}`}>Today</span>}
          {x.provisional && <span className={`${f.pill} ${f.pillWarn}`}>Provisional — confirm date</span>}
          {x.date !== today && !x.provisional && <span className={`${f.pill} ${x.date < today ? f.pillMuted : f.pillInfo}`}>{x.date < today ? 'Past' : 'Confirmed'}</span>}
        </div>
      )
    },
    {
      key: 'actions',
      header: '',
      render: (x) => (
        <RowActions
          label={`Actions for ${x.name}`}
          actions={[
            { key: 'edit', label: 'Edit', icon: <Pencil />, onClick: () => startEdit(x) },
            { key: 'delete', label: 'Delete', icon: <Trash2 />, destructive: true, onClick: () => handleDelete(x.id, x.name) }
          ]}
        />
      )
    }
  ];

  return (
    <AppShell fillPage title="Festival Greetings" subtitle="HR › Indian festival calendar and client festival emails">
      <div className={f.tabRow}>
        <SegmentedToggle<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'calendar', label: 'Festival calendar' },
            { value: 'emails', label: 'Client festival emails' }
          ]}
        />
      </div>

      {tab === 'emails' ? (
        <FestivalCampaignsView embedded />
      ) : (
        <>
          <div className={f.statRow}>
            <StatTile value={stats.total} label="Festivals in calendar" tone="brand" />
            <StatTile value={stats.upcoming} label="Upcoming" tone="info" />
            <StatTile value={stats.next ? `${stats.next.name}` : '—'} label={stats.next ? `Next · ${formatDate(stats.next.date)}` : 'Next festival'} />
            <StatTile value={stats.provisional} label="Provisional dates to confirm" tone={stats.provisional ? 'warning' : 'default'} />
          </div>

          <FilterBar>
            <SearchInput value={search} onChange={(v) => setSearch(v)} placeholder="Search festival or greeting…" />
            <Dropdown
              value={when}
              onChange={(v) => setWhen((v as When) || 'upcoming')}
              clearable={false}
              ariaLabel="Which festivals"
              options={[
                { value: 'upcoming', label: 'Upcoming' },
                { value: 'past', label: 'Past' },
                { value: 'all', label: 'All dates' }
              ]}
            />
            <Dropdown multiselect value={yearFilter} onChange={setYearFilter} options={yearOptions} placeholder="All years" label="Year" />
            <span className={f.grow} />
            <CommonButton variant="primary" leadingIcon={<Plus />} onClick={startAdd}>
              Add Festival
            </CommonButton>
          </FilterBar>

          {status === 'Loading…' ? (
            <SkeletonTable columns={5} rows={6} />
          ) : status ? (
            <ErrorState message={status} onRetry={load} />
          ) : (
            <>
              <Table
                columns={columns}
                rows={pager.rows}
                rowKey={(x) => x.id}
                rowClassName={(x) => (x.date === today ? f.rowToday : x.date < today ? f.rowPast : undefined)}
                empty={
                  <EmptyState
                    icon={CalendarHeart}
                    title={festivals.length === 0 ? 'No festivals configured yet' : 'No festivals match'}
                    message={festivals.length === 0 ? 'Add a festival to greet the company on its date.' : 'Try a different period, year or search.'}
                  />
                }
              />
              <TablePager {...pager.props} noun="festivals" />
            </>
          )}
        </>
      )}

      {showForm && (
        <Modal
          title={editId ? 'Edit festival' : 'Add festival'}
          ariaLabel={editId ? 'Edit festival' : 'Add festival'}
          size="wide"
          onClose={() => setShowForm(false)}
          dismissible={!saving}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setShowForm(false)} disabled={saving}>
                Cancel
              </CommonButton>
              <CommonButton type="submit" form="festival-form" variant="primary" loading={saving} loadingLabel="Saving…">
                {editId ? 'Save Changes' : 'Add Festival'}
              </CommonButton>
            </>
          }
        >
          <form id="festival-form" onSubmit={handleSubmit} className={f.formStack}>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="festival-name">Name *</label>
                <input
                  id="festival-name"
                  type="text"
                  className={calcStyles.formControl}
                  required
                  value={form.name}
                  onChange={(e) => {
                    const name = e.target.value;
                    setForm((prev) => ({ ...prev, name, key: editId ? prev.key : slugify(name) }));
                  }}
                  placeholder="e.g. Diwali"
                />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="festival-date">Date *</label>
                <input
                  id="festival-date"
                  type="date"
                  className={calcStyles.formControl}
                  required
                  value={form.date}
                  onChange={(e) => setForm((prev) => ({ ...prev, date: e.target.value }))}
                />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="festival-key">Key *</label>
                <input
                  id="festival-key"
                  type="text"
                  className={calcStyles.formControl}
                  required
                  pattern="[a-z0-9-]+"
                  title="Lowercase letters, numbers, and hyphens only"
                  value={form.key}
                  onChange={(e) => setForm((prev) => ({ ...prev, key: e.target.value }))}
                  placeholder="e.g. diwali-2028"
                />
              </div>
            </div>
            <div className={calcStyles.field}>
              <label className={calcStyles.label} htmlFor="festival-greeting">Greeting message *</label>
              <textarea
                id="festival-greeting"
                className={calcStyles.formControl}
                required
                rows={3}
                value={form.greeting}
                onChange={(e) => setForm((prev) => ({ ...prev, greeting: e.target.value }))}
                placeholder="e.g. Happy Diwali! May this festival of lights bring prosperity, joy, and brightness to you and your family."
              />
            </div>
            <label className={f.checkLabel}>
              <input type="checkbox" checked={form.provisional} onChange={(e) => setForm((prev) => ({ ...prev, provisional: e.target.checked }))} />
              Provisional (lunar-calendar date not yet officially confirmed — e.g. Eid, which is confirmed only by moon sighting a day or two ahead)
            </label>
            {error && <p className={f.formError}>{error}</p>}
          </form>
        </Modal>
      )}
    </AppShell>
  );
}
