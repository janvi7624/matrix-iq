'use client';

import { useMemo, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import SearchInput from '@/components/ui/SearchInput';
import { StageBar } from '@/components/customization/parts';
import type { CustomizationPriority, CustomizationStatus } from '@/lib/platform/customizationRules';
import { formatDay, formatInr, PLATFORM_GUIDE } from '@/lib/platform/customizationGuide';
import { CustomizationStatusBadge } from './CustomizationStatusBadge';
import LinkRow from './LinkRow';
import { EmptyState } from './ui';
import styles from './platform.module.css';

export interface CustomizationRow {
  id: string;
  number: string;
  title: string;
  category: string;
  organizationName: string;
  fromClient: boolean;
  priority: CustomizationPriority;
  status: CustomizationStatus;
  /** One-time price with GST; null = not set yet. */
  price: number | null;
  monthly: number;
  eta: string | null;
  updatedAt: string;
}

export default function CustomizationsTable({ rows, canManage }: { rows: CustomizationRow[]; canManage: boolean }) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? rows.filter((r) => `${r.title} ${r.number} ${r.organizationName} ${r.category}`.toLowerCase().includes(q)) : rows;
  }, [rows, query]);
  if (!rows.length) return <EmptyState icon={ClipboardList} title="No requests here" text="Requests from organizations appear here as soon as they are sent." />;
  return (
    <>
      <div style={{ padding: '14px 20px' }}>
        <SearchInput value={query} onChange={setQuery} placeholder="Search by title, number or organization" aria-label="Search requests" />
      </div>
      {shown.length === 0 ? (
        <EmptyState icon={ClipboardList} title="Nothing matches your search" text="Try another word, or clear the search." />
      ) : (
        <div className={styles.tableWrap}>
          <table className={`${styles.table} ${styles.orgTable}`}>
            <thead><tr><th>Request</th><th>Organization</th><th>Status</th><th>What to do next</th><th>Price</th><th>Delivery date</th><th>Updated</th><th className={styles.actionsCell}><span className="mx-sr-only">Actions</span></th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <LinkRow key={r.id} href={`/platform/customizations/${r.id}`} label={`${r.number} ${r.title}`} canEdit={canManage}>
                  <td>
                    <strong>{r.title}</strong>{' '}
                    {(r.priority === 'urgent' || r.priority === 'high') && <span className={`${styles.chip} ${r.priority === 'urgent' ? styles.level_critical : styles.level_warning}`}>{r.priority}</span>}
                    <div className={styles.muted}>{[r.number, r.category, r.fromClient ? 'sent by the client' : ''].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td>{r.organizationName}</td>
                  <td><div className={styles.statusCell}><CustomizationStatusBadge status={r.status} /><StageBar status={r.status} side="platform" /></div></td>
                  <td>{PLATFORM_GUIDE[r.status].short}</td>
                  <td>{r.price === null ? <span className={styles.muted}>Not set</span> : formatInr(r.price)}{r.monthly > 0 && <div className={styles.muted}>+ {formatInr(r.monthly)} a month</div>}</td>
                  <td>{formatDay(r.eta) || <span className={styles.muted}>Not set</span>}</td>
                  <td className={styles.muted}>{formatDay(r.updatedAt)}</td>
                </LinkRow>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
