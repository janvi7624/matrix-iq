'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Pencil } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import CommonChip from '@/components/ui/CommonChip';
import { USER_SETUP_ISSUE_LABEL, type UserSetupIssueRow } from '@/lib/userSetupIssues';
import styles from './userSetupIssuesPanel.module.css';

interface UserSetupIssuesPanelProps {
  /** Any value that changes whenever the directory reloads — re-fetches the list after an edit. */
  refreshKey: unknown;
  /** Whether this viewer may open the edit dialog for that user. */
  canEdit: (userId: string) => boolean;
  onEdit: (userId: string) => void;
}

function fetchSetupIssues(): Promise<UserSetupIssueRow[]> {
  return fetch('/api/admin/users/setup-issues')
    .then((r) => (r.ok ? r.json() : []))
    .catch(() => []);
}

// Warning panel at the top of the Employee Directory: active internal users
// whose requests would route to nobody (no department and/or no reporting
// manager). Hidden entirely when there is nothing to fix. Admin / Super Admin
// only — the page decides whether to render it, the API enforces it.
export default function UserSetupIssuesPanel({ refreshKey, canEdit, onEdit }: UserSetupIssuesPanelProps) {
  const [rows, setRows] = useState<UserSetupIssueRow[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchSetupIssues().then((data) => {
      if (!cancelled) setRows(Array.isArray(data) ? data : []);
    });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  if (!rows.length) return null;

  const count = rows.length;
  return (
    <section className={styles.panel} aria-label="Users that need attention">
      <button type="button" className={styles.header} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="userSetupIssuesList">
        <AlertTriangle size={16} className={styles.icon} aria-hidden />
        <span className={styles.title}>
          {count} {count === 1 ? 'user needs' : 'users need'} attention
        </span>
        <span className={styles.hint}>No department or reporting manager — their requests route to nobody.</span>
        {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
      </button>
      {open && (
        <ul id="userSetupIssuesList" className={styles.list}>
          {rows.map((row) => (
            <li key={row.id} className={styles.row}>
              <div className={styles.who}>
                <span className={styles.name}>{row.name}</span>
                <span className={styles.meta}>
                  @{row.username} · {row.department || 'No department'}
                </span>
              </div>
              <div className={styles.issues}>
                {row.issues.map((issue) => (
                  <CommonChip key={issue} size="sm" tone="warning" label={USER_SETUP_ISSUE_LABEL[issue]} />
                ))}
              </div>
              <div className={styles.action}>
                {canEdit(row.id) ? (
                  <CommonButton variant="secondary" size="sm" leadingIcon={<Pencil size={14} />} onClick={() => onEdit(row.id)}>
                    Fix
                  </CommonButton>
                ) : (
                  <CommonButton variant="secondary" size="sm" href={`/admin/users/${row.id}`}>
                    View profile
                  </CommonButton>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
