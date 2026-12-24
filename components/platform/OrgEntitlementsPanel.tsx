'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import Dropdown from '@/components/ui/Dropdown';
import {
  BLOCK_REASON_LABEL,
  OVERRIDE_SOURCES,
  SOURCE_LABEL,
  overrideIsLive,
  type EntitlementOverride,
  type OverrideSource,
  type ResolvedModule
} from '@/lib/entitlementRules';
import styles from './platform.module.css';
import { useConfirm } from '@/components/ui/ConfirmDialog';

// An organization's Modules tab (Platform → Organizations → Modules): what it
// has and why, and the Platform's grants / restrictions on top of its plan.
// Every change is written to the platform audit log by the API.

const SOURCE_HINT: Record<OverrideSource, string> = {
  assigned: 'Give the module outside the plan (optionally at its own price).',
  promo: 'Temporary access — needs an expiry date.',
  custom: 'A custom module built for this organization.',
  restriction: 'Take the module away even though the plan includes it.'
};

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : '—');

export default function OrgEntitlementsPanel({
  orgId,
  modules,
  overrides,
  catalog,
  canEdit
}: {
  orgId: string;
  modules: ResolvedModule[];
  overrides: EntitlementOverride[];
  catalog: { key: string; name: string; category: string; availability: string; ownerOrganizationId: string | null }[];
  canEdit: boolean;
}) {
  const confirm = useConfirm();
  const router = useRouter();
  const [form, setForm] = useState({ moduleKey: '', source: 'assigned' as OverrideSource, startsAt: '', expiresAt: '', priceMonthly: '', reason: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const now = new Date();
  const live = overrides.filter((o) => overrideIsLive(o, now));
  const upcoming = overrides.filter((o) => !o.revokedAt && new Date(o.startsAt).getTime() > now.getTime());
  const past = overrides.filter((o) => !live.includes(o) && !upcoming.includes(o));
  const entitledCount = modules.filter((m) => m.entitled).length;
  const name = new Map(catalog.map((m) => [m.key, m.name]));
  // Modules built for another organization are never offered as a grant.
  const pickable = catalog.filter((m) => form.source === 'restriction' || m.availability !== 'org_specific' || m.ownerOrganizationId === orgId);

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const response = await fetch(`/api/platform/organizations/${orgId}/entitlements`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form)
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(data?.error || 'Could not save.');
      return;
    }
    setForm({ moduleKey: '', source: 'assigned', startsAt: '', expiresAt: '', priceMonthly: '', reason: '' });
    router.refresh();
  }

  async function revoke(o: EntitlementOverride) {
    const what = o.source === 'restriction' ? `Lift the restriction on “${name.get(o.moduleKey) ?? o.moduleKey}”?` : `Revoke “${name.get(o.moduleKey) ?? o.moduleKey}” (${SOURCE_LABEL[o.source]})?`;
    if (!(await confirm({ title: o.source === 'restriction' ? 'Lift restriction?' : 'Revoke module?', message: `${what} It takes effect within a minute.`, confirmLabel: o.source === 'restriction' ? 'Lift restriction' : 'Revoke', danger: o.source !== 'restriction' }))) return;
    setBusy(true);
    const response = await fetch(`/api/platform/organizations/${orgId}/entitlements/${o.id}`, { method: 'DELETE' });
    setBusy(false);
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setError(data?.error || 'Could not revoke.');
      return;
    }
    router.refresh();
  }

  const overrideRow = (o: EntitlementOverride, actions: boolean) => (
    <tr key={o.id}>
      <td><strong>{name.get(o.moduleKey) ?? o.moduleKey}</strong></td>
      <td><span className={`${styles.pill} ${o.effect === 'deny' ? styles.pill_error : styles.pill_ok}`}>{SOURCE_LABEL[o.source]}</span></td>
      <td>{date(o.startsAt)} → {o.expiresAt ? date(o.expiresAt) : 'no end'}</td>
      <td>{o.priceMonthly === null ? <span className={styles.muted}>—</span> : `₹${o.priceMonthly.toLocaleString('en-IN')}/mo`}</td>
      <td className={styles.preWrap}>{o.reason}<div className={styles.muted}>{o.createdBy}{o.revokedAt ? ` · revoked ${date(o.revokedAt)} by ${o.revokedBy}` : ''}</div></td>
      <td className={styles.actionsCell}>
        {actions && canEdit && (
          <button type="button" className={`${styles.smallBtn} ${styles.dangerBtn}`} disabled={busy} onClick={() => revoke(o)}>
            {o.source === 'restriction' ? 'Lift' : 'Revoke'}
          </button>
        )}
      </td>
    </tr>
  );

  return (
    <>
      <section className={styles.card}>
        <div className={styles.sectionHead}>
          <div>
            <h2 className={styles.sectionTitle}>Modules ({entitledCount} of {modules.length})</h2>
            <p className={styles.sectionDesc}>Worked out from the plan, add-ons and the grants below. A restriction always wins; a module also needs to be active and to have every module it depends on.</p>
          </div>
        </div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Module</th><th>Access</th><th>Because of</th><th>Until</th></tr></thead>
            <tbody>
              {modules.map((m) => (
                <tr key={m.key}>
                  <td><strong>{m.name}</strong><div className={styles.muted}><span className={styles.code}>{m.key}</span></div></td>
                  <td>
                    <span className={`${styles.pill} ${m.entitled ? styles.pill_ok : m.sources.length ? styles.pill_error : styles.pill_warn}`}>
                      {m.entitled ? 'Has it' : m.sources.length ? 'Blocked' : 'Not included'}
                    </span>
                    {m.blockedBy && m.sources.length > 0 && (
                      <div className={styles.muted}>
                        {BLOCK_REASON_LABEL[m.blockedBy]}
                        {m.missingDependencies.length ? `: ${m.missingDependencies.map((d) => name.get(d) ?? d).join(', ')}` : ''}
                      </div>
                    )}
                  </td>
                  <td>{m.sources.length ? m.sources.map((s) => SOURCE_LABEL[s]).join(', ') : <span className={styles.muted}>—</span>}</td>
                  <td>{m.entitled ? (m.expiresAt ? date(m.expiresAt) : 'No end') : <span className={styles.muted}>—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {canEdit && (
        <form className={`${styles.card} ${styles.form}`} onSubmit={add} noValidate>
          <div className={styles.section}>Give or restrict a module</div>
          {error && <div className={styles.error}>{error}</div>}
          <div className={styles.field}>
            <label htmlFor="e-source">How</label>
            <select id="e-source" value={form.source} onChange={(e) => setForm((f) => ({ ...f, source: e.target.value as OverrideSource }))}>
              {OVERRIDE_SOURCES.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}
            </select>
            <span className={styles.hint}>{SOURCE_HINT[form.source]}</span>
          </div>
          <div className={styles.field}>
            <label>Module</label>
            <Dropdown
              value={form.moduleKey}
              onChange={(key) => setForm((f) => ({ ...f, moduleKey: key }))}
              searchable
              placeholder="Choose a module"
              ariaLabel="Module"
              options={pickable.map((m) => ({ value: m.key, label: m.name, description: m.key, group: m.category }))}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="e-start">Starts</label>
            <input id="e-start" type="date" value={form.startsAt} onChange={(e) => setForm((f) => ({ ...f, startsAt: e.target.value }))} />
            <span className={styles.hint}>Empty = now.</span>
          </div>
          <div className={styles.field}>
            <label htmlFor="e-end">Expires</label>
            <input id="e-end" type="date" value={form.expiresAt} onChange={(e) => setForm((f) => ({ ...f, expiresAt: e.target.value }))} />
            <span className={styles.hint}>{form.source === 'promo' ? 'Required for a promotion.' : 'Empty = no end date.'}</span>
          </div>
          {form.source !== 'restriction' && (
            <div className={styles.field}>
              <label htmlFor="e-price">Price / month (₹)</label>
              <input id="e-price" inputMode="decimal" value={form.priceMonthly} onChange={(e) => setForm((f) => ({ ...f, priceMonthly: e.target.value }))} placeholder="Empty = no charge" />
              <span className={styles.hint}>Recorded for billing; nothing is charged automatically.</span>
            </div>
          )}
          <div className={`${styles.field} ${styles.fieldWide}`}>
            <label htmlFor="e-reason">Reason</label>
            <input id="e-reason" value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} placeholder="e.g. Agreed in the renewal call on 12 Dec" />
          </div>
          <div className={styles.actions}>
            <button className={styles.primary} type="submit" disabled={busy || !form.moduleKey}>
              {busy ? 'Saving…' : form.source === 'restriction' ? 'Restrict module' : 'Give module'}
            </button>
          </div>
        </form>
      )}

      <section className={styles.card}>
        <div className={styles.sectionHead}>
          <div>
            <h2 className={styles.sectionTitle}>Grants and restrictions</h2>
            <p className={styles.sectionDesc}>Changes made here, on top of the plan. Revoked and expired ones stay listed for the record.</p>
          </div>
        </div>
        {overrides.length === 0 ? (
          <p className={styles.muted} style={{ padding: '0 16px 16px' }}>None — this organization has exactly what its plan and add-ons give it.</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead><tr><th>Module</th><th>Type</th><th>Period</th><th>Price</th><th>Reason</th><th className={styles.actionsCell}></th></tr></thead>
              <tbody>
                {live.map((o) => overrideRow(o, true))}
                {upcoming.map((o) => overrideRow(o, true))}
                {past.map((o) => overrideRow(o, false))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
