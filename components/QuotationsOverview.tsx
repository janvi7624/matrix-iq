'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchList, lastList } from '@/lib/listMemory';
import { latestVersionsOnly } from '@/lib/quotationLatestVersion';
import Link from '@/components/ui/AppLink';
import { useRouter } from 'next/navigation';
import { QuotationEffectiveStatus, QuotationRecord } from '@/lib/types';
import { needsFollowUp } from '@/lib/followUp';
import { computeEffectiveStatusClient } from '@/lib/quotationStatus';
import { formatMoney, formatMoneyCompact } from '@/lib/format';
import StatTile from './ui/StatTile';
import ErrorState from './ui/ErrorState';
import { Skeleton } from './ui/Skeleton';
import ov from './quotationsOverview.module.css';

const STATUS_META: { key: QuotationEffectiveStatus; label: string; tone: 'default' | 'info' | 'success' | 'danger' | 'warning' }[] = [
  { key: 'draft', label: 'Draft', tone: 'default' },
  { key: 'sent', label: 'Sent', tone: 'info' },
  { key: 'approved', label: 'Approved', tone: 'success' },
  { key: 'rejected', label: 'Rejected', tone: 'danger' },
  { key: 'expired', label: 'Expired', tone: 'warning' }
];

const fmtDate = (iso: string) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

const existingHref = (id?: string) => `/quotation?tab=existing${id ? `&highlight=${encodeURIComponent(id)}` : ''}`;

// Quotations › Overview — counts, status split, top sales people, and the
// quotations that need attention. Same data as the Existing tab
// (/api/quotations/mine, already scoped to what the viewer may see).
export default function QuotationsOverview() {
  const router = useRouter();
  const [rows, setRows] = useState<QuotationRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    const last = lastList<QuotationRecord[]>('/api/quotations/mine');
    if (last) {
      setRows(last);
      setLoaded(true);
    }
    try {
      setRows(await fetchList<QuotationRecord[]>('/api/quotations/mine'));
      setLoaded(true);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const stats = useMemo(() => {
    // Money totals count each quotation once — its latest revision.
    const latest = new Set(latestVersionsOnly(rows));
    const counts = { draft: 0, sent: 0, approved: 0, rejected: 0, expired: 0 } as Record<QuotationEffectiveStatus, number>;
    const values = { draft: 0, sent: 0, approved: 0, rejected: 0, expired: 0 } as Record<QuotationEffectiveStatus, number>;
    const people = new Map<string, { count: number; value: number; approved: number }>();
    const followUps: QuotationRecord[] = [];
    const now = new Date();
    let monthCount = 0;
    let monthValue = 0;
    let total = 0;
    for (const r of rows) {
      const s = computeEffectiveStatusClient(r);
      const v = latest.has(r) && typeof r.total === 'number' ? r.total : 0;
      if (s in counts) {
        counts[s] += 1;
        values[s] += v;
      }
      total += v;
      if (needsFollowUp(r)) followUps.push(r);
      const d = new Date(r.created_at);
      if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) {
        monthCount += 1;
        monthValue += v;
      }
      const who = r.prepared_by || r.created_by || 'Unknown';
      const p = people.get(who) || { count: 0, value: 0, approved: 0 };
      p.count += 1;
      p.value += v;
      if (s === 'approved') p.approved += 1;
      people.set(who, p);
    }
    const decided = counts.approved + counts.rejected;
    const winRate = decided ? Math.round((counts.approved / decided) * 100) : 0;
    const topPeople = Array.from(people.entries())
      .map(([name, p]) => ({ name, ...p }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);
    const recent = [...rows].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')).slice(0, 6);
    followUps.sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
    return { counts, values, total, winRate, monthCount, monthValue, topPeople, recent, followUps: followUps.slice(0, 6), followUpCount: followUps.length };
  }, [rows]);

  if (failed && !loaded) return <ErrorState message="Could not load quotations." onRetry={load} />;

  const v = (n: number | string) => (loaded ? n : '…');
  const maxStatus = Math.max(1, ...STATUS_META.map((m) => stats.counts[m.key]));
  const maxPerson = Math.max(1, ...stats.topPeople.map((p) => p.value));

  return (
    <div className={ov.overview}>
      <div className={ov.statRow}>
        <StatTile label="Total quotations" value={v(rows.length)} tone="brand" onClick={() => router.push(existingHref())} />
        <StatTile label="This month" value={v(stats.monthCount)} tone="info" />
        <StatTile label="Approved" value={v(stats.counts.approved)} tone="success" />
        <StatTile label="Win rate" value={v(`${stats.winRate}%`)} tone={stats.winRate >= 50 ? 'success' : 'default'} />
        <StatTile label="Follow-ups due" value={v(stats.followUpCount)} tone={stats.followUpCount ? 'danger' : 'default'} onClick={() => router.push(existingHref())} />
        <StatTile
          label="Quote value"
          value={loaded ? <span title={formatMoney(stats.total)}>{formatMoneyCompact(stats.total)}</span> : '…'}
          tone="brand"
        />
        <StatTile
          label="Approved value"
          value={loaded ? <span title={formatMoney(stats.values.approved)}>{formatMoneyCompact(stats.values.approved)}</span> : '…'}
          tone="success"
        />
      </div>

      <div className={ov.grid}>
        <section className={ov.panel}>
          <h3 className={ov.panelTitle}>By status</h3>
          {!loaded ? (
            <Skeleton height={140} />
          ) : (
            <ul className={ov.bars}>
              {STATUS_META.map((m) => (
                <li key={m.key} className={ov.barRow}>
                  <span className={ov.barLabel}>{m.label}</span>
                  <span className={ov.barTrack}>
                    <span className={`${ov.barFill} ${ov[`tone_${m.tone}`]}`} style={{ width: `${(stats.counts[m.key] / maxStatus) * 100}%` }} />
                  </span>
                  <span className={ov.barValue}>{stats.counts[m.key]}</span>
                  <span className={ov.barSub} title={formatMoney(stats.values[m.key])}>{formatMoneyCompact(stats.values[m.key])}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={ov.panel}>
          <h3 className={ov.panelTitle}>Top sales people <span className={ov.panelHint}>by quote value</span></h3>
          {!loaded ? (
            <Skeleton height={140} />
          ) : stats.topPeople.length === 0 ? (
            <p className={ov.empty}>No quotations yet.</p>
          ) : (
            <ul className={ov.bars}>
              {stats.topPeople.map((p) => (
                <li key={p.name} className={ov.barRow}>
                  <span className={ov.barLabel} title={p.name}>{p.name}</span>
                  <span className={ov.barTrack}>
                    <span className={`${ov.barFill} ${ov.tone_brand}`} style={{ width: `${(p.value / maxPerson) * 100}%` }} />
                  </span>
                  <span className={ov.barValue} title={formatMoney(p.value)}>{formatMoneyCompact(p.value)}</span>
                  <span className={ov.barSub}>{p.count} · {p.approved} won</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={ov.panel}>
          <h3 className={ov.panelTitle}>
            Follow-ups due
            <Link href={existingHref()} className={ov.panelLink}>View all</Link>
          </h3>
          {!loaded ? (
            <Skeleton height={140} />
          ) : stats.followUps.length === 0 ? (
            <p className={ov.empty}>Nothing waiting for a follow-up.</p>
          ) : (
            <ul className={ov.list}>
              {stats.followUps.map((r) => (
                <li key={r.id}>
                  <Link href={existingHref(r.id)} className={ov.listRow}>
                    <span className={ov.listMain}>
                      <span className={ov.quoteNo}>{r.quotation_number}</span>
                      <span className={ov.listSub}>{r.client_company || r.client_name || '—'}</span>
                    </span>
                    <span className={ov.listSide}>
                      <span className={ov.listValue}>{formatMoneyCompact(r.total)}</span>
                      <span className={`${ov.listSub} ${ov.danger}`}>{fmtDate(r.last_follow_up_at || r.created_at)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={ov.panel}>
          <h3 className={ov.panelTitle}>
            Recent quotations
            <Link href={existingHref()} className={ov.panelLink}>View all</Link>
          </h3>
          {!loaded ? (
            <Skeleton height={140} />
          ) : stats.recent.length === 0 ? (
            <p className={ov.empty}>No quotations yet.</p>
          ) : (
            <ul className={ov.list}>
              {stats.recent.map((r) => {
                const s = computeEffectiveStatusClient(r);
                const meta = STATUS_META.find((m) => m.key === s);
                return (
                  <li key={r.id}>
                    <Link href={existingHref(r.id)} className={ov.listRow}>
                      <span className={ov.listMain}>
                        <span className={ov.quoteNo}>{r.quotation_number}</span>
                        <span className={ov.listSub}>{r.client_company || r.client_name || '—'} · {fmtDate(r.created_at)}</span>
                      </span>
                      <span className={ov.listSide}>
                        <span className={ov.listValue}>{formatMoneyCompact(r.total)}</span>
                        <span className={`${ov.pill} ${ov[`tone_${meta?.tone || 'default'}`]}`}>{meta?.label || s}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
