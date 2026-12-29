'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import AppShell from '@/components/AppShell';
import { SkeletonList } from '@/components/ui/Skeleton';
import CommonButton from '@/components/ui/CommonButton';
import RowActions, { type RowAction } from '@/components/ui/RowActions';
import TablePager, { usePagination } from '@/components/ui/TablePager';
import { initials, scoreBand, type CrmData, type CrmUser } from './data';
import { useCrm } from './store';
import type { CrmViewer } from './nav';
import s from './crm.module.css';

/**
 * Every CRM page: the app shell and the page body (navigation is the app
 * sidebar). Children render once the localStorage data is loaded.
 */
export function CrmShell({ title, subtitle, children }: { viewer: CrmViewer; title: string; subtitle?: string; children: (data: CrmData) => ReactNode }) {
  const data = useCrm();
  return (
    <AppShell title={`CRM - ${title}`} subtitle={subtitle ?? 'CRM – Sales Workspace'}>
      <div className={s.main}>{data ? children(data) : <SkeletonList rows={8} />}</div>
    </AppShell>
  );
}

export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className={s.pageHead}>
      <div>
        <h1 className={s.pageTitle}>{title}</h1>
        {sub ? <p className={s.pageSub}>{sub}</p> : null}
      </div>
      {children ? <div className={s.actions}>{children}</div> : null}
    </div>
  );
}

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent';

export function Pill({ tone = 'neutral', children, dot }: { tone?: Tone; children: ReactNode; dot?: string }) {
  return (
    <span className={`${s.pill} ${s[`t-${tone}`]}`}>
      {dot ? <i className={s.dot} style={{ background: dot }} aria-hidden /> : null}
      {children}
    </span>
  );
}

const LEAD_STATUS_TONE: Record<string, Tone> = { New: 'info', Contacted: 'accent', Qualified: 'success', 'Not Qualified': 'warning', Lost: 'danger', Converted: 'success' };
export const leadStatusTone = (status: string): Tone => LEAD_STATUS_TONE[status] ?? 'neutral';
const CAMPAIGN_TONE: Record<string, Tone> = { Planning: 'neutral', Active: 'info', Completed: 'success', Paused: 'warning', Cancelled: 'danger' };
export const campaignTone = (status: string): Tone => CAMPAIGN_TONE[status] ?? 'neutral';

export function ScoreBadge({ score }: { score: number }) {
  const band = scoreBand(score);
  const color = band === 'hot' ? '#dc2626' : band === 'warm' ? '#f59e0b' : '#94a3b8';
  return (
    <span className={s.score} title={`Lead score ${score}/100 (${band})`}>
      <span className={s.scoreTrack}>
        <span className={s.scoreFill} style={{ width: `${score}%`, background: color }} />
      </span>
      {score}
    </span>
  );
}

const AVATAR_COLORS = ['#257de0', '#0f9d76', '#d9480f', '#7048e8', '#c2255c', '#1098ad', '#e67700', '#5c7cfa', '#2b8a3e', '#862e9c'];
export function colorFor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export function Avatar({ name, size = 26 }: { name: string; size?: number }) {
  return (
    <span className={s.avatar} style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.38)), background: colorFor(name) }} aria-hidden>
      {initials(name) || '?'}
    </span>
  );
}

export function Owner({ users, id }: { users: CrmUser[]; id: string | null | undefined }) {
  const u = users.find((x) => x.id === id);
  if (!u) return <span className={s.muted}>—</span>;
  return (
    <span className={s.person}>
      <Avatar name={u.name} size={22} />
      <span className={s.personName}>{u.name}</span>
    </span>
  );
}

export interface Column<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  /** Present = the column sorts by this value. */
  sort?: (row: T) => string | number;
  className?: string;
}

/**
 * The CRM list table: column sorting, row selection with bulk delete, a
 * contextual menu per row, and paging.
 */
export function DataTable<T extends { id: string }>({
  rows,
  columns,
  onOpen,
  actions,
  onBulkDelete,
  noun,
  defaultSort
}: {
  rows: T[];
  columns: Column<T>[];
  onOpen: (row: T) => void;
  actions: (row: T) => RowAction[];
  onBulkDelete?: (ids: string[]) => void;
  noun: string;
  defaultSort?: { key: string; dir: 'asc' | 'desc' };
}) {
  const [sort, setSort] = useState(defaultSort ?? null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const sorted = useMemo(() => {
    const col = sort ? columns.find((c) => c.key === sort.key) : null;
    if (!col?.sort) return rows;
    const get = col.sort;
    return [...rows].sort((a, b) => {
      const x = get(a);
      const y = get(b);
      const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return sort?.dir === 'desc' ? -cmp : cmp;
    });
  }, [rows, columns, sort]);
  const page = usePagination(sorted, 25);
  const visibleIds = page.rows.map((r) => r.id);
  const pickedHere = [...picked].filter((id) => rows.some((r) => r.id === id));
  const allOnPage = visibleIds.length > 0 && visibleIds.every((id) => picked.has(id));

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <section className={`${s.card} ${s.flush}`}>
      {onBulkDelete && pickedHere.length ? (
        <div className={s.bulkBar}>
          <strong>{pickedHere.length} selected</strong>
          <CommonButton size="sm" variant="destructive" leadingIcon={<Trash2 size={13} />} onClick={() => { onBulkDelete(pickedHere); setPicked(new Set()); }}>
            Delete
          </CommonButton>
          <button type="button" className={s.linkBtn} onClick={() => setPicked(new Set())}>Clear selection</button>
        </div>
      ) : null}
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead>
            <tr>
              {onBulkDelete ? (
                <th className={s.checkCell}>
                  <input
                    type="checkbox"
                    className={s.check}
                    checked={allOnPage}
                    onChange={() => setPicked((prev) => { const next = new Set(prev); visibleIds.forEach((id) => (allOnPage ? next.delete(id) : next.add(id))); return next; })}
                    aria-label={`Select all ${noun} on this page`}
                  />
                </th>
              ) : null}
              {columns.map((c) => (
                <th key={c.key}>
                  {c.sort ? (
                    <button type="button" className={s.thBtn} onClick={() => setSort(sort?.key === c.key ? { key: c.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: 'asc' })}>
                      {c.header}
                      {sort?.key === c.key ? sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} /> : null}
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              ))}
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {page.rows.map((row) => (
              <tr key={row.id} className={picked.has(row.id) ? s.selected : undefined} onClick={() => onOpen(row)}>
                {onBulkDelete ? (
                  <td className={s.checkCell} onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" className={s.check} checked={picked.has(row.id)} onChange={() => toggle(row.id)} aria-label="Select row" />
                  </td>
                ) : null}
                {columns.map((c) => (
                  <td key={c.key} className={c.className}>{c.render(row)}</td>
                ))}
                <td onClick={(e) => e.stopPropagation()} style={{ width: 1 }}>
                  <RowActions actions={actions(row)} maxInline={0} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={s.pager}>
        <TablePager {...page.props} noun={noun} />
      </div>
    </section>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: string; count?: number }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className={s.tabs} role="tablist">
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={value === t.key} className={`${s.tab} ${value === t.key ? s.tabActive : ''}`} onClick={() => onChange(t.key)}>
          {t.label}
          {t.count ? <span className={s.tabCount}>{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** A label/value list for record details. Empty values show as a dash. */
export function Fields({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className={s.fields}>
      {items.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v === '' || v === null || v === undefined ? <span className={s.muted}>—</span> : v}</dd>
        </div>
      ))}
    </dl>
  );
}
