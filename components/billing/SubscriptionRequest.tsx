'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import CommonButton from '@/components/ui/CommonButton';
import ModulePlanBuilder from '@/components/pricing/ModulePlanBuilder';
import PriceSummary from '@/components/pricing/PriceSummary';
import { useModulePlan } from '@/components/pricing/useModulePlan';
import { useToast } from '@/components/ui/ToastProvider';
import type { Hosting, ModuleBill, ModulePricingCatalog, ModuleSelection } from '@/lib/platform/modulePricing';
import { formatRupees } from '@/lib/platform/subscriptionPricing';
import s from '@/components/billingSettings.module.css';

// The organization's own side of module-based pricing: what it has now, and a
// request for a new selection.

interface Props {
  catalog: ModulePricingCatalog | null;
  initial: Partial<ModuleSelection>;
  /** Hostings the organization already has: their installation isn't charged again. */
  installed: Hosting[];
  active: ModuleBill | null;
  /** `payable`: what it would pay, in words. */
  open: { payable: string; sentAt: string } | null;
}

export default function SubscriptionRequest({ catalog, initial, installed, active, open }: Props) {
  return (
    <div className={s.page}>
      {open && (
        <div className={s.notice} role="status">
          Your request of {new Date(open.sentAt).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' })} ({open.payable}) is being reviewed. Sending a new one replaces it.
        </div>
      )}
      {active && <details className={s.current}><summary>Your subscription now: {formatRupees(active.total)} per {active.cycle === 'yearly' ? 'year' : 'month'} incl. GST</summary><PriceSummary bill={active} title="Agreed subscription" /></details>}
      {catalog ? <Builder catalog={catalog} initial={initial} installed={installed} /> : <p className={s.muted}>Prices can’t be shown right now. Please try again later, or contact us.</p>}
    </div>
  );
}

function Builder({ catalog, initial, installed }: { catalog: ModulePricingCatalog; initial: Partial<ModuleSelection>; installed: Hosting[] }) {
  const router = useRouter();
  const toast = useToast();
  const plan = useModulePlan(catalog, initial, null, installed);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function send() {
    setBusy(true);
    try {
      const response = await fetch('/api/settings/billing/subscription', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ selection: plan.selection, message }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return void toast.error(data?.error || 'Could not send the request.');
      toast.success('Request sent. We will contact you to confirm it.');
      setMessage('');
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
          <textarea className={s.message} rows={2} maxLength={2000} placeholder="Message (optional)" aria-label="Message (optional)" value={message} onChange={(e) => setMessage(e.target.value)} disabled={busy} />
          <CommonButton variant="primary" onClick={send} disabled={busy || !!plan.problem}>{busy ? 'Sending…' : 'Send request'}</CommonButton>
          <p className={s.muted} style={{ margin: 0 }}>Your modules and price change only after we confirm the request with you.</p>
        </>
      }
    />
  );
}
