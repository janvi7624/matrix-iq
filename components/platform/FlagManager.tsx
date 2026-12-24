'use client';

import { useState } from 'react';
import { FLAG_DESCRIPTION_MAX, FLAG_KEY_MAX, resolveFlag, validateFlagKey, type FeatureFlagRecord } from '@/lib/platform/featureFlagRules';
import styles from './platform.module.css';
import Select from '@/components/ui/Select';
import { useConfirm } from '@/components/ui/ConfirmDialog';

interface Option {
  id: string;
  name: string;
}

type Result = { ok: boolean; data: { flags?: FeatureFlagRecord[]; error?: string } };

async function send(url: string, method: string, body?: unknown): Promise<Result> {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, data };
}

function flagUrl(key: string): string {
  return `/api/platform/flags/${encodeURIComponent(key)}`;
}

function FlagCard({
  flag,
  organizations,
  canManage,
  busy,
  run
}: {
  flag: FeatureFlagRecord;
  organizations: Option[];
  canManage: boolean;
  busy: boolean;
  run: (action: () => Promise<Result>) => Promise<boolean>;
}) {
  const confirm = useConfirm();
  const [description, setDescription] = useState(flag.description);
  const [pickOrg, setPickOrg] = useState('');
  const [pickValue, setPickValue] = useState<'on' | 'off'>('on');
  const orgName = new Map(organizations.map((o) => [o.id, o.name]));
  const overrides = Object.entries(flag.org_overrides);
  const available = organizations.filter((o) => !(o.id in flag.org_overrides));

  function setOverride(orgId: string, value: string) {
    run(() => send(flagUrl(flag.key), 'PATCH', { orgId, override: value }));
  }

  return (
    <section className={`${styles.card} ${styles.flagCard}`}>
      <div className={styles.flagHead}>
        <div className={styles.inlineRow}>
          <span className={styles.code}>{flag.key}</span>
          <span className={`${styles.pill} ${flag.enabled_default ? styles.pill_ok : styles.pill_warn}`}>Default {flag.enabled_default ? 'on' : 'off'}</span>
        </div>
        {canManage && (
          <div className={styles.rowActions}>
            <button type="button" className={styles.smallBtn} disabled={busy} onClick={() => run(() => send(flagUrl(flag.key), 'PATCH', { enabledDefault: !flag.enabled_default }))}>
              Turn default {flag.enabled_default ? 'off' : 'on'}
            </button>
            <button
              type="button"
              className={`${styles.smallBtn} ${styles.dangerBtn}`}
              disabled={busy}
              onClick={async () => {
                if (await confirm({ title: 'Delete flag?', message: `Delete the flag “${flag.key}”? Code that checks it will see it as off.`, confirmLabel: 'Delete', danger: true })) run(() => send(flagUrl(flag.key), 'DELETE'));
              }}
            >
              Delete
            </button>
          </div>
        )}
      </div>

      {canManage ? (
        <div className={styles.inlineRow}>
          <input value={description} maxLength={FLAG_DESCRIPTION_MAX} placeholder="What does this flag control?" onChange={(e) => setDescription(e.target.value)} aria-label="Description" />
          <button type="button" className={styles.smallBtn} disabled={busy || description.trim() === flag.description} onClick={() => run(() => send(flagUrl(flag.key), 'PATCH', { description }))}>
            Save description
          </button>
        </div>
      ) : (
        <div className={styles.muted}>{flag.description || 'No description.'}</div>
      )}

      <table className={styles.table}>
        <thead><tr><th>Organization override</th><th>Setting</th><th>Effective</th></tr></thead>
        <tbody>
          {overrides.length === 0 && <tr><td colSpan={3} className={styles.muted}>No overrides — every organization uses the default.</td></tr>}
          {overrides.map(([orgId, value]) => (
            <tr key={orgId}>
              <td>{orgName.get(orgId) || <span className={styles.muted}>{orgId}</span>}</td>
              <td>
                {canManage ? (
                  <Select auto dropdownSize="sm" value={value ? 'on' : 'off'} disabled={busy} onChange={(e) => setOverride(orgId, e.target.value)} aria-label="Override">
                    <option value="on">On</option>
                    <option value="off">Off</option>
                    <option value="inherit">Inherit default</option>
                  </Select>
                ) : value ? 'On' : 'Off'}
              </td>
              <td>
                <span className={`${styles.pill} ${resolveFlag(flag, orgId) ? styles.pill_ok : styles.pill_error}`}>{resolveFlag(flag, orgId) ? 'On' : 'Off'}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {canManage && available.length > 0 && (
        <div className={styles.inlineRow}>
          <Select searchable auto dropdownSize="sm" value={pickOrg} onChange={(e) => setPickOrg(e.target.value)} aria-label="Organization">
            <option value="">Override for an organization…</option>
            {available.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </Select>
          <Select auto dropdownSize="sm" value={pickValue} onChange={(e) => setPickValue(e.target.value as 'on' | 'off')} aria-label="Value">
            <option value="on">On</option>
            <option value="off">Off</option>
          </Select>
          <button
            type="button"
            className={styles.smallBtn}
            disabled={busy || !pickOrg}
            onClick={() => run(() => send(flagUrl(flag.key), 'PATCH', { orgId: pickOrg, override: pickValue })).then((ok) => {
              if (ok) setPickOrg('');
            })}
          >
            Add override
          </button>
        </div>
      )}
      {flag.updated_by && <div className={styles.muted}>Last changed by {flag.updated_by}</div>}
    </section>
  );
}

export default function FlagManager({ initial, organizations, canManage }: { initial: FeatureFlagRecord[]; organizations: Option[]; canManage: boolean }) {
  const [flags, setFlags] = useState<FeatureFlagRecord[]>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [key, setKey] = useState('');
  const [description, setDescription] = useState('');
  const [enabledDefault, setEnabledDefault] = useState(false);

  async function run(action: () => Promise<Result>): Promise<boolean> {
    setBusy(true);
    setError('');
    const result = await action().catch((): Result => ({ ok: false, data: { error: 'Network error.' } }));
    setBusy(false);
    if (!result.ok) {
      setError(result.data.error || 'Something went wrong.');
      return false;
    }
    if (result.data.flags) setFlags(result.data.flags);
    return true;
  }

  function create(event: React.FormEvent) {
    event.preventDefault();
    const checked = validateFlagKey(key);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    run(() => send('/api/platform/flags', 'POST', { key: checked.key, description, enabledDefault })).then((ok) => {
      if (!ok) return;
      setKey('');
      setDescription('');
      setEnabledDefault(false);
    });
  }

  return (
    <>
      {canManage && (
        <section className={styles.card}>
          <form className={styles.form} onSubmit={create}>
            <div className={styles.section}>New flag</div>
            <div className={styles.field}>
              <label htmlFor="flag-key">Key</label>
              <input id="flag-key" value={key} maxLength={FLAG_KEY_MAX} placeholder="reports.new_export" onChange={(e) => setKey(e.target.value.toLowerCase())} required />
              <span className={styles.hint}>Lower-case letters, digits, “_”, “.” and “-”. Cannot be renamed.</span>
            </div>
            <div className={styles.field}>
              <label htmlFor="flag-desc">Description</label>
              <input id="flag-desc" value={description} maxLength={FLAG_DESCRIPTION_MAX} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label>
                <input type="checkbox" checked={enabledDefault} onChange={(e) => setEnabledDefault(e.target.checked)} /> On by default
              </label>
            </div>
            <div className={styles.actions}>
              <button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Saving…' : 'Create flag'}</button>
            </div>
          </form>
        </section>
      )}
      {error && <div className={styles.error}>{error}</div>}
      {flags.length === 0 && (
        <section className={styles.card}>
          <span className={styles.muted}>No feature flags yet.</span>
        </section>
      )}
      {flags.map((flag) => (
        <FlagCard key={`${flag.key}:${flag.updated_at}`} flag={flag} organizations={organizations} canManage={canManage} busy={busy} run={run} />
      ))}
    </>
  );
}
