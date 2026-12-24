'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import styles from './platform.module.css';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { usePrompt } from '@/components/ui/PromptDialog';
import { useToast } from '@/components/ui/ToastProvider';

// Duplicate and Archive / Restore for one plan (Platform → Plans → a plan).
export default function PlanActions({ id, name, archived }: { id: string; name: string; archived: boolean }) {
  const promptText = usePrompt();
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function call(url: string, body: unknown): Promise<{ ok: boolean; data: { id?: string; error?: string } }> {
    setBusy(true);
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) toast.error(data?.error || 'Something went wrong.');
    return { ok: response.ok, data };
  }

  async function duplicate() {
    const newId = await promptText({ title: `Copy “${name}”`, message: `Id for the new plan (lowercase, e.g. ${id}-2027):`, defaultValue: `${id}-copy`, confirmLabel: 'Next' });
    if (!newId) return;
    const newName = await promptText({ title: `Copy “${name}”`, message: 'Name for the new plan:', defaultValue: `${name} (copy)`, confirmLabel: 'Create copy' });
    if (!newName) return;
    const r = await call(`/api/platform/plans/${encodeURIComponent(id)}/duplicate`, { id: newId, name: newName });
    if (r.ok && r.data.id) router.push(`/platform/plans/${encodeURIComponent(r.data.id)}`);
  }

  async function toggleArchive() {
    const ask = archived
      ? `Restore “${name}”? It stays retired until you tick “Available for new organizations”.`
      : `Archive “${name}”? It can no longer be picked or shown on the pricing page. Organizations already on it keep it and its modules.`;
    if (!(await confirm({ title: archived ? `Restore “${name}”?` : `Archive “${name}”?`, message: ask, confirmLabel: archived ? 'Restore plan' : 'Archive plan', danger: !archived }))) return;
    const r = await call(`/api/platform/plans/${encodeURIComponent(id)}/archive`, { archived: !archived });
    if (r.ok) router.refresh();
  }

  return (
    <div className={styles.rowActions}>
      <button type="button" className={styles.secondary} disabled={busy} onClick={duplicate}>Duplicate</button>
      <button type="button" className={`${styles.secondary} ${archived ? '' : styles.dangerBtn}`} disabled={busy} onClick={toggleArchive}>
        {archived ? 'Restore' : 'Archive'}
      </button>
    </div>
  );
}
