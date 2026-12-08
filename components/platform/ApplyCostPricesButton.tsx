'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/ToastProvider';
import styles from './platform.module.css';

// Plans → "Set all plan prices from cost": every plan's monthly, yearly and
// extra-employee price becomes its max cost + margin (the saved pricing model).
export default function ApplyCostPricesButton({ marginPct, primary = false }: { marginPct: number; primary?: boolean }) {
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function apply() {
    const ok = await confirm({
      title: 'Set all plan prices from cost?',
      message: `Every plan’s monthly, yearly and extra-employee price becomes its max cost + ${marginPct}% margin, using the saved pricing model. Plans with unlimited employees stay quoted. Organizations’ custom plans and add-on prices are not changed.`,
      confirmLabel: 'Set prices'
    });
    if (!ok) return;
    setBusy(true);
    const response = await fetch('/api/platform/plans/apply-cost-prices', { method: 'POST' });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      toast.error(data?.error || 'Could not update the plan prices.');
      return;
    }
    const changes = (data.changes || []) as { name: string; after: { monthly: number } }[];
    toast.success(changes.length ? `Prices set: ${changes.map((c) => `${c.name} ₹${c.after.monthly.toLocaleString('en-IN')}`).join(', ')}` : 'No plans to price.');
    router.refresh();
  }

  return (
    <button type="button" className={primary ? styles.primary : styles.secondary} onClick={apply} disabled={busy}>
      {busy ? 'Setting prices…' : `Set all plan prices from cost (+${marginPct}%)`}
    </button>
  );
}
