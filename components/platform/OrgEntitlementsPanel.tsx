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
import CommonButton from '@/components/ui/CommonButton';
import notify from '@/components/ui/notify.module.css';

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
  canEdit,
  screens = {},
  prices = {},
  planModules = []
}: {
  orgId: string;
  modules: ResolvedModule[];
  overrides: EntitlementOverride[];
  catalog: { key: string; name: string; category: string; availability: string; ownerOrganizationId: string | null }[];
  canEdit: boolean;
  /** Each module's screens, and whether each is on for this organization. */
  screens?: Record<string, { key: string; label: string; on: boolean }[]>;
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
  // The on/off switch's reason dialog (the app's own, not window.prompt).
  // mode: 'on' | 'off' switches the module; 'screens' only edits which screens are on.
  const [pendingToggle, setPendingToggle] = useState<{ m: ResolvedModule; mode: 'on' | 'off' | 'screens'; reason: string; picked: string[]; price: string } | null>(null);
  const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
  const inPlan = (m: ResolvedModule) => m.sources.includes('plan') || m.sources.includes('addon') || planModules.includes(m.key);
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

  // One-click on/off per module, built from the same grants and restrictions
  // as the form below (same API, same audit trail):
  //   Off → lift a grant that is the only reason it is on, otherwise restrict it.
  //   On  → lift a live restriction if there is one, otherwise assign it.
  function toggle(m: ResolvedModule) {
    if (!m.entitled && m.blockedBy && m.blockedBy !== 'restricted') {
      setError(`“${m.name}” can't be turned on here: ${BLOCK_REASON_LABEL[m.blockedBy]}${m.missingDependencies.length ? ': ' + m.missingDependencies.map((d) => name.get(d) ?? d).join(', ') : ''}.`);
      return;
    }
    setError('');
    const list = screens[m.key] ?? [];
    const anyOn = list.some((x) => x.on);
    setPendingToggle({
      m,
      mode: m.entitled ? 'off' : 'on',
      reason: '',
      // Turning on: the screens already on, or all of them when none is.
      picked: list.filter((x) => x.on || !anyOn).map((x) => x.key),
      price: inPlan(m) ? '' : String(prices[m.key] ?? '')
    });
  }

  function editScreens(m: ResolvedModule) {
    setError('');
    setPendingToggle({ m, mode: 'screens', reason: '', picked: (screens[m.key] ?? []).filter((x) => x.on).map((x) => x.key), price: '' });
  }

  async function saveScreens(m: ResolvedModule, picked: string[]) {
    if (!(screens[m.key]?.length)) return;
    const r = await fetch(`/api/platform/organizations/${orgId}/screens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ moduleKey: m.key, screens: picked })
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error || 'Could not save the screens.');
  }

  async function applyToggle(p: NonNullable<typeof pendingToggle>) {
    const { m, reason, picked, price } = p;
    if (p.mode === 'screens') {
      setBusy(true);
      setError('');
      try {
        await saveScreens(m, picked);
        setPendingToggle(null);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not save.');
      } finally {
        setBusy(false);
      }
      return;
    }
    const turningOn = p.mode === 'on';
    const mine = live.filter((o) => o.moduleKey === m.key);
    const restriction = mine.find((o) => o.source === 'restriction');
    const grants = mine.filter((o) => o.source !== 'restriction');
    const fromPlan = m.sources.includes('plan') || m.sources.includes('addon');
    setBusy(true);
    setError('');
    try {
      const del = async (o: EntitlementOverride) => {
        const r = await fetch(`/api/platform/organizations/${orgId}/entitlements/${o.id}`, { method: 'DELETE' });
        if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error || 'Could not save.');
      };
      const post = async (source: OverrideSource) => {
        const r = await fetch(`/api/platform/organizations/${orgId}/entitlements`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ moduleKey: m.key, source, startsAt: '', expiresAt: '', priceMonthly: source === 'restriction' ? '' : price.trim(), reason })
        });
        if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error || 'Could not save.');
      };
      if (turningOn) {
        if ((screens[m.key]?.length ?? 0) > 0 && !picked.length) throw new Error('Pick at least one screen.');
        if (restriction) await del(restriction);
        if (!fromPlan && !grants.length) await post('assigned');
        await saveScreens(m, picked);
      } else if (!fromPlan && grants.length) {
        for (const g of grants) await del(g);
      } else {
        await post('restriction');
      }
      setPendingToggle(null);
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

  const pt = pendingToggle;
  return (
    <>
      {pt && (
        <div className={`${notify.overlay} ${notify.overlayTop}`} role="presentation" onClick={() => !busy && setPendingToggle(null)}>
          <form
            className={notify.confirmCard}
            role="dialog"
            aria-modal="true"
            aria-label={`Turn ${pt.m.entitled ? 'off' : 'on'} ${pt.m.name}`}
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => { e.preventDefault(); if (pt.mode === 'screens' || pt.reason.trim()) void applyToggle({ ...pt, reason: pt.reason.trim() }); }}
            style={{ maxWidth: 560, width: '100%' }}
          >
            <div className={notify.confirmTitle}>
              {pt.mode === 'screens' ? `Screens of “${pt.m.name}”` : `Turn ${pt.mode} “${pt.m.name}”?`}
            </div>
            <div className={notify.confirmMessage}>
              {pt.mode === 'off'
                ? 'People in this organization lose the module’s pages and menu entries within a minute. Their data is kept.'
                : pt.mode === 'on'
                  ? 'People in this organization get the screens you tick within a minute.'
                  : 'Tick the screens this organization should have. Its own Module Manager still decides which roles see each one.'}
            </div>
            {pt.mode !== 'off' && (screens[pt.m.key]?.length ?? 0) > 0 && (
              <div className={styles.pickBox}>
                <div className={styles.pickHead}>
                  <span><strong>{pt.picked.length}</strong> of {screens[pt.m.key].length} screens selected</span>
                  <button type="button" className={styles.modEdit} onClick={() => setPendingToggle({ ...pt, picked: pt.picked.length === screens[pt.m.key].length ? [] : screens[pt.m.key].map((x) => x.key) })}>
                    {pt.picked.length === screens[pt.m.key].length ? 'Clear all' : 'Select all'}
                  </button>
                </div>
                <div className={styles.pickGrid} role="group" aria-label="Screens">
                  {screens[pt.m.key].map((x) => {
                    const checked = pt.picked.includes(x.key);
                    return (
                      <label key={x.key} className={`${styles.pickCard} ${checked ? styles.pickCardOn : ''}`}>
                        <input
                          type="checkbox"
                          className={styles.pickInput}
                          checked={checked}
                          onChange={(e) => setPendingToggle({ ...pt, picked: e.target.checked ? [...pt.picked, x.key] : pt.picked.filter((k) => k !== x.key) })}
                        />
                        <span className={styles.pickTick} aria-hidden="true">{checked ? '✓' : ''}</span>
                        <span>{x.label}</span>
                      </label>
                    );
                  })}
                </div>
                {pt.picked.length === 0 && <div className={styles.pickWarn}>Pick at least one screen{pt.mode === 'screens' ? ' — to remove them all, turn the module off instead' : ''}.</div>}
              </div>
            )}
            {pt.mode === 'on' && !inPlan(pt.m) && (
              <>
                <label htmlFor="toggle-price" style={{ display: 'block', fontSize: 13, fontWeight: 600, margin: '12px 0 6px' }}>Price, ₹ / month <span className={styles.muted}>(added to the bill; 0 = free)</span></label>
                <input id="toggle-price" inputMode="decimal" value={pt.price} onChange={(e) => setPendingToggle({ ...pt, price: e.target.value })} placeholder="0" style={{ width: '100%', padding: '10px 12px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: 14 }} />
              </>
            )}
            {pt.mode === 'on' && inPlan(pt.m) && <div className={styles.muted} style={{ marginTop: 10, fontSize: 13 }}>Included in their plan — the bill does not change.</div>}
            {pt.mode === 'off' && (
              <div className={styles.muted} style={{ marginTop: 10, fontSize: 13 }}>
                {inPlan(pt.m)
                  ? (prices[pt.m.key] ?? 0) > 0 ? `In their plan: the bill goes down by ${inr(prices[pt.m.key] ?? 0)} / month.` : 'In their plan, but it has no price in Module Master — the bill does not change.'
                  : live.some((o) => o.moduleKey === pt.m.key && (o.priceMonthly ?? 0) > 0) ? 'Its monthly charge comes off the bill.' : 'It had no charge — the bill does not change.'}
              </div>
            )}
            {pt.mode !== 'screens' && <><label htmlFor="toggle-reason" style={{ display: 'block', fontSize: 13, fontWeight: 600, margin: '12px 0 6px' }}>Reason <span className={styles.muted}>(kept in the audit log)</span></label>
            <input
              id="toggle-reason"
              autoFocus={pt.mode === 'off'}
              value={pt.reason}
              onChange={(e) => setPendingToggle({ ...pt, reason: e.target.value })}
              placeholder={pt.m.entitled ? 'e.g. Not part of their agreement' : 'e.g. Agreed on the renewal call'}
              maxLength={300}
              style={{ width: '100%', padding: '10px 12px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: 14 }}
            /></>}
            {error && <div className={styles.error} style={{ marginTop: 10 }}>{error}</div>}
            <div className={notify.confirmActions}>
              <CommonButton type="button" variant="secondary" size="md" disabled={busy} onClick={() => setPendingToggle(null)}>Cancel</CommonButton>
              <CommonButton type="submit" variant={pt.mode === 'off' ? 'destructiveSolid' : 'success'} size="md" disabled={busy || (pt.mode !== 'screens' && !pt.reason.trim()) || (pt.mode !== 'off' && (screens[pt.m.key]?.length ?? 0) > 0 && !pt.picked.length)}>
                {busy ? 'Saving…' : pt.mode === 'off' ? 'Turn off' : pt.mode === 'on' ? 'Turn on' : 'Save screens'}
              </CommonButton>
            </div>
          </form>
        </div>
      )}
      <section className={styles.card}>
        <div className={styles.sectionHead}>
          <div>
            <h2 className={styles.sectionTitle}>Modules ({entitledCount} of {modules.length})</h2>
            <p className={styles.sectionDesc}>Worked out from the plan, add-ons and the grants below. A restriction always wins; a module also needs to be active and to have every module it depends on.</p>
          </div>
        </div>
        {error && <div className={styles.error} style={{ margin: '0 16px 12px' }}>{error}</div>}
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Module</th><th>Access</th><th>Because of</th><th>Until</th>{canEdit && <th>On / Off</th>}</tr></thead>
            <tbody>
              {modules.map((m) => (
                <tr key={m.key}>
                  <td>
                    <div className={styles.modHead}>
                      <strong>{m.name}</strong>
                      <span className={styles.code}>{m.key}</span>
                      {prices[m.key] ? <span className={styles.modPrice}>{inr(prices[m.key] ?? 0)}/mo{inPlan(m) ? ' · in plan' : ''}</span> : null}
                    </div>
                    {(screens[m.key]?.length ?? 0) > 0 && (() => {
                      const list = screens[m.key];
                      const onCount = list.filter((x) => x.on).length;
                      return (
                        <div className={styles.modScreens}>
                          <span className={styles.modCount}>{m.entitled && onCount < list.length ? `${onCount}/${list.length}` : list.length} screen{list.length === 1 ? '' : 's'}</span>
                          {list.map((x) => (
                            <span key={x.key} className={`${styles.screenChip} ${m.entitled && !x.on ? styles.screenChipOff : ''}`} title={m.entitled && !x.on ? 'Off for this organization' : undefined}>{x.label}</span>
                          ))}
                          {canEdit && m.entitled && (
                            <button type="button" className={styles.modEdit} disabled={busy} onClick={() => editScreens(m)}>Edit</button>
                          )}
                        </div>
                      );
                    })()}
                  </td>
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
                  {canEdit && (
                    <td>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={m.entitled}
                        aria-label={`${m.name}: turn ${m.entitled ? 'off' : 'on'}`}
                        disabled={busy}
                        onClick={() => void toggle(m)}
                        className={`${styles.switch} ${m.entitled ? styles.switchOn : ''}`}
                      >
                        <span className={styles.switchKnob} />
                      </button>
                    </td>
                  )}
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
