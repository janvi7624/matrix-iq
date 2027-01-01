'use client';

import { FormEvent, useEffect, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, Pencil, RefreshCw } from 'lucide-react';
import Modal from '../ui/Modal';
import { Section, StatusBadge } from './ui';
import styles from './platform.module.css';

// Organization → Overview → "Admin sign-in": the organization's Admin / Super
// Admin accounts with their sign-in IDs. Platform owners and admins can change
// a username or set a new password. Existing passwords are stored as one-way
// hashes and can't be shown — a new one is shown once, here, after it is set.

interface Admin {
  id: string;
  username: string;
  name: string;
  email: string;
  roleLabel: string;
  status: string;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={styles.iconBtn}
      title={`Copy ${label}`}
      aria-label={`Copy ${label}`}
      onClick={() => {
        navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
}

function AdminEditor({ orgId, slug, admin, onDone, onCancel }: { orgId: string; slug: string; admin: Admin; onDone: (a: Admin, password: string | null) => void; onCancel: () => void }) {
  const [username, setUsername] = useState(admin.username);
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [generate, setGenerate] = useState(false);
  const [mustChange, setMustChange] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const settingPassword = generate || password !== '';
    const response = await fetch(`/api/platform/organizations/${orgId}/admins/${admin.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username,
        ...(generate ? { generate: true } : password ? { password } : {}),
        ...(settingPassword ? { mustChangePassword: mustChange } : {})
      })
    }).catch(() => null);
    const data = await response?.json().catch(() => ({}));
    setBusy(false);
    if (!response?.ok) {
      setError(data?.error || 'Could not save.');
      return;
    }
    onDone(data.admin, data.newPassword ?? null);
  }

  return (
    <form className={`${styles.form} ${styles.adminEditor}`} onSubmit={save} noValidate>
      {error && <div className={styles.error}>{error}</div>}
      <div className={styles.field}>
        <label htmlFor={`u-${admin.id}`}>Username (sign-in ID)</label>
        <input id={`u-${admin.id}`} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
        {slug !== 'nanta' && <span className={styles.hint}>Always starts with <strong>{slug}.</strong> — added for you if left out.</span>}
      </div>
      <div className={styles.field}>
        <label htmlFor={`p-${admin.id}`}>New password</label>
        <div className={styles.inlineRow}>
          <input
            id={`p-${admin.id}`}
            type={show ? 'text' : 'password'}
            value={generate ? '' : password}
            placeholder={generate ? 'A strong password will be generated' : 'Leave empty to keep the current one'}
            onChange={(e) => setPassword(e.target.value)}
            disabled={generate}
            autoComplete="new-password"
          />
          {!generate && (
            <button type="button" className={styles.iconBtn} onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} title={show ? 'Hide' : 'Show'}>
              {show ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          )}
        </div>
        <label className={styles.checkLine}>
          <input type="checkbox" checked={generate} onChange={(e) => setGenerate(e.target.checked)} /> Generate one for me
        </label>
        <span className={styles.hint}>At least 8 characters. It is emailed to {admin.email || 'the admin'} and signs them out of other devices.</span>
      </div>
      {(generate || password) && (
        <label className={`${styles.checkLine} ${styles.fieldWide}`}>
          <input type="checkbox" checked={mustChange} onChange={(e) => setMustChange(e.target.checked)} /> Ask them to choose their own password at next sign-in
        </label>
      )}
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}

export default function OrgAdminsCard({ orgId, slug, loginUrl, canEdit }: { orgId: string; slug: string; loginUrl: string; canEdit: boolean }) {
  const [admins, setAdmins] = useState<Admin[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<{ username: string; password: string } | null>(null);

  useEffect(() => {
    fetch(`/api/platform/organizations/${orgId}/admins`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => setAdmins(d.admins))
      .catch(() => setError('Could not load the admin accounts.'));
  }, [orgId]);

  function done(updated: Admin, password: string | null) {
    setAdmins((list) => (list ?? []).map((a) => (a.id === updated.id ? updated : a)));
    setEditing(null);
    setRevealed(password ? { username: updated.username, password } : null);
  }

  return (
    <Section title="Admin sign-in" icon={KeyRound} description="The accounts that manage this organization. Passwords are stored encrypted and can't be viewed — set a new one if it was lost.">
      {revealed && (
        <div className={styles.success} style={{ marginBottom: 14 }}>
          <strong>New password set — copy it now, it won&apos;t be shown again.</strong>
          <div className={styles.credRow}>Sign-in address <span className={styles.code}>{loginUrl}</span><CopyButton value={loginUrl} label="sign-in address" /></div>
          <div className={styles.credRow}>Username <span className={styles.code}>{revealed.username}</span><CopyButton value={revealed.username} label="username" /></div>
          <div className={styles.credRow}>Password <span className={styles.code}>{revealed.password}</span><CopyButton value={revealed.password} label="password" /></div>
          <button type="button" className={styles.smallBtn} style={{ alignSelf: 'flex-start' }} onClick={() => setRevealed(null)}>Done</button>
        </div>
      )}
      {error && <div className={styles.error}>{error}</div>}
      {!admins && !error && <p className={styles.muted}>Loading…</p>}
      {admins && admins.length === 0 && <p className={styles.muted}>This organization has no admin accounts.</p>}
      {admins && admins.length > 0 && (
        <div className={styles.adminList}>
          {admins.map((a) => (
            <div key={a.id} className={styles.adminItem}>
              <div className={styles.adminHead}>
                <div className={styles.cellText}>
                  <span className={styles.orgName}>{a.name || a.username}</span>
                  <span className={styles.orgSub}>{a.roleLabel}{a.email ? ` · ${a.email}` : ''}</span>
                </div>
                <div className={styles.inlineRow}>
                  {a.status !== 'active' && <StatusBadge status={a.status} />}
                  {canEdit && (
                    <button type="button" className={styles.smallBtn} onClick={() => { setEditing(a.id); setRevealed(null); }}>
                      <Pencil size={13} style={{ marginRight: 5, verticalAlign: '-2px' }} />Edit
                    </button>
                  )}
                </div>
              </div>
              <dl className={styles.dl}>
                <dt>Username (sign-in ID)</dt>
                <dd><span className={styles.credRow}><span className={styles.code}>{a.username}</span><CopyButton value={a.username} label="username" /></span></dd>
                <dt>Password</dt>
                <dd>
                  <span className={styles.muted}>•••••••• hidden</span>
                  {a.mustChangePassword && <span className={styles.chip} style={{ marginLeft: 8 }}>Must change at next sign-in</span>}
                </dd>
                <dt>Last sign-in</dt>
                <dd>{a.lastLoginAt ? new Date(a.lastLoginAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : <span className={styles.muted}>Never signed in</span>}</dd>
              </dl>
              {editing === a.id && (
                <Modal title={`Edit sign-in for ${a.name || a.username}`} ariaLabel="Edit admin sign-in" size="wide" onClose={() => setEditing(null)}>
                  <AdminEditor orgId={orgId} slug={slug} admin={a} onDone={done} onCancel={() => setEditing(null)} />
                </Modal>
              )}
            </div>
          ))}
        </div>
      )}
      {canEdit && admins && admins.length > 0 && (
        <p className={styles.hint} style={{ marginTop: 10 }}>
          <RefreshCw size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
          Every change is recorded in the Activity tab (the password itself never is).
        </p>
      )}
    </Section>
  );
}
