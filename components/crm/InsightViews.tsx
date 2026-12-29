'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from '@/components/ui/AppLink';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Building2, Contact as ContactIcon, Download, Handshake, IndianRupee, Percent, Target, TrendingUp, Trophy, UserCheck, UserSearch, XCircle } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import Dropdown from '@/components/ui/Dropdown';
import StatCard from '@/components/ui/StatCard';
import {
  CONVERTED_STATUS,
  addDays,
  expectedRevenue,
  formatDay,
  fullName,
  isActivityOverdue,
  leadScore,
  money,
  relativeTime,
  stageOf,
  todayIso,
  type CrmData
} from './data';
import { CrmShell, Owner, PageHead, Pill, ScoreBadge, leadStatusTone } from './ui';
import { ActivityFeed, downloadCsv } from './shared';
import { campaignStats, formatRoi } from './CampaignsView';
import type { CrmViewer } from './nav';
import s from './crm.module.css';

const SERIES = '#257de0';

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

function HBars({ rows, format }: { rows: { label: string; value: number; note?: string }[]; format?: (n: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className={s.muted}>No data for this period.</p>;
  return (
    <div>
      {rows.map((r) => (
        <div key={r.label} className={s.hbar} title={r.note}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</span>
          <span className={s.hbarTrack}><span className={s.hbarFill} style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span className={s.hbarValue}>{format ? format(r.value) : r.value}</span>
        </div>
      ))}
    </div>
  );
}

/** Won revenue per month (by close date) for the last `months` months. */
function revenueByMonth(data: CrmData, months: number, from = '') {
  const now = new Date();
  const out: { key: string; label: string; revenue: number; deals: number }[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push({ key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }), revenue: 0, deals: 0 });
  }
  for (const deal of data.deals) {
    if (stageOf(data.settings, deal.stage).kind !== 'won' || !deal.closedAt || deal.closedAt.slice(0, 10) < from) continue;
    const m = out.find((x) => x.key === deal.closedAt!.slice(0, 7));
    if (m) {
      m.revenue += deal.amount;
      m.deals += 1;
    }
  }
  return out;
}

function RevenueChart({ data, months, from }: { data: CrmData; months: number; from?: string }) {
  const rows = revenueByMonth(data, months, from);
  const sym = data.settings.currencySymbol;
  const total = rows.reduce((n, r) => n + r.revenue, 0);
  return (
    <>
      <div className={s.chartBox} role="img" aria-label={`Won revenue by month, total ${money(total, sym)}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--mx-border, #e2e8f0)" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--mx-slate-500, #64748b)' }} />
            <YAxis tickLine={false} axisLine={false} width={56} tick={{ fontSize: 11, fill: 'var(--mx-slate-500, #64748b)' }} tickFormatter={(v: number) => money(v, sym, true)} />
            <Tooltip
              cursor={{ fill: 'rgba(37,125,224,0.08)' }}
              formatter={(v, _n, item) => [`${money(Number(v), sym)} · ${(item?.payload as { deals?: number } | undefined)?.deals ?? 0} deal(s)`, 'Won revenue']}
              contentStyle={{ fontSize: 12, borderRadius: 8 }}
            />
            <Bar dataKey="revenue" name="Won revenue" fill={SERIES} radius={[4, 4, 0, 0]} maxBarSize={36} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details style={{ marginTop: 6 }}>
        <summary className={s.muted} style={{ cursor: 'pointer' }}>Show as table</summary>
        <table className={s.table} style={{ marginTop: 6 }}>
          <thead><tr><th>Month</th><th>Deals won</th><th>Revenue</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.key}><td>{r.label}</td><td className={s.num}>{r.deals}</td><td className={s.num}>{money(r.revenue, sym)}</td></tr>)}</tbody>
        </table>
      </details>
    </>
  );
}

function StageFunnel({ data, deals }: { data: CrmData; deals: CrmData['deals'] }) {
  const st = data.settings;
  const rows = st.dealStages.map((x) => {
    const list = deals.filter((d) => d.stage === x.name);
    return { stage: x, count: list.length, amount: list.reduce((n, d) => n + d.amount, 0) };
  });
  const max = Math.max(1, ...rows.map((r) => r.amount));
  return (
    <div>
      {rows.map((r) => (
        <div key={r.stage.name} className={s.funnelRow}>
          <span className={s.small}>{r.stage.name} <span className={s.muted}>({r.stage.probability}%)</span></span>
          <span>
            <span className={s.funnelBar} style={{ width: `${Math.max(4, (r.amount / max) * 100)}%`, background: r.stage.kind === 'won' ? '#16a34a' : r.stage.kind === 'lost' ? '#dc2626' : SERIES }}>
              {r.count}
            </span>
          </span>
          <span className={`${s.num} ${s.strong}`} style={{ textAlign: 'right', fontSize: 12 }}>{money(r.amount, st.currencySymbol, true)}</span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- dashboard

export function DashboardView({ viewer }: { viewer: CrmViewer }) {
  return <CrmShell viewer={viewer} title="Dashboard">{(data) => <DashboardBody data={data} />}</CrmShell>;
}

function DashboardBody({ data }: { data: CrmData }) {
  const st = data.settings;
  const sym = st.currencySymbol;
  const today = todayIso();
  const k = useMemo(() => {
    const kind = (stage: string) => stageOf(st, stage).kind;
    const open = data.deals.filter((d) => kind(d.stage) === 'open');
    const won = data.deals.filter((d) => kind(d.stage) === 'won');
    const lost = data.deals.filter((d) => kind(d.stage) === 'lost');
    const converted = data.leads.filter((l) => l.converted).length;
    return {
      openLeads: data.leads.filter((l) => !l.converted).length,
      qualified: data.leads.filter((l) => !l.converted && l.status === 'Qualified').length,
      open,
      won,
      lost,
      pipeline: open.reduce((n, d) => n + d.amount, 0),
      expected: open.reduce((n, d) => n + expectedRevenue(d), 0),
      wonRevenue: won.reduce((n, d) => n + d.amount, 0),
      conversion: data.leads.length ? (converted / data.leads.length) * 100 : 0,
      converted,
      winRate: won.length + lost.length ? (won.length / (won.length + lost.length)) * 100 : 0
    };
  }, [data, st]);

  const upcoming = data.activities
    .filter((a) => a.status === 'open' && a.dueDate <= addDays(today, 7))
    .sort((a, b) => `${a.dueDate}${a.dueTime}`.localeCompare(`${b.dueDate}${b.dueTime}`))
    .slice(0, 6);
  const overdueCount = data.activities.filter((a) => isActivityOverdue(a, today)).length;
  const closingSoon = k.open.filter((d) => d.closingDate <= addDays(today, 30)).sort((a, b) => a.closingDate.localeCompare(b.closingDate)).slice(0, 6);
  const recentLeads = [...data.leads].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6);
  const sources = st.leadSources.map((x) => ({ label: x, value: data.leads.filter((l) => l.source === x).length })).filter((r) => r.value).sort((a, b) => b.value - a.value).slice(0, 6);
  const recentChanges = [
    ...data.deals.map((d) => ({ at: d.updatedAt, label: d.name, kind: 'Deal', href: `/crm/deals/${d.id}`, note: d.stage })),
    ...data.accounts.map((a) => ({ at: a.updatedAt, label: a.name, kind: 'Account', href: `/crm/accounts/${a.id}`, note: a.type })),
    ...data.contacts.map((c) => ({ at: c.updatedAt, label: fullName(c), kind: 'Contact', href: `/crm/contacts/${c.id}`, note: c.title }))
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 6);

  return (
    <>
      <PageHead title="Sales Dashboard" sub={`${st.companyName} · calculated live from your CRM records`} />
      <div className={s.stats}>
        <StatCard label="Open leads" value={k.openLeads} icon={<UserSearch size={16} />} tone="info" href="/crm/leads" actionLabel="View leads" />
        <StatCard label="Qualified leads" value={k.qualified} icon={<UserCheck size={16} />} tone="accent" href="/crm/leads" actionLabel="View leads" />
        <StatCard label="Contacts" value={data.contacts.length} icon={<ContactIcon size={16} />} href="/crm/contacts" actionLabel="View contacts" />
        <StatCard label="Accounts" value={data.accounts.length} icon={<Building2 size={16} />} href="/crm/accounts" actionLabel="View accounts" />
        <StatCard label="Active deals" value={k.open.length} icon={<Handshake size={16} />} tone="info" href="/crm/pipeline" actionLabel="Open the pipeline" />
        <StatCard label="Pipeline value" value={money(k.pipeline, sym, true)} icon={<IndianRupee size={16} />} tone="brand" href="/crm/pipeline" actionLabel="Open the pipeline" />
        <StatCard label="Expected revenue" value={money(k.expected, sym, true)} sub="Open deals × probability" icon={<TrendingUp size={16} />} tone="accent" />
        <StatCard label="Won deals" value={k.won.length} sub={money(k.wonRevenue, sym, true)} icon={<Trophy size={16} />} tone="success" href="/crm/deals" actionLabel="View deals" />
        <StatCard label="Lost deals" value={k.lost.length} sub={`Win rate ${Math.round(k.winRate)}%`} icon={<XCircle size={16} />} tone="danger" />
        <StatCard label="Lead conversion" value={`${k.conversion.toFixed(1)}%`} sub={`${k.converted} of ${data.leads.length} leads`} icon={<Percent size={16} />} tone="success" />
      </div>
      <div className={s.grid2}>
        <Card title="Won revenue" sub="Last 6 months, by close date">
          <RevenueChart data={data} months={6} />
        </Card>
        <Card title="Pipeline by stage" sub="Number of deals and total amount in each stage" action={<Link href="/crm/pipeline" className={s.link}>Open pipeline</Link>}>
          <StageFunnel data={data} deals={data.deals} />
        </Card>
      </div>
      <div className={s.grid2}>
        <Card title="Upcoming activities" sub={overdueCount ? <span className={s.overdue}>{overdueCount} overdue</span> : 'Next 7 days'} action={<Link href="/crm/activities" className={s.link}>All activities</Link>}>
          <ActivityFeed data={data} activities={upcoming} empty="Nothing due in the next 7 days." />
        </Card>
        <Card title="Deals closing soon" sub="Open deals with a closing date in the next 30 days" action={<Link href="/crm/deals" className={s.link}>All deals</Link>}>
          {closingSoon.length ? (
            <ul className={s.miniList}>
              {closingSoon.map((d) => (
                <li key={d.id}>
                  <div style={{ minWidth: 0 }}>
                    <Link href={`/crm/deals/${d.id}`} className={s.link}>{d.name}</Link>
                    <div className={`${s.rowSub} ${d.closingDate < today ? s.overdue : ''}`}>{d.closingDate < today ? 'Past due · ' : ''}{formatDay(d.closingDate)} · {d.stage}</div>
                  </div>
                  <span className={`${s.num} ${s.strong}`}>{money(d.amount, sym, true)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={s.muted}>No open deals closing in the next 30 days.</p>
          )}
        </Card>
      </div>
      <div className={s.grid3}>
        <Card title="Recent leads" action={<Link href="/crm/leads" className={s.link}>All leads</Link>}>
          <ul className={s.miniList}>
            {recentLeads.map((l) => (
              <li key={l.id}>
                <div style={{ minWidth: 0 }}>
                  <Link href={`/crm/leads/${l.id}`} className={s.link}>{fullName(l)}</Link>
                  <div className={s.rowSub}>{l.company} · {relativeTime(l.createdAt)}</div>
                </div>
                {l.status === CONVERTED_STATUS ? <Pill tone={leadStatusTone(l.status)}>{l.status}</Pill> : <ScoreBadge score={leadScore(l)} />}
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Lead sources" sub="All leads, by where they came from">
          <HBars rows={sources} />
        </Card>
        <Card title="Recently updated">
          <ul className={s.miniList}>
            {recentChanges.map((r) => (
              <li key={`${r.kind}-${r.href}`}>
                <div style={{ minWidth: 0 }}>
                  <Link href={r.href} className={s.link}>{r.label}</Link>
                  <div className={s.rowSub}>{r.kind}{r.note ? ` · ${r.note}` : ''}</div>
                </div>
                <span className={s.muted}>{relativeTime(r.at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- reports

type Period = 'all' | 'fy' | '90' | '30';

export function ReportsView({ viewer }: { viewer: CrmViewer }) {
  return <CrmShell viewer={viewer} title="Reports">{(data) => <ReportsBody data={data} />}</CrmShell>;
}

function fiscalYearStart(month: number): string {
  const now = new Date();
  const y = now.getMonth() + 1 >= month ? now.getFullYear() : now.getFullYear() - 1;
  return `${y}-${String(month).padStart(2, '0')}-01`;
}

function ReportsBody({ data }: { data: CrmData }) {
  const st = data.settings;
  const sym = st.currencySymbol;
  const [period, setPeriod] = useState<Period>('all');
  const from = period === 'all' ? '' : period === 'fy' ? fiscalYearStart(st.fiscalYearStartMonth) : addDays(todayIso(), -Number(period));
  const kind = (stage: string) => stageOf(st, stage).kind;
  const leads = data.leads.filter((l) => l.createdAt.slice(0, 10) >= from);
  // Closed deals count in the period they closed; open deals when they were created.
  const deals = data.deals.filter((d) => (kind(d.stage) === 'open' ? d.createdAt : d.closedAt ?? d.createdAt).slice(0, 10) >= from);

  const isConv = (l: (typeof leads)[number]) => Boolean(l.converted);
  const funnel = [
    { label: 'Leads created', value: leads.length },
    { label: 'Contacted or further', value: leads.filter((l) => l.status !== 'New').length },
    { label: 'Qualified', value: leads.filter((l) => l.status === 'Qualified' || isConv(l)).length },
    { label: 'Converted', value: leads.filter(isConv).length }
  ];
  const bySource = st.leadSources
    .map((src) => {
      const list = leads.filter((l) => l.source === src);
      const conv = list.filter(isConv).length;
      return { src, leads: list.length, conv, rate: list.length ? (conv / list.length) * 100 : 0 };
    })
    .filter((r) => r.leads)
    .sort((a, b) => b.leads - a.leads);
  const byStatus = st.leadStatuses.map((x) => ({ label: x, value: leads.filter((l) => l.status === x).length })).filter((r) => r.value);
  const byOwner = st.users
    .map((u) => {
      const mine = deals.filter((d) => d.ownerId === u.id);
      const won = mine.filter((d) => kind(d.stage) === 'won');
      const lost = mine.filter((d) => kind(d.stage) === 'lost');
      const open = mine.filter((d) => kind(d.stage) === 'open');
      return {
        user: u,
        leads: leads.filter((l) => l.ownerId === u.id).length,
        open: open.length,
        pipeline: open.reduce((n, d) => n + d.amount, 0),
        won: won.length,
        wonRevenue: won.reduce((n, d) => n + d.amount, 0),
        winRate: won.length + lost.length ? (won.length / (won.length + lost.length)) * 100 : null,
        activities: data.activities.filter((a) => a.ownerId === u.id && a.status === 'completed' && (a.completedAt ?? '').slice(0, 10) >= from).length
      };
    })
    .sort((a, b) => b.wonRevenue - a.wonRevenue);
  const campaigns = data.campaigns.map((c) => ({ c, x: campaignStats(data, c) })).sort((a, b) => b.x.wonRevenue - a.x.wonRevenue);
  const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n)}%`);

  return (
    <>
      <PageHead title="Reports" sub="Sales and marketing reports, calculated from the CRM records">
        <Dropdown<Period>
          value={period}
          onChange={(v) => setPeriod(v || 'all')}
          clearable={false}
          label="Period"
          options={[
            { value: 'all', label: 'All time' },
            { value: 'fy', label: 'This financial year' },
            { value: '90', label: 'Last 90 days' },
            { value: '30', label: 'Last 30 days' }
          ]}
          size="sm"
          ariaLabel="Period"
        />
      </PageHead>
      <div className={s.grid2}>
        <Card title="Lead conversion funnel" sub={`${funnel[0].value ? ((funnel[3].value / funnel[0].value) * 100).toFixed(1) : '0'}% of leads converted`}>
          <div>
            {funnel.map((f, i) => (
              <div key={f.label} className={s.funnelRow}>
                <span className={s.small}>{f.label}</span>
                <span><span className={s.funnelBar} style={{ width: `${funnel[0].value ? Math.max(4, (f.value / funnel[0].value) * 100) : 4}%`, opacity: 1 - i * 0.15 }}>{f.value}</span></span>
                <span className={s.muted} style={{ textAlign: 'right' }}>{i && funnel[i - 1].value ? `${Math.round((f.value / funnel[i - 1].value) * 100)}% of previous` : ''}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card title="Leads by status">
          <HBars rows={byStatus} />
        </Card>
      </div>
      <div className={s.grid2}>
        <Card
          title="Leads by source"
          sub="How many leads each source brought, and how many converted"
          action={<CommonButton size="sm" variant="ghost" leadingIcon={<Download size={13} />} onClick={() => downloadCsv('crm-leads-by-source.csv', ['Source', 'Leads', 'Converted', 'Conversion %'], bySource.map((r) => [r.src, r.leads, r.conv, Math.round(r.rate)]))}>CSV</CommonButton>}
        >
          {bySource.length ? (
            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead><tr><th>Source</th><th>Leads</th><th>Converted</th><th>Conversion</th></tr></thead>
                <tbody>
                  {bySource.map((r) => (
                    <tr key={r.src} style={{ cursor: 'default' }}>
                      <td>{r.src}</td>
                      <td className={s.num}>{r.leads}</td>
                      <td className={s.num}>{r.conv}</td>
                      <td>
                        <div className={s.hbar} style={{ gridTemplateColumns: 'minmax(40px,1fr) 44px', padding: 0 }}>
                          <span className={s.hbarTrack}><span className={s.hbarFill} style={{ width: `${r.rate}%` }} /></span>
                          <span className={s.hbarValue}>{Math.round(r.rate)}%</span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={s.muted}>No leads in this period.</p>
          )}
        </Card>
        <Card title="Deals by stage" sub="Count and amount per stage">
          <StageFunnel data={data} deals={deals} />
        </Card>
      </div>
      <Card title="Revenue by month" sub={period === 'all' ? 'Won revenue, last 12 months' : 'Won revenue in this period, last 12 months shown'}>
        <RevenueChart data={data} months={12} from={from} />
      </Card>
      <Card
        title="Sales by owner"
        sub="Pipeline, wins and completed activities per salesperson"
        action={
          <CommonButton
            size="sm"
            variant="ghost"
            leadingIcon={<Download size={13} />}
            onClick={() => downloadCsv('crm-sales-by-owner.csv', ['Owner', 'Leads', 'Open deals', 'Pipeline', 'Won deals', 'Won revenue', 'Win rate %', 'Activities completed'], byOwner.map((r) => [r.user.name, r.leads, r.open, r.pipeline, r.won, r.wonRevenue, r.winRate === null ? '' : Math.round(r.winRate), r.activities]))}
          >
            CSV
          </CommonButton>
        }
      >
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead><tr><th>Owner</th><th>Leads</th><th>Open deals</th><th>Pipeline</th><th>Won</th><th>Won revenue</th><th>Win rate</th><th>Activities done</th></tr></thead>
            <tbody>
              {byOwner.map((r) => (
                <tr key={r.user.id} style={{ cursor: 'default' }}>
                  <td><Owner users={st.users} id={r.user.id} /></td>
                  <td className={s.num}>{r.leads}</td>
                  <td className={s.num}>{r.open}</td>
                  <td className={s.num}>{money(r.pipeline, sym, true)}</td>
                  <td className={s.num}>{r.won}</td>
                  <td className={`${s.num} ${s.strong}`}>{money(r.wonRevenue, sym, true)}</td>
                  <td className={s.num}>{pct(r.winRate)}</td>
                  <td className={s.num}>{r.activities}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card
        title="Campaign ROI"
        sub="Won revenue against actual cost (all time, from the records tagged with each campaign)"
        action={
          <CommonButton
            size="sm"
            variant="ghost"
            leadingIcon={<Download size={13} />}
            onClick={() => downloadCsv('crm-campaign-roi.csv', ['Campaign', 'Type', 'Status', 'Actual cost', 'Leads', 'Converted', 'Won revenue', 'ROI %'], campaigns.map(({ c, x }) => [c.name, c.type, c.status, c.actualCost, x.leads, x.converted, x.wonRevenue, x.roi === null ? '' : Math.round(x.roi)]))}
          >
            CSV
          </CommonButton>
        }
      >
        {campaigns.length ? (
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th>Campaign</th><th>Status</th><th>Cost</th><th>Leads</th><th>Converted</th><th>Won revenue</th><th>ROI</th></tr></thead>
              <tbody>
                {campaigns.map(({ c, x }) => (
                  <tr key={c.id} style={{ cursor: 'default' }}>
                    <td><div className={s.rowTitle}>{c.name}</div><div className={s.rowSub}>{c.type}</div></td>
                    <td><Pill tone={c.status === 'Active' ? 'info' : c.status === 'Completed' ? 'success' : 'neutral'}>{c.status}</Pill></td>
                    <td className={s.num}>{money(c.actualCost, sym, true)}</td>
                    <td className={s.num}>{x.leads}</td>
                    <td className={s.num}>{x.converted}</td>
                    <td className={`${s.num} ${s.strong}`}>{money(x.wonRevenue, sym, true)}</td>
                    <td className={`${s.num} ${s.strong}`} style={{ color: x.roi === null ? undefined : x.roi >= 0 ? '#15803d' : '#b91c1c' }}>{formatRoi(x.roi)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={s.muted}>No campaigns yet.</p>
        )}
      </Card>
      <p className={s.muted} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <Target size={12} aria-hidden /> Leads count by created date; closed deals by close date; open deals by created date.
      </p>
    </>
  );
}
