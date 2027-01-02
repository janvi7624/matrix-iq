'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2 } from 'lucide-react';
import Dropdown from '@/components/ui/Dropdown';
import FilterBar from '@/components/ui/FilterBar';
import SearchInput from '@/components/ui/SearchInput';
import { EmptyState, OrgLogo, StatusBadge, statusLabel } from './ui';
import OrgActions from './OrgActions';
import styles from './platform.module.css';

export interface OrganizationListRow {
  id: string;
  name: string;
  legalName: string;
  slug: string;
  status: string;
  /** '' = none yet. */
  subscription: string;
  users: number;
  loginUrl: string;
  createdAt: string;
  /** "Trial ends in 5 days"; null when there is no end date to show. */
  service: string | null;
  /** Uploaded logo, or null to show the organization's initials. */
  logoUrl: string | null;
  /** The home organization (NANTA): can't be paused or deleted. */
  isHome: boolean;
  /** Deleted organizations stay listed (greyed out); when and by whom, if recorded. */
  deletedAt: string | null;
  deletedBy: string | null;
}

const FILTERS = ['all', 'active', 'trial', 'suspended', 'cancelled', 'deleted'] as const;

const formatDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium' });

export default function OrganizationsTable({ rows, canManage }: { rows: OrganizationListRow[]; canManage: boolean }) {
  const router = useRouter();
  const open = (id: string) => router.push(`/platform/organizations/${id}`);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<(typeof FILTERS)[number]>('all');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => (status === 'all' || r.status === status) && (!q || `${r.name} ${r.legalName} ${r.slug} ${r.subscription}`.toLowerCase().includes(q)))
      // Deleted organizations last, so the ones in use stay on top.
      .sort((a, b) => Number(a.status === 'deleted') - Number(b.status === 'deleted'));
  }, [rows, query, status]);

  return (
    <section className={styles.sectionCard}>
      <div className={styles.sectionHead}>
        <FilterBar className={styles.filterBar}>
          <SearchInput value={query} onChange={setQuery} placeholder="Search by name, short name or subscription" aria-label="Search organizations" />
          <Dropdown
            value={status}
            onChange={(v) => setStatus((v || 'all') as (typeof FILTERS)[number])}
            clearable={false}
            label="Status"
            ariaLabel="Filter by status"
            options={FILTERS.map((f) => ({
              value: f,
              label: f === 'all' ? 'All statuses' : statusLabel(f),
              count: f === 'all' ? rows.length : rows.filter((r) => r.status === f).length
            }))}
          />
        </FilterBar>
        <span className={styles.muted}>Showing {shown.length} of {rows.length}</span>
      </div>
      {shown.length === 0 ? (
        <EmptyState icon={Building2} title="No organizations match" text="Try another search or status." />
      ) : (
        <div className={styles.tableWrap}>
          <table className={`${styles.table} ${styles.orgTable}`}>
            <thead>
              <tr>
                <th>Organization</th>
                <th>Subscription</th>
                <th>Status</th>
                <th className={styles.num}>Employees</th>
                <th>Sign-in address</th>
                <th>Created</th>
                <th className={styles.actionsCell}><span className="mx-sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((o) => (
                <tr
                  key={o.id}
                  className={`${styles.clickRow} ${o.status === 'deleted' ? styles.rowDeleted : ''}`}
                  onClick={() => open(o.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open(o.id); }}
                  tabIndex={0}
                  aria-label={`Open ${o.name}`}
                >
                  <td>
                    <div className={styles.cellMain}>
                      <OrgLogo name={o.name} logoUrl={o.logoUrl} />
                      <div className={styles.cellText}>
                        <span className={styles.orgName} title={o.name}>{o.name}</span>
                        <span className={styles.orgSub} title={o.legalName || o.slug}>{o.legalName || o.slug}</span>
                      </div>
                    </div>
                  </td>
                  <td>{o.subscription ? <span className={styles.chip}>{o.subscription}</span> : <span className={styles.muted}>—</span>}</td>
                  <td>
                    <div className={styles.statusCell}>
                      <StatusBadge status={o.status} />
                      {o.service && <span className={styles.muted}>{o.service}</span>}
                      {o.status === 'deleted' && o.deletedAt && (
                        <span className={styles.muted} title={o.deletedBy ? `Deleted by ${o.deletedBy}` : undefined}>
                          {formatDate(o.deletedAt)}{o.deletedBy ? ` · ${o.deletedBy}` : ''}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className={styles.num}><strong>{o.users}</strong></td>
                  <td>
                    {o.status === 'deleted' ? (
                      <span className={styles.muted}>No sign-in</span>
                    ) : (
                      <span className={styles.code}>{o.loginUrl.replace(/^https?:\/\//, '')}</span>
                    )}
                  </td>
                  <td className={styles.muted}>{formatDate(o.createdAt)}</td>
                  <td className={styles.actionsCell}>
                    <OrgActions org={o} isHome={o.isHome} canManage={canManage} variant="row" onChanged={() => router.refresh()} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
