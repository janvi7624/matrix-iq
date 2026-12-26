'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/ui/ToastProvider';
import styles from './platform.module.css';

type Status = 'draft' | 'sent' | 'accepted' | 'rejected' | 'expired';

const NEXT: Record<Status, { to: Status; label: string; primary?: boolean }[]> = {
  draft: [{ to: 'sent', label: 'Mark as sent', primary: true }, { to: 'expired', label: 'Expire' }],
  sent: [{ to: 'accepted', label: 'Mark accepted', primary: true }, { to: 'rejected', label: 'Mark rejected' }, { to: 'expired', label: 'Expire' }],
  expired: [{ to: 'draft', label: 'Reopen as draft' }],
  accepted: [],
  rejected: []
};

// The moves a quotation can make (the server checks the same rule).
export default function QuoteStatusActions({ id, status, canEdit }: { id: string; status: Status; canEdit: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!canEdit || !NEXT[status].length) return null;
  async function move(to: Status) {
    setBusy(true);
    const response = await fetch(`/api/platform/quotes/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: to }) });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) return toast.error(data?.error || 'Could not change the status.');
    toast.success('Quotation updated.');
    router.refresh();
  }
  return (
    <>
      {NEXT[status].map((n) => (
        <button key={n.to} type="button" className={n.primary ? styles.primary : styles.secondary} onClick={() => move(n.to)} disabled={busy}>{n.label}</button>
      ))}
    </>
  );
}
