'use client';

import { useState } from 'react';
import { Contact, Mail, MailCheck, Pencil, Plus, Trash2 } from 'lucide-react';
import { AiSection } from '../ai/AiUi';
import CommonButton from '../ui/CommonButton';
import { useConfirm } from '../ui/ConfirmDialog';
import Input from '../ui/Input';
import Modal from '../ui/Modal';
import { useToast } from '../ui/ToastProvider';
import { MAX_CONTACTS_PER_PROSPECT, type ContactSource, type EmailStatus } from '@/lib/acquisition/contactInput';
import { pitchMailto } from '@/lib/acquisition/pitchMailto';
import styles from './acquisition.module.css';

export interface SavedContact {
  id: string;
  name: string;
  designation: string;
  email: string;
  email_status: EmailStatus;
  phone: string;
  source: ContactSource;
  unsubscribed: boolean;
}

const STATUS: Record<EmailStatus, { label: string; chip: string }> = {
  unchecked: { label: 'Email not checked', chip: 'chip_draft' },
  verified: { label: 'Email verified', chip: 'chip_approved' },
  risky: { label: 'Email risky', chip: 'chip_medium' },
  guess: { label: 'Email is a guess', chip: 'chip_medium' },
  invalid: { label: 'Email invalid', chip: 'chip_rejected' }
};

async function send(url: string, method: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (res.ok) return data ?? {};
  throw new Error(data?.error || `Request failed (${res.status})`);
}

export default function ContactsSection({ prospectId, contacts, canEdit, converted, reload, pitch }: {
  prospectId: string; contacts: SavedContact[]; canEdit: boolean; converted: boolean; reload: () => Promise<void>;
  /** The approved pitch, when a salesperson is the one who sends it (new companies, not existing clients). */
  pitch: { subject: string; body: string } | null;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<SavedContact | 'new' | null>(null);
  const [checking, setChecking] = useState('');
  const base = `/api/acquisition/prospects/${prospectId}/contacts`;

  const check = async (c: SavedContact) => {
    setChecking(c.id);
    try {
      const { status } = await send(`${base}/${c.id}/check-email`, 'POST');
      if (status === 'verified') toast.success('This address looks good.');
      else if (status === 'risky') toast.info('This address might not accept mail.');
      else toast.error('This address does not look like it works.');
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setChecking('');
    }
  };

  const openInEmail = async (c: SavedContact) => {
    if (!pitch) return;
    const { href, complete } = pitchMailto(c.email, pitch.subject, pitch.body);
    if (!complete) {
      try {
        await navigator.clipboard.writeText(pitch.body);
        toast.success('The pitch is copied. Paste it into the email that opens.');
      } catch {
        toast.error('The pitch is too long to fill in, and could not be copied. Use “Copy approved pitch” below.');
      }
    }
    window.location.assign(href);
  };

  const remove = async (c: SavedContact) => {
    const ok = await confirm({
      title: 'Remove contact',
      message: `${c.name}’s name, designation, email and phone are erased from this prospect. This cannot be undone.${converted ? ' The CRM lead is not changed.' : ''}`,
      confirmLabel: 'Erase contact',
      danger: true
    });
    if (!ok) return;
    try {
      await send(`${base}/${c.id}`, 'DELETE');
      toast.success('Contact erased.');
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <AiSection icon={Contact} title="Contacts" description={`Up to ${MAX_CONTACTS_PER_PROSPECT} people to reach here. Not sent to the AI, and never emailed automatically.`}
      aside={canEdit && !converted && contacts.length < MAX_CONTACTS_PER_PROSPECT
        ? <CommonButton size="sm" variant="ghost" leadingIcon={<Plus size={14} />} onClick={() => setEditing('new')}>Add contact</CommonButton> : undefined}>
      <div className={styles.body}>
        {!contacts.length && <span className={styles.muted}>No contact saved yet. With one, approving a pitch creates a CRM lead that has someone to call.</span>}
        {contacts.map((c) => (
          <div key={c.id} className={styles.contact}>
            <div className={styles.contactWho}>
              <span className={styles.company}>{c.name}</span>
              {c.designation && <span className={styles.muted}>{c.designation}</span>}
            </div>
            <div className={styles.contactReach}>
              {c.email && <a href={`mailto:${c.email}`}>{c.email}</a>}
              {c.phone && <a href={`tel:${c.phone}`}>{c.phone}</a>}
              {c.email && <span className={`${styles.chip} ${styles[STATUS[c.email_status].chip]}`}>{STATUS[c.email_status].label}</span>}
              {c.unsubscribed && <span className={`${styles.chip} ${styles.chip_rejected}`}>Unsubscribed</span>}
            </div>
            {canEdit && (
              <div className={styles.actions}>
                {pitch && c.email && c.email_status !== 'invalid' && !c.unsubscribed && (
                  <CommonButton size="sm" variant="secondary" leadingIcon={<Mail size={14} />} onClick={() => openInEmail(c)} title="Opens the approved pitch in your own mail app. You press send." aria-label={`Open the pitch to ${c.name} in email`}>Open in email</CommonButton>
                )}
                {c.email && c.email_status === 'unchecked' && !c.unsubscribed && (
                  <CommonButton size="sm" variant="ghost" leadingIcon={<MailCheck size={14} />} loading={checking === c.id} disabled={!!checking} onClick={() => check(c)} title="Asks Amazon SES whether the address accepts mail. Nothing is sent to it." aria-label={`Check the email of ${c.name}`}>Check email</CommonButton>
                )}
                {!converted && <CommonButton size="sm" variant="ghost" leadingIcon={<Pencil size={14} />} onClick={() => setEditing(c)} aria-label={`Edit ${c.name}`}>Edit</CommonButton>}
                <CommonButton size="sm" variant="ghost" leadingIcon={<Trash2 size={14} />} onClick={() => remove(c)} aria-label={`Remove ${c.name}`}>Remove</CommonButton>
              </div>
            )}
          </div>
        ))}
      </div>
      {editing && (
        <ContactModal base={base} contact={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void reload(); }} />
      )}
    </AiSection>
  );
}

function ContactModal({ base, contact, onClose, onSaved }: { base: string; contact: SavedContact | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: contact?.name ?? '', designation: contact?.designation ?? '', email: contact?.email ?? '', phone: contact?.phone ?? '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    setErr('');
    try {
      await send(contact ? `${base}/${contact.id}` : base, contact ? 'PATCH' : 'POST', f);
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const title = contact ? 'Edit contact' : 'Add contact';
  return (
    <Modal title={title} ariaLabel={title} onClose={onClose}
      footer={<><CommonButton variant="ghost" onClick={onClose}>Cancel</CommonButton><CommonButton variant="primary" loading={busy} onClick={save}>{contact ? 'Save' : 'Add contact'}</CommonButton></>}>
      <div className={styles.body} style={{ padding: 0 }}>
        <label><span className={styles.label}>Name *</span><Input value={f.name} onChange={set('name')} /></label>
        <label><span className={styles.label}>Designation</span><Input value={f.designation} onChange={set('designation')} /></label>
        <div className={styles.grid2}>
          <label><span className={styles.label}>Email</span><Input type="email" value={f.email} onChange={set('email')} /></label>
          <label><span className={styles.label}>Phone</span><Input type="tel" value={f.phone} onChange={set('phone')} /></label>
        </div>
        <span className={styles.muted}>Enter an email or a phone number. Only save business contact details you have a proper reason to hold.</span>
        {err && <div className={styles.error}>{err}</div>}
      </div>
    </Modal>
  );
}
