'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/ui/AppLink';
import { ArrowRightLeft, Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import Dropdown from '@/components/ui/Dropdown';
import EmptyState from '@/components/ui/EmptyState';
import PageBackButton from '@/components/ui/PageBackButton';
import { useToast } from '@/components/ui/ToastProvider';
import rd from '@/components/tmsRecordDetail.module.css';
import {
  CONVERTED_STATUS,
  RATING_LABEL,
  expectedRevenue,
  formatDay,
  fullName,
  leadScore,
  money,
  parseDay,
  relativeTime,
  scoreBand,
  stageOf,
  todayIso,
  type CrmData,
  type Deal,
  type Lead
} from './data';
import { crm } from './store';
import { AccountForm, ContactForm, ConvertLeadModal, DealForm, LeadForm } from './forms';
import { Avatar, CrmShell, Fields, Owner, Pill, ScoreBadge, Tabs, colorFor, leadStatusTone } from './ui';
import { ActivityFeed, ActivityQuickAdd, activitiesFor, useCrmDelete } from './shared';
import { stageTone } from './ListViews';
import type { CrmViewer } from './nav';
import s from './crm.module.css';

function NotFound({ noun, href }: { noun: string; href: string }) {
  return (
    <EmptyState
      title={`This ${noun} isn't here`}
      message={`It may have been deleted, or the demo data was reset in this browser.`}
      action={<CommonButton variant="primary" href={href}>Back to {noun}s</CommonButton>}
    />
  );
}

function RecordHeader({ badge, name, meta, actions }: { badge: ReactNode; name: string; meta: ReactNode; actions: ReactNode }) {
  return (
    <section className={s.card}>
      <div className={s.recordHead}>
        <div className={s.recordTitle}>
          {badge}
          <div style={{ minWidth: 0 }}>
            <h1 className={s.recordName}>{name}</h1>
            <div className={s.recordMeta}>{meta}</div>
          </div>
        </div>
        <div className={s.actions}>{actions}</div>
      </div>
    </section>
  );
}

const Badge = ({ name }: { name: string }) => <span className={s.badge} style={{ background: colorFor(name) }} aria-hidden>{name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')}</span>;

function Card({ title, sub, action, children }: { title: string; sub?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={s.card}>
      <div className={s.cardHead}>
        <div>
          <h2 className={s.cardTitle}>{title}</h2>
          {sub ? <p className={s.cardSub}>{sub}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function DealMiniList({ data, deals, empty }: { data: CrmData; deals: Deal[]; empty: string }) {
  if (!deals.length) return <p className={s.muted}>{empty}</p>;
  return (
    <ul className={s.miniList}>
      {deals.map((d) => (
        <li key={d.id}>
          <div style={{ minWidth: 0 }}>
            <Link href={`/crm/deals/${d.id}`} className={s.link}>{d.name}</Link>
            <div className={s.rowSub}>Closing {formatDay(d.closingDate)}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className={`${s.num} ${s.strong}`}>{money(d.amount, data.settings.currencySymbol, true)}</div>
            <Pill tone={stageTone(data, d.stage)}>{d.stage}</Pill>
          </div>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- lead

export function LeadDetailView({ viewer, id }: { viewer: CrmViewer; id: string }) {
  return (
    <CrmShell viewer={viewer} title="Leads">
      {(data) => {
        const lead = data.leads.find((l) => l.id === id);
        return (
          <>
            <div className={rd.topBar}><PageBackButton fallbackRoute="/crm/leads" label="Back to leads" /></div>
            {lead ? <LeadDetail data={data} lead={lead} /> : <NotFound noun="lead" href="/crm/leads" />}
          </>
        );
      }}
    </CrmShell>
  );
}

function scoreChecks(l: Lead): [string, boolean][] {
  return [
    ['Email address', Boolean(l.email)],
    ['Phone number', Boolean(l.phone)],
    ['Job title', Boolean(l.title)],
    ['Company website', Boolean(l.website)],
    ['Annual revenue ≥ ₹1 Cr', l.annualRevenue >= 1e7],
    ['Rated hot or warm', l.rating !== 'cold'],
    ['Contacted or qualified', ['contacted', 'qualified', CONVERTED_STATUS.toLowerCase()].includes(l.status.toLowerCase())]
  ];
}

function LeadDetail({ data, lead }: { data: CrmData; lead: Lead }) {
  const router = useRouter();
  const toast = useToast();
  const remove = useCrmDelete();
  const [tab, setTab] = useState<'overview' | 'activities' | 'notes'>('overview');
  const [editing, setEditing] = useState(false);
  const [converting, setConverting] = useState(false);
  const st = data.settings;
  const score = leadScore(lead);
  const acts = activitiesFor(data, 'lead', lead.id);
  const campaign = data.campaigns.find((c) => c.id === lead.campaignId);
  const conv = lead.converted;
  const convContact = conv ? data.contacts.find((c) => c.id === conv.contactId) : null;
  const convAccount = conv ? data.accounts.find((a) => a.id === conv.accountId) : null;
  const convDeal = conv?.dealId ? data.deals.find((d) => d.id === conv.dealId) : null;

  return (
    <>
      <RecordHeader
        badge={<Badge name={fullName(lead)} />}
        name={fullName(lead)}
        meta={
          <>
            <span>{[lead.title, lead.company].filter(Boolean).join(' at ')}</span>
            <Pill tone={leadStatusTone(lead.status)}>{lead.status}</Pill>
            <Pill tone={lead.rating === 'hot' ? 'danger' : lead.rating === 'warm' ? 'warning' : 'neutral'}>{RATING_LABEL[lead.rating]}</Pill>
            <ScoreBadge score={score} />
          </>
        }
        actions={
          <>
            {!conv ? (
              <Dropdown<string>
                value={lead.status}
                onChange={(v) => {
                  if (!v || v === lead.status) return;
                  crm.update('leads', lead.id, { status: v });
                  toast.success(`Status set to ${v}`);
                }}
                options={st.leadStatuses.filter((x) => x !== CONVERTED_STATUS).map((x) => ({ value: x, label: x }))}
                label="Status"
                clearable={false}
                size="sm"
                ariaLabel="Lead status"
              />
            ) : null}
            <CommonButton variant="secondary" size="sm" leadingIcon={<Pencil size={13} />} onClick={() => setEditing(true)}>Edit</CommonButton>
            <CommonButton variant="ghost" size="sm" leadingIcon={<Trash2 size={13} />} onClick={async () => { if (await remove('leads', [lead.id], 'lead', 'Its activities are deleted too.')) router.push('/crm/leads'); }}>Delete</CommonButton>
            {!conv ? <CommonButton variant="primary" size="sm" leadingIcon={<ArrowRightLeft size={13} />} onClick={() => setConverting(true)}>Convert</CommonButton> : null}
          </>
        }
      />
      {conv ? (
        <section className={s.card} style={{ background: 'var(--mx-green-50, #f0fdf4)', borderColor: 'var(--mx-green-200, #bbf7d0)' }}>
          <div className={s.small}>
            <strong>Converted {relativeTime(conv.at)}.</strong>{' '}
            {convContact ? <>Contact <Link className={s.link} href={`/crm/contacts/${convContact.id}`}>{fullName(convContact)}</Link></> : 'Contact (deleted)'}
            {' · '}
            {convAccount ? <>Account <Link className={s.link} href={`/crm/accounts/${convAccount.id}`}>{convAccount.name}</Link></> : 'Account (deleted)'}
            {conv.dealId ? <> · {convDeal ? <>Deal <Link className={s.link} href={`/crm/deals/${convDeal.id}`}>{convDeal.name}</Link></> : 'Deal (deleted)'}</> : null}
          </div>
        </section>
      ) : null}
      <div className={s.split}>
        <section className={s.card}>
          <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Overview' }, { key: 'activities', label: 'Activities', count: acts.length }, { key: 'notes', label: 'Notes' }]} />
          <div style={{ paddingTop: 16 }}>
            {tab === 'overview' ? (
              <Fields
                items={[
                  ['Email', lead.email ? <a className={s.link} href={`mailto:${lead.email}`}>{lead.email}</a> : ''],
                  ['Phone', lead.phone ? <a className={s.link} href={`tel:${lead.phone}`}>{lead.phone}</a> : ''],
                  ['Company', lead.company],
                  ['Website', lead.website],
                  ['Lead source', lead.source],
                  ['Campaign', campaign ? <Link className={s.link} href="/crm/campaigns">{campaign.name}</Link> : ''],
                  ['Industry', lead.industry],
                  ['Annual revenue', lead.annualRevenue ? money(lead.annualRevenue, st.currencySymbol) : ''],
                  ['Employees', lead.employees ? lead.employees.toLocaleString('en-IN') : ''],
                  ['Location', [lead.city, lead.state].filter(Boolean).join(', ')],
                  ['Lead owner', <Owner key="o" users={st.users} id={lead.ownerId} />],
                  ['Created', `${formatDay(lead.createdAt)} · updated ${relativeTime(lead.updatedAt)}`]
                ]}
              />
            ) : tab === 'activities' ? (
              <div className={s.form}>
                {!conv ? <ActivityQuickAdd data={data} related={{ type: 'lead', id: lead.id }} /> : <p className={s.muted}>Activities moved to the contact when this lead was converted.</p>}
                <ActivityFeed data={data} activities={acts} showRelated={false} />
              </div>
            ) : lead.description ? (
              <p className={s.prose}>{lead.description}</p>
            ) : (
              <p className={s.muted}>No notes. Use Edit to add a description.</p>
            )}
          </div>
        </section>
        <div className={s.main}>
          <Card title="Lead score" sub={`${score}/100 · ${scoreBand(score)} — worked out from the details below; it updates as the lead changes.`}>
            <ul className={s.miniList}>
              {scoreChecks(lead).map(([label, ok]) => (
                <li key={label}>
                  <span className={s.small}>{label}</span>
                  {ok ? <Check size={15} color="#16a34a" aria-label="Yes" /> : <X size={15} color="#94a3b8" aria-label="No" />}
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Open activities" sub={`${acts.filter((a) => a.status === 'open').length} open`}>
            <ActivityFeed data={data} activities={acts.filter((a) => a.status === 'open').slice(0, 4)} showRelated={false} empty="Nothing scheduled." />
          </Card>
        </div>
      </div>
      {editing ? <LeadForm data={data} lead={lead} onClose={() => setEditing(false)} onSaved={(_, m) => { setEditing(false); toast.success(m); }} /> : null}
      {converting ? (
        <ConvertLeadModal
          data={data}
          lead={lead}
          onClose={() => setConverting(false)}
          onDone={(r) => {
            setConverting(false);
            toast.success(r.dealId ? 'Lead converted to a contact, account and deal' : 'Lead converted to a contact and account');
            router.push(`/crm/contacts/${r.contactId}`);
          }}
        />
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- contact

export function ContactDetailView({ viewer, id }: { viewer: CrmViewer; id: string }) {
  return (
    <CrmShell viewer={viewer} title="Contacts">
      {(data) => {
        const contact = data.contacts.find((c) => c.id === id);
        return (
          <>
            <div className={rd.topBar}><PageBackButton fallbackRoute="/crm/contacts" label="Back to contacts" /></div>
            {contact ? <ContactDetail data={data} id={id} /> : <NotFound noun="contact" href="/crm/contacts" />}
          </>
        );
      }}
    </CrmShell>
  );
}

function ContactDetail({ data, id }: { data: CrmData; id: string }) {
  const router = useRouter();
  const toast = useToast();
  const remove = useCrmDelete();
  const contact = data.contacts.find((c) => c.id === id)!;
  const [tab, setTab] = useState<'overview' | 'history' | 'deals'>('overview');
  const [editing, setEditing] = useState(false);
  const [newDeal, setNewDeal] = useState(false);
  const st = data.settings;
  const account = data.accounts.find((a) => a.id === contact.accountId);
  const deals = data.deals.filter((d) => d.contactId === contact.id);
  const acts = activitiesFor(data, 'contact', contact.id);
  const fromLead = data.leads.find((l) => l.converted?.contactId === contact.id);
  const lastTouch = acts.filter((a) => a.status === 'completed').sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))[0];

  return (
    <>
      <RecordHeader
        badge={<Avatar name={fullName(contact)} size={48} />}
        name={fullName(contact)}
        meta={
          <>
            <span>{contact.title || 'No designation'}</span>
            {account ? <>· <Link className={s.link} href={`/crm/accounts/${account.id}`}>{account.name}</Link></> : null}
            {fromLead ? <Pill tone="success">From lead</Pill> : null}
          </>
        }
        actions={
          <>
            <CommonButton variant="secondary" size="sm" leadingIcon={<Pencil size={13} />} onClick={() => setEditing(true)}>Edit</CommonButton>
            <CommonButton variant="ghost" size="sm" leadingIcon={<Trash2 size={13} />} onClick={async () => { if (await remove('contacts', [contact.id], 'contact', 'Its activities are deleted and its deals lose the contact link.')) router.push('/crm/contacts'); }}>Delete</CommonButton>
            <CommonButton variant="primary" size="sm" leadingIcon={<Plus size={13} />} onClick={() => setNewDeal(true)}>New deal</CommonButton>
          </>
        }
      />
      <div className={s.split}>
        <section className={s.card}>
          <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Overview' }, { key: 'history', label: 'Communication history', count: acts.length }, { key: 'deals', label: 'Deals', count: deals.length }]} />
          <div style={{ paddingTop: 16 }}>
            {tab === 'overview' ? (
              <div className={s.form}>
                <Fields
                  items={[
                    ['Email', contact.email ? <a className={s.link} href={`mailto:${contact.email}`}>{contact.email}</a> : ''],
                    ['Phone', contact.phone ? <a className={s.link} href={`tel:${contact.phone}`}>{contact.phone}</a> : ''],
                    ['Mobile', contact.mobile],
                    ['Department', contact.department],
                    ['Account', account ? <Link className={s.link} href={`/crm/accounts/${account.id}`}>{account.name}</Link> : ''],
                    ['City', contact.city],
                    ['Lead source', contact.source],
                    ['Contact owner', <Owner key="o" users={st.users} id={contact.ownerId} />],
                    ['Converted from', fromLead ? <Link className={s.link} href={`/crm/leads/${fromLead.id}`}>{fullName(fromLead)} (lead)</Link> : ''],
                    ['Created', `${formatDay(contact.createdAt)} · updated ${relativeTime(contact.updatedAt)}`]
                  ]}
                />
                {contact.description ? <p className={s.prose}>{contact.description}</p> : null}
              </div>
            ) : tab === 'history' ? (
              <div className={s.form}>
                <ActivityQuickAdd data={data} related={{ type: 'contact', id: contact.id }} />
                <ActivityFeed data={data} activities={acts} showRelated={false} empty="No calls, meetings or tasks with this contact yet." />
              </div>
            ) : (
              <DealMiniList data={data} deals={deals} empty="No deals with this contact." />
            )}
          </div>
        </section>
        <div className={s.main}>
          <Card title="Account">
            {account ? (
              <Fields items={[['Name', <Link key="a" className={s.link} href={`/crm/accounts/${account.id}`}>{account.name}</Link>], ['Industry', account.industry], ['Type', account.type], ['Phone', account.phone]]} />
            ) : (
              <p className={s.muted}>Not linked to an account. Use Edit to link one.</p>
            )}
          </Card>
          <Card title="Engagement">
            <Fields
              items={[
                ['Open deals', String(deals.filter((d) => stageOf(st, d.stage).kind === 'open').length)],
                ['Pipeline', money(deals.filter((d) => stageOf(st, d.stage).kind === 'open').reduce((n, d) => n + d.amount, 0), st.currencySymbol, true)],
                ['Open activities', String(acts.filter((a) => a.status === 'open').length)],
                ['Last contacted', lastTouch?.completedAt ? relativeTime(lastTouch.completedAt) : '']
              ]}
            />
          </Card>
        </div>
      </div>
      {editing ? <ContactForm data={data} contact={contact} onClose={() => setEditing(false)} onSaved={(_, m) => { setEditing(false); toast.success(m); }} /> : null}
      {newDeal ? <DealForm data={data} defaults={{ accountId: contact.accountId ?? undefined, contactId: contact.id }} onClose={() => setNewDeal(false)} onSaved={(dealId, m) => { setNewDeal(false); toast.success(m); router.push(`/crm/deals/${dealId}`); }} /> : null}
    </>
  );
}

// ---------------------------------------------------------------- account

export function AccountDetailView({ viewer, id }: { viewer: CrmViewer; id: string }) {
  return (
    <CrmShell viewer={viewer} title="Accounts">
      {(data) => (
        <>
          <div className={rd.topBar}><PageBackButton fallbackRoute="/crm/accounts" label="Back to accounts" /></div>
          {data.accounts.some((a) => a.id === id) ? <AccountDetail data={data} id={id} /> : <NotFound noun="account" href="/crm/accounts" />}
        </>
      )}
    </CrmShell>
  );
}

function AccountDetail({ data, id }: { data: CrmData; id: string }) {
  const router = useRouter();
  const toast = useToast();
  const remove = useCrmDelete();
  const account = data.accounts.find((a) => a.id === id)!;
  const [tab, setTab] = useState<'overview' | 'contacts' | 'deals' | 'activities'>('overview');
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState<'contact' | 'deal' | null>(null);
  const st = data.settings;
  const contacts = data.contacts.filter((c) => c.accountId === id);
  const deals = data.deals.filter((d) => d.accountId === id);
  const open = deals.filter((d) => stageOf(st, d.stage).kind === 'open');
  const won = deals.filter((d) => stageOf(st, d.stage).kind === 'won');
  // The account's own activities plus those of its contacts and deals.
  const acts = [...activitiesFor(data, 'account', id), ...activitiesFor(data, 'contact', contacts.map((c) => c.id)), ...activitiesFor(data, 'deal', deals.map((d) => d.id))].sort((a, b) =>
    a.status === b.status ? b.dueDate.localeCompare(a.dueDate) : a.status === 'open' ? -1 : 1
  );

  return (
    <>
      <RecordHeader
        badge={<Badge name={account.name} />}
        name={account.name}
        meta={
          <>
            <Pill tone={account.type === 'Customer' ? 'success' : account.type === 'Partner' ? 'accent' : 'info'}>{account.type}</Pill>
            <span>{[account.industry, account.city].filter(Boolean).join(' · ')}</span>
            <Owner users={st.users} id={account.ownerId} />
          </>
        }
        actions={
          <>
            <CommonButton variant="secondary" size="sm" leadingIcon={<Pencil size={13} />} onClick={() => setEditing(true)}>Edit</CommonButton>
            <CommonButton variant="ghost" size="sm" leadingIcon={<Trash2 size={13} />} onClick={async () => { if (await remove('accounts', [id], 'account', 'Its contacts and deals stay, without the account link.')) router.push('/crm/accounts'); }}>Delete</CommonButton>
            <CommonButton variant="secondary" size="sm" leadingIcon={<Plus size={13} />} onClick={() => setAdding('contact')}>Contact</CommonButton>
            <CommonButton variant="primary" size="sm" leadingIcon={<Plus size={13} />} onClick={() => setAdding('deal')}>Deal</CommonButton>
          </>
        }
      />
      <div className={s.stats}>
        <MiniStat label="Contacts" value={String(contacts.length)} />
        <MiniStat label="Open deals" value={String(open.length)} sub={money(open.reduce((n, d) => n + d.amount, 0), st.currencySymbol, true)} />
        <MiniStat label="Expected revenue" value={money(open.reduce((n, d) => n + expectedRevenue(d), 0), st.currencySymbol, true)} />
        <MiniStat label="Won revenue" value={money(won.reduce((n, d) => n + d.amount, 0), st.currencySymbol, true)} sub={`${won.length} deal${won.length === 1 ? '' : 's'} won`} />
      </div>
      <section className={s.card}>
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[{ key: 'overview', label: 'Overview' }, { key: 'contacts', label: 'Contacts', count: contacts.length }, { key: 'deals', label: 'Deals', count: deals.length }, { key: 'activities', label: 'Activities', count: acts.length }]}
        />
        <div style={{ paddingTop: 16 }}>
          {tab === 'overview' ? (
            <div className={s.form}>
              <Fields
                items={[
                  ['Website', account.website],
                  ['Phone', account.phone],
                  ['Industry', account.industry],
                  ['Account type', account.type],
                  ['Annual revenue', account.annualRevenue ? money(account.annualRevenue, st.currencySymbol) : ''],
                  ['Employees', account.employees ? account.employees.toLocaleString('en-IN') : ''],
                  ['Address', [account.street, account.city, account.state, account.country].filter(Boolean).join(', ')],
                  ['Created', `${formatDay(account.createdAt)} · updated ${relativeTime(account.updatedAt)}`]
                ]}
              />
              {account.description ? <p className={s.prose}>{account.description}</p> : null}
            </div>
          ) : tab === 'contacts' ? (
            contacts.length ? (
              <ul className={s.miniList}>
                {contacts.map((c) => (
                  <li key={c.id}>
                    <span className={s.person}>
                      <Avatar name={fullName(c)} />
                      <span>
                        <Link className={s.link} href={`/crm/contacts/${c.id}`}>{fullName(c)}</Link>
                        <div className={s.rowSub}>{c.title || '—'}</div>
                      </span>
                    </span>
                    <span className={s.small}>{c.email || c.phone}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={s.muted}>No contacts at this account.</p>
            )
          ) : tab === 'deals' ? (
            <DealMiniList data={data} deals={deals} empty="No deals with this account." />
          ) : (
            <div className={s.form}>
              <ActivityQuickAdd data={data} related={{ type: 'account', id }} />
              <ActivityFeed data={data} activities={acts} empty="No activities for this account, its contacts or deals." />
            </div>
          )}
        </div>
      </section>
      {editing ? <AccountForm data={data} account={account} onClose={() => setEditing(false)} onSaved={(_, m) => { setEditing(false); toast.success(m); }} /> : null}
      {adding === 'contact' ? <ContactForm data={data} defaults={{ accountId: id }} onClose={() => setAdding(null)} onSaved={(_, m) => { setAdding(null); setTab('contacts'); toast.success(m); }} /> : null}
      {adding === 'deal' ? <DealForm data={data} defaults={{ accountId: id }} onClose={() => setAdding(null)} onSaved={(_, m) => { setAdding(null); setTab('deals'); toast.success(m); }} /> : null}
    </>
  );
}

function MiniStat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className={s.card} style={{ padding: '12px 14px' }}>
      <div className={s.muted}>{label}</div>
      <div className={`${s.strong} ${s.num}`} style={{ fontSize: 20, marginTop: 2 }}>{value}</div>
      {sub ? <div className={s.muted}>{sub}</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------- deal

export function DealDetailView({ viewer, id }: { viewer: CrmViewer; id: string }) {
  return (
    <CrmShell viewer={viewer} title="Deals">
      {(data) => (
        <>
          <div className={rd.topBar}><PageBackButton fallbackRoute="/crm/deals" label="Back to deals" /></div>
          {data.deals.some((d) => d.id === id) ? <DealDetail data={data} id={id} /> : <NotFound noun="deal" href="/crm/deals" />}
        </>
      )}
    </CrmShell>
  );
}

function DealDetail({ data, id }: { data: CrmData; id: string }) {
  const router = useRouter();
  const toast = useToast();
  const remove = useCrmDelete();
  const deal = data.deals.find((d) => d.id === id)!;
  const [tab, setTab] = useState<'overview' | 'activities'>('overview');
  const [editing, setEditing] = useState(false);
  const st = data.settings;
  const stage = stageOf(st, deal.stage);
  const account = data.accounts.find((a) => a.id === deal.accountId);
  const contact = data.contacts.find((c) => c.id === deal.contactId);
  const campaign = data.campaigns.find((c) => c.id === deal.campaignId);
  const acts = activitiesFor(data, 'deal', id);
  const openStages = st.dealStages.filter((x) => x.kind === 'open');
  const currentIdx = openStages.findIndex((x) => x.name === deal.stage);
  const late = stage.kind === 'open' && deal.closingDate < todayIso();
  const ageDays = Math.max(0, Math.round((parseDay(todayIso()).getTime() - parseDay(deal.createdAt.slice(0, 10)).getTime()) / 86_400_000));

  const move = (name: string) => {
    if (name === deal.stage) return;
    crm.setDealStage(deal.id, name);
    const k = stageOf(st, name).kind;
    toast.success(k === 'won' ? 'Deal won 🎉' : k === 'lost' ? 'Deal marked lost' : `Moved to ${name}`);
  };

  return (
    <>
      <RecordHeader
        badge={<span className={s.badge} style={{ background: stage.kind === 'won' ? '#16a34a' : stage.kind === 'lost' ? '#dc2626' : '#257de0' }} aria-hidden>₹</span>}
        name={deal.name}
        meta={
          <>
            <strong className={s.num}>{money(deal.amount, st.currencySymbol)}</strong>
            <Pill tone={stageTone(data, deal.stage)}>{deal.stage}</Pill>
            {account ? <Link className={s.link} href={`/crm/accounts/${account.id}`}>{account.name}</Link> : null}
            <span className={late ? s.overdue : undefined}>Closing {formatDay(deal.closingDate)}{late ? ' (past due)' : ''}</span>
          </>
        }
        actions={
          <>
            <CommonButton variant="secondary" size="sm" leadingIcon={<Pencil size={13} />} onClick={() => setEditing(true)}>Edit</CommonButton>
            <CommonButton variant="ghost" size="sm" leadingIcon={<Trash2 size={13} />} onClick={async () => { if (await remove('deals', [id], 'deal', 'Its activities are deleted too.')) router.push('/crm/deals'); }}>Delete</CommonButton>
          </>
        }
      />
      <section className={s.card}>
        <div className={s.cardHead}>
          <h2 className={s.cardTitle}>Stage</h2>
          <div className={s.actions}>
            {st.dealStages.filter((x) => x.kind !== 'open').map((x) => (
              <CommonButton key={x.name} size="sm" variant={x.kind === 'won' ? 'success' : 'destructive'} disabled={deal.stage === x.name} onClick={() => move(x.name)}>
                {x.kind === 'won' ? 'Mark won' : 'Mark lost'}
              </CommonButton>
            ))}
          </div>
        </div>
        <div className={s.stagePath} role="group" aria-label="Deal stage">
          {openStages.map((x, i) => {
            const cls = stage.kind === 'won' ? s.stageWon : stage.kind === 'lost' ? '' : i < currentIdx ? s.stageDone : i === currentIdx ? s.stageCurrent : '';
            return (
              <button key={x.name} type="button" className={`${s.stageStep} ${cls}`} onClick={() => move(x.name)} aria-pressed={x.name === deal.stage} title={`${x.name} · ${x.probability}%`}>
                {x.name}
              </button>
            );
          })}
          {stage.kind !== 'open' ? <span className={`${s.stageStep} ${stage.kind === 'won' ? s.stageWon : s.stageLost}`}>{deal.stage}</span> : null}
        </div>
        {deal.closedAt ? <p className={s.muted} style={{ marginTop: 8 }}>Closed {formatDay(deal.closedAt)}. Choose an open stage to reopen it.</p> : null}
      </section>
      <div className={s.split}>
        <section className={s.card}>
          <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Overview' }, { key: 'activities', label: 'Activities', count: acts.length }]} />
          <div style={{ paddingTop: 16 }}>
            {tab === 'overview' ? (
              <div className={s.form}>
                <Fields
                  items={[
                    ['Account', account ? <Link className={s.link} href={`/crm/accounts/${account.id}`}>{account.name}</Link> : ''],
                    ['Contact', contact ? <Link className={s.link} href={`/crm/contacts/${contact.id}`}>{fullName(contact)}</Link> : ''],
                    ['Type', deal.type],
                    ['Lead source', deal.source],
                    ['Campaign', campaign ? <Link className={s.link} href="/crm/campaigns">{campaign.name}</Link> : ''],
                    ['Deal owner', <Owner key="o" users={st.users} id={deal.ownerId} />],
                    ['Created', `${formatDay(deal.createdAt)} · updated ${relativeTime(deal.updatedAt)}`]
                  ]}
                />
                {deal.description ? <p className={s.prose}>{deal.description}</p> : null}
              </div>
            ) : (
              <div className={s.form}>
                <ActivityQuickAdd data={data} related={{ type: 'deal', id }} />
                <ActivityFeed data={data} activities={acts} showRelated={false} />
              </div>
            )}
          </div>
        </section>
        <div className={s.main}>
          <Card title="Forecast">
            <Fields
              items={[
                ['Amount', money(deal.amount, st.currencySymbol)],
                ['Probability', `${deal.probability}%`],
                ['Expected revenue', money(expectedRevenue(deal), st.currencySymbol)],
                ['Deal age', `${ageDays} day${ageDays === 1 ? '' : 's'}`]
              ]}
            />
          </Card>
          <Card title="Open activities">
            <ActivityFeed data={data} activities={acts.filter((a) => a.status === 'open').slice(0, 4)} showRelated={false} empty="Nothing scheduled." />
          </Card>
        </div>
      </div>
      {editing ? <DealForm data={data} deal={deal} onClose={() => setEditing(false)} onSaved={(_, m) => { setEditing(false); toast.success(m); }} /> : null}
    </>
  );
}
