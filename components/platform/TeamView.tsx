'use client';

import { FormEvent, useState } from 'react';
import type { TeamMember } from '@/lib/platform/team';
import type { PlatformRole } from '@/lib/platform/session';
import styles from './platform.module.css';
import Select from '@/components/ui/Select';
import { fetchWithStepUp } from '@/lib/platform/stepUpClient';
import { useConfirm } from '@/components/ui/ConfirmDialog';

const ROLES: { key: PlatformRole; label: string }[] = [
  { key: 'owner', label: 'Owner' },
  { key: 'admin', label: 'Admin' },
  { key: 'support', label: 'Support' },
  { key: 'billing', label: 'Billing' }
];

export default function TeamView({ team, meId, canManage, roleHelp }: { team: TeamMember[]; meId: string; canManage: boolean; roleHelp: Record<string, string> }) {
  const confirm = useConfirm();
  const [form, setForm] = useState({ email: '', name: '', role: 'admin' as PlatformRole });
  const [secret, setSecret] = useState<{ email: string; password: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function call(url: string, method: string, body: unknown) {
    const response = await fetchWithStepUp(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error || 'Something went wrong.');
    return data;
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await call('/api/platform/team', 'POST', form);
      setSecret({ email: form.email, password: data.password });
      setForm({ email: '', name: '', role: 'admin' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add.');
    } finally {
      setBusy(false);
    }
  }

  async function act(member: TeamMember, body: Record<string, unknown>, confirmText?: string) {
    if (confirmText && !(await confirm({ title: 'Are you sure?', message: confirmText, confirmLabel: 'Yes, continue' }))) return;
    setError('');
    try {
      const data = await call(`/api/platform/team/${member.id}`, 'PATCH', body);
      if (data.password) setSecret({ email: member.email, password: data.password });
      else window.location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update.');
    }
  }

  return (
    <>
      {secret && (
        <div className={styles.success}>
          <strong>Password for {secret.email}</strong>
          <div><span className={styles.code}>{secret.password}</span> — shown once. Send it to them securely; they sign in at /platform/login.</div>
          <div><button type="button" className={styles.secondary} onClick={() => window.location.reload()}>Done</button></div>
        </div>
      )}
      {error && <div className={styles.error}>{error}</div>}

      {canManage && (
        <form className={`${styles.card} ${styles.form}`} onSubmit={add} noValidate>
          <div className={styles.section}>Add a teammate</div>
          <div className={styles.field}>
            <label htmlFor="t-email">Email</label>
            <input id="t-email" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
          </div>
          <div className={styles.field}>
            <label htmlFor="t-name">Name</label>
            <input id="t-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          </div>
          <div className={styles.field}>
            <label htmlFor="t-role">Role</label>
            <Select id="t-role" value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as PlatformRole }))}>
              {ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
            </Select>
            <span className={styles.hint}>{roleHelp[form.role]}</span>
          </div>
          <div className={styles.actions}>
            <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add teammate'}</button>
          </div>
        </form>
      )}

      <section className={styles.card}>
        <table className={styles.table}>
          <thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Two-factor</th><th>Last login</th><th></th></tr></thead>
          <tbody>
            {team.map((m) => (
              <tr key={m.id}>
                <td><strong>{m.name || m.email}</strong><div className={styles.muted}>{m.email}{m.id === meId ? ' · you' : ''}</div></td>
                <td>
                  {canManage ? (
                    <Select auto dropdownSize="sm" value={m.platform_role} onChange={(e) => act(m, { role: e.target.value })} aria-label="Role">
                      {ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                    </Select>
                  ) : (
                    <span style={{ textTransform: 'capitalize' }}>{m.platform_role}</span>
                  )}
                </td>
                <td><span className={`${styles.badge} ${m.status === 'active' ? styles.badge_active : styles.badge_cancelled}`}>{m.status}</span></td>
                <td className={styles.muted}>{m.totp_enabled ? 'On' : 'Off'}</td>
                <td className={styles.muted}>{m.last_login_at ? new Date(m.last_login_at).toLocaleString('en-IN') : 'Never'}</td>
                <td>
                  {canManage && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button type="button" className={styles.secondary} onClick={() => act(m, { action: 'reset-password' }, `Reset the password for ${m.email}?`)}>Reset password</button>
                      {m.totp_enabled && <button type="button" className={styles.secondary} onClick={() => act(m, { action: 'reset-2fa' }, `Turn off two-factor for ${m.email}? They set it up again on next login if required.`)}>Reset 2FA</button>}
                      {m.id !== meId && (
                        <button type="button" className={styles.secondary} onClick={() => act(m, { status: m.status === 'active' ? 'inactive' : 'active' })}>
                          {m.status === 'active' ? 'Deactivate' : 'Reactivate'}
                        </button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
