'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import ModulePlanBuilder from '@/components/pricing/ModulePlanBuilder';
import PriceSummary from '@/components/pricing/PriceSummary';
import { useModulePlan } from '@/components/pricing/useModulePlan';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import Select from '@/components/ui/Select';
import { useToast } from '@/components/ui/ToastProvider';
import { payableText, type Hosting, type ModuleBill, type ModulePricingCatalog, type ModuleSelection } from '@/lib/platform/modulePricing';
import { formatRupees, type PriceDiscount } from '@/lib/platform/subscriptionPricing';
import styles from './platform.module.css';
import p from './pricingDashboard.module.css';

// Organization → Overview → Subscription: what it pays now, and a new
// module-based subscription for it. An organization on an older fixed plan
// keeps that plan and its price until one is saved here.

export default function OrgSubscriptionPanel({
  orgId,
  orgName,
  catalog,
  active,
  earlier,
  initial,
  initialDiscount,
  installed,
  adjustments,
  canEdit
}: {
  orgId: string;
  orgName: string;
  /** null = prices can't be read now. */
  catalog: ModulePricingCatalog | null;
  /** The running module-based subscription as it was agreed. */
  active: ModuleBill | null;
  /** What it has instead: a subscription from before module-based pricing. */
  earlier: { monthly: number | null } | null;
  initial: Partial<ModuleSelection>;
  initialDiscount: PriceDiscount | null;
  /** Hostings it already has: their installation isn't charged again. */
  installed: Hosting[];
  /** Modules turned on or off separately on the Modules tab, and what they add to or take off the bill. */
  adjustments: { label: string; amount: number }[];
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {active ? (
        <div style={{ maxWidth: 420 }}><PriceSummary bill={active} title="Agreed subscription" /></div>
      ) : (
        <div className={styles.notice}>
          <span>
            {earlier ? <>On an earlier subscription{earlier.monthly === null ? '' : ` at ${formatRupees(earlier.monthly)} a month before GST`}. It stays as it is until you save a module-based subscription here.</> : 'No subscription yet.'}
          </span>
        </div>
      )}
      {adjustments.length > 0 && (
        <p className={styles.muted} style={{ margin: 0 }}>
          Changed on the Modules tab, per month: {adjustments.map((a) => `${a.label} (${a.amount < 0 ? '−' : '+'}${formatRupees(Math.abs(a.amount))})`).join(', ')}.
        </p>
      )}
      {!catalog ? (
        <p className={styles.muted} style={{ margin: 0 }}>Module prices can’t be read right now.</p>
      ) : !canEdit ? null : editing ? (
        <Editor orgId={orgId} orgName={orgName} catalog={catalog} initial={initial} initialDiscount={initialDiscount} installed={installed} onDone={() => setEditing(false)} />
      ) : (
        <div><button type="button" className={styles.primary} onClick={() => setEditing(true)}>{active ? 'Change subscription' : 'Set module-based subscription'}</button></div>
      )}
    </div>
  );
}

function Editor({ orgId, orgName, catalog, initial, initialDiscount, installed, onDone }: { orgId: string; orgName: string; catalog: ModulePricingCatalog; initial: Partial<ModuleSelection>; initialDiscount: PriceDiscount | null; installed: Hosting[]; onDone: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [type, setType] = useState<PriceDiscount['type']>(initialDiscount?.type ?? 'percent');
  const [value, setValue] = useState(initialDiscount ? String(initialDiscount.value) : '');
  const discount = useMemo<PriceDiscount | null>(() => (Number(value) > 0 ? { type, value: Number(value) } : null), [type, value]);
  const plan = useModulePlan(catalog, initial, discount, installed);
  const [busy, setBusy] = useState(false);

  async function save() {
    const ok = await confirm({
      title: 'Save this subscription?',
      message: `${orgName} will pay ${payableText(plan.bill)}. Exactly the selected modules will be on; the others are turned off at once. Their data is kept.`,
      confirmLabel: 'Save subscription'
    });
    if (!ok) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/platform/organizations/${orgId}/subscription`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ selection: plan.selection, discount }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return void toast.error(data?.error || 'Could not save the subscription.');
      toast.success('Subscription saved.');
      onDone();
      router.refresh();
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModulePlanBuilder
      plan={plan}
      disabled={busy}
      actions={
        <>
          <div className={p.discount}>
            <label>Special discount<input type="number" min={0} step="0.01" value={value} placeholder="None" onChange={(e) => setValue(e.target.value)} disabled={busy} /></label>
            <label>Type<Select value={type} onChange={(e) => setType(e.target.value as PriceDiscount['type'])} disabled={busy}><option value="percent">%</option><option value="amount">₹ / month</option></Select></label>
          </div>
          <button type="button" className={styles.primary} onClick={save} disabled={busy || !!plan.problem}>{busy ? 'Saving…' : 'Save subscription'}</button>
          <button type="button" className={styles.secondary} onClick={onDone} disabled={busy}>Cancel</button>
        </>
      }
    />
  );
}
