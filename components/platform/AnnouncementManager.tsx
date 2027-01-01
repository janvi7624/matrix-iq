'use client';

import { useState } from 'react';
import {
  ANNOUNCEMENT_LEVELS,
  BODY_MAX,
  TITLE_MAX,
  type AnnouncementAudience,
  type AnnouncementLevel,
  type AnnouncementRecord,
  type AnnouncementState
} from '@/lib/platform/announcementRules';
import styles from './platform.module.css';
import Select from '@/components/ui/Select';
import { useConfirm } from '@/components/ui/ConfirmDialog';

type Row = AnnouncementRecord & { state: AnnouncementState };

interface Option {
  id: string;
  name: string;
}

interface FormState {
  title: string;
  body: string;
  level: AnnouncementLevel;
  audience: AnnouncementAudience;
  audienceIds: string[];
  /** datetime-local values (browser time zone); blank start = now. */
  startsAt: string;
  endsAt: string;
  active: boolean;
}

const EMPTY: FormState = { title: '', body: '', level: 'info', audience: 'all', audienceIds: [], startsAt: '', endsAt: '', active: true };

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** ISO → datetime-local value in the browser's time zone. */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInput(value: string): string {
  if (!value) return '';
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d.toISOString() : value;
}

function formatWhen(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
}

function formFrom(a: Row): FormState {
  return {
    title: a.title,
    body: a.body,
    level: a.level,
    audience: a.audience,
    audienceIds: a.audience_ids,
    startsAt: toLocalInput(a.starts_at),
    endsAt: toLocalInput(a.ends_at),
    active: a.active
  };
}

async function send(url: string, method: string, body?: unknown): Promise<{ ok: boolean; data: { announcements?: Row[]; error?: string } }> {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, data };
}

export default function AnnouncementManager({
  initial,
  organizations,
  plans,
  canManage
}: {
  initial: Row[];
  organizations: Option[];
  plans: Option[];
  canManage: boolean;
}) {
  const confirm = useConfirm();
  const [rows, setRows] = useState<Row[]>(initial);
  const [editing, setEditing] = useState<string | null>(null); // 'new' or an id
  const [form, setForm] = useState<FormState>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const orgName = new Map(organizations.map((o) => [o.id, o.name]));
  const planName = new Map(plans.map((p) => [p.id, p.name]));

  function audienceText(a: Row): string {
    if (a.audience === 'all') return 'All organizations';
    const names = a.audience_ids.map((id) => (a.audience === 'plans' ? planName.get(id) : orgName.get(id)) || id);
    return `${a.audience === 'plans' ? 'Earlier subscriptions' : 'Organizations'}: ${names.join(', ')}`;
  }

  function startNew() {
    setForm(EMPTY);
    setEditing('new');
    setError('');
  }

  function startEdit(a: Row) {
    setForm(formFrom(a));
    setEditing(a.id);
    setError('');
  }

  function toggleTarget(id: string) {
    setForm((f) => ({ ...f, audienceIds: f.audienceIds.includes(id) ? f.audienceIds.filter((x) => x !== id) : [...f.audienceIds, id] }));
  }

  async function run(action: () => Promise<{ ok: boolean; data: { announcements?: Row[]; error?: string } }>, onOk?: () => void) {
    setBusy(true);
    setError('');
    const result = await action().catch(() => ({ ok: false, data: { error: 'Network error.' } as { announcements?: Row[]; error?: string } }));
    setBusy(false);
    if (!result.ok) {
      setError(result.data.error || 'Something went wrong.');
      return;
    }
    if (result.data.announcements) setRows(result.data.announcements);
    onOk?.();
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    const payload = {
      title: form.title,
      body: form.body,
      level: form.level,
      audience: form.audience,
      audienceIds: form.audience === 'all' ? [] : form.audienceIds,
      startsAt: fromLocalInput(form.startsAt),
      endsAt: fromLocalInput(form.endsAt),
      active: form.active
    };
    const isNew = editing === 'new';
    run(() => send(isNew ? '/api/platform/announcements' : `/api/platform/announcements/${editing}`, isNew ? 'POST' : 'PATCH', payload), () => setEditing(null));
  }

  function setActive(a: Row, active: boolean) {
    run(() => send(`/api/platform/announcements/${a.id}`, 'PATCH', { active }));
  }

  async function remove(a: Row) {
    if (!(await confirm({ title: 'Delete announcement?', message: `Delete the announcement “${a.title}”?`, confirmLabel: 'Delete', danger: true }))) return;
    run(() => send(`/api/platform/announcements/${a.id}`, 'DELETE'), () => {
      if (editing === a.id) setEditing(null);
    });
  }

  const targets = form.audience === 'plans' ? plans : form.audience === 'organizations' ? organizations : [];

  return (
    <>
      {canManage && editing === null && (
        <div>
          <button type="button" className={styles.primary} onClick={startNew}>+ New announcement</button>
        </div>
      )}

      {canManage && editing !== null && (
        <section className={styles.card}>
          <form className={styles.form} onSubmit={save}>
            <div className={styles.section}>{editing === 'new' ? 'New announcement' : 'Edit announcement'}</div>
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label htmlFor="ann-title">Title</label>
              <input id="ann-title" value={form.title} maxLength={TITLE_MAX} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
            </div>
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label htmlFor="ann-body">Message</label>
              <textarea id="ann-body" rows={4} value={form.body} maxLength={BODY_MAX} onChange={(e) => setForm({ ...form, body: e.target.value })} />
            </div>
            <div className={styles.field}>
              <label htmlFor="ann-level">Level</label>
              <Select id="ann-level" value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value as AnnouncementLevel })}>
                {ANNOUNCEMENT_LEVELS.map((l) => <option key={l} value={l}>{l[0].toUpperCase() + l.slice(1)}</option>)}
              </Select>
            </div>
            <div className={styles.field}>
              <label htmlFor="ann-audience">Audience</label>
              <Select id="ann-audience" value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value as AnnouncementAudience, audienceIds: [] })}>
                <option value="all">All organizations</option>
                {/* Only on announcements made before module-based pricing. */}
                {form.audience === 'plans' && <option value="plans">Earlier subscriptions</option>}
                <option value="organizations">Chosen organizations</option>
              </Select>
            </div>
            {form.audience !== 'all' && (
              <div className={`${styles.field} ${styles.fieldWide}`}>
                <label>{form.audience === 'plans' ? 'Earlier subscriptions' : 'Organizations'}</label>
                <div className={styles.checkList}>
                  {targets.map((t) => (
                    <label key={t.id}>
                      <input type="checkbox" checked={form.audienceIds.includes(t.id)} onChange={() => toggleTarget(t.id)} />
                      {t.name}
                    </label>
                  ))}
                  {targets.length === 0 && <span className={styles.muted}>Nothing to choose from.</span>}
                </div>
              </div>
            )}
            <div className={styles.field}>
              <label htmlFor="ann-start">Starts</label>
              <input id="ann-start" type="datetime-local" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
              <span className={styles.hint}>Blank = now.</span>
            </div>
            <div className={styles.field}>
              <label htmlFor="ann-end">Ends</label>
              <input id="ann-end" type="datetime-local" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} />
              <span className={styles.hint}>Blank = until deactivated.</span>
            </div>
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label>
                <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Active
              </label>
            </div>
            {error && <div className={styles.error}>{error}</div>}
            <div className={styles.actions}>
              <button type="button" className={styles.secondary} onClick={() => setEditing(null)} disabled={busy}>Cancel</button>
              <button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
            </div>
          </form>
        </section>
      )}

      {error && editing === null && <div className={styles.error}>{error}</div>}

      <section className={styles.card}>
        <table className={styles.table}>
          <thead>
            <tr><th>Announcement</th><th>Level</th><th>Audience</th><th>Window</th><th>Status</th>{canManage && <th />}</tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={canManage ? 6 : 5} className={styles.muted}>No announcements yet.</td></tr>}
            {rows.map((a) => (
              <tr key={a.id}>
                <td>
                  <strong>{a.title}</strong>
                  {a.body && <div className={`${styles.muted} ${styles.preWrap}`}>{a.body.length > 200 ? `${a.body.slice(0, 200)}…` : a.body}</div>}
                  <div className={styles.muted}>by {a.created_by || '—'}</div>
                </td>
                <td><span className={`${styles.badge} ${styles[`level_${a.level}`] || ''}`}>{a.level}</span></td>
                <td className={styles.muted}>{audienceText(a)}</td>
                <td className={styles.muted}>
                  {formatWhen(a.starts_at)}
                  <br />→ {a.ends_at ? formatWhen(a.ends_at) : 'no end'}
                </td>
                <td><span className={`${styles.badge} ${styles[`state_${a.state}`] || ''}`}>{a.state}</span></td>
                {canManage && (
                  <td>
                    <div className={styles.rowActions}>
                      <button type="button" className={styles.smallBtn} onClick={() => startEdit(a)} disabled={busy}>Edit</button>
                      <button type="button" className={styles.smallBtn} onClick={() => setActive(a, !a.active)} disabled={busy}>{a.active ? 'Deactivate' : 'Activate'}</button>
                      <button type="button" className={`${styles.smallBtn} ${styles.dangerBtn}`} onClick={() => remove(a)} disabled={busy}>Delete</button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
