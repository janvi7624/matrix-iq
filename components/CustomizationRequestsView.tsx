'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ChevronRight, ClipboardList, Plus, UserCheck } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { CommonChipGroup } from '@/components/ui/CommonChip';
import SearchInput from '@/components/ui/SearchInput';
import { SkeletonDetail, SkeletonList } from '@/components/ui/Skeleton';
import ClientRequestDetail from '@/components/customization/ClientRequestDetail';
import NewRequestForm from '@/components/customization/NewRequestForm';
import { StageBar, StatusPill } from '@/components/customization/parts';
import type { ClientCustomizationView } from '@/lib/platform/customizationRules';
import { CLIENT_FILTERS, CLIENT_GUIDE, clientFilterOf, formatDay, type ClientFilter } from '@/lib/platform/customizationGuide';
import s from './customizationRequests.module.css';

// The organization's side of customization requests: a list, one request at a
// time (?id=…&tab=…), and the new-request form (?new=1). The address holds the
// place, so Back, refresh and shared links work. Internal NANTA notes, costs
// and team never reach this page (lib/platform/customizationRules clientView).

async function getJson<T>(url: string): Promise<{ data: T | null; error: string }> {
  try {
    const response = await fetch(url, { cache: 'no-store' });
    const body = await response.json().catch(() => ({}));
    return response.ok ? { data: body as T, error: '' } : { data: null, error: String(body?.error || 'Something went wrong.') };
  } catch {
    return { data: null, error: 'Could not reach the server. Check your connection.' };
  }
}

const fetchList = () => getJson<{ requests: ClientCustomizationView[] }>('/api/admin/customizations');
const fetchOne = (id: string) => getJson<{ request: ClientCustomizationView }>(`/api/admin/customizations/${encodeURIComponent(id)}`);

const goTo = (query: string) => {
  window.history.pushState(null, '', query ? `?${query}` : window.location.pathname);
  window.scrollTo({ top: 0 });
};

export default function CustomizationRequestsView() {
  const params = useSearchParams();
  const id = params.get('id');
  const [list, setList] = useState<ClientCustomizationView[] | null>(null);
  const [listError, setListError] = useState('');
  // Keyed by id, so switching requests never shows the previous one's detail.
  const [loaded, setLoaded] = useState<{ id: string; view: ClientCustomizationView | null; error: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Kept here, so coming back from a request shows the list as it was left.
  const [filter, setFilter] = useState<ClientFilter>('all');
  const [query, setQuery] = useState('');

  const applyList = useCallback(({ data, error }: Awaited<ReturnType<typeof fetchList>>) => {
    setListError(data ? '' : error);
    if (data) setList(data.requests ?? []);
  }, []);

  useEffect(() => {
    let live = true;
    void fetchList().then((result) => { if (live) applyList(result); });
    return () => { live = false; };
  }, [applyList, attempt]);

  useEffect(() => {
    if (!id) return;
    let live = true;
    void fetchOne(id).then(({ data, error }) => { if (live) setLoaded({ id, view: data?.request ?? null, error }); });
    return () => { live = false; };
  }, [id, attempt]);

  const retry = () => {
    setListError('');
    setLoaded(null);
    setAttempt((n) => n + 1);
  };

  if (params.get('new')) {
    return (
      <NewRequestForm
        onBack={() => goTo('')}
        onCreated={async (created) => {
          applyList(await fetchList());
          // Replaces the form in the history, so Back goes to the list and not to a form already sent.
          window.history.replaceState(null, '', `?id=${created}`);
        }}
      />
    );
  }

  if (id) {
    const current = loaded?.id === id ? loaded : null;
    if (!current) return <SkeletonDetail />;
    if (!current.view) {
      return (
        <div className={s.box}>
          <ErrorState title="This request could not be opened" message={current.error === 'Not found' ? 'It may have been removed, or it belongs to another organization.' : current.error} onRetry={retry} />
          <div className={s.center}><CommonButton variant="link" onClick={() => goTo('')}>Back to all requests</CommonButton></div>
        </div>
      );
    }
    return (
      <ClientRequestDetail
        key={id}
        r={current.view}
        initialTab={params.get('tab')}
        onBack={() => goTo('')}
        onChanged={async () => {
          const [one, all] = await Promise.all([fetchOne(id), fetchList()]);
          // What is on screen stays if the reload fails: the change itself was saved.
          if (one.data) setLoaded({ id, view: one.data.request, error: '' });
          if (all.data) applyList(all);
        }}
      />
    );
  }

  if (listError) return <div className={s.box}><ErrorState title="Could not load your requests" message={listError} onRetry={retry} /></div>;
  if (!list) return <SkeletonList rows={4} />;
  return <RequestList list={list} filter={filter} onFilter={setFilter} query={query} onQuery={setQuery} />;
}

function RequestList({ list, filter, onFilter, query, onQuery }: { list: ClientCustomizationView[]; filter: ClientFilter; onFilter: (f: ClientFilter) => void; query: string; onQuery: (q: string) => void }) {
  const counts = useMemo(() => {
    const out: Record<ClientFilter, number> = { all: list.length, action: 0, progress: 0, closed: 0 };
    for (const r of list) out[clientFilterOf(r.status)] += 1;
    return out;
  }, [list]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return list
      .filter((r) => (filter === 'all' || clientFilterOf(r.status) === filter) && (!q || `${r.title} ${r.number} ${r.category}`.toLowerCase().includes(q)))
      .sort((a, b) => Number(clientFilterOf(b.status) === 'action') - Number(clientFilterOf(a.status) === 'action'));
  }, [list, filter, query]);
  const newButton = <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => goTo('new=1')}>New request</CommonButton>;

  if (!list.length) {
    return (
      <div className={s.box}>
        <EmptyState icon={ClipboardList} title="Need something built for your organization?" message="Ask NANTA TECH for a new module, report, approval step or anything else." action={newButton} />
        <ol className={s.how}>
          <li><strong>Tell us what you need</strong><span>A short description is enough to start.</span></li>
          <li><strong>Get a proposal</strong><span>You see the cost and delivery date first.</span></li>
          <li><strong>Approve, and we build it</strong><span>You check it before it is final.</span></li>
        </ol>
      </div>
    );
  }

  const waiting = list.filter((r) => clientFilterOf(r.status) === 'action');
  return (
    <div className={s.stack}>
      {waiting.length > 0 && (
        <div className={s.waiting}>
          <UserCheck size={20} aria-hidden="true" />
          <span>{waiting.length === 1 ? <><strong>{waiting[0].title}</strong> is waiting for your answer.</> : <><strong>{waiting.length} requests</strong> are waiting for your answer.</>}</span>
          <CommonButton variant="outlined" size="sm" onClick={() => (waiting.length === 1 ? goTo(`id=${waiting[0].id}`) : onFilter('action'))}>{waiting.length === 1 ? 'Open it' : 'Show them'}</CommonButton>
        </div>
      )}
      <div className={s.toolbar}>
        <CommonChipGroup ariaLabel="Show requests" value={filter} onChange={(v) => v && onFilter(v)} showCheck={false} options={CLIENT_FILTERS.map((f) => ({ value: f.key, label: f.label, count: counts[f.key] }))} />
        <div className={s.toolbarEnd}>
          <SearchInput value={query} onChange={onQuery} placeholder="Search requests" />
          {newButton}
        </div>
      </div>
      {shown.length ? (
        <ul className={s.list}>
          {shown.map((r) => (
            <li key={r.id}>
              <button type="button" className={s.item} onClick={() => goTo(`id=${r.id}`)}>
                <span className={s.itemMain}>
                  <span className={s.itemTitle}>{r.title}</span>
                  <span className={s.itemMeta}>{[r.number, r.category, `updated ${formatDay(r.updatedAt)}`].filter(Boolean).join(' · ')}</span>
                  <StageBar status={r.status} side="client" />
                </span>
                <StatusPill tone={CLIENT_GUIDE[r.status].tone}>{CLIENT_GUIDE[r.status].label}</StatusPill>
                <ChevronRight size={18} className={s.itemArrow} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className={s.box}>
          <EmptyState icon={ClipboardList} title="No requests here" message={query ? 'Nothing matches your search.' : 'There are no requests in this group.'} action={<CommonButton variant="outlined" onClick={() => { onQuery(''); onFilter('all'); }}>Show all requests</CommonButton>} />
        </div>
      )}
    </div>
  );
}
