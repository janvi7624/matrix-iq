'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/ui/AppLink';
import Dropdown from '@/components/ui/Dropdown';
import {
  MODULE_AVAILABILITIES,
  MODULE_AVAILABILITY_LABEL,
  MODULE_STATUSES,
  MODULE_STATUS_LABEL,
  MODULE_TIERS,
  MODULE_TIER_LABEL,
  type ModuleAvailability,
  type ModuleStatus,
  type ModuleTier
} from '@/lib/moduleCatalog';
import styles from './platform.module.css';
import { useConfirm } from '@/components/ui/ConfirmDialog';

// Create / edit one Module Master module (docs/enterprise-saas-audit.md §5.1).
// Navigation keys and routes are what make a module enforceable: the
// module_config tiles it unlocks and the page/API paths that need it.

export interface ModuleEditorValue {
  key: string;
  name: string;
  description: string;
  category: string;
  version: string;
  status: ModuleStatus;
  tier: ModuleTier;
  availability: ModuleAvailability;
  ownerOrganizationId: string;
  priceMonthly: string;
  dependsOn: string[];
  navKeys: string;
  routePrefixes: string;
  sort: string;
}

const STATUS_HINT: Record<ModuleStatus, string> = {
  draft: 'Not released: nobody has it yet, even if a subscription includes it.',
  active: 'Released: organizations entitled to it can use it.',
  deprecated: 'Still works for organizations that have it; do not sell it any more.',
  archived: 'Withdrawn: nobody has it, whatever their subscription says.'
};

export default function ModuleEditor({
  initial,
  isNew,
  canEdit,
  otherModules,
  organizations
}: {
  initial: ModuleEditorValue;
  isNew: boolean;
  canEdit: boolean;
  otherModules: { key: string; name: string }[];
  organizations: { id: string; name: string; slug: string }[];
}) {
  const confirm = useConfirm();
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof ModuleEditorValue) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [key]: e.target.value }));
  const toggleDependency = (key: string) =>
    setV((x) => ({ ...x, dependsOn: x.dependsOn.includes(key) ? x.dependsOn.filter((d) => d !== key) : [...x.dependsOn, key] }));
  const archiving = !isNew && initial.status !== 'archived' && v.status === 'archived';

  async function save(event: FormEvent) {
    event.preventDefault();
    if (archiving && !(await confirm({ title: `Archive “${v.name}”?`, message: 'Every organization loses it straight away, whatever its subscription includes.', confirmLabel: 'Archive module', danger: true }))) return;
    setBusy(true);
    setError('');
    setSaved(false);
    const response = await fetch(isNew ? '/api/platform/modules' : `/api/platform/modules/${encodeURIComponent(v.key)}`, {
      method: isNew ? 'POST' : 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...v, sort: Number(v.sort) || 0 })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(data?.error || 'Could not save the module.');
      return;
    }
    if (isNew) router.push(`/platform/modules/${encodeURIComponent(data.key)}`);
    else setSaved(true);
  }

  return (
    <form className={`${styles.card} ${styles.form}`} onSubmit={save} noValidate>
      {error && <div className={styles.error}>{error}</div>}
      {saved && <div className={`${styles.success} ${styles.fieldWide}`}>Saved. Organizations pick up the change within a minute.</div>}

      <div className={styles.section}>Module</div>
      <div className={styles.field}>
        <label htmlFor="m-key">Module key</label>
        <input id="m-key" value={v.key} onChange={set('key')} disabled={!isNew || !canEdit} placeholder="assetTracking" />
        <span className={styles.hint}>Can&apos;t be changed later; subscriptions and grants refer to it.</span>
      </div>
      <div className={styles.field}>
        <label htmlFor="m-name">Display name</label>
        <input id="m-name" value={v.name} onChange={set('name')} disabled={!canEdit} />
      </div>
      <div className={`${styles.field} ${styles.fieldWide}`}>
        <label htmlFor="m-desc">Description</label>
        <textarea id="m-desc" rows={3} value={v.description} onChange={set('description')} disabled={!canEdit} />
      </div>
      <div className={styles.field}>
        <label htmlFor="m-cat">Category</label>
        <input id="m-cat" value={v.category} onChange={set('category')} disabled={!canEdit} placeholder="People & HR" />
      </div>
      <div className={styles.field}>
        <label htmlFor="m-ver">Version</label>
        <input id="m-ver" value={v.version} onChange={set('version')} disabled={!canEdit} placeholder="1.0.0" />
      </div>

      <div className={styles.section}>Release and availability</div>
      <div className={styles.field}>
        <label htmlFor="m-status">Status</label>
        <select id="m-status" value={v.status} onChange={set('status')} disabled={!canEdit}>
          {MODULE_STATUSES.map((s) => <option key={s} value={s}>{MODULE_STATUS_LABEL[s]}</option>)}
        </select>
        <span className={styles.hint}>{STATUS_HINT[v.status]}</span>
      </div>
      <div className={styles.field}>
        <label htmlFor="m-tier">Tier</label>
        <select id="m-tier" value={v.tier} onChange={set('tier')} disabled={!canEdit}>
          {MODULE_TIERS.map((t) => <option key={t} value={t}>{MODULE_TIER_LABEL[t]}</option>)}
        </select>
      </div>
      <div className={styles.field}>
        <label htmlFor="m-avail">Availability</label>
        <select id="m-avail" value={v.availability} onChange={set('availability')} disabled={!canEdit}>
          {MODULE_AVAILABILITIES.map((a) => <option key={a} value={a}>{MODULE_AVAILABILITY_LABEL[a]}</option>)}
        </select>
        <span className={styles.hint}>
          {v.availability === 'org_specific'
            ? 'Only the owner organization can ever have it — grants to anyone else are refused.'
            : v.availability === 'shared'
              ? 'Built for one client, now sold to others too.'
              : 'Part of the standard product.'}
        </span>
      </div>
      {v.availability === 'org_specific' && (
        <div className={styles.field}>
          <label>Owner organization</label>
          <Dropdown
            value={v.ownerOrganizationId}
            onChange={(id) => setV((x) => ({ ...x, ownerOrganizationId: id }))}
            searchable
            placeholder="Choose the organization"
            ariaLabel="Owner organization"
            disabled={!canEdit}
            options={organizations.map((o) => ({ value: o.id, label: o.name, description: o.slug }))}
          />
        </div>
      )}
      <div className={styles.field}>
        <label htmlFor="m-price">Add-on price / month (₹)</label>
        <input id="m-price" inputMode="decimal" value={v.priceMonthly} onChange={set('priceMonthly')} disabled={!canEdit} placeholder="Empty = not sold separately" />
        <span className={styles.hint}>
          With a price, an active module is offered as a monthly addition to an organization&apos;s subscription, starting at this price. Built-in modules are priced in Pricing instead, and a module built for one organization is billed through its customization.
        </span>
      </div>
      <div className={styles.field}>
        <label htmlFor="m-sort">Sort order</label>
        <input id="m-sort" inputMode="numeric" value={v.sort} onChange={set('sort')} disabled={!canEdit} />
      </div>

      <div className={styles.section}>What it unlocks</div>
      <div className={`${styles.field} ${styles.fieldWide}`}>
        <label htmlFor="m-nav">Navigation keys (one per line)</label>
        <textarea id="m-nav" rows={4} value={v.navKeys} onChange={set('navKeys')} disabled={!canEdit} placeholder={'hr-assets\nhr-asset-reports'} />
        <span className={styles.hint}>Module Manager tile keys. A tile no module claims is core: every organization has it.</span>
      </div>
      <div className={`${styles.field} ${styles.fieldWide}`}>
        <label htmlFor="m-routes">Pages and APIs (one per line)</label>
        <textarea id="m-routes" rows={4} value={v.routePrefixes} onChange={set('routePrefixes')} disabled={!canEdit} placeholder={'/hr/assets\n/api/hr/assets'} />
        <span className={styles.hint}>Paths that need this module, including everything below them. The longest match wins when modules overlap.</span>
      </div>

      <div className={styles.section}>Depends on ({v.dependsOn.length})</div>
      <div className={`${styles.field} ${styles.fieldWide}`}>
        <div className={styles.checkList}>
          {otherModules.map((m) => (
            <label key={m.key} className={styles.checkLine}>
              <input type="checkbox" checked={v.dependsOn.includes(m.key)} onChange={() => toggleDependency(m.key)} disabled={!canEdit} /> {m.name}
            </label>
          ))}
        </div>
        <span className={styles.hint}>An organization only gets this module when it also has every module ticked here.</span>
      </div>

      {archiving && <div className={`${styles.error} ${styles.fieldWide}`}>Archiving removes this module from every organization immediately.</div>}

      <div className={styles.actions}>
        <Link href="/platform/modules" className={styles.secondary}>Back</Link>
        {canEdit && <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Saving…' : isNew ? 'Create module' : 'Save module'}</button>}
      </div>
    </form>
  );
}
