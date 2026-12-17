'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock, XCircle } from 'lucide-react';
import CommonButton from './ui/CommonButton';
import Textarea from './ui/Textarea';
import { useToast } from './ui/ToastProvider';
import type { ProjectCloseRequestRecord } from '@/lib/projectCloseRequestStore';
import s from './projectCloseRequests.module.css';

const STATUS: Record<ProjectCloseRequestRecord['status'], { label: string; cls: string; Icon: typeof Clock }> = {
  pending: { label: 'Awaiting manager approval', cls: s.pending, Icon: Clock },
  approved: { label: 'Approved — project closed', cls: s.approved, Icon: CheckCircle2 },
  rejected: { label: 'Rejected', cls: s.rejected, Icon: XCircle }
};

const when = (v: string | null) => (v ? new Date(v).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');

/**
 * Close Project → "Other" requests on one project: the pending one (with
 * Approve / Reject for its approver) and every past decision, as the audit
 * trail. Renders nothing when the project has none.
 */
export default function ProjectCloseRequests({ projectId, refreshKey, onDecided }: { projectId: string; refreshKey?: number; onDecided?: () => void }) {
  const toast = useToast();
  const [requests, setRequests] = useState<ProjectCloseRequestRecord[]>([]);
  const [canDecide, setCanDecide] = useState(false);
  const [remark, setRemark] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    fetch(`/api/projects/${encodeURIComponent(projectId)}/close-request`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setRequests(d.requests || []);
        setCanDecide(Boolean(d.canDecide));
      })
      .catch(() => {});
  }, [projectId]);

  useEffect(() => { load(); }, [load, refreshKey]);

  async function decide(req: ProjectCloseRequestRecord, decision: 'approve' | 'reject') {
    setBusy(true);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/close-request/${encodeURIComponent(req.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, remark })
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error || 'Could not save the decision.');
        return;
      }
      toast.success(decision === 'approve' ? 'Approved — project closed.' : 'Request rejected.');
      setRemark('');
      load();
      onDecided?.();
    } finally {
      setBusy(false);
    }
  }

  if (!requests.length) return null;

  return (
    <section className={s.card} aria-label="Close requests">
      <h4 className={s.title}>Close requests (Other)</h4>
      <ol className={s.list}>
        {requests.map((r) => {
          const st = STATUS[r.status];
          return (
            <li key={r.id} className={s.item}>
              <div className={s.head}>
                <span className={`${s.pill} ${st.cls}`}><st.Icon size={14} /> {st.label}</span>
                <span className={s.meta}>Requested by <strong>{r.requested_by_name || 'Unknown'}</strong> · {when(r.requested_at)}</span>
              </div>
              <p className={s.reason}><span className={s.k}>Reason</span>{r.reason}</p>
              {r.status !== 'pending' && (
                <p className={s.reason}>
                  <span className={s.k}>{r.status === 'approved' ? 'Approved by' : 'Rejected by'}</span>
                  <strong>{r.decided_by_name || 'Unknown'}</strong> · {when(r.decided_at)}
                  {r.decision_remark && <span className={s.remark}>“{r.decision_remark}”</span>}
                </p>
              )}
              {r.status === 'pending' && canDecide && (
                <div className={s.decide}>
                  <Textarea rows={2} maxLength={500} value={remark} placeholder="Remark (required to reject)" onChange={(e) => setRemark(e.target.value)} aria-label="Decision remark" />
                  <div className={s.actions}>
                    <CommonButton variant="destructive" size="sm" disabled={busy || !remark.trim()} onClick={() => decide(r, 'reject')}>Reject</CommonButton>
                    <CommonButton variant="primary" size="sm" loading={busy} disabled={busy} onClick={() => decide(r, 'approve')}>Approve &amp; close</CommonButton>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <p className={s.note}>An approved “Other” close does not count against the employee’s health score.</p>
    </section>
  );
}
