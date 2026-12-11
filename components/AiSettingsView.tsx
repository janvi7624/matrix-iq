'use client';

import { useEffect, useState } from 'react';
import AppShell from './AppShell';
import AiAdminTabs from './AiAdminTabs';
import { SkeletonRows } from './ui/Skeleton';
import historyStyles from './quotationHistory.module.css';

interface Settings {
  enabled: boolean;
  enabledDepartmentIds: string[];
  allDepartments: boolean;
  provider: 'groq' | 'anthropic' | 'openai';
  model: string;
  knowledgeTokenBudget: number;
  maxOutputTokens: number;
  timeoutMs: number;
  storeRawPrompts: boolean;
  retentionDays: number;
  realLeadDataApprovedProviders: string[];
  evalPaidProvidersEnabled: boolean;
}

interface Department {
  id: string;
  name: string;
}

const PROVIDERS = ['groq', 'anthropic', 'openai'] as const;

export default function AiSettingsView() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');

  useEffect(() => {
    Promise.all([
      fetch('/api/admin/ai/settings').then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      }),
      fetch('/api/departments')
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => [])
    ])
      .then(([s, d]) => {
        setSettings(s as Settings);
        setDepartments(Array.isArray(d) ? (d as Department[]) : []);
      })
      .catch(() => setError('Could not load AI settings.'));
  }, []);

  async function patch(change: Partial<Settings>) {
    if (!settings) return;
    setSaving(true);
    setSaved('');
    setError('');
    try {
      const response = await fetch('/api/admin/ai/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change)
      });
      if (!response.ok) throw new Error(String(response.status));
      setSettings((await response.json()) as Settings);
      setSaved('Saved.');
    } catch {
      setError('Could not save. Nothing was changed.');
    } finally {
      setSaving(false);
    }
  }

  function toggleDepartment(id: string) {
    if (!settings) return;
    const next = settings.enabledDepartmentIds.includes(id)
      ? settings.enabledDepartmentIds.filter((d) => d !== id)
      : [...settings.enabledDepartmentIds, id];
    patch({ enabledDepartmentIds: next });
  }

  function toggleApprovedProvider(name: string) {
    if (!settings) return;
    const next = settings.realLeadDataApprovedProviders.includes(name)
      ? settings.realLeadDataApprovedProviders.filter((p) => p !== name)
      : [...settings.realLeadDataApprovedProviders, name];
    patch({ realLeadDataApprovedProviders: next });
  }

  const content = !settings ? (
    error ? <div className={historyStyles.loginError}>{error}</div> : <SkeletonRows rows={6} />
  ) : (
    <>
      <AiAdminTabs active="/admin/ai/settings" isAiAdmin />

      {error && <div className={historyStyles.loginError}>{error}</div>}
      {saved && <div className={historyStyles.followUpOk}>{saved}</div>}

      <div className={historyStyles.historyCard}>
        <h3 className={historyStyles.h3Flush}>Pilot</h3>
        <p className={historyStyles.sub}>
          Analysis runs only where BOTH switches are on. The master switch alone does nothing — otherwise
          turning it on for one department would turn it on for every department.
        </p>

        <label className={historyStyles.permCheckboxLabel}>
          <input
            type="checkbox"
            checked={settings.enabled}
            disabled={saving}
            onChange={(e) => patch({ enabled: e.target.checked })}
          />
          AI analysis enabled
        </label>

        <label className={historyStyles.permCheckboxLabel}>
          <input
            type="checkbox"
            checked={settings.allDepartments}
            disabled={saving}
            onChange={(e) => patch({ allDepartments: e.target.checked })}
          />
          All departments (every lead, including leads with no department)
        </label>

        {!settings.allDepartments && <div className={historyStyles.chipGrid}>
          {departments.map((d) => (
            <button
              key={d.id}
              type="button"
              disabled={saving}
              onClick={() => toggleDepartment(d.id)}
              className={`${historyStyles.chipBtn} ${
                settings.enabledDepartmentIds.includes(d.id) ? historyStyles.chipBtnActive : ''
              }`}
            >
              {d.name}
            </button>
          ))}
          {departments.length === 0 && <span className={historyStyles.mutedInline}>No departments loaded.</span>}
        </div>}
      </div>

      <div className={historyStyles.historyCard}>
        <h3 className={historyStyles.h3Flush}>Provider</h3>
        <label className={historyStyles.loginField}>
          Provider
          <select
            className={historyStyles.plainSelect}
            value={settings.provider}
            disabled={saving}
            onChange={(e) => patch({ provider: e.target.value as Settings['provider'] })}
          >
            {PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label className={historyStyles.loginField}>
          Model override
          <input
            type="text"
            value={settings.model}
            disabled={saving}
            placeholder="leave blank for the adapter default"
            onChange={(e) => setSettings({ ...settings, model: e.target.value })}
            onBlur={(e) => patch({ model: e.target.value })}
          />
        </label>
      </div>

      <div className={historyStyles.historyCard}>
        <h3 className={historyStyles.h3Flush}>Real lead data</h3>
        <p className={historyStyles.sub}>
          A provider may receive a customer&rsquo;s own words only if it is ticked here. Nothing is ticked by
          default, so on a fresh install no provider may see real lead data &mdash; including the one selected
          above. Eval fixtures are anonymised and are not governed by this.
        </p>
        <div className={historyStyles.chipGrid}>
          {PROVIDERS.map((p) => (
            <button
              key={p}
              type="button"
              disabled={saving}
              onClick={() => toggleApprovedProvider(p)}
              className={`${historyStyles.chipBtn} ${
                settings.realLeadDataApprovedProviders.includes(p) ? historyStyles.chipBtnActive : ''
              }`}
            >
              {p}
            </button>
          ))}
        </div>
        {settings.realLeadDataApprovedProviders.length === 0 && (
          <p className={historyStyles.mutedInline}>
            No provider approved — analysis of real leads will be refused.
          </p>
        )}
      </div>

      <div className={historyStyles.historyCard}>
        <h3 className={historyStyles.h3Flush}>Spend and retention</h3>

        <label className={historyStyles.permCheckboxLabel}>
          <input
            type="checkbox"
            checked={settings.evalPaidProvidersEnabled}
            disabled={saving}
            onChange={(e) => patch({ evalPaidProvidersEnabled: e.target.checked })}
          />
          Let the scheduled eval use a paid provider
        </label>
        <p className={historyStyles.sub}>
          Off by default. The eval is the one caller nobody is watching while it runs, so it stays on the free
          tier unless told otherwise.
        </p>

        <label className={historyStyles.permCheckboxLabel}>
          <input
            type="checkbox"
            checked={settings.storeRawPrompts}
            disabled={saving}
            onChange={(e) => patch({ storeRawPrompts: e.target.checked })}
          />
          Store the full prompt on each run
        </label>
        <p className={historyStyles.sub}>
          Off by default. The raw prompt contains the customer&rsquo;s message verbatim, and it is never
          returned by the run log even when stored.
        </p>

        <label className={historyStyles.loginField}>
          Retention (days)
          <input
            type="number"
            min={1}
            value={settings.retentionDays}
            disabled={saving}
            onChange={(e) => setSettings({ ...settings, retentionDays: Number(e.target.value) })}
            onBlur={(e) => patch({ retentionDays: Number(e.target.value) })}
          />
        </label>
        <p className={historyStyles.sub}>
          Stamped onto each run when it is created, so shortening this does not retroactively delete history
          somebody was relying on.
        </p>
      </div>

      <div className={historyStyles.historyCard}>
        <h3 className={historyStyles.h3Flush}>Budgets</h3>
        <label className={historyStyles.loginField}>
          Knowledge token budget
          <input
            type="number"
            min={1}
            value={settings.knowledgeTokenBudget}
            disabled={saving}
            onChange={(e) => setSettings({ ...settings, knowledgeTokenBudget: Number(e.target.value) })}
            onBlur={(e) => patch({ knowledgeTokenBudget: Number(e.target.value) })}
          />
        </label>
        <label className={historyStyles.loginField}>
          Max output tokens
          <input
            type="number"
            min={1}
            value={settings.maxOutputTokens}
            disabled={saving}
            onChange={(e) => setSettings({ ...settings, maxOutputTokens: Number(e.target.value) })}
            onBlur={(e) => patch({ maxOutputTokens: Number(e.target.value) })}
          />
        </label>
        <p className={historyStyles.sub}>
          Reasoning models spend output tokens before the answer starts, and one attempt has about 75 seconds.
          6000 is sized to that at roughly 80 tokens a second; raising it much past that means calls get
          aborted after being billed.
        </p>
      </div>
    </>
  );

  return (
    <AppShell title="AI Settings" subtitle="Provider, pilot departments, data approval and spend">
      {content}
    </AppShell>
  );
}
