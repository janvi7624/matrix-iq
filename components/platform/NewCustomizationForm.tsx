'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, ClipboardList } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import Select from '@/components/ui/Select';
import { CUSTOMIZATION_CATEGORIES, CUSTOMIZATION_PRIORITIES } from '@/lib/platform/customizationRules';
import { Section } from './ui';
import styles from './platform.module.css';

// Records a request a client made outside the app. Price, dates and team are
// set on the request itself, in their own tabs.
export default function NewCustomizationForm({ organizations, initialOrg }: { organizations: { id: string; name: string }[]; initialOrg: string }) {
  const router = useRouter();
  const [form, setForm] = useState({ organizationId: initialOrg, title: '', category: 'Module', priority: 'normal', requestedBy: '', scope: '', spec: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!form.organizationId) return setError('Choose the organization.');
    if (form.title.trim().length < 3) return setError('Give the request a short title.');
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/platform/customizations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const data = await response.json().catch(() => ({}));
      if (response.ok) return router.push(`/platform/customizations/${data.request.id}`);
      setError(data?.error || 'Could not create the request.');
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    }
    setBusy(false);
  }

  return (
    <form style={{ display: 'flex', flexDirection: 'column', gap: 16 }} onSubmit={submit} noValidate>
      <Section title="Who is it for?" icon={Building2}>
        <div className={styles.form}>
          <div className={styles.field}>
            <label htmlFor="c-org">Organization</label>
            <Select searchable id="c-org" value={form.organizationId} onChange={set('organizationId')}>
              <option value="">Choose an organization…</option>
              {organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
          </div>
          <div className={styles.field}>
            <label htmlFor="c-by">Who asked for it? (optional)</label>
            <input id="c-by" value={form.requestedBy} onChange={set('requestedBy')} maxLength={255} placeholder="Name of the person at the client" />
          </div>
        </div>
      </Section>
      <Section title="What do they need?" icon={ClipboardList} description="The client can read everything here. Keep private notes under Messages → Internal notes, once the request is created.">
        <div className={styles.form}>
          <div className={`${styles.field} ${styles.fieldWide}`}>
            <label htmlFor="c-title">Title</label>
            <input id="c-title" value={form.title} onChange={set('title')} placeholder="For example: Asset management for the HR team" maxLength={160} />
          </div>
          <div className={styles.field}>
            <label htmlFor="c-cat">Type</label>
            <Select id="c-cat" value={form.category} onChange={set('category')}>
              {CUSTOMIZATION_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </div>
          <div className={styles.field}>
            <label htmlFor="c-pri">Priority</label>
            <Select id="c-pri" value={form.priority} onChange={set('priority')}>
              {CUSTOMIZATION_PRIORITIES.map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}
            </Select>
          </div>
          <div className={`${styles.field} ${styles.fieldWide}`}>
            <label htmlFor="c-scope">What the client asked for</label>
            <textarea id="c-scope" rows={5} value={form.scope} onChange={set('scope')} placeholder="In their own words" />
          </div>
          <div className={`${styles.field} ${styles.fieldWide}`}>
            <label htmlFor="c-spec">Specification (optional, you can add it later)</label>
            <textarea id="c-spec" rows={6} value={form.spec} onChange={set('spec')} placeholder="Screens, fields, who can do what, approvals, reports…" />
          </div>
        </div>
      </Section>
      {error && <div className={styles.error} role="alert">{error}</div>}
      <div className={styles.pageActions} style={{ justifyContent: 'flex-end' }}>
        <CommonButton href="/platform/customizations" variant="ghost">Cancel</CommonButton>
        <CommonButton type="submit" variant="primary" loading={busy} loadingLabel="Creating…">Create request</CommonButton>
      </div>
    </form>
  );
}
