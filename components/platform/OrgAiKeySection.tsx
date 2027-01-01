'use client';

import { FormEvent, useState } from 'react';
import Select from '@/components/ui/Select';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { ORG_AI_PROVIDERS, orgAiKeyProblem, type OrgAiKeyInfo, type OrgAiProvider } from '@/lib/chat/orgAiKeyShared';
import { CHAT_PROVIDER_LABEL } from '@/lib/chat/providerDisclosure';
import { fetchWithStepUp } from '@/lib/platform/stepUpClient';
import styles from './platform.module.css';

// Platform → Organization → Infrastructure: whose AI key this organization's
// staff chatbot uses. NANTA's is the default; its own key is stored encrypted
// and never comes back from the server.

export default function OrgAiKeySection({ orgId, orgName, isHome, initial, canEdit }: { orgId: string; orgName: string; isHome: boolean; initial: OrgAiKeyInfo[]; canEdit: boolean }) {
  const confirm = useConfirm();
  const [keys, setKeys] = useState(initial);
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<OrgAiProvider>('openai');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const replacing = keys.some((k) => k.provider === provider);

  async function send(method: 'PUT' | 'DELETE', body: unknown): Promise<{ keys: OrgAiKeyInfo[]; confirmed?: boolean } | null> {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetchWithStepUp(`/api/platform/organizations/${orgId}/infrastructure/ai-key`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.keys) {
        setError(String(data?.error || 'Could not save. Nothing was changed.'));
        return null;
      }
      setKeys(data.keys);
      return data;
    } catch {
      setError('Could not reach the server. Try again.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const problem = orgAiKeyProblem(provider, key.trim());
    if (problem) return setError(problem);
    const data = await send('PUT', { provider, key: key.trim() });
    if (!data) return;
    setKey('');
    setOpen(false);
    const label = CHAT_PROVIDER_LABEL[provider];
    setNotice(data.confirmed ? `Saved. ${label} accepted the key.` : `Saved, but ${label} could not confirm the key just now. Try the chatbot to check it.`);
  }

  async function remove(which: OrgAiProvider) {
    const label = CHAT_PROVIDER_LABEL[which];
    const last = keys.length === 1;
    const yes = await confirm({
      title: `Remove ${orgName}’s ${label} key?`,
      message: last ? `${orgName}’s chatbot goes back to NANTA’s keys, and NANTA pays for its AI answers.` : `${orgName}’s chatbot keeps using its other key only.`,
      confirmLabel: 'Remove key',
      danger: true
    });
    if (yes && (await send('DELETE', { provider: which }))) setNotice(last ? 'Removed. The chatbot uses NANTA’s keys again.' : `Removed the ${label} key.`);
  }

  return (
    <section className={styles.card}>
      <div style={{ padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <strong>Chatbot AI key</strong>
          <div className={styles.muted} style={{ fontSize: 13, marginTop: 4 }}>
            {isHome
              ? 'NANTA’s own keys, set on the server. Every organization without its own key uses them.'
              : keys.length
                ? `${orgName}’s own key. Its chatbot never uses NANTA’s.`
                : 'NANTA’s key (default). The organization has no own key.'}
          </div>
        </div>
        {canEdit && !isHome && (
          <button
            type="button"
            className={styles.secondary}
            disabled={busy}
            onClick={() => {
              setOpen((v) => !v);
              setKey('');
              setError('');
            }}
          >
            {open ? 'Close' : keys.length ? 'Add or replace key' : 'Use own key'}
          </button>
        )}
      </div>

      {keys.map((k) => (
        <div key={k.provider} style={{ padding: '0 20px 14px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className={styles.chip}>{CHAT_PROVIDER_LABEL[k.provider]}</span>
          <span className={styles.muted} style={{ fontSize: 13 }}>
            Added {new Date(k.addedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })} by {k.addedBy || '—'}
          </span>
          {canEdit && (
            <button type="button" className={styles.secondary} disabled={busy} onClick={() => remove(k.provider)} aria-label={`Remove the ${CHAT_PROVIDER_LABEL[k.provider]} key`}>
              Remove
            </button>
          )}
        </div>
      ))}

      {(error || notice) && (
        <div style={{ padding: '0 20px 14px' }}>
          {error && <div className={styles.error} role="alert">{error}</div>}
          {notice && <div className={styles.hint} role="status">{notice}</div>}
        </div>
      )}

      {open && canEdit && !isHome && (
        <form className={styles.form} style={{ padding: '0 20px 20px' }} onSubmit={save} noValidate>
          <div className={styles.field}>
            <label htmlFor="ai-key-provider">AI company</label>
            <Select id="ai-key-provider" value={provider} onChange={(e) => setProvider(e.target.value === 'anthropic' ? 'anthropic' : 'openai')}>
              {ORG_AI_PROVIDERS.map((p) => (
                <option key={p} value={p}>{CHAT_PROVIDER_LABEL[p]}</option>
              ))}
            </Select>
          </div>
          <div className={`${styles.field} ${styles.fieldWide}`}>
            <label htmlFor="ai-key">{replacing ? 'New API key' : 'API key'}</label>
            <input id="ai-key" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={provider === 'anthropic' ? 'sk-ant-…' : 'sk-…'} autoComplete="off" spellCheck={false} />
          </div>
          <div className={`${styles.hint} ${styles.fieldWide}`}>
            Used only for {orgName}’s staff chatbot, and billed to {orgName} by the AI company. It is stored encrypted and never shown again. An admin of{' '}
            {orgName} still approves the AI company and sets the model, price and daily limit in their AI Settings; until then staff get built-in answers.
          </div>
          <div className={styles.actions}>
            <button type="submit" className={styles.primary} disabled={busy || !key.trim()}>{busy ? 'Checking…' : 'Check and save'}</button>
          </div>
        </form>
      )}
    </section>
  );
}
