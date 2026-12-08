'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, Pencil } from 'lucide-react';
import { Section } from './ui';
import styles from './platform.module.css';

// Organization → Overview → Company details, with "Edit" for platform owners
// and admins (PUT /api/platform/organizations/<id>). The short name / sign-in
// address stays read-only: changing it would break the organization's links.

export interface OrgDetails {
  name: string;
  legalName: string;
  gstin: string;
  address: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
}

interface Props {
  orgId: string;
  slug: string;
  loginUrl: string;
  details: OrgDetails;
  canEdit: boolean;
}

export default function OrgDetailsCard({ orgId, slug, loginUrl, details, canEdit }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<OrgDetails>(details);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const set = (key: keyof OrgDetails) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  function startEdit() {
    setForm(details);
    setError('');
    setEditing(true);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const response = await fetch(`/api/platform/organizations/${orgId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form)
    }).catch(() => null);
    const data = await response?.json().catch(() => ({}));
    setBusy(false);
    if (!response?.ok) {
      setError(data?.error || 'Could not save the changes.');
      return;
    }
    setEditing(false);
    router.refresh();
  }

  const action =
    canEdit && !editing ? (
      <button type="button" className={styles.secondary} onClick={startEdit}>
        <Pencil size={14} style={{ marginRight: 6, verticalAlign: '-2px' }} />
        Edit
      </button>
    ) : null;

  return (
    <Section title="Company details" icon={Building2} actions={action}>
      {editing ? (
        <form className={styles.form} onSubmit={save} noValidate>
          {error && <div className={styles.error}>{error}</div>}
          <div className={styles.field}>
            <label htmlFor="e-name">Organization name *</label>
            <input id="e-name" value={form.name} onChange={set('name')} autoFocus />
          </div>
          <div className={styles.field}>
            <label htmlFor="e-legal">Legal name</label>
            <input id="e-legal" value={form.legalName} onChange={set('legalName')} placeholder={form.name} />
          </div>
          <div className={styles.field}>
            <label htmlFor="e-gstin">GSTIN</label>
            <input id="e-gstin" value={form.gstin} onChange={set('gstin')} />
          </div>
          <div className={styles.field}>
            <label>Short name (web address)</label>
            <input value={slug} disabled />
            <span className={styles.hint}>Can&apos;t be changed — it is their sign-in address.</span>
          </div>
          <div className={`${styles.field} ${styles.fieldWide}`}>
            <label htmlFor="e-address">Address</label>
            <textarea id="e-address" rows={2} value={form.address} onChange={set('address')} />
          </div>
          <div className={styles.field}>
            <label htmlFor="e-cname">Contact name</label>
            <input id="e-cname" value={form.contactName} onChange={set('contactName')} />
          </div>
          <div className={styles.field}>
            <label htmlFor="e-cemail">Contact email</label>
            <input id="e-cemail" type="email" value={form.contactEmail} onChange={set('contactEmail')} />
          </div>
          <div className={styles.field}>
            <label htmlFor="e-cphone">Contact phone</label>
            <input id="e-cphone" value={form.contactPhone} onChange={set('contactPhone')} />
          </div>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} onClick={() => setEditing(false)} disabled={busy}>Cancel</button>
            <button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
          </div>
        </form>
      ) : (
        <dl className={styles.dl}>
          <dt>Name</dt><dd>{details.name}</dd>
          <dt>Legal name</dt><dd>{details.legalName || '—'}</dd>
          <dt>Short name</dt><dd>{slug}</dd>
          <dt>Sign-in address</dt><dd><span className={styles.code}>{loginUrl}</span></dd>
          <dt>GSTIN</dt><dd>{details.gstin || '—'}</dd>
          <dt>Address</dt><dd>{details.address || '—'}</dd>
          <dt>Contact</dt><dd>{[details.contactName, details.contactEmail, details.contactPhone].filter(Boolean).join(' · ') || '—'}</dd>
        </dl>
      )}
    </Section>
  );
}
