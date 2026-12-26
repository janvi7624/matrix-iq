'use client';

import { useEffect, useState } from 'react';
import { Bot } from 'lucide-react';
import CommonButton from './ui/CommonButton';
import Input from './ui/Input';
import Select from './ui/Select';
import { SkeletonRows } from './ui/Skeleton';
import { useConfirm } from './ui/ConfirmDialog';
import { useToast } from './ui/ToastProvider';
import { AiNotice, AiPill, AiRow, AiSection, AiSwitch, aiStyles } from './ai/AiUi';
import type { ChatProviderPatch, ChatProviderRow } from '@/lib/chat/adminChatProviders';
import { ANSWER_TOKENS_MAX, ANSWER_TOKENS_MIN } from '@/lib/ai/chatSettings';
import { approvalNotice, CHAT_PROVIDER_LABEL, type ChatProviderKey, type ChatUse } from '@/lib/chat/providerDisclosure';

interface Data {
  providers: ChatProviderRow[];
  maxOutputTokens: number;
  canEdit: boolean;
}
type Draft = { model: string; input: string; output: string };

const toDraft = (r: ChatProviderRow): Draft => ({ model: r.model, input: r.price ? String(r.price.inputPerMTok) : '', output: r.price ? String(r.price.outputPerMTok) : '' });
const GAP: Record<ChatProviderRow['gaps'][number], string> = { no_model: 'a model', no_key: 'an API key on the server', no_pricing: 'prices' };

export default function ChatProviderSection() {
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [length, setLength] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<ChatProviderKey, Draft>>>({});

  useEffect(() => {
    fetch('/api/admin/ai/chat-providers')
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((d) => setData(d as Data))
      .catch(() => setFailed(true));
  }, []);

  async function save(patch: ChatProviderPatch): Promise<boolean> {
    setSaving(true);
    try {
      const response = await fetch('/api/admin/ai/chat-providers', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      if (!response.ok) throw new Error(String(response.status));
      setData((await response.json()) as Data);
      toast.success('Saved.');
      return true;
    } catch {
      toast.error('Could not save. Nothing was changed.');
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function approve(provider: ChatProviderKey, use: ChatUse, on: boolean) {
    const field = use === 'staff' ? 'staffApproved' : 'publicApproved';
    if (!on) return void save({ provider, [field]: false });
    const label = CHAT_PROVIDER_LABEL[provider];
    const yes = await confirm({ title: `Approve ${label} for ${use} chat?`, message: approvalNotice(provider, use), confirmLabel: `Approve ${label}`, danger: true });
    if (yes) await save({ provider, [field]: true, confirmed: use });
  }

  async function saveDetails(provider: ChatProviderKey, draft: Draft) {
    const { input, output } = draft;
    if (!input.trim() !== !output.trim()) return toast.error('Enter both prices, or leave both empty.');
    const price = input.trim() ? { inputPerMTok: Number(input), outputPerMTok: Number(output) } : null;
    if (price && !(price.inputPerMTok > 0 && price.outputPerMTok > 0)) return toast.error('Prices must be above 0.');
    if (price && !draft.model.trim()) return toast.error('Enter the model before its price.');
    if (await save({ provider, model: draft.model.trim(), price })) setDrafts((d) => ({ ...d, [provider]: undefined }));
  }

  async function saveLength() {
    if (length === null || !data) return;
    const value = Number(length);
    if (!Number.isInteger(value) || value < ANSWER_TOKENS_MIN || value > ANSWER_TOKENS_MAX) toast.error(`Maximum answer length must be a whole number from ${ANSWER_TOKENS_MIN} to ${ANSWER_TOKENS_MAX}.`);
    else if (value !== data.maxOutputTokens) await save({ maxOutputTokens: value });
    setLength(null);
  }

  const locked = saving || !data?.canEdit;
  return (
    <AiSection
      icon={Bot}
      title="Chat provider"
      description="Which AI service may answer in the chatbot. These approvals are separate from real lead data above. Groq cannot be used for chat."
    >
      {!data ? (
        failed ? <AiNotice tone="error">Could not load the chat providers.</AiNotice> : <SkeletonRows rows={3} />
      ) : (
        <>
          {!data.canEdit && (
            <div style={{ paddingTop: 14 }}>
              <AiNotice>Only a superadmin can change this section.</AiNotice>
            </div>
          )}
          <AiRow label="Try first" help="The other one is used if the first fails, if it is approved too.">
            <Select aria-label="Try first" value={data.providers[0].name} disabled={locked} onChange={(e) => save({ order: e.target.value === 'openai' ? ['openai', 'anthropic'] : ['anthropic', 'openai'] })}>
              {(Object.keys(CHAT_PROVIDER_LABEL) as ChatProviderKey[]).map((p) => (
                <option key={p} value={p}>{CHAT_PROVIDER_LABEL[p]}</option>
              ))}
            </Select>
          </AiRow>
          <AiRow label="Maximum answer length" help="In tokens. 1,000 tokens is about 750 English words; Hindi and Gujarati use more. Longer answers can cost more.">
            <Input
              type="number"
              aria-label="Maximum answer length"
              min={ANSWER_TOKENS_MIN}
              max={ANSWER_TOKENS_MAX}
              step={1}
              value={length ?? String(data.maxOutputTokens)}
              disabled={locked}
              onChange={(e) => setLength(e.target.value)}
              onBlur={saveLength}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
          </AiRow>
          {data.providers.map((row) => {
            const label = CHAT_PROVIDER_LABEL[row.name];
            const draft = drafts[row.name] ?? toDraft(row);
            const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(row));
            const edit = (change: Partial<Draft>) => setDrafts((d) => ({ ...d, [row.name]: { ...draft, ...change } }));
            return (
              <div key={row.name} role="group" aria-label={label} style={{ borderTop: '1px solid var(--mx-border)', padding: '14px 0' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <strong>{label}</strong>
                  <AiPill tone={row.keyFound ? 'on' : 'off'}>{row.keyFound ? 'Key found' : 'Key missing'}</AiPill>
                  {(row.staffApproved || row.publicApproved) && row.gaps.length > 0 && <span className={aiStyles.muted}>Still needs {row.gaps.map((g) => GAP[g]).join(', ')}.</span>}
                </div>
                <AiRow label="Approved for staff chat" autoWidth>
                  <AiSwitch label={`${label} approved for staff chat`} checked={row.staffApproved} disabled={locked} onChange={(v) => approve(row.name, 'staff', v)} />
                </AiRow>
                <AiRow label="Approved for public chat" help="Public chat is not built yet." autoWidth>
                  <AiSwitch label={`${label} approved for public chat`} checked={row.publicApproved} disabled={locked} onChange={(v) => approve(row.name, 'public', v)} />
                </AiRow>
                <AiRow label="Model" help={`The exact model ID from ${label}.`}>
                  <Input type="text" aria-label={`${label} model`} maxLength={80} placeholder="Not set" value={draft.model} disabled={locked} onChange={(e) => edit({ model: e.target.value, input: '', output: '' })} />
                </AiRow>
                <AiRow label="Price per 1M tokens (USD)" help={`Copy it from ${label}'s price page for this model. Used for chat only; lead analysis has its own price.`}>
                  <div style={{ display: 'flex', gap: 8, width: '100%' }}>
                    <Input type="number" min={0} step="any" aria-label={`${label} input price`} placeholder="Input" value={draft.input} disabled={locked} onChange={(e) => edit({ input: e.target.value })} />
                    <Input type="number" min={0} step="any" aria-label={`${label} output price`} placeholder="Output" value={draft.output} disabled={locked} onChange={(e) => edit({ output: e.target.value })} />
                  </div>
                </AiRow>
                {data.canEdit && dirty && (
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <CommonButton variant="secondary" size="md" disabled={saving} onClick={() => setDrafts((d) => ({ ...d, [row.name]: undefined }))}>Cancel</CommonButton>
                    <CommonButton size="md" disabled={saving} onClick={() => saveDetails(row.name, draft)}>Save {label}</CommonButton>
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}
    </AiSection>
  );
}
