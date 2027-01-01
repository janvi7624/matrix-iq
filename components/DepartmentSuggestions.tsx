'use client';

import { useEffect, useState } from 'react';
import { Lightbulb, Plus, Trash2, X } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import type { DepartmentSuggestion, UnusedDepartment } from '@/lib/departmentSuggestions';
import styles from './departmentSuggestions.module.css';

const DISMISS_KEY = 'mx-dept-suggestions-dismissed';

/**
 * Department Master's "what you need / what you don't" panel. Suggestions
 * come from the organization's switched-on modules; removals are offered
 * only for departments nobody is assigned to. Every action goes through the
 * normal department routes, so their checks (duplicate names, in-use
 * departments) still apply.
 */
export default function DepartmentSuggestions({ refreshKey, onChanged, canDelete }: { refreshKey: string; onChanged: () => Promise<void> | void; canDelete: boolean }) {
  const [data, setData] = useState<{ suggest: DepartmentSuggestion[]; unused: UnusedDepartment[] } | null>(null);
  const [busy, setBusy] = useState('');
  // The department set the admin last hid the panel for; it reappears once departments change.
  const [dismissedFor, setDismissedFor] = useState<string | null>(() => {
    try { return typeof window === 'undefined' ? null : window.localStorage.getItem(DISMISS_KEY); } catch { return null; }
  });
  const dismissed = dismissedFor === refreshKey;
  const toast = useToast();
  const confirm = useConfirm();

  useEffect(() => {
    let alive = true;
    fetch('/api/admin/departments/suggestions', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive) setData(d); })
      .catch(() => { if (alive) setData(null); });
    return () => { alive = false; };
  }, [refreshKey]);

  if (!data || dismissed) return null;
  const unused = canDelete ? data.unused : [];
  if (!data.suggest.length && !unused.length) return null;

  async function add(s: DepartmentSuggestion) {
    setBusy(s.name);
    const res = await fetch('/api/admin/departments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: s.name, description: '' })
    }).catch(() => null);
    setBusy('');
    if (!res?.ok) {
      const body = await res?.json().catch(() => null);
      toast.error(body?.error || `Could not add ${s.name}.`);
      return;
    }
    toast.success(`${s.name} added.`);
    await onChanged();
  }

  async function remove(u: UnusedDepartment) {
    if (!(await confirm({ message: `Remove department "${u.name}"? Nobody is assigned to it. You can add it back any time.`, danger: true }))) return;
    setBusy(u.id);
    const res = await fetch(`/api/admin/departments/${u.id}`, { method: 'DELETE' }).catch(() => null);
    setBusy('');
    if (!res?.ok) {
      const body = await res?.json().catch(() => null);
      toast.error(body?.error || `Could not remove ${u.name}.`);
      return;
    }
    toast.success(`${u.name} removed.`);
    await onChanged();
  }

  function dismiss() {
    try { window.localStorage.setItem(DISMISS_KEY, refreshKey); } catch { /* storage blocked: hides for this visit only */ }
    setDismissedFor(refreshKey);
  }

  return (
    <section className={styles.panel} aria-label="Department suggestions">
      <header className={styles.head}>
        <span className={styles.icon}><Lightbulb size={16} aria-hidden="true" /></span>
        <div className={styles.headText}>
          <strong>Set up departments for how you work</strong>
          <span>Based on the modules your organization has switched on.</span>
        </div>
        <CommonButton variant="ghost" size="sm" iconOnly leadingIcon={<X />} aria-label="Hide suggestions" title="Hide until departments change" onClick={dismiss} />
      </header>

      {data.suggest.length > 0 && (
        <div className={styles.group}>
          <div className={styles.groupTitle}>You may need</div>
          <ul className={styles.list}>
            {data.suggest.map((s) => (
              <li key={s.name} className={styles.item}>
                <div className={styles.itemText}><b>{s.name}</b><span>{s.reason}</span></div>
                <CommonButton size="sm" variant="outlined" leadingIcon={<Plus />} loading={busy === s.name} loadingLabel="Adding…" disabled={!!busy} onClick={() => add(s)}>Add</CommonButton>
              </li>
            ))}
          </ul>
        </div>
      )}

      {unused.length > 0 && (
        <div className={styles.group}>
          <div className={styles.groupTitle}>Probably not needed</div>
          <ul className={styles.list}>
            {unused.map((u) => (
              <li key={u.id} className={styles.item}>
                <div className={styles.itemText}><b>{u.name}</b><span>{u.reason}</span></div>
                <CommonButton size="sm" variant="outlined" leadingIcon={<Trash2 />} loading={busy === u.id} loadingLabel="Removing…" disabled={!!busy} onClick={() => remove(u)}>Remove</CommonButton>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
