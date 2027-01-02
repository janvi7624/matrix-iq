'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/ui/ToastProvider';
import styles from './platform.module.css';

type Status = 'new' | 'contacted' | 'quoted' | 'closed';

const MOVES: Record<Status, { to: Status; label: string }[]> = {
  new: [{ to: 'contacted', label: 'Mark contacted' }, { to: 'closed', label: 'Close' }],
  contacted: [{ to: 'quoted', label: 'Mark quoted' }, { to: 'closed', label: 'Close' }],
  quoted: [{ to: 'closed', label: 'Close' }],
  closed: [{ to: 'new', label: 'Reopen' }]
};

// Status of a subscription request (the server accepts any move).
export default function QuoteRequestStatusActions({ id, status, canEdit }: { id: string; status: Status | 'active' | 'replaced'; canEdit: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!canEdit || status === 'active' || status === 'replaced') return null;
  async function move(to: Status) {
    setBusy(true);
    const response = await fetch(`/api/platform/quote-requests/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: to }) });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) return toast.error(data?.error || 'Could not change the status.');
    toast.success('Request updated.');
    router.refresh();
  }
  return (
    <>
      {MOVES[status].map((m) => (
        <button key={m.to} type="button" className={styles.secondary} onClick={() => move(m.to)} disabled={busy}>{m.label}</button>
      ))}
    </>
  );
}
