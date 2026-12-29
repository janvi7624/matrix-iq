'use client';

import { useState } from 'react';
import Link from '@/components/ui/AppLink';
import { CalendarCheck, CheckSquare, Phone, Square, Users } from 'lucide-react';
import RowActions from '@/components/ui/RowActions';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/ToastProvider';
import {
  ACTIVITY_TYPE_LABEL,
  RELATED_LABEL,
  formatDay,
  formatTime,
  fullName,
  isActivityOverdue,
  type Activity,
  type ActivityType,
  type CrmData,
  type RelatedType
} from './data';
import { crm } from './store';
import { ActivityForm } from './forms';
import { Pill } from './ui';
import s from './crm.module.css';

export const RECORD_HREF: Record<RelatedType, string> = { lead: '/crm/leads', contact: '/crm/contacts', account: '/crm/accounts', deal: '/crm/deals' };

/** Name and link of the record an activity belongs to; null when it was deleted. */
export function relatedRecord(data: CrmData, related: Activity['related']): { label: string; href: string; type: RelatedType } | null {
  if (!related) return null;
  const { type, id } = related;
  let label: string | undefined;
  if (type === 'lead') {
    const l = data.leads.find((x) => x.id === id);
    label = l && fullName(l);
  } else if (type === 'contact') {
    const c = data.contacts.find((x) => x.id === id);
    label = c && fullName(c);
  } else if (type === 'account') label = data.accounts.find((x) => x.id === id)?.name;
  else label = data.deals.find((x) => x.id === id)?.name;
  return label ? { label, href: `${RECORD_HREF[type]}/${id}`, type } : null;
}

export const ACTIVITY_ICON: Record<ActivityType, typeof Phone> = { task: CheckSquare, call: Phone, meeting: Users };
const ACTIVITY_BG: Record<ActivityType, [string, string]> = {
  task: ['var(--mx-blue-50, #eff6ff)', 'var(--mx-blue-800, #1e40af)'],
  call: ['var(--mx-green-50, #f0fdf4)', 'var(--mx-green-800, #166534)'],
  meeting: ['var(--mx-violet-50, #f5f3ff)', 'var(--mx-violet-800, #5b21b6)']
};

export function ActivityTypeIcon({ type }: { type: ActivityType }) {
  const Icon = ACTIVITY_ICON[type];
  const [bg, fg] = ACTIVITY_BG[type];
  return (
    <span className={s.feedIcon} style={{ background: bg, color: fg }} title={ACTIVITY_TYPE_LABEL[type]}>
      <Icon size={15} aria-hidden />
    </span>
  );
}

/** Confirm, delete, toast. Returns true when the records were deleted. */
export function useCrmDelete() {
  const confirm = useConfirm();
  const toast = useToast();
  return async (collection: Parameters<typeof crm.remove>[0], ids: string[], what: string, extra = ''): Promise<boolean> => {
    if (!ids.length) return false;
    const ok = await confirm({
      title: `Delete ${ids.length === 1 ? what : `${ids.length} ${what}s`}`,
      message: `${ids.length === 1 ? `This ${what} is` : `These ${ids.length} ${what}s are`} deleted from this browser's demo data.${extra ? ` ${extra}` : ''} This can't be undone.`,
      confirmLabel: 'Delete',
      danger: true
    });
    if (!ok) return false;
    crm.remove(collection, ids);
    toast.success(ids.length === 1 ? `${what[0].toUpperCase()}${what.slice(1)} deleted` : `${ids.length} ${what}s deleted`);
    return true;
  };
}

/**
 * Activity timeline for a record (or the dashboard): complete toggle, edit
 * and delete per row, the related record as a link unless hidden.
 */
export function ActivityFeed({ data, activities, showRelated = true, empty = 'No activities yet.' }: { data: CrmData; activities: Activity[]; showRelated?: boolean; empty?: string }) {
  const [editing, setEditing] = useState<Activity | null>(null);
  const remove = useCrmDelete();
  const toast = useToast();
  if (!activities.length) return <p className={s.muted}>{empty}</p>;
  const users = data.settings.users;
  return (
    <>
      <ul className={s.feed}>
        {activities.map((a) => {
          const rel = showRelated ? relatedRecord(data, a.related) : null;
          const overdue = isActivityOverdue(a);
          const done = a.status === 'completed';
          return (
            <li key={a.id}>
              <ActivityTypeIcon type={a.type} />
              <div style={{ minWidth: 0 }}>
                <div className={`${s.feedTitle} ${done ? s.done : ''}`}>
                  <button type="button" className={s.linkBtn} style={{ fontSize: 13, color: 'inherit' }} onClick={() => setEditing(a)}>
                    {a.subject}
                  </button>
                </div>
                <div className={s.feedMeta}>
                  {ACTIVITY_TYPE_LABEL[a.type]} · <span className={overdue ? s.overdue : undefined}>{overdue ? 'Overdue · ' : ''}{formatDay(a.dueDate)}{a.dueTime ? `, ${formatTime(a.dueTime)}` : ''}</span>
                  {' · '}
                  {users.find((u) => u.id === a.ownerId)?.name ?? 'Unassigned'}
                  {rel ? (
                    <>
                      {' · '}
                      {RELATED_LABEL[rel.type]}:{' '}
                      <Link href={rel.href} className={s.link}>{rel.label}</Link>
                    </>
                  ) : null}
                  {a.priority === 'high' && !done ? <> · <Pill tone="danger">High</Pill></> : null}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <button
                  type="button"
                  className={s.iconBtn}
                  onClick={() => {
                    crm.toggleActivity(a.id);
                    toast.success(done ? 'Reopened' : 'Marked complete');
                  }}
                  aria-label={done ? `Reopen ${a.subject}` : `Mark ${a.subject} complete`}
                  title={done ? 'Reopen' : 'Mark complete'}
                >
                  {done ? <CheckSquare size={16} color="#16a34a" /> : <Square size={16} />}
                </button>
                <RowActions
                  label={`Actions for ${a.subject}`}
                  maxInline={0}
                  actions={[
                    { key: 'edit', label: 'Edit', onClick: () => setEditing(a) },
                    { key: 'delete', label: 'Delete', destructive: true, onClick: () => void remove('activities', [a.id], 'activity') }
                  ]}
                />
              </div>
            </li>
          );
        })}
      </ul>
      {editing ? <ActivityForm data={data} activity={editing} onClose={() => setEditing(null)} onSaved={(_, m) => { setEditing(null); toast.success(m); }} /> : null}
    </>
  );
}

/** "Log a call / New task / Schedule meeting" for one record. */
export function ActivityQuickAdd({ data, related }: { data: CrmData; related: { type: RelatedType; id: string } }) {
  const [type, setType] = useState<ActivityType | null>(null);
  const toast = useToast();
  return (
    <>
      <div className={s.toolbar}>
        <button type="button" className={s.linkBtn} onClick={() => setType('call')}><Phone size={12} aria-hidden /> Log a call</button>
        <button type="button" className={s.linkBtn} onClick={() => setType('task')}><CheckSquare size={12} aria-hidden /> New task</button>
        <button type="button" className={s.linkBtn} onClick={() => setType('meeting')}><CalendarCheck size={12} aria-hidden /> Schedule meeting</button>
      </div>
      {type ? <ActivityForm data={data} defaults={{ type, related }} onClose={() => setType(null)} onSaved={(_, m) => { setType(null); toast.success(m); }} /> : null}
    </>
  );
}

/** Activities of a record, newest due date first, open ones on top. */
export function activitiesFor(data: CrmData, type: RelatedType, ids: string | string[]): Activity[] {
  const set = new Set(Array.isArray(ids) ? ids : [ids]);
  return data.activities
    .filter((a) => a.related?.type === type && set.has(a.related.id))
    .sort((a, b) => (a.status === b.status ? b.dueDate.localeCompare(a.dueDate) : a.status === 'open' ? -1 : 1));
}

/** Plain-text CSV download of a table (used by list views and reports). */
export function downloadCsv(filename: string, header: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    const t = String(v ?? '');
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const csv = [header, ...rows].map((r) => r.map(esc).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
