'use client';

import { FormEvent, useState } from 'react';
import { Info, Mail, Plus, Send, Trash2 } from 'lucide-react';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/ToastProvider';
import { NOTIFICATION_KIND_LABEL, NOTIFICATION_KINDS, type NotificationEmail } from '@/lib/platform/notificationRules';
import { EmptyState, Section } from './ui';
import list from './notifications.module.css';
import styles from './platform.module.css';

async function call(url: string, method: string, body?: unknown): Promise<{ email?: NotificationEmail }> {
  const response = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || 'Something went wrong. Please try again.');
  return data;
}

const said = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong. Please try again.');

/** The addresses every Platform notification is emailed to. `off`: why this server sends no mail. */
export default function NotificationEmails({ initial, off }: { initial: NotificationEmail[]; off: string | null }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [emails, setEmails] = useState(initial);
  const [form, setForm] = useState({ email: '', name: '' });
  const [error, setError] = useState('');
  /** 'add', or the id of the address being tested or removed. */
  const [busy, setBusy] = useState('');

  async function add(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy('add');
    try {
      const { email } = await call('/api/platform/notifications/emails', 'POST', form);
      if (email) setEmails((rows) => [...rows, email]);
      setForm({ email: '', name: '' });
      toast.success('Email added. New notifications will be sent to it.');
    } catch (e) {
      setError(said(e));
    } finally {
      setBusy('');
    }
  }

  async function test(row: NotificationEmail) {
    setBusy(row.id);
    try {
      await call(`/api/platform/notifications/emails/${row.id}/test`, 'POST');
      toast.success(`Test email sent to ${row.email}.`);
    } catch (e) {
      toast.error(said(e));
    } finally {
      setBusy('');
    }
  }

  async function remove(row: NotificationEmail) {
    if (!(await confirm({ title: 'Remove this email?', message: `${row.email} will get no more Platform notifications.`, confirmLabel: 'Remove', danger: true }))) return;
    setBusy(row.id);
    try {
      await call(`/api/platform/notifications/emails/${row.id}`, 'DELETE');
      setEmails((rows) => rows.filter((r) => r.id !== row.id));
      toast.success('Email removed.');
    } catch (e) {
      toast.error(said(e));
    } finally {
      setBusy('');
    }
  }

  return (
    <>
      {off && <div className={styles.notice}><Info size={16} aria-hidden="true" /><span>{off} You can still set up the list.</span></div>}
      <Section icon={Plus} title="Add an email" description="This address gets every Platform notification by email. It can’t sign in or open the Platform.">
        <form className={list.addForm} onSubmit={add} noValidate>
          <div className={styles.field}>
            <label htmlFor="n-email">Email</label>
            <input id="n-email" type="email" autoComplete="off" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} placeholder="name@company.com" aria-invalid={!!error} aria-describedby={error ? 'n-error' : undefined} />
          </div>
          <div className={styles.field}>
            <label htmlFor="n-name">Name (optional)</label>
            <input id="n-name" autoComplete="off" maxLength={120} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Who reads it" />
          </div>
          <button type="submit" className={styles.primary} disabled={busy !== '' || !form.email.trim()}>{busy === 'add' ? 'Adding…' : 'Add email'}</button>
          {error && <div id="n-error" role="alert" className={`${styles.error} ${list.formError}`}>{error}</div>}
        </form>
      </Section>

      <Section icon={Mail} title={`Who gets the emails (${emails.length})`} flush>
        {emails.length === 0 ? (
          <EmptyState icon={Mail} title="No emails added yet" text="Add the first address above and it gets an email for every new notification." />
        ) : (
          <ul className={list.emails}>
            {emails.map((row) => (
              <li key={row.id}>
                <div className={list.emailText}>
                  <strong>{row.name || row.email}</strong>
                  <span className={styles.muted}>{[row.name && row.email, row.createdBy && `added by ${row.createdBy}`].filter(Boolean).join(' · ')}</span>
                </div>
                <div className={list.emailActions}>
                  <button type="button" className={styles.secondary} onClick={() => test(row)} disabled={busy !== '' || !!off} aria-label={`Send a test email to ${row.email}`}><Send size={15} aria-hidden="true" /> Send test</button>
                  <button type="button" className={styles.secondary} onClick={() => remove(row)} disabled={busy !== ''} aria-label={`Remove ${row.email}`}><Trash2 size={15} aria-hidden="true" /> Remove</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section icon={Info} title="What they are told about" description="Subscription requests are also emailed to the Platform team’s owners, admins and billing, whether or not they are on this list.">
        <ul className={list.kinds}>{NOTIFICATION_KINDS.map((kind) => <li key={kind}>{NOTIFICATION_KIND_LABEL[kind]}</li>)}</ul>
      </Section>
    </>
  );
}
