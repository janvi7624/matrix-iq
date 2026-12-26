'use client';

import { useEffect, useState } from 'react';
import { Archive, Cpu, Gauge, ShieldCheck, Sparkles } from 'lucide-react';
import AppShell from './AppShell';
import AiAdminTabs from './AiAdminTabs';
import ChatProviderSection from './ChatProviderSection';
import { SkeletonRows } from './ui/Skeleton';
import Input from './ui/Input';
import Select from './ui/Select';
import CommonChip from './ui/CommonChip';
import { useToast } from './ui/ToastProvider';
import { AiNotice, AiPill, AiRow, AiSection, AiSwitch, aiStyles } from './ai/AiUi';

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
  usdToInrRate: number;
}

interface Department {
  id: string;
  name: string;
}

const PROVIDERS = ['groq', 'anthropic', 'openai'] as const;
const PROVIDER_LABEL: Record<(typeof PROVIDERS)[number], string> = { groq: 'Groq', anthropic: 'Anthropic', openai: 'OpenAI' };

export default function AiSettingsView() {
  const toast = useToast();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);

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
      .catch(() => setLoadError('Could not load AI settings.'));
  }, []);

  async function patch(change: Partial<Settings>) {
    if (!settings) return;
    setSaving(true);
    try {
      const response = await fetch('/api/admin/ai/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change)
      });
      if (!response.ok) throw new Error(String(response.status));
      setSettings((await response.json()) as Settings);
      toast.success('Saved.');
    } catch {
      toast.error('Could not save. Nothing was changed.');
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

  // Numeric fields save on blur; Enter does the same.
  const numberInput = (key: 'retentionDays' | 'knowledgeTokenBudget' | 'maxOutputTokens' | 'usdToInrRate', suffix?: string, step?: string) =>
    settings && (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', justifyContent: 'flex-end' }}>
        <Input
          type="number"
          min={1}
          step={step}
          value={settings[key]}
          disabled={saving}
          style={{ maxWidth: 160, textAlign: 'right' }}
          onChange={(e) => setSettings({ ...settings, [key]: Number(e.target.value) })}
          onBlur={(e) => patch({ [key]: Number(e.target.value) })}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        {suffix && <span className={aiStyles.muted}>{suffix}</span>}
      </div>
    );

  const enabledCount = settings?.enabledDepartmentIds.length ?? 0;
  const live = !!settings?.enabled && (!!settings?.allDepartments || enabledCount > 0);

  const content = !settings ? (
    loadError ? <AiNotice tone="error">{loadError}</AiNotice> : <SkeletonRows rows={6} />
  ) : (
    <div className={aiStyles.stack}>
      <AiAdminTabs active="/admin/ai/settings" isAiAdmin />

      <AiSection
        icon={Sparkles}
        title="Pilot"
        description="Analysis runs only where BOTH are on: the master switch and the department. The master switch alone does nothing."
        aside={live ? <AiPill tone="on">{settings.allDepartments ? 'Live in all departments' : `Live in ${enabledCount} dept${enabledCount === 1 ? '' : 's'}`}</AiPill> : <AiPill tone="off">Not running</AiPill>}
      >
        <AiRow label="AI analysis" help="Master switch for lead analysis across the app." autoWidth>
          <AiSwitch label="AI analysis enabled" checked={settings.enabled} disabled={saving} onChange={(v) => patch({ enabled: v })} />
        </AiRow>
        <AiRow label="All departments" help="Every lead, including leads with no department." autoWidth>
          <AiSwitch label="All departments" checked={settings.allDepartments} disabled={saving} onChange={(v) => patch({ allDepartments: v })} />
        </AiRow>
        {!settings.allDepartments && <AiRow label="Pilot departments" help="Tap a department to switch AI on or off for it." autoWidth>
          <span className={aiStyles.muted}>{enabledCount} selected</span>
        </AiRow>}
        {!settings.allDepartments && <div className={aiStyles.chips}>
          {departments.map((d) => (
            <CommonChip
              key={d.id}
              size="md"
              selected={settings.enabledDepartmentIds.includes(d.id)}
              showCheck
              disabled={saving}
              onClick={() => toggleDepartment(d.id)}
              label={d.name}
            />
          ))}
          {departments.length === 0 && <span className={aiStyles.muted}>No departments loaded.</span>}
        </div>}
      </AiSection>

      <AiSection icon={Cpu} title="Provider" description="Which AI service answers, and an optional model override.">
        <AiRow label="Provider">
          <Select value={settings.provider} disabled={saving} onChange={(e) => patch({ provider: e.target.value as Settings['provider'] })}>
            {PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {PROVIDER_LABEL[p]}
              </option>
            ))}
          </Select>
        </AiRow>
        <AiRow label="Model override" help="Leave blank to use the provider's default model.">
          <Input
            type="text"
            value={settings.model}
            disabled={saving}
            placeholder="Default model"
            onChange={(e) => setSettings({ ...settings, model: e.target.value })}
            onBlur={(e) => patch({ model: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        </AiRow>
      </AiSection>

      <AiSection
        icon={ShieldCheck}
        title="Real lead data"
        description="A provider may receive a customer's own words only if it is approved here. Nothing is approved by default — including the provider selected above. Anonymised eval fixtures are not affected."
      >
        <div className={aiStyles.chips} style={{ paddingTop: 14 }}>
          {PROVIDERS.map((p) => (
            <CommonChip
              key={p}
              size="md"
              selected={settings.realLeadDataApprovedProviders.includes(p)}
              showCheck
              disabled={saving}
              onClick={() => toggleApprovedProvider(p)}
              label={PROVIDER_LABEL[p]}
            />
          ))}
        </div>
        {settings.realLeadDataApprovedProviders.length === 0 ? (
          <div style={{ paddingBottom: 14 }}>
            <AiNotice tone="warn">No provider approved — analysis of real leads will be refused.</AiNotice>
          </div>
        ) : (
          !settings.realLeadDataApprovedProviders.includes(settings.provider) && (
            <div style={{ paddingBottom: 14 }}>
              <AiNotice tone="warn">The selected provider ({PROVIDER_LABEL[settings.provider]}) is not approved for real lead data.</AiNotice>
            </div>
          )
        )}
      </AiSection>

      <ChatProviderSection />

      <AiSection icon={Archive} title="Spend and retention">
        <AiRow label="Paid provider for scheduled eval" help="Off by default. The eval runs unattended, so it stays on the free tier unless allowed here." autoWidth>
          <AiSwitch label="Let the scheduled eval use a paid provider" checked={settings.evalPaidProvidersEnabled} disabled={saving} onChange={(v) => patch({ evalPaidProvidersEnabled: v })} />
        </AiRow>
        <AiRow label="Store the full prompt on each run" help="Off by default. The prompt contains the customer's message verbatim; it is never shown in the run log even when stored." autoWidth>
          <AiSwitch label="Store the full prompt on each run" checked={settings.storeRawPrompts} disabled={saving} onChange={(v) => patch({ storeRawPrompts: v })} />
        </AiRow>
        <AiRow label="Retention" help="Stamped onto each run when created — shortening it does not delete existing history.">
          {numberInput('retentionDays', 'days')}
        </AiRow>
        <AiRow label="USD → INR rate" help="Providers bill in US dollars. The run log shows spend in rupees at this rate — set it to your card's billing rate.">
          {numberInput('usdToInrRate', '₹ per $1', '0.01')}
        </AiRow>
      </AiSection>

      <AiSection icon={Gauge} title="Budgets" description="Token limits per analysis.">
        <AiRow label="Knowledge token budget" help="How much product knowledge is sent with each analysis.">
          {numberInput('knowledgeTokenBudget', 'tokens')}
        </AiRow>
        <AiRow
          label="Max output tokens"
          help="Reasoning models spend output tokens before answering, and one attempt has ~75 s. 6000 fits that at ~80 tokens/s; much higher means calls are aborted after being billed."
        >
          {numberInput('maxOutputTokens', 'tokens')}
        </AiRow>
      </AiSection>
    </div>
  );

  return (
    <AppShell title="AI Settings" subtitle="Provider, pilot departments, data approval and spend">
      {content}
    </AppShell>
  );
}
