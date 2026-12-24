'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import Select from '@/components/ui/Select';
import { CUSTOMIZATION_CATEGORIES, CUSTOMIZATION_PRIORITIES } from '@/lib/platform/customizationRules';
import styles from './platform.module.css';

export default function NewCustomizationForm({ organizations, initialOrg }: { organizations: { id: string; name: string }[]; initialOrg: string }) {
  const router = useRouter();
  const [form, setForm] = useState({ organizationId: initialOrg || organizations[0]?.id || '', title: '', category: 'Module', priority: 'normal', requestedBy: '', scope: '', spec: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const response = await fetch('/api/platform/customizations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) return setError(data?.error || 'Could not create the request.');
    router.push(`/platform/customizations/${data.request.id}`);
  }

  return (
    <form className={`${styles.card} ${styles.form}`} onSubmit={submit} noValidate>
      {error && <div className={styles.error}>{error}</div>}
      <div className={styles.field}>
        <label htmlFor="c-org">Organization</label>
        <Select searchable id="c-org" value={form.organizationId} onChange={set('organizationId')}>
          {organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </Select>
      </div>
      <div className={styles.field}>
        <label htmlFor="c-title">Title</label>
        <input id="c-title" value={form.title} onChange={set('title')} placeholder="e.g. Custom HR asset management" maxLength={160} />
      </div>
      <div className={styles.field}>
        <label htmlFor="c-cat">Category</label>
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
      <div className={styles.field}>
        <label htmlFor="c-by">Requested by (client contact)</label>
        <input id="c-by" value={form.requestedBy} onChange={set('requestedBy')} maxLength={255} />
      </div>
      <div className={`${styles.field} ${styles.fieldWide}`}>
        <label htmlFor="c-scope">Scope — what the client needs, in their words</label>
        <textarea id="c-scope" rows={5} value={form.scope} onChange={set('scope')} />
      </div>
      <div className={`${styles.field} ${styles.fieldWide}`}>
        <label htmlFor="c-spec">Specification (optional now)</label>
        <textarea id="c-spec" rows={8} value={form.spec} onChange={set('spec')} />
        <span className={styles.hint}>Scope and specification are shown to the client. Internal notes go in the timeline as internal comments.</span>
      </div>
      <div className={styles.actions}>
        <button className={styles.primary} type="submit" disabled={busy || !form.organizationId}>{busy ? 'Creating…' : 'Create request'}</button>
      </div>
    </form>
  );
}
