'use client';

import { FormEvent, useState } from 'react';
import Link from '@/components/ui/AppLink';
import styles from './platform.module.css';

// "Add organization" (docs/platform-multi-tenancy-design.md §8). On success it
// shows the new organization's sign-in address and the first admin's
// temporary password once (it is also emailed to them).

interface Props {
  plans: { id: string; name: string }[];
  defaultTrialDays: number;
  baseDomain: string;
}

const slugify = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export default function NewOrganizationForm({ plans, defaultTrialDays, baseDomain }: Props) {
  const [form, setForm] = useState({
    name: '', legalName: '', slug: '', plan: plans[0]?.id || '', trialDays: String(defaultTrialDays),
    gstin: '', address: '', contactPhone: '', adminName: '', adminEmail: '', adminUsername: 'admin'
  });
  const [slugTouched, setSlugTouched] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: string; loginUrl: string; adminUsername: string; tempPassword: string } | null>(null);

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => {
    const value = e.target.value;
    setForm((f) => ({ ...f, [key]: value, ...(key === 'name' && !slugTouched ? { slug: slugify(value) } : {}) }));
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const response = await fetch('/api/platform/organizations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, trialDays: Number(form.trialDays) || 0 })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Could not create the organization.');
      setDone(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the organization.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className={styles.success}>
        <strong>{form.name} is ready.</strong>
        <div>Sign-in address: <span className={styles.code}>{done.loginUrl}</span></div>
        <div>First admin username: <span className={styles.code}>{done.adminUsername}</span></div>
        <div>Temporary password: <span className={styles.code}>{done.tempPassword}</span> — shown once; it was also emailed to {form.adminEmail}. They must change it on first sign-in.</div>
        <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
          <Link href={`/platform/organizations/${done.id}`} className={styles.primary}>Open organization</Link>
          <Link href="/platform/organizations" className={styles.secondary}>Back to list</Link>
        </div>
      </div>
    );
  }

  return (
    <form className={`${styles.card} ${styles.form}`} onSubmit={submit} noValidate>
      {error && <div className={styles.error}>{error}</div>}

      <div className={styles.section}>1. Company</div>
      <div className={styles.field}>
        <label htmlFor="o-name">Organization name *</label>
        <input id="o-name" value={form.name} onChange={set('name')} placeholder="Acme Systems" autoFocus />
      </div>
      <div className={styles.field}>
        <label htmlFor="o-legal">Legal name</label>
        <input id="o-legal" value={form.legalName} onChange={set('legalName')} placeholder="Acme Systems Pvt Ltd" />
      </div>
      <div className={styles.field}>
        <label htmlFor="o-slug">Short name (web address) *</label>
        <input id="o-slug" value={form.slug} onChange={(e) => { setSlugTouched(true); setForm((f) => ({ ...f, slug: slugify(e.target.value) })); }} placeholder="acme" />
        <span className={styles.hint}>{baseDomain ? `Signs in at ${form.slug || 'acme'}.${baseDomain}` : 'Set PLATFORM_BASE_DOMAIN to give each organization its own address.'}</span>
      </div>
      <div className={styles.field}>
        <label htmlFor="o-gstin">GSTIN</label>
        <input id="o-gstin" value={form.gstin} onChange={set('gstin')} />
      </div>
      <div className={`${styles.field} ${styles.fieldWide}`}>
        <label htmlFor="o-address">Address</label>
        <textarea id="o-address" rows={2} value={form.address} onChange={set('address')} />
      </div>

      <div className={styles.section}>2. Plan</div>
      <div className={styles.field}>
        <label htmlFor="o-plan">Plan *</label>
        <select id="o-plan" value={form.plan} onChange={set('plan')}>
          {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      <div className={styles.field}>
        <label htmlFor="o-trial">Trial days</label>
        <input id="o-trial" type="number" min={0} max={365} value={form.trialDays} onChange={set('trialDays')} />
        <span className={styles.hint}>0 = active straight away (paid / contract).</span>
      </div>

      <div className={styles.section}>3. First admin (Org Super Admin)</div>
      <div className={styles.field}>
        <label htmlFor="o-admin-name">Name *</label>
        <input id="o-admin-name" value={form.adminName} onChange={set('adminName')} />
      </div>
      <div className={styles.field}>
        <label htmlFor="o-admin-email">Email *</label>
        <input id="o-admin-email" type="email" value={form.adminEmail} onChange={set('adminEmail')} />
      </div>
      <div className={styles.field}>
        <label htmlFor="o-admin-user">Username *</label>
        <input id="o-admin-user" value={form.adminUsername} onChange={set('adminUsername')} />
      </div>
      <div className={styles.field}>
        <label htmlFor="o-phone">Phone</label>
        <input id="o-phone" value={form.contactPhone} onChange={set('contactPhone')} />
      </div>

      <div className={styles.actions}>
        <Link href="/platform/organizations" className={styles.secondary}>Cancel</Link>
        <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create organization'}</button>
      </div>
    </form>
  );
}
