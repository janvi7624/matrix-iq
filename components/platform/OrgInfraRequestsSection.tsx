'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CHANGE_KIND_LABELS, CHANGE_STATUS_LABELS, describeRequest, type ChangeRequestView } from '@/lib/infrastructure/changeRequestShared';
import styles from './platform.module.css';
import { fetchWithStepUp } from '@/lib/platform/stepUpClient';
import { useConfirm } from '@/components/ui/ConfirmDialog';

// Platform → Organization → Infrastructure → Requests from the organization
// (docs/enterprise-saas-audit.md §15). Only the Platform decides. Approving
// applies a configuration change as a draft (test it above; a database still
// goes through the managed migration). A submitted password is never shown —
// here only "password submitted".

function fmt(at: string | null): string {
  return at ? new Date(at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

async function fetchRequests(url: string): Promise<ChangeRequestView[] | { error: string }> {
  const response = await fetch(url, { cache: 'no-store' }).catch(() => null);
  const data = response ? await response.json().catch(() => null) : null;
  if (response?.ok && data) return data.requests as ChangeRequestView[];
  return { error: String(data?.error || 'Could not load the requests.') };
}

export default function OrgInfraRequestsSection({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const confirm = useConfirm();
  const router = useRouter();
  const base = `/api/platform/organizations/${orgId}/infrastructure/requests`;
  const [requests, setRequests] = useState<ChangeRequestView[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});

  const apply = useCallback((r: ChangeRequestView[] | { error: string }) => {
    if (Array.isArray(r)) setRequests(r);
    else setError(r.error);
  }, []);
  useEffect(() => {
    let live = true;
    fetchRequests(base).then((r) => live && apply(r));
    return () => {
      live = false;
    };
  }, [base, apply]);

  async function act(r: ChangeRequestView, action: 'approve' | 'reject' | 'test') {
    const note = (notes[r.id] ?? '').trim();
    if (action === 'reject' && !note) {
      setError('Write a note for the organization before declining.');
      return;
    }
    if (action === 'approve' && !(await confirm({ title: 'Approve request?', message: r.appliesOnApproval ? 'Approve and apply this as a draft configuration?' : 'Approve? You then carry it out yourself.', confirmLabel: 'Approve' }))) return;
    setBusy(`${action}:${r.id}`);
    setError('');
    setNotice('');
    const response = await fetchWithStepUp(`${base}/${r.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, note }) });
    const data = await response.json().catch(() => ({}));
    setBusy('');
    if (!response.ok) setError(String(data?.error || 'Something went wrong.'));
    else if (action === 'test') setNotice(data.result.ok ? 'The submitted connection works.' : `Connection failed: ${data.result.message}`);
    else if (action === 'approve') setNotice(data.applied ? 'Approved and applied as a draft. Test it, then continue as usual.' : 'Approved. Carry it out, then configure it here.');
    else setNotice('Declined. The submitted password, if any, was destroyed.');
    apply(await fetchRequests(base));
    router.refresh();
  }

  if (!requests) return error ? <section className={styles.card} style={{ padding: '14px 20px' }}><div className={styles.error}>{error}</div></section> : null;
  if (!requests.length) return null;

  return (
    <section className={styles.card}>
      <div style={{ padding: '14px 20px' }}>
        <strong>Requests from the organization</strong>
        <div className={styles.muted} style={{ fontSize: 13, marginTop: 4 }}>
          Raised by the organization&apos;s Super Admin. Passwords they submitted are sealed in the vault and are never displayed. Before approving an on-premises or
          private-network database, check its address is the one agreed for that customer&apos;s VPN.
        </div>
        {error && <div className={styles.error} style={{ marginTop: 8 }}>{error}</div>}
        {notice && <div className={styles.hint} style={{ marginTop: 8 }}>{notice}</div>}
      </div>
      <table className={styles.table}>
        <thead><tr><th>Raised</th><th>Request</th><th>Status</th><th>Connection test</th>{canEdit && <th>Decision</th>}</tr></thead>
        <tbody>
          {requests.map((r) => (
            <tr key={r.id}>
              <td className={styles.muted}>{fmt(r.createdAt)}<div>{r.submittedBy}</div></td>
              <td>
                <strong>{CHANGE_KIND_LABELS[r.kind]}</strong>
                <div>{describeRequest(r)}</div>
                {r.passwordSubmitted && <div className={styles.muted}>Password submitted (in the vault)</div>}
                {r.message && <div className={styles.muted}>“{r.message}”</div>}
              </td>
              <td>
                <span className={styles.chip}>{CHANGE_STATUS_LABELS[r.status]}</span>
                {r.decidedBy && <div className={styles.muted}>{r.decidedBy} · {fmt(r.decidedAt)}</div>}
                {r.decisionNote && <div className={styles.muted}>{r.decisionNote}</div>}
              </td>
              <td>{r.lastTest ? <>{r.lastTest.ok ? 'Works' : 'Failed'} · {fmt(r.lastTest.at)}{!r.lastTest.ok && <div className={styles.muted}>{r.lastTest.message}</div>}</> : '—'}</td>
              {canEdit && (
                <td>
                  {r.status === 'submitted' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 220 }}>
                      <input placeholder="Note for the organization" value={notes[r.id] ?? ''} onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))} />
                      <div className={styles.inlineRow}>
                        {r.testable && <button type="button" className={styles.secondary} disabled={!!busy} onClick={() => act(r, 'test')}>{busy === `test:${r.id}` ? 'Testing…' : 'Test'}</button>}
                        <button type="button" className={styles.primary} disabled={!!busy} onClick={() => act(r, 'approve')}>{busy === `approve:${r.id}` ? 'Approving…' : 'Approve'}</button>
                        <button type="button" className={styles.secondary} disabled={!!busy} onClick={() => act(r, 'reject')}>{busy === `reject:${r.id}` ? 'Declining…' : 'Decline'}</button>
                      </div>
                    </div>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
