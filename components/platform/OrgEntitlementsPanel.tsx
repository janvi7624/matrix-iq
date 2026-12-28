'use client';

import { FormEvent, useMemo, useState } from 'react';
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
import { allItems, diffScreens, switchScreens, type ScreenSection } from '@/lib/platform/screenPlan';
import ScreenSections from './ScreenSections';
import UnsavedBar from './UnsavedBar';
import styles from './platform.module.css';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import CommonButton from '@/components/ui/CommonButton';
import notify from '@/components/ui/notify.module.css';

// An organization's Modules tab (Platform → Organizations → Modules): its
// screens in the app's own menu sections, the modules behind them and why, and the Platform's grants / restrictions on top of its plan.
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
  canEdit,
  sections,
  screensOn,
  prices = {},
  planModules = []
}: {
  orgId: string;
  modules: ResolvedModule[];
  overrides: EntitlementOverride[];
  catalog: { key: string; name: string; category: string; availability: string; ownerOrganizationId: string | null }[];
  canEdit: boolean;
  /** Its screens, in NANTA's menu sections. */
  sections: ScreenSection[];
  /** The screens that are on now. */
  screensOn: string[];
  /** Module Master monthly price, by module key. */
  prices?: Record<string, number | null>;
  /** Modules the plan (or custom plan) includes — turning one off credits its price. */
  planModules?: string[];
}) {
  const confirm = useConfirm();
  const router = useRouter();
  const [form, setForm] = useState({ moduleKey: '', source: 'assigned' as OverrideSource, startsAt: '', expiresAt: '', priceMonthly: '', reason: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Switched but not saved yet; null = as saved.
  const [draft, setDraft] = useState<ReadonlySet<string> | null>(null);
  const [notice, setNotice] = useState('');
  // The save dialog: reason, and a price per module newly given outside the plan.
  const [saving, setSaving] = useState<{ reason: string; prices: Record<string, string> } | null>(null);
  const items = useMemo(() => allItems(sections), [sections]);
  const saved = useMemo(() => new Set(screensOn), [screensOn]);
  const on = draft ?? saved;
  const change = useMemo(() => diffScreens(items, saved, on, new Set(modules.filter((m) => m.entitled).map((m) => m.key))), [items, saved, on, modules]);
  const changedKeys = useMemo(() => new Set([...change.on, ...change.off]), [change]);
  const labels = (keys: string[]) => keys.map((k) => items.find((i) => i.key === k)?.label ?? k).join(', ');
  const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
  const inPlan = (m: ResolvedModule) => m.sources.includes('plan') || m.sources.includes('addon') || planModules.includes(m.key);
  const byModule = new Map(modules.map((m) => [m.key, m]));
  // A module switched on that nothing gives yet: it is added to the bill.
  const extraModules = change.modulesOn.filter((k) => !byModule.get(k)?.sources.length);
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

  function onSwitch(keys: string[], turnOn: boolean, label: string) {
    const { next, also } = switchScreens(items, on, keys, turnOn);
    setError('');
    setNotice(also.length ? (turnOn ? `Also turned on, because ${label} needs it: ${labels(also)}.` : `Also turned off, because it can’t work without ${label}: ${labels(also)}.`) : '');
    setDraft(next.size === saved.size && [...next].every((k) => saved.has(k)) ? null : next);
  }

  function discard() {
    setDraft(null);
    setNotice('');
    setError('');
  }

  async function save(reason: string, agreed: Record<string, string>) {
    setBusy(true);
    setError('');
    try {
      const r = await fetch(`/api/platform/organizations/${orgId}/screens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: change.on, off: change.off, reason, prices: Object.fromEntries(extraModules.map((k) => [k, agreed[k]?.trim() || '0'])) })
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error || 'Could not save.');
      setSaving(null);
      setDraft(null);
      setNotice('Saved. It takes effect within a minute.');
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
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

  /** What switching a module off does to the bill. */
  const offEffect = (key: string): string => {
    const m = byModule.get(key);
    if (m && inPlan(m)) return (prices[key] ?? 0) > 0 ? `bill goes down by ${inr(prices[key] ?? 0)} / month` : 'in their plan, no price set — bill unchanged';
    const charge = live.filter((o) => o.moduleKey === key).reduce((n, o) => n + (o.priceMonthly ?? 0), 0);
    return charge > 0 ? `its ${inr(charge)} / month comes off the bill` : 'had no charge — bill unchanged';
  };

  return (
    <>
      {saving && (
        <div className={`${notify.overlay} ${notify.overlayTop}`} role="presentation" onClick={() => !busy && setSaving(null)}>
          <form
            className={notify.confirmCard}
            role="dialog"
            aria-modal="true"
            aria-label="Save module changes"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => { e.preventDefault(); if (saving.reason.trim()) void save(saving.reason.trim(), saving.prices); }}
            style={{ maxWidth: 560, width: '100%', maxHeight: '90vh', overflowY: 'auto' }}
          >
            <div className={notify.confirmTitle}>Save these changes?</div>
            <ul className={styles.changeList}>
              {change.on.length > 0 && <li><strong>On:</strong> {labels(change.on)}</li>}
              {change.off.length > 0 && <li><strong>Off:</strong> {labels(change.off)}. Their data is kept.</li>}
              {change.modulesOn.filter((k) => !extraModules.includes(k)).map((k) => <li key={k} className={styles.muted}>{name.get(k) ?? k}: already in their plan or grants</li>)}
              {change.modulesOff.map((k) => <li key={k} className={styles.muted}>{name.get(k) ?? k}: {offEffect(k)}</li>)}
            </ul>
            {extraModules.length > 0 && (
              <>
                <div style={{ fontSize: 13, fontWeight: 600, margin: '4px 0 8px' }}>Not in their plan — price added to the bill, ₹ / month (0 = free)</div>
                {extraModules.map((k) => (
                  <label key={k} className={styles.priceRow}>
                    <span>{name.get(k) ?? k}</span>
                    <input inputMode="decimal" value={saving.prices[k] ?? ''} placeholder="0" onChange={(e) => setSaving({ ...saving, prices: { ...saving.prices, [k]: e.target.value } })} />
                  </label>
                ))}
              </>
            )}
            <label htmlFor="toggle-reason" style={{ display: 'block', fontSize: 13, fontWeight: 600, margin: '12px 0 6px' }}>Reason <span className={styles.muted}>(kept in the audit log)</span></label>
            <input
              id="toggle-reason"
              autoFocus
              value={saving.reason}
              onChange={(e) => setSaving({ ...saving, reason: e.target.value })}
              placeholder="e.g. Agreed on the renewal call"
              maxLength={300}
              style={{ width: '100%', padding: '10px 12px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: 14 }}
            />
            {error && <div className={styles.error} style={{ marginTop: 10 }}>{error}</div>}
            <div className={notify.confirmActions}>
              <CommonButton type="button" variant="secondary" size="md" disabled={busy} onClick={() => setSaving(null)}>Cancel</CommonButton>
              <CommonButton type="submit" variant="success" size="md" disabled={busy || !saving.reason.trim()}>{busy ? 'Saving…' : 'Save changes'}</CommonButton>
            </div>
          </form>
        </div>
      )}
      <section className={styles.card} style={{ overflow: 'visible' }}>
        <div className={styles.sectionHead}>
          <div>
            <h2 className={styles.sectionTitle}>Modules</h2>
            <p className={styles.sectionDesc}>Grouped like the menu inside the app. Turning one on also turns on what it needs; turning one off also turns off what depends on it. Their own Module Manager still decides which roles see each one.</p>
          </div>
        </div>
        <div className={styles.secBody}>
          {error && !saving && <div className={styles.error} style={{ marginBottom: 12 }}>{error}</div>}
          {notice && !changedKeys.size && <div className={styles.secNotice} role="status">{notice}</div>}
          <ScreenSections sections={sections} on={on} onSwitch={onSwitch} disabled={busy || !canEdit} changed={changedKeys} />
        </div>
        {changedKeys.size > 0 && !saving && (
          <UnsavedBar
            title={`${changedKeys.size} unsaved change${changedKeys.size === 1 ? '' : 's'}`}
            detail={notice || [change.on.length ? `On: ${labels(change.on)}` : '', change.off.length ? `Off: ${labels(change.off)}` : ''].filter(Boolean).join(' · ')}
            busy={busy}
            onDiscard={discard}
            onSave={() => { setError(''); setSaving({ reason: '', prices: Object.fromEntries(extraModules.map((k) => [k, String(prices[k] ?? '')])) }); }}
          />
        )}
      </section>

      <section className={styles.card}>
        <div className={styles.sectionHead}>
          <div>
            <h2 className={styles.sectionTitle}>What they are billed for ({entitledCount} of {modules.length})</h2>
            <p className={styles.sectionDesc}>Plans and prices are set per package; each package covers one or more of the modules above.</p>
          </div>
        </div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Package</th><th>Covers</th><th>Access</th><th>Because of</th><th>Until</th><th>Price</th></tr></thead>
            <tbody>
              {modules.map((m) => (
                <tr key={m.key}>
                  <td><strong>{m.name}</strong></td>
                  <td className={styles.muted}>{items.filter((i) => i.moduleKey === m.key).map((i) => i.label).join(', ') || '—'}</td>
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
                  <td>{prices[m.key] ? `${inr(prices[m.key] ?? 0)}/mo` : <span className={styles.muted}>Not set</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {canEdit && (
        <form className={`${styles.card} ${styles.form}`} onSubmit={add} noValidate>
          <div className={styles.section}>Give a package for a set time, or restrict it</div>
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
      {/* Room at the end of the page so the floating bar never covers the last rows. */}
      {changedKeys.size > 0 && <div style={{ height: 90 }} aria-hidden="true" />}
    </>
  );
}
