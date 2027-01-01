'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/ui/AppLink';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import Select from '@/components/ui/Select';
import { useToast } from '@/components/ui/ToastProvider';
import { formatRupees } from '@/lib/platform/subscriptionPricing';
import styles from './platform.module.css';
import p from './pricingDashboard.module.css';

// Turns a reviewed subscription request on for an organization, at the price
// the customer was shown.
export default function ActivateRequest({
  requestId,
  total,
  cycle,
  own,
  organizations
}: {
  requestId: string;
  total: number;
  cycle: 'monthly' | 'yearly';
  /** The organization that sent it; null for a request from the website. */
  own: { id: string; name: string } | null;
  organizations: { id: string; name: string }[];
}) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [orgId, setOrgId] = useState(own?.id ?? '');
  const [busy, setBusy] = useState(false);
  const org = own ?? organizations.find((o) => o.id === orgId);

  async function activate() {
    if (!org) return;
    const ok = await confirm({
      title: `Activate for ${org.name}?`,
      message: `${org.name} will pay ${formatRupees(total)} per ${cycle === 'yearly' ? 'year' : 'month'} including GST. Exactly the requested modules will be on; the others are turned off at once. Their data is kept.`,
      confirmLabel: 'Activate subscription'
    });
    if (!ok) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/platform/organizations/${org.id}/subscription`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return void toast.error(data?.error || 'Could not activate the subscription.');
      toast.success(`Subscription active for ${org.name}.`);
      router.refresh();
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={p.pickOrg}>
      {!own && (
        <div className={styles.field}>
          <label htmlFor="ar-org">Organization</label>
          <Select id="ar-org" value={orgId} onChange={(e) => setOrgId(e.target.value)} disabled={busy}>
            <option value="">Choose an organization</option>
            {organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </Select>
        </div>
      )}
      <button type="button" className={styles.primary} onClick={activate} disabled={busy || !org}>{busy ? 'Activating…' : 'Activate subscription'}</button>
      {!own && <Link href={`/platform/organizations/new?request=${requestId}`} className={styles.secondary}>New customer: add organization</Link>}
    </div>
  );
}
