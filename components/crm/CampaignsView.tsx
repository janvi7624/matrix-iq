'use client';

import { useMemo, useState } from 'react';
import Link from '@/components/ui/AppLink';
import { Megaphone, Pencil, Plus, Trash2 } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import Drawer from '@/components/ui/Drawer';
import Dropdown from '@/components/ui/Dropdown';
import SearchInput from '@/components/ui/SearchInput';
import StatCard from '@/components/ui/StatCard';
import EmptyState from '@/components/ui/EmptyState';
import { useToast } from '@/components/ui/ToastProvider';
import { formatDay, fullName, money, stageOf, type Campaign, type CrmData } from './data';
import { CampaignForm } from './forms';
import { CrmShell, DataTable, Fields, Owner, PageHead, Pill, campaignTone, leadStatusTone, type Column } from './ui';
import { useCrmDelete } from './shared';
import { stageTone } from './ListViews';
import type { CrmViewer } from './nav';
import s from './crm.module.css';

export interface CampaignStats {
  leads: number;
  converted: number;
  deals: number;
  wonDeals: number;
  wonRevenue: number;
  pipeline: number;
  /** % return on the actual cost; null when nothing was spent. */
  roi: number | null;
}

/** Leads, deals and revenue a campaign produced, from the records that point to it. */
export function campaignStats(data: CrmData, c: Campaign): CampaignStats {
  const leads = data.leads.filter((l) => l.campaignId === c.id);
  const deals = data.deals.filter((d) => d.campaignId === c.id);
  const won = deals.filter((d) => stageOf(data.settings, d.stage).kind === 'won');
  const wonRevenue = won.reduce((n, d) => n + d.amount, 0);
  return {
    leads: leads.length,
    converted: leads.filter((l) => l.converted).length,
    deals: deals.length,
    wonDeals: won.length,
    wonRevenue,
    pipeline: deals.filter((d) => stageOf(data.settings, d.stage).kind === 'open').reduce((n, d) => n + d.amount, 0),
    roi: c.actualCost > 0 ? ((wonRevenue - c.actualCost) / c.actualCost) * 100 : null
  };
}

export const formatRoi = (roi: number | null) => (roi === null ? '—' : `${roi >= 0 ? '+' : ''}${Math.round(roi).toLocaleString('en-IN')}%`);

export function CampaignsView({ viewer }: { viewer: CrmViewer }) {
  return <CrmShell viewer={viewer} title="Campaigns">{(data) => <CampaignsBody data={data} />}</CrmShell>;
}

function CampaignsBody({ data }: { data: CrmData }) {
  const toast = useToast();
  const remove = useCrmDelete();
  const st = data.settings;
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [editing, setEditing] = useState<Campaign | 'new' | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const stats = useMemo(() => new Map(data.campaigns.map((c) => [c.id, campaignStats(data, c)])), [data]);
  const stat = (id: string) => stats.get(id)!;

  const rows = data.campaigns.filter((c) => (!status || c.status === status) && (!type || c.type === type) && (!q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase())));
  const all = data.campaigns.map((c) => stat(c.id));
  const spent = data.campaigns.reduce((n, c) => n + c.actualCost, 0);
  const revenue = all.reduce((n, x) => n + x.wonRevenue, 0);
  const open = openId ? data.campaigns.find((c) => c.id === openId) ?? null : null;

  const columns: Column<Campaign>[] = [
    { key: 'name', header: 'Campaign', sort: (c) => c.name.toLowerCase(), render: (c) => <><div className={s.rowTitle}>{c.name}</div><div className={s.rowSub}>{c.type}</div></> },
    { key: 'status', header: 'Status', sort: (c) => c.status, render: (c) => <Pill tone={campaignTone(c.status)}>{c.status}</Pill> },
    { key: 'dates', header: 'Runs', sort: (c) => c.startDate, render: (c) => <span className={`${s.small} ${s.num}`}>{formatDay(c.startDate)} – {formatDay(c.endDate)}</span> },
    { key: 'budget', header: 'Budget / spent', sort: (c) => c.budget, render: (c) => <span className={s.num}>{money(c.budget, st.currencySymbol, true)} / {money(c.actualCost, st.currencySymbol, true)}</span> },
    { key: 'leads', header: 'Leads', sort: (c) => stat(c.id).leads, render: (c) => <span className={s.num}>{stat(c.id).leads}</span> },
    { key: 'revenue', header: 'Won revenue', sort: (c) => stat(c.id).wonRevenue, render: (c) => <span className={`${s.num} ${s.strong}`}>{money(stat(c.id).wonRevenue, st.currencySymbol, true)}</span> },
    {
      key: 'roi',
      header: 'ROI',
      sort: (c) => stat(c.id).roi ?? -Infinity,
      render: (c) => {
        const r = stat(c.id).roi;
        return <span className={`${s.num} ${s.strong}`} style={{ color: r === null ? undefined : r >= 0 ? '#15803d' : '#b91c1c' }}>{formatRoi(r)}</span>;
      }
    },
    { key: 'owner', header: 'Owner', render: (c) => <Owner users={st.users} id={c.ownerId} /> }
  ];

  return (
    <>
      <PageHead title="Campaigns" sub="Where leads come from, what each campaign cost and what it earned">
        <CommonButton variant="primary" leadingIcon={<Plus size={14} />} onClick={() => setEditing('new')}>Create campaign</CommonButton>
      </PageHead>
      <div className={s.stats}>
        <StatCard label="Active campaigns" value={data.campaigns.filter((c) => c.status === 'Active').length} tone="info" icon={<Megaphone size={16} />} />
        <StatCard label="Leads generated" value={all.reduce((n, x) => n + x.leads, 0)} sub={`${all.reduce((n, x) => n + x.converted, 0)} converted`} tone="accent" />
        <StatCard label="Spent" value={money(spent, st.currencySymbol, true)} sub={`of ${money(data.campaigns.reduce((n, c) => n + c.budget, 0), st.currencySymbol, true)} budgeted`} tone="warning" />
        <StatCard label="Won revenue" value={money(revenue, st.currencySymbol, true)} sub={`ROI ${formatRoi(spent > 0 ? ((revenue - spent) / spent) * 100 : null)}`} tone="success" />
      </div>
      <div className={s.toolbar}>
        <div className={s.grow}><SearchInput value={q} onChange={setQ} placeholder="Search campaigns" size="sm" /></div>
        <Dropdown<string> value={status} onChange={setStatus} options={st.campaignStatuses.map((x) => ({ value: x, label: x }))} placeholder="All statuses" size="sm" ariaLabel="Status" />
        <Dropdown<string> value={type} onChange={setType} options={st.campaignTypes.map((x) => ({ value: x, label: x }))} placeholder="All types" size="sm" ariaLabel="Type" />
      </div>
      {rows.length ? (
        <DataTable
          rows={rows}
          columns={columns}
          noun="campaigns"
          defaultSort={{ key: 'dates', dir: 'desc' }}
          onOpen={(c) => setOpenId(c.id)}
          onBulkDelete={(ids) => void remove('campaigns', ids, 'campaign', 'Their leads and deals stay, without the campaign link.')}
          actions={(c) => [
            { key: 'view', label: 'View', onClick: () => setOpenId(c.id) },
            { key: 'edit', label: 'Edit', onClick: () => setEditing(c) },
            { key: 'delete', label: 'Delete', destructive: true, onClick: () => void remove('campaigns', [c.id], 'campaign', 'Its leads and deals stay, without the campaign link.') }
          ]}
        />
      ) : (
        <EmptyState
          icon={Megaphone}
          title={data.campaigns.length ? 'No campaigns match' : 'No campaigns yet'}
          message={data.campaigns.length ? 'Try another search or filter.' : 'Create a campaign, then tag leads and deals with it to track ROI.'}
          action={data.campaigns.length ? <CommonButton variant="secondary" onClick={() => { setQ(''); setStatus(''); setType(''); }}>Clear filters</CommonButton> : <CommonButton variant="primary" onClick={() => setEditing('new')}>Create campaign</CommonButton>}
        />
      )}
      {open ? (
        <Drawer
          title={open.name}
          ariaLabel={`Campaign ${open.name}`}
          onClose={() => setOpenId(null)}
          size="lg"
          footer={
            <>
              <CommonButton
                variant="ghost"
                leadingIcon={<Trash2 size={13} />}
                onClick={async () => {
                  if (await remove('campaigns', [open.id], 'campaign', 'Its leads and deals stay, without the campaign link.')) setOpenId(null);
                }}
              >
                Delete
              </CommonButton>
              <CommonButton variant="primary" leadingIcon={<Pencil size={13} />} onClick={() => setEditing(open)}>Edit</CommonButton>
            </>
          }
        >
          <CampaignDetail data={data} campaign={open} />
        </Drawer>
      ) : null}
      {editing ? <CampaignForm data={data} campaign={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(_, m) => { setEditing(null); toast.success(m); }} /> : null}
    </>
  );
}

function CampaignDetail({ data, campaign: c }: { data: CrmData; campaign: Campaign }) {
  const st = data.settings;
  const x = campaignStats(data, c);
  const leads = data.leads.filter((l) => l.campaignId === c.id);
  const deals = data.deals.filter((d) => d.campaignId === c.id);
  const budgetUsed = c.budget > 0 ? Math.min(100, Math.round((c.actualCost / c.budget) * 100)) : 0;
  return (
    <div className={s.form}>
      <div className={s.toolbar}>
        <Pill tone={campaignTone(c.status)}>{c.status}</Pill>
        <span className={s.small}>{c.type} · {formatDay(c.startDate)} – {formatDay(c.endDate)}</span>
      </div>
      <div className={s.stats}>
        <div className={s.card} style={{ padding: 12 }}><div className={s.muted}>Leads</div><div className={s.strong} style={{ fontSize: 18 }}>{x.leads}</div><div className={s.muted}>{x.converted} converted</div></div>
        <div className={s.card} style={{ padding: 12 }}><div className={s.muted}>Won revenue</div><div className={s.strong} style={{ fontSize: 18 }}>{money(x.wonRevenue, st.currencySymbol, true)}</div><div className={s.muted}>{x.wonDeals} won · {money(x.pipeline, st.currencySymbol, true)} open</div></div>
        <div className={s.card} style={{ padding: 12 }}><div className={s.muted}>ROI</div><div className={s.strong} style={{ fontSize: 18 }}>{formatRoi(x.roi)}</div><div className={s.muted}>on {money(c.actualCost, st.currencySymbol, true)} spent</div></div>
      </div>
      <div>
        <div className={s.hbar} style={{ gridTemplateColumns: '110px minmax(0,1fr) 60px' }}>
          <span>Budget used</span>
          <span className={s.hbarTrack}><span className={s.hbarFill} style={{ width: `${budgetUsed}%`, background: budgetUsed >= 100 ? '#dc2626' : '#257de0' }} /></span>
          <span className={s.hbarValue}>{budgetUsed}%</span>
        </div>
      </div>
      <Fields
        items={[
          ['Budgeted cost', money(c.budget, st.currencySymbol)],
          ['Actual cost', money(c.actualCost, st.currencySymbol)],
          ['Expected revenue', c.expectedRevenue ? money(c.expectedRevenue, st.currencySymbol) : ''],
          ['Expected response', c.expectedResponse ? `${c.expectedResponse}%` : ''],
          ['Target audience', c.targetAudience],
          ['Owner', <Owner key="o" users={st.users} id={c.ownerId} />]
        ]}
      />
      {c.description ? <p className={s.prose}>{c.description}</p> : null}
      <div className={s.formSection}>Leads ({leads.length})</div>
      {leads.length ? (
        <ul className={s.miniList}>
          {leads.map((l) => (
            <li key={l.id}>
              <span>
                <Link className={s.link} href={`/crm/leads/${l.id}`}>{fullName(l)}</Link>
                <span className={s.muted}> · {l.company}</span>
              </span>
              <Pill tone={leadStatusTone(l.status)}>{l.status}</Pill>
            </li>
          ))}
        </ul>
      ) : (
        <p className={s.muted}>No leads tagged with this campaign.</p>
      )}
      <div className={s.formSection}>Deals ({deals.length})</div>
      {deals.length ? (
        <ul className={s.miniList}>
          {deals.map((d) => (
            <li key={d.id}>
              <Link className={s.link} href={`/crm/deals/${d.id}`}>{d.name}</Link>
              <span className={s.toolbar}>
                <span className={`${s.num} ${s.small}`}>{money(d.amount, st.currencySymbol, true)}</span>
                <Pill tone={stageTone(data, d.stage)}>{d.stage}</Pill>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className={s.muted}>No deals tagged with this campaign.</p>
      )}
    </div>
  );
}
