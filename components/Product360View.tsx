'use client';

import { ReactNode, useEffect, useMemo, useState } from 'react';
import Link from '@/components/ui/AppLink';
import { AlertTriangle, Info, Package } from 'lucide-react';
import AppShell from './AppShell';
import StatTile from './ui/StatTile';
import { StatCardGrid } from './ui/StatCard';
import { SkeletonStatCards, SkeletonTable } from './ui/Skeleton';
import ErrorState from './ui/ErrorState';
import EmptyState from './ui/EmptyState';
import PageBackButton from './ui/PageBackButton';
import ProductInteriorPanel from './interior/ProductInteriorPanel';
import SegmentedToggle from './ui/SegmentedToggle';
import StatusBadge, { type StatusTone } from './ui/StatusBadge';
import type { P360Row, Product360 } from '@/lib/product360';
import s from './product360.module.css';
import Select from './ui/Select';
import { useRouter } from 'next/navigation';
import { groupFamilies, variantLabel } from '@/lib/productFamily';

const money = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const dateText = (v: string) => (v ? new Date(v.length === 10 ? `${v}T00:00:00` : v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

// Mapped onto the shared StatusBadge tones rather than this file's own pill
// colours, so a status here looks exactly like the same status everywhere
// else in the app. Anything unmapped falls back to the neutral tone.
const STATUS_TONE: Record<string, StatusTone> = {
  approved: 'won',
  won: 'won',
  completed: 'done',
  resolved: 'done',
  closed: 'done',
  received: 'done',
  delivered: 'done',
  active: 'confirmed',
  rejected: 'rejected',
  lost: 'lost',
  cancelled: 'cancelled',
  sent: 'pending',
  pending: 'pending',
  draft: 'not_started'
};

function Pill({ status }: { status: string }) {
  const key = status.split(' ')[0].toLowerCase();
  return <StatusBadge tone={STATUS_TONE[key] ?? 'not_started'} label={status.replace(/_/g, ' ') || '—'} />;
}

/**
 * One titled block of rows. Renders NOTHING when it is empty — a tab that
 * listed "No BOM requests / No procurement / No support tickets" under every
 * heading made an empty product look broken and buried the rows that do
 * exist. A tab with nothing at all shows a single EmptyState instead (see
 * TabBody), which is the app's standard way of saying so.
 */
function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const [all, setAll] = useState(false);
  const items = Array.isArray(children) ? children : [children];
  if (count === 0) return null;
  return (
    <section className={s.section}>
      <header className={s.sectionHead}>
        <h3>{title}</h3>
        <span className={s.count}>{count}</span>
      </header>
      <ul className={s.list}>{all ? items : items.slice(0, 5)}</ul>
      {count > 5 && (
        <button type="button" className={s.more} onClick={() => setAll((v) => !v)}>
          {all ? 'Show less' : `View all ${count}`}
        </button>
      )}
    </section>
  );
}

/** Wraps a tab's sections so an entirely empty tab explains itself once. */
function TabBody({ count, empty, children }: { count: number; empty: string; children: ReactNode }) {
  if (count === 0) return <EmptyState icon={Package} title="Nothing here yet" message={empty} />;
  return <>{children}</>;
}

function RowItem({ r }: { r: P360Row }) {
  return (
    <li>
      <Link href={r.href} className={s.row}>
        <span className={s.rowMain}>
          <span className={s.rowTitle}>{r.title}</span>
          {r.sub && <span className={s.rowSub}>{r.sub}</span>}
        </span>
        {r.match === 'name' && <span className={s.matchTag} title="Matched by product name, not a direct link">name match</span>}
        <Pill status={r.status} />
        <span className={`${s.rowDate} ${r.overdue ? s.overdue : ''}`}>{dateText(r.date)}</span>
      </Link>
    </li>
  );
}

type Tab = 'overview' | 'sales' | 'delivery' | 'tms' | 'other';

export default function Product360View({ productId }: { productId: string }) {
  const [data, setData] = useState<Product360 | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const router = useRouter();
  // Sibling packages (NTRA Retail – Plus, NTRA Campus – Standard …) for the switcher.
  const [family, setFamily] = useState<{ name: string; items: { id: string; name: string }[] } | null>(null);
  useEffect(() => {
    let alive = true;
    fetch('/api/products')
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: { id: string; name: string; category?: string; status?: string }[]) => {
        const list = (Array.isArray(rows) ? rows : []).filter((x) => x.name && x.status !== 'inactive');
        const fam = groupFamilies(list, (x) => x.name, (x) => x.category || '').find((e) => e.kind === 'family' && e.family.items.some((x) => x.id === productId));
        if (alive) setFamily(fam && fam.kind === 'family' ? { name: fam.family.name, items: fam.family.items } : null);
      })
      .catch(() => alive && setFamily(null));
    return () => {
      alive = false;
    };
  }, [productId]);

  useEffect(() => {
    let alive = true;
    fetch(`/api/product-manager/products/${productId}`, { cache: 'no-store' })
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok) throw new Error(body?.error || 'Could not load this product.');
        if (alive) setData(body);
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [productId]);

  const counts = useMemo(() => {
    if (!data) return { sales: 0, delivery: 0, tms: 0, other: 0 };
    return {
      sales: data.quotes.length + data.projects.length + data.leads.length + data.demos.length,
      delivery: data.orders.length + data.deliveries.length + data.installations.length,
      tms: data.tms_projects.length + data.tms_tasks.length + data.bom.length + data.procurement.length,
      other: data.marketing.length + data.tickets.length
    };
  }, [data]);

  const topRow = (
    <div className={s.topRow}>
      <PageBackButton fallbackRoute="/product-manager" />
      {family && (
        <label className={s.packagePick}>
          <span>{family.name} package</span>
          <Select auto value={productId} onChange={(e) => router.push(`/product-manager/${e.target.value}`)} aria-label={`${family.name} package`}>
            {family.items.map((x) => <option key={x.id} value={x.id}>{variantLabel(family.name, x.name)}</option>)}
          </Select>
        </label>
      )}
    </div>
  );

  if (error) return <AppShell title="Product" subtitle="My Products">{topRow}<ErrorState message={error} /></AppShell>;
  if (!data) return <AppShell title="Product" subtitle="My Products">{topRow}<SkeletonStatCards count={5} /><SkeletonTable rows={6} columns={4} /></AppShell>;

  const { product: p, summary: m } = data;
  const maxMonth = Math.max(1, ...m.monthly.map((x) => x.quoted));
  // Only explain the "name match" tag on tabs that can actually show one.
  const showsNameMatch =
    (tab === 'sales' && (data.quotes.some((q) => q.match === 'name') || [...data.projects, ...data.leads, ...data.demos].some((r) => r.match === 'name'))) ||
    (tab === 'delivery' && [...data.orders, ...data.deliveries, ...data.installations].some((r) => r.match === 'name')) ||
    (tab === 'tms' && [...data.tms_projects, ...data.tms_tasks, ...data.bom, ...data.procurement].some((r) => r.match === 'name')) ||
    (tab === 'other' && [...data.marketing, ...data.tickets].some((r) => r.match === 'name'));

  return (
    <AppShell title={p.name} subtitle={`My Products › ${p.category || 'Product'}`}>
      {topRow}

      <section className={s.hero}>
        <div className={s.heroImg}>
          {p.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.image} alt="" />
          ) : (
            <Package size={34} aria-hidden="true" />
          )}
        </div>
        <div className={s.heroBody}>
          <h2>{p.name}</h2>
          <div className={s.heroMeta}>
            {p.sku && <span className={s.mono}>{p.sku}</span>}
            {p.category && <span>{p.category}</span>}
            {p.brand && <span>{p.brand}</span>}
            <Pill status={p.status} />
          </div>
          {p.description && <p className={s.desc}>{p.description}</p>}
        </div>
        <div className={s.heroPrice}>
          <span className={s.priceLabel}>Current price</span>
          <strong>{money(p.price)}</strong>
          <span className={s.priceSub}>per {p.unit || 'unit'} · GST {p.tax}%</span>
          {p.manager && <span className={s.priceSub}>Manager: {p.manager}</span>}
        </div>
      </section>

      {data.attention.length > 0 && (
        <section className={s.attention}>
          <h3><AlertTriangle size={15} /> Needs your attention</h3>
          <ul>
            {data.attention.map((a) => (
              <li key={a.text} className={s[`a_${a.tone}`]}>
                {a.tone === 'info' ? <Info size={14} /> : <AlertTriangle size={14} />} {a.text}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* The five money figures only. "Quotations" and "Units won" moved into
          the Overview tab: they are counts, not value, and seven tiles in one
          row read as a wall of numbers with no obvious first thing to look at. */}
      <StatCardGrid minWidth={140}>
        <StatTile label="Total quoted" value={money(m.quoted)} tone="brand" />
        <StatTile label="Won" value={money(m.won)} tone="success" />
        <StatTile label="Pending" value={money(m.pending)} tone="warning" />
        <StatTile label="Lost" value={money(m.lost)} tone={m.lost ? 'danger' : 'default'} />
        <StatTile label="Win rate" value={`${m.win_rate}%`} tone={m.win_rate >= 50 ? 'success' : 'default'} />
      </StatCardGrid>

      {/* Real tabs that swap the content below, the same as every other detail
          screen. This used to be a sticky "jump bar" that looked like a filter
          but only scrolled the page — picking one appeared to do nothing while
          all fourteen sections stayed on screen at once. */}
      <div className={s.tabRow}>
        <SegmentedToggle<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'overview', label: 'Overview' },
            { value: 'sales', label: `Sales (${counts.sales})` },
            { value: 'delivery', label: `Orders & Delivery (${counts.delivery})` },
            { value: 'tms', label: `TMS (${counts.tms})` },
            { value: 'other', label: `Marketing & Support (${counts.other})` }
          ]}
        />
      </div>

      {tab === 'overview' && (
        <>
          <StatCardGrid minWidth={140}>
            <StatTile label="Quotations" value={m.quotes} onClick={() => setTab('sales')} />
            <StatTile label="Units won" value={m.units_won} />
            <StatTile label="Avg rate" value={money(m.avg_rate)} />
          </StatCardGrid>
          <div className={s.twoCol}>
            <section className={s.section}>
              <header className={s.sectionHead}><h3>Last 6 months</h3></header>
              <div className={s.chart} role="img" aria-label="Quoted and won value by month">
                {m.monthly.map((x) => (
                  <div key={x.month} className={s.bar} title={`${x.month}: quoted ${money(x.quoted)}, won ${money(x.won)}`}>
                    <div className={s.barTrack}>
                      <span className={s.barQuoted} style={{ height: `${(x.quoted / maxMonth) * 100}%` }} />
                      <span className={s.barWon} style={{ height: `${(x.won / maxMonth) * 100}%` }} />
                    </div>
                    <span className={s.barLabel}>{new Date(`${x.month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short' })}</span>
                  </div>
                ))}
              </div>
              <div className={s.legend}><span><i className={s.barQuoted} /> Quoted</span><span><i className={s.barWon} /> Won</span></div>
            </section>
            <section className={s.section}>
              <header className={s.sectionHead}><h3>Top clients</h3></header>
              {m.top_clients.length ? (
                <ul className={s.simple}>
                  {m.top_clients.map((c) => (
                    <li key={c.client}><span>{c.client}</span><strong>{money(c.amount)}</strong></li>
                  ))}
                </ul>
              ) : (
                <p className={s.empty}>No clients yet.</p>
              )}
              {data.lost_reasons.length > 0 && (
                <>
                  <header className={s.sectionHead}><h3>Why deals were lost</h3></header>
                  <ul className={s.simple}>
                    {data.lost_reasons.map((r) => <li key={r.reason}><span>{r.reason}</span><strong>{r.count}</strong></li>)}
                  </ul>
                </>
              )}
              {data.price_history.length > 0 && (
                <>
                  <header className={s.sectionHead}><h3>Price history</h3></header>
                  <ul className={s.simple}>
                    {data.price_history.map((h, i) => <li key={i}><span>{h.type} · {dateText(h.from)}{h.to ? ` → ${dateText(h.to)}` : ''}</span><strong>{money(h.price)}</strong></li>)}
                  </ul>
                </>
              )}
            </section>
          </div>
        </>
      )}

      {tab === 'sales' && <ProductInteriorPanel productId={productId} />}
      {tab === 'sales' && (
        <TabBody count={counts.sales} empty="No quotation, project, lead or demo uses this product yet.">
          {data.quotes.length > 0 && (
            <section className={s.section}>
              <header className={s.sectionHead}><h3>Quotations</h3><span className={s.count}>{data.quotes.length}</span></header>
              <div className={s.tableWrap}>
                <table className={s.table}>
                  <thead>
                    <tr><th>Quotation</th><th>Client</th><th>Project</th><th>Sales person</th><th className={s.num}>Qty</th><th className={s.num}>Rate</th><th className={s.num}>Amount</th><th>Status</th><th>Date</th></tr>
                  </thead>
                  <tbody>
                    {data.quotes.map((q) => (
                      <tr key={q.quotation_id}>
                        <td>
                          <Link href={`/quotation?tab=existing&highlight=${encodeURIComponent(q.quotation_id)}`}>{q.quotation_number || 'View'}</Link>
                          {q.match === 'name' && <span className={s.matchTag} title="Matched by product name">name</span>}
                        </td>
                        <td>{q.client}</td>
                        <td>{q.project_id ? <Link href={`/projects/${q.project_id}`}>{q.project_name || 'Project'}</Link> : <span className={s.muted}>—</span>}</td>
                        <td>{q.sales_person || '—'}</td>
                        <td className={s.num}>{q.qty}</td>
                        <td className={s.num}>{money(q.rate)}</td>
                        <td className={s.num}>{money(q.amount)}</td>
                        <td><Pill status={q.status} />{q.days_open > 15 && <span className={s.overdue}> {q.days_open}d</span>}</td>
                        <td>{dateText(q.date)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <Section title="Projects" count={data.projects.length}>
            {data.projects.map((r) => <RowItem key={r.id} r={r} />)}
          </Section>
          <Section title="Leads" count={data.leads.length}>
            {data.leads.map((r) => <RowItem key={r.id} r={r} />)}
          </Section>
          <Section title="Demos" count={data.demos.length}>
            {data.demos.map((r) => <RowItem key={r.id} r={r} />)}
          </Section>
        </TabBody>
      )}

      {tab === 'delivery' && (
        <TabBody count={counts.delivery} empty="No purchase order, delivery challan or installation mentions this product yet.">
          <Section title="Purchase orders (PO register)" count={data.orders.length}>
            {data.orders.map((r) => <RowItem key={r.id} r={r} />)}
          </Section>
          <Section title="Delivery challans" count={data.deliveries.length}>
            {data.deliveries.map((r) => <RowItem key={r.id} r={r} />)}
          </Section>
          <Section title="Installations" count={data.installations.length}>
            {data.installations.map((r) => <RowItem key={r.id} r={r} />)}
          </Section>
        </TabBody>
      )}

      {tab === 'tms' && (
        <TabBody count={counts.tms} empty="No TMS project, task, BOM request or procurement for this product yet.">
          <Section title="TMS projects" count={data.tms_projects.length}>
            {data.tms_projects.map((r) => <RowItem key={r.id} r={r} />)}
          </Section>
          <Section title="Technical tasks" count={data.tms_tasks.length}>
            {data.tms_tasks.map((r) => <RowItem key={r.id} r={r} />)}
          </Section>
          <Section title="BOM requests" count={data.bom.length}>
            {data.bom.map((r) => <RowItem key={r.id} r={r} />)}
          </Section>
          <Section title="Procurement" count={data.procurement.length}>
            {data.procurement.map((r) => <RowItem key={r.id} r={r} />)}
          </Section>
        </TabBody>
      )}

      {tab === 'other' && (
        <TabBody count={counts.other} empty="No marketing request or support ticket for this product yet.">
          <Section title="Marketing requests" count={data.marketing.length}>
            {data.marketing.map((r) => <RowItem key={r.id} r={r} />)}
          </Section>
          <Section title="Support tickets" count={data.tickets.length}>
            {data.tickets.map((r) => <RowItem key={r.id} r={r} />)}
          </Section>
        </TabBody>
      )}

      {showsNameMatch && (
        <p className={s.footnote}>
          “name match” = found by the product name because that record stores the product as text. Quotation lines added from the catalog are linked directly.
        </p>
      )}
    </AppShell>
  );
}
