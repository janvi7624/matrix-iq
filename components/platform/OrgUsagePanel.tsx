'use client';

import { useEffect, useState } from 'react';
import type { OrgUsage } from '@/lib/platform/usage';
import DailyBarChart from '@/app/platform/analytics/DailyBarChart';
import styles from './platform.module.css';

// Organization detail → "Usage" tab: employees, active users, feature use and
// 30-day activity for one organization (GET /api/platform/analytics/[orgId]).

interface UsageResponse {
  usage: OrgUsage;
  generatedAt: string;
  warnings: string[];
}

type State = { orgId: string; data: UsageResponse | null; error: string };

const fmt = (n: number) => n.toLocaleString('en-IN');

export default function OrgUsagePanel({ orgId }: { orgId: string }) {
  const [state, setState] = useState<State>({ orgId: '', data: null, error: '' });

  useEffect(() => {
    let alive = true;
    fetch(`/api/platform/analytics/${orgId}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!alive) return;
        if (!res.ok) setState({ orgId, data: null, error: body.error || 'Could not load usage.' });
        else setState({ orgId, data: body as UsageResponse, error: '' });
      })
      .catch(() => {
        if (alive) setState({ orgId, data: null, error: 'Could not load usage.' });
      });
    return () => {
      alive = false;
    };
  }, [orgId]);

  if (state.orgId !== orgId) return <p className={styles.muted}>Loading…</p>;
  if (state.error || !state.data) return <div className={styles.error}>{state.error || 'Could not load usage.'}</div>;
  const u = state.data.usage;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className={styles.stats}>
        {([
          ['Employees', u.employees.total],
          ['Active today', u.employees.active1d],
          ['Active 7 days', u.employees.active7d],
          ['Active 30 days', u.employees.active30d],
          ['Records created (30d)', u.recordsLast30],
          ['Logins (30d)', u.loginsLast30]
        ] as [string, number][]).map(([label, value]) => (
          <div key={label} className={styles.stat}>
            <div className={styles.statValue}>{fmt(value)}</div>
            <div className={styles.statLabel}>{label}</div>
          </div>
        ))}
      </div>

      <section className={styles.card} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 24 }}>
        <DailyBarChart title="Records created per day" unit="records" points={u.daily.map((d) => ({ day: d.day, value: d.records }))} />
        <DailyBarChart title="Successful logins per day" unit="logins" points={u.daily.map((d) => ({ day: d.day, value: d.logins }))} />
      </section>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 20 }}>
        <section className={styles.card}>
          <h2 className={styles.section}>Features</h2>
          <table className={styles.table}>
            <thead><tr><th>Module</th><th>Created (30d)</th><th>All time</th></tr></thead>
            <tbody>
              {u.modules.map((m) => (
                <tr key={m.key}>
                  <td>{m.name}</td>
                  <td>{m.last30 === 0 ? <span className={styles.muted}>Unused</span> : fmt(m.last30)}</td>
                  <td className={styles.muted}>{fmt(m.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className={styles.card}>
          <h2 className={styles.section}>Employees by department</h2>
          <table className={styles.table}>
            <thead><tr><th>Department</th><th>Employees</th><th>Active 30d</th></tr></thead>
            <tbody>
              {u.employees.byDepartment.length === 0 && <tr><td colSpan={3} className={styles.muted}>No employees.</td></tr>}
              {u.employees.byDepartment.map((d) => (
                <tr key={d.name}><td>{d.name}</td><td>{fmt(d.total)}</td><td>{fmt(d.active30d)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
      <p className={styles.muted}>
        Active = a successful sign-in in the window. As of {new Date(state.data.generatedAt).toLocaleString('en-IN')} (refreshed every 5 minutes).
      </p>
    </div>
  );
}
