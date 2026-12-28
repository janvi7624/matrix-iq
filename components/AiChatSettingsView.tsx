'use client';

import { useEffect, useState } from 'react';
import { Activity, Ban, Gauge, Globe, IndianRupee, LayoutGrid, MessageCircle } from 'lucide-react';
import AppShell from './AppShell';
import AiAdminTabs from './AiAdminTabs';
import { SkeletonRows } from './ui/Skeleton';
import CommonButton from './ui/CommonButton';
import Input from './ui/Input';
import StatTile from './ui/StatTile';
import { useToast } from './ui/ToastProvider';
import { AiNotice, AiPill, AiRow, AiSection, AiSwitch, aiStyles } from './ai/AiUi';
import type { ChatProblem } from '@/lib/chat/user/providers';
import { CHAT_SCREEN_KEYS, CHAT_SCREENS, type ChatModuleKey } from '@/lib/chat/screens';
import type { ChatReadiness, ChatSwitches, ChatSwitchPatch, ChatUsageDay } from '@/lib/chat/adminChatSettings';

interface Data {
  switches: ChatSwitches;
  readiness: ChatReadiness;
  usdToInrRate: number;
  today: string;
  usage: ChatUsageDay[];
  /** This organization runs the public website, so its settings apply there. */
  website: boolean;
}

interface ModuleRow {
  key: ChatModuleKey;
  label: string;
  help: string;
}
const screensOf = (group: string): ModuleRow[] => CHAT_SCREEN_KEYS.filter((k) => CHAT_SCREENS[k].group === group).map((key) => ({ key, label: CHAT_SCREENS[key].label, help: CHAT_SCREENS[key].help }));
const GROUPS: { title: string; rows: ModuleRow[] }[] = [
  { title: 'Tasks', rows: [{ key: 'tasks', label: 'Tasks', help: 'My tasks, team tasks and TMS tasks.' }] },
  {
    title: 'Sales',
    rows: [
      { key: 'leads', label: 'Leads and follow-ups', help: 'Leads, follow-ups and lead counts.' },
      { key: 'projects', label: 'Sales projects', help: 'Projects from the Project Dashboard.' },
      ...screensOf('Sales')
    ]
  },
  ...[...new Set(CHAT_SCREEN_KEYS.map((k) => CHAT_SCREENS[k].group))].filter((g) => g !== 'Sales').map((title) => ({ title, rows: screensOf(title) }))
];

const PROBLEM: Record<Exclude<ChatProblem, 'off'>, string> = {
  no_module: 'No module is on, so the chat button stays hidden.',
  no_provider: 'No AI provider is approved for staff chat, so built-in answers are used. An admin or superadmin can approve one in Settings > Chat provider.',
  no_model: 'The approved AI provider has no model set.',
  no_key: 'The approved AI provider has no API key on this server.',
  no_pricing: 'The approved AI provider has no price set.',
  no_budget: 'The daily spend limit is 0, so a paid AI provider cannot be used.'
};

const PUBLIC_PROBLEM: Partial<Record<ChatProblem, string>> = {
  no_provider: 'No AI provider is approved for public chat, so the published website text answers instead. An admin or superadmin can approve one in Settings > Chat provider.',
  no_budget: 'The website spend limit is 0, so the published website text answers instead.'
};

const LIMITS = [
  { key: 'userMessagesPerHour', label: 'Messages per hour', help: 'For each person.', min: 1, max: 1000, step: 1 },
  { key: 'userMessagesPerDay', label: 'Messages per 24 hours', help: 'For each person.', min: 1, max: 10_000, step: 1 },
  { key: 'userDailyCapUsd', label: 'Daily spend limit', help: 'For the whole company. Chat stops for the day once it is reached.', min: 0, max: 1000, step: 0.01 }
] as const;
const PUBLIC_LIMIT = { key: 'publicDailyCapUsd', label: 'Website daily spend limit', help: 'For all visitors together. Once reached, the published website text answers until the next day.', min: 0, max: 1000, step: 0.01 } as const;
type Limit = (typeof LIMITS)[number] | typeof PUBLIC_LIMIT;
type LimitKey = Limit['key'];

export default function AiChatSettingsView() {
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  // What is typed in a limit field but not saved yet.
  const [draft, setDraft] = useState<Partial<Record<LimitKey, string>>>({});

  useEffect(() => {
    fetch('/api/admin/ai/chat')
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((d) => setData(d as Data))
      .catch(() => setLoadError('Could not load the chatbot settings.'));
  }, []);

  async function patch(change: ChatSwitchPatch) {
    setSaving(true);
    try {
      const response = await fetch('/api/admin/ai/chat', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change)
      });
      if (!response.ok) throw new Error(String(response.status));
      const saved = (await response.json()) as Omit<Data, 'today' | 'usage' | 'website'>;
      setData((d) => d && { ...d, ...saved });
      toast.success('Saved.');
    } catch {
      toast.error('Could not save. Nothing was changed.');
    } finally {
      setSaving(false);
    }
  }

  async function saveLimit({ key, label, min, max, step }: Limit) {
    const typed = draft[key];
    if (typed === undefined || !data) return;
    const value = Number(typed);
    const valid = typed.trim() !== '' && value >= min && value <= max && (step !== 1 || Number.isInteger(value));
    if (!valid) toast.error(`${label} must be ${step === 1 ? 'a whole number ' : ''}from ${min} to ${max.toLocaleString('en-IN')}.`);
    else if (value !== data.switches[key]) await patch({ [key]: value });
    setDraft((d) => ({ ...d, [key]: undefined }));
  }

  if (!data) {
    return (
      <AppShell title="Chatbot" subtitle="Switches, limits and usage">
        {loadError ? <AiNotice tone="error">{loadError}</AiNotice> : <SkeletonRows rows={6} />}
      </AppShell>
    );
  }

  const { switches, readiness, usdToInrRate, usage, today } = data;
  const inr = (usd: number) => `₹${(usd * usdToInrRate).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const now = usage.find((u) => u.day === today) ?? { calls: 0, refusals: 0, spentUsd: 0 };
  const problems = readiness.problems.filter((p): p is Exclude<ChatProblem, 'off'> => p !== 'off');
  const pill = !switches.userEnabled ? (
    <AiPill tone="off">Off</AiPill>
  ) : !readiness.buttonShown ? (
    <AiPill tone="warn">On, but hidden</AiPill>
  ) : readiness.builtIn ? (
    <AiPill tone="warn">On, without AI</AiPill>
  ) : readiness.testOnly ? (
    <AiPill tone="warn">Test answers only</AiPill>
  ) : (
    <AiPill tone="on">Live</AiPill>
  );

  const limitRow = (l: Limit) => (
    <AiRow key={l.key} label={l.label} help={l.help}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', justifyContent: 'flex-end' }}>
        <Input
          type="number"
          aria-label={l.label}
          min={l.min}
          max={l.max}
          step={l.step}
          value={draft[l.key] ?? String(switches[l.key])}
          disabled={saving}
          style={{ maxWidth: 160, textAlign: 'right' }}
          onChange={(e) => setDraft((d) => ({ ...d, [l.key]: e.target.value }))}
          onBlur={() => saveLimit(l)}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        {(l.key === 'userDailyCapUsd' || l.key === 'publicDailyCapUsd') && <span className={aiStyles.muted}>USD ({inr(switches[l.key])})</span>}
      </div>
    </AiRow>
  );

  return (
    <AppShell title="Chatbot" subtitle="Switches, limits and usage">
      <div className={aiStyles.stack}>
        <AiAdminTabs active="/admin/ai/chat" isAiAdmin />

        <AiSection icon={MessageCircle} title="Staff chatbot" description="Each person sees only what they can already open in MatrixIQ." aside={pill}>
          <AiRow label="Chatbot for staff" help="Shows the chat button to signed-in staff. Turning it off stops new messages at once." autoWidth>
            <AiSwitch label="Chatbot for staff" checked={switches.userEnabled} disabled={saving} onChange={(v) => patch({ userEnabled: v })} />
          </AiRow>
          {(problems.length > 0 || readiness.testOnly) && (
            <div style={{ display: 'grid', gap: 8, paddingBottom: 14 }}>
              {problems.map((p) => (
                <AiNotice key={p} tone="warn">{PROBLEM[p]}</AiNotice>
              ))}
              {readiness.builtIn && <AiNotice tone="info">Built-in answers list and search records by topic, name, date and status. They run on this server and send nothing to an AI company.</AiNotice>}
              {readiness.testOnly && <AiNotice tone="info">This server uses the built-in test provider. Replies are not from a real AI.</AiNotice>}
            </div>
          )}
        </AiSection>

        <AiSection icon={LayoutGrid} title="Modules" description="What the chatbot may look up. A module that is on is still closed to anyone who cannot open that screen themselves.">
          {GROUPS.map((g) => {
            const allOn = g.rows.every((m) => switches.modules[m.key]);
            return (
              <div key={g.title} role="group" aria-label={g.title}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '16px 0 4px' }}>
                  <strong>{g.title}</strong>
                  {g.rows.length > 1 && (
                    <CommonButton variant="link" size="sm" disabled={saving} onClick={() => patch({ modules: Object.fromEntries(g.rows.map((m) => [m.key, !allOn])) })}>
                      {allOn ? 'Turn all off' : 'Turn all on'}
                    </CommonButton>
                  )}
                </div>
                {g.rows.map((m) => (
                  <AiRow key={m.key} label={m.label} help={m.help} autoWidth>
                    <AiSwitch label={m.label} checked={switches.modules[m.key]} disabled={saving} onChange={(v) => patch({ modules: { [m.key]: v } })} />
                  </AiRow>
                ))}
              </div>
            );
          })}
        </AiSection>

        <AiSection icon={Gauge} title="Limits">
          {LIMITS.map(limitRow)}
        </AiSection>

        {data.website && (
          <AiSection
            icon={Globe}
            title="Website assistant"
            description="On the public pages, before login. It answers from the published website text and can never see MatrixIQ records."
            aside={<AiPill tone="on">{readiness.publicProblems.length ? 'Published text' : 'AI answers'}</AiPill>}
          >
            <AiRow label="AI answers" help="Lets the AI word the answer. Off: the published text answers, with no AI and no cost." autoWidth>
              <AiSwitch label="AI answers on the website" checked={switches.publicEnabled} disabled={saving} onChange={(v) => patch({ publicEnabled: v })} />
            </AiRow>
            {switches.publicEnabled && readiness.publicProblems.length > 0 && (
              <div style={{ display: 'grid', gap: 8, paddingBottom: 14 }}>
                {readiness.publicProblems.filter((p): p is Exclude<ChatProblem, 'off'> => p !== 'off').map((p) => (
                  <AiNotice key={p} tone="warn">{PUBLIC_PROBLEM[p] ?? PROBLEM[p]}</AiNotice>
                ))}
              </div>
            )}
            {limitRow(PUBLIC_LIMIT)}
          </AiSection>
        )}

        <AiSection icon={Activity} title="Usage" description="Totals only. Conversations are visible to their owner and nobody else." padded>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <StatTile label="AI calls today" value={now.calls} icon={<Activity size={18} />} tone="info" />
            <StatTile label="Spent today" value={inr(now.spentUsd)} icon={<IndianRupee size={18} />} />
            <StatTile label="Stopped by the spend limit" value={now.refusals} icon={<Ban size={18} />} tone={now.refusals ? 'warning' : 'default'} />
          </div>
          {usage.length > 0 && (
            <div className={aiStyles.tableWrap} style={{ marginTop: 14 }}>
              <table className={aiStyles.table}>
                <thead>
                  <tr>
                    <th>Last 7 days</th>
                    <th className={aiStyles.num}>AI calls</th>
                    <th className={aiStyles.num}>Spent</th>
                    <th className={aiStyles.num}>Stopped by limit</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.map((u) => (
                    <tr key={u.day}>
                      <td>{new Date(`${u.day}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                      <td className={aiStyles.num}>{u.calls}</td>
                      <td className={aiStyles.num}>{inr(u.spentUsd)}</td>
                      <td className={aiStyles.num}>{u.refusals}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AiSection>
      </div>
    </AppShell>
  );
}
