'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/ui/AppLink';
import { Building2, Contact as ContactIcon, Download, Handshake, Plus, UserSearch } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import Dropdown from '@/components/ui/Dropdown';
import SearchInput from '@/components/ui/SearchInput';
import SegmentedToggle from '@/components/ui/SegmentedToggle';
import EmptyState from '@/components/ui/EmptyState';
import { useToast } from '@/components/ui/ToastProvider';
import {
  RATING_LABEL,
  expectedRevenue,
  formatDay,
  fullName,
  leadScore,
  money,
  stageOf,
  todayIso,
  type Account,
  type Contact,
  type CrmData,
  type Deal,
  type Lead,
  type LeadRating
} from './data';
import { AccountForm, ContactForm, ConvertLeadModal, DealForm, LeadForm } from './forms';
import { CrmShell, DataTable, Owner, PageHead, Pill, ScoreBadge, leadStatusTone, type Column, type Tone } from './ui';
import { downloadCsv, useCrmDelete } from './shared';
import type { CrmViewer } from './nav';
import s from './crm.module.css';

const has = (q: string, ...vals: (string | null | undefined)[]) => {
  const t = q.trim().toLowerCase();
  return !t || vals.some((v) => v?.toLowerCase().includes(t));
};
const opts = (list: string[]) => list.map((x) => ({ value: x, label: x }));
const userOpts = (d: CrmData) => d.settings.users.map((u) => ({ value: u.id, label: u.name }));
export const stageTone = (d: CrmData, stage: string): Tone => {
  const k = stageOf(d.settings, stage).kind;
  return k === 'won' ? 'success' : k === 'lost' ? 'danger' : 'info';
};

function NoMatch({ filtered, noun, icon, onCreate, onClear }: { filtered: boolean; noun: string; icon: typeof Plus; onCreate: () => void; onClear: () => void }) {
  return filtered ? (
    <EmptyState icon={icon} title={`No ${noun}s match`} message="Try another search, or clear the filters." action={<CommonButton variant="secondary" onClick={onClear}>Clear filters</CommonButton>} />
  ) : (
    <EmptyState icon={icon} title={`No ${noun}s yet`} message={`Create your first ${noun} to get started.`} action={<CommonButton variant="primary" leadingIcon={<Plus size={14} />} onClick={onCreate}>Create {noun}</CommonButton>} />
  );
}

// ---------------------------------------------------------------- leads

export function LeadsView({ viewer }: { viewer: CrmViewer }) {
  return <CrmShell viewer={viewer} title="Leads">{(data) => <LeadsBody data={data} />}</CrmShell>;
}

function LeadsBody({ data }: { data: CrmData }) {
  const router = useRouter();
  const toast = useToast();
  const remove = useCrmDelete();
  const [view, setView] = useState<'open' | 'converted' | 'all'>('open');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [source, setSource] = useState('');
  const [owner, setOwner] = useState('');
  const [rating, setRating] = useState<LeadRating | ''>('');
  const [editing, setEditing] = useState<Lead | 'new' | null>(null);
  const [converting, setConverting] = useState<Lead | null>(null);
  const st = data.settings;

  const rows = useMemo(
    () =>
      data.leads.filter(
        (l) =>
          (view === 'all' || (view === 'open' ? !l.converted : Boolean(l.converted))) &&
          (!status || l.status === status) &&
          (!source || l.source === source) &&
          (!owner || l.ownerId === owner) &&
          (!rating || l.rating === rating) &&
          has(q, fullName(l), l.company, l.email, l.phone, l.city)
      ),
    [data.leads, view, status, source, owner, rating, q]
  );
  const filtered = Boolean(q || status || source || owner || rating);
  const clear = () => { setQ(''); setStatus(''); setSource(''); setOwner(''); setRating(''); };

  const columns: Column<Lead>[] = [
    { key: 'name', header: 'Lead name', sort: (l) => fullName(l).toLowerCase(), render: (l) => <><div className={s.rowTitle}>{fullName(l)}</div><div className={s.rowSub}>{l.title || '—'}</div></> },
    { key: 'company', header: 'Company', sort: (l) => l.company.toLowerCase(), render: (l) => l.company },
    { key: 'contact', header: 'Email / phone', render: (l) => <><div className={s.small}>{l.email || '—'}</div><div className={s.rowSub}>{l.phone}</div></> },
    { key: 'source', header: 'Source', sort: (l) => l.source, render: (l) => l.source || '—' },
    { key: 'status', header: 'Status', sort: (l) => l.status, render: (l) => <Pill tone={leadStatusTone(l.status)}>{l.status}</Pill> },
    { key: 'rating', header: 'Rating', sort: (l) => ({ hot: 3, warm: 2, cold: 1 })[l.rating], render: (l) => <Pill tone={l.rating === 'hot' ? 'danger' : l.rating === 'warm' ? 'warning' : 'neutral'}>{RATING_LABEL[l.rating]}</Pill> },
    { key: 'score', header: 'Score', sort: (l) => leadScore(l), render: (l) => <ScoreBadge score={leadScore(l)} /> },
    { key: 'owner', header: 'Owner', render: (l) => <Owner users={st.users} id={l.ownerId} /> },
    { key: 'created', header: 'Created', sort: (l) => l.createdAt, render: (l) => <span className={`${s.small} ${s.num}`}>{formatDay(l.createdAt)}</span> }
  ];

  return (
    <>
      <PageHead title="Leads" sub={`${data.leads.filter((l) => !l.converted).length} open · ${data.leads.filter((l) => l.converted).length} converted`}>
        <CommonButton
          variant="secondary"
          leadingIcon={<Download size={14} />}
          onClick={() => downloadCsv('crm-leads.csv', ['Name', 'Company', 'Email', 'Phone', 'Source', 'Status', 'Rating', 'Score', 'Owner', 'Created'], rows.map((l) => [fullName(l), l.company, l.email, l.phone, l.source, l.status, RATING_LABEL[l.rating], leadScore(l), st.users.find((u) => u.id === l.ownerId)?.name ?? '', l.createdAt.slice(0, 10)]))}
          disabled={!rows.length}
        >
          Export
        </CommonButton>
        <CommonButton variant="primary" leadingIcon={<Plus size={14} />} onClick={() => setEditing('new')}>Create lead</CommonButton>
      </PageHead>
      <div className={s.toolbar}>
        <SegmentedToggle value={view} onChange={setView} options={[{ value: 'open', label: 'Open leads' }, { value: 'converted', label: 'Converted' }, { value: 'all', label: 'All' }]} />
        <div className={s.grow}><SearchInput value={q} onChange={setQ} placeholder="Search name, company, email, phone" size="sm" /></div>
        <Dropdown<string> value={status} onChange={setStatus} options={opts(st.leadStatuses)} placeholder="All statuses" size="sm" ariaLabel="Status" />
        <Dropdown<string> value={source} onChange={setSource} options={opts(st.leadSources)} placeholder="All sources" size="sm" ariaLabel="Source" />
        <Dropdown<LeadRating> value={rating} onChange={setRating} options={(['hot', 'warm', 'cold'] as LeadRating[]).map((r) => ({ value: r, label: RATING_LABEL[r] }))} placeholder="All ratings" size="sm" ariaLabel="Rating" />
        <Dropdown<string> value={owner} onChange={setOwner} options={userOpts(data)} placeholder="All owners" size="sm" ariaLabel="Owner" />
      </div>
      {rows.length ? (
        <DataTable
          rows={rows}
          columns={columns}
          noun="leads"
          defaultSort={{ key: 'created', dir: 'desc' }}
          onOpen={(l) => router.push(`/crm/leads/${l.id}`)}
          onBulkDelete={(ids) => void remove('leads', ids, 'lead', 'Their activities are deleted too.')}
          actions={(l) => [
            { key: 'view', label: 'View', href: `/crm/leads/${l.id}` },
            { key: 'edit', label: 'Edit', onClick: () => setEditing(l) },
            { key: 'convert', label: 'Convert', onClick: () => setConverting(l), hidden: Boolean(l.converted) },
            { key: 'delete', label: 'Delete', destructive: true, onClick: () => void remove('leads', [l.id], 'lead', 'Its activities are deleted too.') }
          ]}
        />
      ) : (
        <NoMatch filtered={filtered || view !== 'all'} noun="lead" icon={UserSearch} onCreate={() => setEditing('new')} onClear={() => { clear(); setView('all'); }} />
      )}
      {editing ? <LeadForm data={data} lead={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(_, m) => { setEditing(null); toast.success(m); }} /> : null}
      {converting ? (
        <ConvertLeadModal
          data={data}
          lead={converting}
          onClose={() => setConverting(null)}
          onDone={(r) => {
            setConverting(null);
            toast.success(r.dealId ? 'Lead converted to a contact, account and deal' : 'Lead converted to a contact and account');
            router.push(`/crm/contacts/${r.contactId}`);
          }}
        />
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- contacts

export function ContactsView({ viewer }: { viewer: CrmViewer }) {
  return <CrmShell viewer={viewer} title="Contacts">{(data) => <ContactsBody data={data} />}</CrmShell>;
}

function ContactsBody({ data }: { data: CrmData }) {
  const router = useRouter();
  const toast = useToast();
  const remove = useCrmDelete();
  const [q, setQ] = useState('');
  const [account, setAccount] = useState('');
  const [owner, setOwner] = useState('');
  const [editing, setEditing] = useState<Contact | 'new' | null>(null);
  const accountName = (id: string | null) => data.accounts.find((a) => a.id === id)?.name ?? '';

  const rows = useMemo(
    () => data.contacts.filter((c) => (!account || c.accountId === account) && (!owner || c.ownerId === owner) && has(q, fullName(c), c.email, c.phone, c.mobile, c.title, data.accounts.find((a) => a.id === c.accountId)?.name)),
    [data.contacts, data.accounts, account, owner, q]
  );
  const filtered = Boolean(q || account || owner);

  const columns: Column<Contact>[] = [
    { key: 'name', header: 'Contact name', sort: (c) => fullName(c).toLowerCase(), render: (c) => <><div className={s.rowTitle}>{fullName(c)}</div><div className={s.rowSub}>{[c.title, c.department].filter(Boolean).join(' · ') || '—'}</div></> },
    {
      key: 'account',
      header: 'Account',
      sort: (c) => accountName(c.accountId).toLowerCase(),
      render: (c) => (c.accountId && accountName(c.accountId) ? <Link href={`/crm/accounts/${c.accountId}`} className={s.link} onClick={(e) => e.stopPropagation()}>{accountName(c.accountId)}</Link> : <span className={s.muted}>—</span>)
    },
    { key: 'email', header: 'Email', sort: (c) => c.email, render: (c) => c.email || '—' },
    { key: 'phone', header: 'Phone', render: (c) => <span className={s.num}>{c.phone || c.mobile || '—'}</span> },
    { key: 'city', header: 'City', sort: (c) => c.city, render: (c) => c.city || '—' },
    { key: 'owner', header: 'Owner', render: (c) => <Owner users={data.settings.users} id={c.ownerId} /> },
    { key: 'created', header: 'Created', sort: (c) => c.createdAt, render: (c) => <span className={`${s.small} ${s.num}`}>{formatDay(c.createdAt)}</span> }
  ];

  return (
    <>
      <PageHead title="Contacts" sub={`${data.contacts.length} contacts across ${data.accounts.length} accounts`}>
        <CommonButton
          variant="secondary"
          leadingIcon={<Download size={14} />}
          disabled={!rows.length}
          onClick={() => downloadCsv('crm-contacts.csv', ['Name', 'Title', 'Account', 'Email', 'Phone', 'Mobile', 'City'], rows.map((c) => [fullName(c), c.title, accountName(c.accountId), c.email, c.phone, c.mobile, c.city]))}
        >
          Export
        </CommonButton>
        <CommonButton variant="primary" leadingIcon={<Plus size={14} />} onClick={() => setEditing('new')}>Create contact</CommonButton>
      </PageHead>
      <div className={s.toolbar}>
        <div className={s.grow}><SearchInput value={q} onChange={setQ} placeholder="Search name, account, email, phone" size="sm" /></div>
        <Dropdown<string> value={account} onChange={setAccount} options={data.accounts.map((a) => ({ value: a.id, label: a.name }))} placeholder="All accounts" size="sm" ariaLabel="Account" searchable />
        <Dropdown<string> value={owner} onChange={setOwner} options={userOpts(data)} placeholder="All owners" size="sm" ariaLabel="Owner" />
      </div>
      {rows.length ? (
        <DataTable
          rows={rows}
          columns={columns}
          noun="contacts"
          defaultSort={{ key: 'name', dir: 'asc' }}
          onOpen={(c) => router.push(`/crm/contacts/${c.id}`)}
          onBulkDelete={(ids) => void remove('contacts', ids, 'contact', 'Their activities are deleted and their deals lose the contact link.')}
          actions={(c) => [
            { key: 'view', label: 'View', href: `/crm/contacts/${c.id}` },
            { key: 'edit', label: 'Edit', onClick: () => setEditing(c) },
            { key: 'delete', label: 'Delete', destructive: true, onClick: () => void remove('contacts', [c.id], 'contact', 'Its activities are deleted and its deals lose the contact link.') }
          ]}
        />
      ) : (
        <NoMatch filtered={filtered} noun="contact" icon={ContactIcon} onCreate={() => setEditing('new')} onClear={() => { setQ(''); setAccount(''); setOwner(''); }} />
      )}
      {editing ? <ContactForm data={data} contact={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(_, m) => { setEditing(null); toast.success(m); }} /> : null}
    </>
  );
}

// ---------------------------------------------------------------- accounts

export function AccountsView({ viewer }: { viewer: CrmViewer }) {
  return <CrmShell viewer={viewer} title="Accounts">{(data) => <AccountsBody data={data} />}</CrmShell>;
}

function AccountsBody({ data }: { data: CrmData }) {
  const router = useRouter();
  const toast = useToast();
  const remove = useCrmDelete();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [industry, setIndustry] = useState('');
  const [owner, setOwner] = useState('');
  const [editing, setEditing] = useState<Account | 'new' | null>(null);
  const st = data.settings;

  const stats = useMemo(() => {
    const m = new Map<string, { contacts: number; pipeline: number; won: number }>();
    const get = (id: string) => m.get(id) ?? (m.set(id, { contacts: 0, pipeline: 0, won: 0 }), m.get(id)!);
    for (const c of data.contacts) if (c.accountId) get(c.accountId).contacts += 1;
    for (const d of data.deals) {
      if (!d.accountId) continue;
      const k = stageOf(st, d.stage).kind;
      if (k === 'open') get(d.accountId).pipeline += d.amount;
      else if (k === 'won') get(d.accountId).won += d.amount;
    }
    return m;
  }, [data.contacts, data.deals, st]);
  const stat = (id: string) => stats.get(id) ?? { contacts: 0, pipeline: 0, won: 0 };

  const rows = useMemo(
    () => data.accounts.filter((a) => (!type || a.type === type) && (!industry || a.industry === industry) && (!owner || a.ownerId === owner) && has(q, a.name, a.city, a.website, a.phone)),
    [data.accounts, type, industry, owner, q]
  );
  const filtered = Boolean(q || type || industry || owner);
  const typeTone = (t: string): Tone => (t === 'Customer' ? 'success' : t === 'Partner' ? 'accent' : t === 'Vendor' ? 'neutral' : 'info');

  const columns: Column<Account>[] = [
    { key: 'name', header: 'Account name', sort: (a) => a.name.toLowerCase(), render: (a) => <><div className={s.rowTitle}>{a.name}</div><div className={s.rowSub}>{a.website || '—'}</div></> },
    { key: 'type', header: 'Type', sort: (a) => a.type, render: (a) => <Pill tone={typeTone(a.type)}>{a.type}</Pill> },
    { key: 'industry', header: 'Industry', sort: (a) => a.industry, render: (a) => a.industry || '—' },
    { key: 'city', header: 'City', sort: (a) => a.city, render: (a) => a.city || '—' },
    { key: 'contacts', header: 'Contacts', sort: (a) => stat(a.id).contacts, render: (a) => <span className={s.num}>{stat(a.id).contacts}</span> },
    { key: 'pipeline', header: 'Open pipeline', sort: (a) => stat(a.id).pipeline, render: (a) => <span className={s.num}>{money(stat(a.id).pipeline, st.currencySymbol, true)}</span> },
    { key: 'won', header: 'Won', sort: (a) => stat(a.id).won, render: (a) => <span className={s.num}>{money(stat(a.id).won, st.currencySymbol, true)}</span> },
    { key: 'owner', header: 'Owner', render: (a) => <Owner users={st.users} id={a.ownerId} /> }
  ];

  return (
    <>
      <PageHead title="Accounts" sub={`${data.accounts.filter((a) => a.type === 'Customer').length} customers · ${data.accounts.filter((a) => a.type === 'Prospect').length} prospects`}>
        <CommonButton
          variant="secondary"
          leadingIcon={<Download size={14} />}
          disabled={!rows.length}
          onClick={() => downloadCsv('crm-accounts.csv', ['Name', 'Type', 'Industry', 'City', 'State', 'Website', 'Phone', 'Contacts', 'Open pipeline', 'Won'], rows.map((a) => [a.name, a.type, a.industry, a.city, a.state, a.website, a.phone, stat(a.id).contacts, stat(a.id).pipeline, stat(a.id).won]))}
        >
          Export
        </CommonButton>
        <CommonButton variant="primary" leadingIcon={<Plus size={14} />} onClick={() => setEditing('new')}>Create account</CommonButton>
      </PageHead>
      <div className={s.toolbar}>
        <div className={s.grow}><SearchInput value={q} onChange={setQ} placeholder="Search account, city, website" size="sm" /></div>
        <Dropdown<string> value={type} onChange={setType} options={opts(st.accountTypes)} placeholder="All types" size="sm" ariaLabel="Type" />
        <Dropdown<string> value={industry} onChange={setIndustry} options={opts(st.industries)} placeholder="All industries" size="sm" ariaLabel="Industry" />
        <Dropdown<string> value={owner} onChange={setOwner} options={userOpts(data)} placeholder="All owners" size="sm" ariaLabel="Owner" />
      </div>
      {rows.length ? (
        <DataTable
          rows={rows}
          columns={columns}
          noun="accounts"
          defaultSort={{ key: 'name', dir: 'asc' }}
          onOpen={(a) => router.push(`/crm/accounts/${a.id}`)}
          onBulkDelete={(ids) => void remove('accounts', ids, 'account', 'Their contacts and deals stay, without the account link.')}
          actions={(a) => [
            { key: 'view', label: 'View', href: `/crm/accounts/${a.id}` },
            { key: 'edit', label: 'Edit', onClick: () => setEditing(a) },
            { key: 'delete', label: 'Delete', destructive: true, onClick: () => void remove('accounts', [a.id], 'account', `Its ${stat(a.id).contacts} contact(s) and its deals stay, without the account link.`) }
          ]}
        />
      ) : (
        <NoMatch filtered={filtered} noun="account" icon={Building2} onCreate={() => setEditing('new')} onClear={() => { setQ(''); setType(''); setIndustry(''); setOwner(''); }} />
      )}
      {editing ? <AccountForm data={data} account={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(_, m) => { setEditing(null); toast.success(m); }} /> : null}
    </>
  );
}

// ---------------------------------------------------------------- deals

export function DealsView({ viewer }: { viewer: CrmViewer }) {
  return <CrmShell viewer={viewer} title="Deals">{(data) => <DealsBody data={data} />}</CrmShell>;
}

function DealsBody({ data }: { data: CrmData }) {
  const router = useRouter();
  const toast = useToast();
  const remove = useCrmDelete();
  const st = data.settings;
  const [view, setView] = useState<'open' | 'won' | 'lost' | 'all'>('open');
  const [q, setQ] = useState('');
  const [stage, setStage] = useState('');
  const [owner, setOwner] = useState('');
  const [editing, setEditing] = useState<Deal | 'new' | null>(null);
  const today = todayIso();
  const accountName = (id: string | null) => data.accounts.find((a) => a.id === id)?.name ?? '';

  const rows = useMemo(
    () =>
      data.deals.filter(
        (d) =>
          (view === 'all' || stageOf(st, d.stage).kind === view) &&
          (!stage || d.stage === stage) &&
          (!owner || d.ownerId === owner) &&
          has(q, d.name, data.accounts.find((a) => a.id === d.accountId)?.name)
      ),
    [data.deals, data.accounts, st, view, stage, owner, q]
  );
  const total = rows.reduce((n, d) => n + d.amount, 0);
  const weighted = rows.reduce((n, d) => n + expectedRevenue(d), 0);
  const filtered = Boolean(q || stage || owner);

  const columns: Column<Deal>[] = [
    { key: 'name', header: 'Deal name', sort: (d) => d.name.toLowerCase(), render: (d) => <><div className={s.rowTitle}>{d.name}</div><div className={s.rowSub}>{accountName(d.accountId) || 'No account'}</div></> },
    { key: 'amount', header: 'Amount', sort: (d) => d.amount, render: (d) => <span className={`${s.num} ${s.strong}`}>{money(d.amount, st.currencySymbol)}</span> },
    { key: 'stage', header: 'Stage', sort: (d) => st.dealStages.findIndex((x) => x.name === d.stage), render: (d) => <Pill tone={stageTone(data, d.stage)}>{d.stage}</Pill> },
    { key: 'prob', header: 'Probability', sort: (d) => d.probability, render: (d) => <span className={s.num}>{d.probability}%</span> },
    { key: 'expected', header: 'Expected revenue', sort: (d) => expectedRevenue(d), render: (d) => <span className={s.num}>{money(expectedRevenue(d), st.currencySymbol)}</span> },
    {
      key: 'closing',
      header: 'Closing date',
      sort: (d) => d.closingDate,
      render: (d) => {
        const late = stageOf(st, d.stage).kind === 'open' && d.closingDate < today;
        return <span className={`${s.num} ${late ? s.overdue : s.small}`} title={late ? 'Past its closing date' : undefined}>{formatDay(d.closingDate)}</span>;
      }
    },
    { key: 'owner', header: 'Owner', render: (d) => <Owner users={st.users} id={d.ownerId} /> }
  ];

  return (
    <>
      <PageHead title="Deals" sub={<>{rows.length} deals · <strong>{money(total, st.currencySymbol, true)}</strong> total · {money(weighted, st.currencySymbol, true)} expected</>}>
        <CommonButton
          variant="secondary"
          leadingIcon={<Download size={14} />}
          disabled={!rows.length}
          onClick={() => downloadCsv('crm-deals.csv', ['Deal', 'Account', 'Amount', 'Stage', 'Probability', 'Expected revenue', 'Closing date', 'Owner'], rows.map((d) => [d.name, accountName(d.accountId), d.amount, d.stage, d.probability, Math.round(expectedRevenue(d)), d.closingDate, st.users.find((u) => u.id === d.ownerId)?.name ?? '']))}
        >
          Export
        </CommonButton>
        <CommonButton variant="secondary" href="/crm/pipeline">Pipeline view</CommonButton>
        <CommonButton variant="primary" leadingIcon={<Plus size={14} />} onClick={() => setEditing('new')}>Create deal</CommonButton>
      </PageHead>
      <div className={s.toolbar}>
        <SegmentedToggle value={view} onChange={(v) => { setView(v); setStage(''); }} options={[{ value: 'open', label: 'Open' }, { value: 'won', label: 'Won' }, { value: 'lost', label: 'Lost' }, { value: 'all', label: 'All' }]} />
        <div className={s.grow}><SearchInput value={q} onChange={setQ} placeholder="Search deal or account" size="sm" /></div>
        <Dropdown<string> value={stage} onChange={setStage} options={st.dealStages.filter((x) => view === 'all' || x.kind === view).map((x) => ({ value: x.name, label: x.name }))} placeholder="All stages" size="sm" ariaLabel="Stage" />
        <Dropdown<string> value={owner} onChange={setOwner} options={userOpts(data)} placeholder="All owners" size="sm" ariaLabel="Owner" />
      </div>
      {rows.length ? (
        <DataTable
          rows={rows}
          columns={columns}
          noun="deals"
          defaultSort={{ key: 'closing', dir: 'asc' }}
          onOpen={(d) => router.push(`/crm/deals/${d.id}`)}
          onBulkDelete={(ids) => void remove('deals', ids, 'deal', 'Their activities are deleted too.')}
          actions={(d) => [
            { key: 'view', label: 'View', href: `/crm/deals/${d.id}` },
            { key: 'edit', label: 'Edit', onClick: () => setEditing(d) },
            { key: 'delete', label: 'Delete', destructive: true, onClick: () => void remove('deals', [d.id], 'deal', 'Its activities are deleted too.') }
          ]}
        />
      ) : (
        <NoMatch filtered={filtered || view !== 'all'} noun="deal" icon={Handshake} onCreate={() => setEditing('new')} onClear={() => { setQ(''); setStage(''); setOwner(''); setView('all'); }} />
      )}
      {editing ? <DealForm data={data} deal={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(_, m) => { setEditing(null); toast.success(m); }} /> : null}
    </>
  );
}
