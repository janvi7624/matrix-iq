'use client';

import { useMemo, useState } from 'react';
import { Building2, Search } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { Avatar, EmptyState, StatusBadge } from './ui';
import styles from './platform.module.css';

export interface OrganizationListRow {
  id: string;
  name: string;
  legalName: string;
  slug: string;
  status: string;
  plan: string;
  users: number;
  loginUrl: string;
  createdAt: string;
}

const FILTERS = ['all', 'active', 'trial', 'suspended', 'cancelled'] as const;

export default function OrganizationsTable({ rows }: { rows: OrganizationListRow[] }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<(typeof FILTERS)[number]>('all');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => (status === 'all' || r.status === status) && (!q || `${r.name} ${r.legalName} ${r.slug} ${r.plan}`.toLowerCase().includes(q)));
  }, [rows, query, status]);

  return (
    <section className={styles.sectionCard}>
      <div className={styles.sectionHead}>
        <div className={styles.toolbar} style={{ flex: 1 }}>
          <label className={styles.search}>
            <Search size={16} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name, short name or plan" aria-label="Search organizations" />
          </label>
          <div className={styles.segmented} role="group" aria-label="Filter by status">
            {FILTERS.map((f) => (
              <button key={f} type="button" aria-pressed={status === f} onClick={() => setStatus(f)}>
                {f}{f !== 'all' ? ` (${rows.filter((r) => r.status === f).length})` : ''}
              </button>
            ))}
          </div>
        </div>
        <span className={styles.muted}>{shown.length} of {rows.length}</span>
      </div>
      {shown.length === 0 ? (
        <EmptyState icon={Building2} title="No organizations match" text="Try another search or status." />
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr><th>Organization</th><th>Plan</th><th>Status</th><th className={styles.num}>Employees</th><th>Sign-in address</th><th>Created</th></tr>
            </thead>
            <tbody>
              {shown.map((o) => (
                <tr key={o.id}>
                  <td>
                    <Link href={`/platform/organizations/${o.id}`} className={styles.cellMain}>
                      <Avatar name={o.name} large />
                      <span className={styles.cellText}>
                        <span>{o.name}</span>
                        <span className={styles.muted} style={{ fontWeight: 500 }}>{o.legalName || o.slug}</span>
                      </span>
                    </Link>
                  </td>
                  <td>{o.plan ? <span className={styles.chip}>{o.plan}</span> : <span className={styles.muted}>—</span>}</td>
                  <td><StatusBadge status={o.status} /></td>
                  <td className={styles.num}><strong>{o.users}</strong></td>
                  <td><span className={styles.code}>{o.loginUrl.replace(/^https?:\/\//, '')}</span></td>
                  <td className={styles.muted}>{new Date(o.createdAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
