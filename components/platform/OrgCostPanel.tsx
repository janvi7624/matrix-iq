'use client';

import { useEffect, useState } from 'react';
import type { OrgCostReport } from '@/lib/platform/costs';
import styles from './platform.module.css';
import Input from '@/components/ui/Input';

// Organization detail → "Costs" tab: this organization's estimated monthly
// cost, plan revenue and margin, its biggest tables and its email / AI history
// (GET /api/platform/costs/[orgId]). Owner / admin / billing only — others get
// the API's 403 message.

type State = { key: string; data: OrgCostReport | null; error: string };

const MB = 1024 * 1024;
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: n !== 0 && Math.abs(n) < 100 ? 2 : 0 })}`;
/** "₹a – ₹b", or one value when both ends are the same. */
const range2 = (a: number, b: number) => (Math.round(a) === Math.round(b) ? inr(a) : `${inr(a)} – ${inr(b)}`);
/** "a – b" for a rate, or one value when equal. */
const rr = (a: number, b: number) => (a === b ? `${b}` : `${a} – ${b}`);
const mb = (bytes: number) => (bytes / MB).toLocaleString('en-IN', { maximumFractionDigits: bytes < 10 * MB ? 2 : 1 });
const negative = { color: 'var(--mx-danger)', fontWeight: 700 } as const;

export default function OrgCostPanel({ orgId }: { orgId: string }) {
  const [month, setMonth] = useState('');
  const [state, setState] = useState<State>({ key: '', data: null, error: '' });
  const key = `${orgId}|${month}`;

  useEffect(() => {
    let alive = true;
    const qs = month ? `?month=${encodeURIComponent(month)}` : '';
    fetch(`/api/platform/costs/${orgId}${qs}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!alive) return;
        if (!res.ok) setState({ key: `${orgId}|${month}`, data: null, error: body.error || 'Could not load costs.' });
        else setState({ key: `${orgId}|${month}`, data: body as OrgCostReport, error: '' });
      })
      .catch(() => {
        if (alive) setState({ key: `${orgId}|${month}`, data: null, error: 'Could not load costs.' });
      });
    return () => {
      alive = false;
    };
  }, [orgId, month]);

  const loading = state.key !== key;
  const data = state.data;
  const r = data?.row;
  // Min rates (only read once data has loaded, inside the breakdown).
  const m = (data?.minRates ?? data?.rates) as NonNullable<typeof data>['rates'];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <label htmlFor={`org-cost-month-${orgId}`} className={styles.muted}>Month</label>
        <Input
          id={`org-cost-month-${orgId}`}
          type="month"
          auto
          min="2020-01"
          value={month || data?.month.month || ''}
          onChange={(e) => setMonth(e.target.value)}
        />
        {loading && <span className={styles.muted}>Loading…</span>}
      </div>

      {!loading && (state.error || !r || !data) && <div className={styles.error}>{state.error || 'Could not load costs.'}</div>}

      {r && data && (
        <>
          <div className={styles.stats}>
            {([
              ['Total cost (min – max)', range2(r.min.totalInr, r.totalInr)],
              ['Subscription revenue', r.revenueQuoted ? 'Quoted' : inr(r.revenueInr)],
              ['Margin (at max – min cost)', range2(r.marginInr, r.min.marginInr)]
            ] as [string, string][]).map(([label, value]) => (
              <div key={label} className={styles.stat}>
                <div className={styles.statValue} style={label.startsWith('Margin') && r.marginInr < 0 ? negative : undefined}>{value}</div>
                <div className={styles.statLabel}>{label} · {data.month.label}</div>
              </div>
            ))}
          </div>

          <section className={styles.card}>
            <h2 className={styles.section}>Breakdown</h2>
            <table className={styles.table}>
              <thead><tr><th>Item</th><th>Usage</th><th>Rate (min – max)</th><th><span className={styles.rangeTagMin}>Min</span> ₹</th><th><span className={styles.rangeTagMax}>Max</span> ₹</th></tr></thead>
              <tbody>
                <tr><td>Database</td><td>{mb(r.dbBytes)} MB · {r.dbRows.toLocaleString('en-IN')} rows</td><td className={styles.muted}>₹{rr(m.dbInrPerGbMonth, data.rates.dbInrPerGbMonth)}/GB + share of ₹{rr(m.dbPlanMonthlyInr, data.rates.dbPlanMonthlyInr)} monthly bill</td><td>{inr(r.min.dbInr)}</td><td>{inr(r.dbInr)}</td></tr>
                <tr><td>File storage ({data.storage.backend})</td><td>{data.storage.status === 'unavailable' ? <span className={styles.muted}>Unavailable</span> : `${mb(r.storageBytes)} MB · ${r.storageFiles.toLocaleString('en-IN')} files`}</td><td className={styles.muted}>₹{rr(m.storageInrPerGbMonth, data.rates.storageInrPerGbMonth)}/GB</td><td>{inr(r.min.storageInr)}</td><td>{inr(r.storageInr)}</td></tr>
                <tr><td>Email</td><td>{r.emails.toLocaleString('en-IN')} sent</td><td className={styles.muted}>₹{rr(m.emailInrPer1000, data.rates.emailInrPer1000)}/1,000</td><td>{inr(r.min.emailInr)}</td><td>{inr(r.emailInr)}</td></tr>
                <tr><td>AI</td><td>{r.aiCalls.toLocaleString('en-IN')} calls · {r.aiTokens.toLocaleString('en-IN')} tokens · ${r.aiUsd.toFixed(2)}</td><td className={styles.muted}>₹{rr(m.usdToInr, data.rates.usdToInr)}/USD</td><td>{inr(r.min.aiInr)}</td><td>{inr(r.aiInr)}</td></tr>
                <tr><td>Server share</td><td>{r.records.toLocaleString('en-IN')} records + {r.logins.toLocaleString('en-IN')} logins</td><td className={styles.muted}>share of ₹{rr(m.serverMonthlyInr, data.rates.serverMonthlyInr)}</td><td>{inr(r.min.serverInr)}</td><td>{inr(r.serverInr)}</td></tr>
                <tr><td><strong>Total</strong></td><td /><td /><td><strong>{inr(r.min.totalInr)}</strong></td><td><strong>{inr(r.totalInr)}</strong></td></tr>
              </tbody>
            </table>
          </section>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 20 }}>
            <section className={styles.card}>
              <h2 className={styles.section}>Largest tables</h2>
              <table className={styles.table}>
                <thead><tr><th>Table</th><th>Rows</th><th>MB</th></tr></thead>
                <tbody>
                  {data.dbTables.length === 0 && <tr><td colSpan={3} className={styles.muted}>No data.</td></tr>}
                  {data.dbTables.map((t) => (
                    <tr key={t.table}><td className={styles.code}>{t.table}</td><td>{t.rows.toLocaleString('en-IN')}</td><td>{mb(t.bytes)}</td></tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section className={styles.card}>
              <h2 className={styles.section}>Last 6 months</h2>
              <table className={styles.table}>
                <thead><tr><th>Month</th><th>Emails</th><th>AI calls</th><th>AI ₹</th></tr></thead>
                <tbody>
                  {data.history.map((h) => (
                    <tr key={h.month}>
                      <td>{h.month}</td>
                      <td>{h.emails.toLocaleString('en-IN')}</td>
                      <td>{h.aiCalls.toLocaleString('en-IN')}</td>
                      <td>{inr(h.aiUsd * data.rates.usdToInr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!data.emailCounterAvailable && <p className={styles.muted}>Email counter not migrated yet.</p>}
            </section>
          </div>
          <p className={styles.muted}>Database and storage are a current snapshot (refreshed hourly), applied to any month. Rates are edited at Costs → Cost rates.</p>
        </>
      )}
    </div>
  );
}
