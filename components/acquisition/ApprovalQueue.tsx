'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { AiSection } from '../ai/AiUi';
import CommonButton from '../ui/CommonButton';
import { useToast } from '../ui/ToastProvider';

// The one human step left: approve AI pitches. One click each, or all at once.
// Approval creates the CRM lead by itself when a contact is known.

const TIER: Record<string, string> = { priority: 'Priority', standard: 'Good fit', nurture: 'Nurture (soft intro)' };

interface Item {
  id: string;
  prospect_id: string;
  company_name: string;
  city: string;
  industry: string;
  subject: string;
  body: string;
  score_value: number | null;
  score_band: string | null;
  tier: string | null;
  version: number;
  mine: boolean;
}

async function decide(id: string, action: 'approve' | 'reject', note = ''): Promise<{ ok: boolean; error?: string; leadId?: string | null; emailed?: boolean; notes?: string[] }> {
  const r = await fetch(`/api/acquisition/pitches/${id}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, note })
  });
  const d = await r.json().catch(() => ({}));
  return r.ok ? { ok: true, leadId: d.leadId, emailed: d.emailed, notes: [d.convertNote, d.emailNote].filter((n) => n && !d.emailed) } : { ok: false, error: d.error || `Failed (${r.status})` };
}

export default function ApprovalQueue({ canApprove, onChange }: { canApprove: boolean; onChange: () => void }) {
  const toast = useToast();
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch('/api/acquisition/pitches/queue')
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d) => setItems(Array.isArray(d.items) ? d.items : []))
      .catch(() => undefined);
  }, []);

  // Refresh every 30s so pitches the autonomous sweep submits appear by themselves.
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  async function run(list: Item[], action: 'approve' | 'reject', note = '') {
    setBusy(true);
    let ok = 0, leads = 0, mails = 0;
    const errors: string[] = [];
    const notes = new Map<string, string[]>(); // what still needs a person, grouped so "Approve all" stays readable
    for (const it of list) {
      const r = await decide(it.id, action, note);
      if (r.ok) { ok++; if (r.leadId) leads++; if (r.emailed) mails++; r.notes?.forEach((n) => notes.set(n, [...(notes.get(n) ?? []), it.company_name])); } else errors.push(`${it.company_name}: ${r.error}`);
    }
    setBusy(false);
    if (ok) toast.success(`${ok} pitch${ok === 1 ? '' : 'es'} ${action === 'approve' ? 'approved' : 'rejected'}${leads ? ` · ${leads} CRM lead${leads === 1 ? '' : 's'} created` : ''}${mails ? ` · ${mails} emailed` : ''}`);
    for (const [note, who] of [...notes].slice(0, 3)) toast.info(`${who.slice(0, 3).join(', ')}${who.length > 3 ? ` and ${who.length - 3} more` : ''}: ${note}`);
    if (errors.length) toast.error(errors.slice(0, 3).join(' | '));
    load();
    onChange();
  }

  if (!items.length) return null;
  const approvable = items.filter((i) => !i.mine);

  return (
    <AiSection
      icon={CheckCircle2}
      title={`Approval queue (${items.length})`}
      description="AI researched, scored and wrote these. Approve to hand them to the CRM and email the contact."
      aside={canApprove && approvable.length > 1 ? (
        <CommonButton variant="primary" size="sm" loading={busy} onClick={() => void run(approvable, 'approve')}>
          Approve all ({approvable.length})
        </CommonButton>
      ) : undefined}
    >
      <div style={{ display: 'grid', gap: 8 }}>
        {items.map((it) => (
          <div key={it.id} style={{ border: '1px solid var(--mx-border, #e5e7eb)', borderRadius: 8, padding: '8px 12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {it.score_value !== null && (
                <span style={{ fontSize: 11, fontWeight: 700, borderRadius: 999, padding: '2px 10px', background: 'rgba(22,163,74,0.12)', color: '#15803d' }}>
                  {it.score_value} · {TIER[it.tier || ''] || it.score_band || ''}
                </span>
              )}
              <a href={`/acquisition/${it.prospect_id}`} style={{ fontWeight: 600 }}>{it.company_name}</a>
              {it.version > 1 && <span style={{ fontSize: 11, fontWeight: 700, color: '#7c3aed' }}>FOLLOW-UP</span>}
              <span style={{ fontSize: 12, opacity: 0.7 }}>{[it.industry, it.city].filter(Boolean).join(' · ')}</span>
              <span style={{ flex: 1 }} />
              <CommonButton variant="link" size="sm" onClick={() => setOpen(open === it.id ? null : it.id)}>
                {open === it.id ? 'Hide pitch' : 'Read pitch'}
              </CommonButton>
              {canApprove && !it.mine && (
                <>
                  <CommonButton size="sm" variant="primary" leadingIcon={<CheckCircle2 size={14} />} disabled={busy} onClick={() => void run([it], 'approve')}>
                    Approve
                  </CommonButton>
                  <CommonButton
                    size="sm"
                    variant="secondary"
                    leadingIcon={<XCircle size={14} />}
                    disabled={busy}
                    onClick={() => {
                      const reason = window.prompt(`Why reject the pitch for ${it.company_name}?`);
                      if (reason && reason.trim().length >= 3) void run([it], 'reject', reason.trim());
                    }}
                  >
                    Reject
                  </CommonButton>
                </>
              )}
              {it.mine && <span style={{ fontSize: 12, opacity: 0.7 }}>Your prospect — someone else approves</span>}
            </div>
            <div style={{ fontSize: 13, marginTop: 4 }}><strong>{it.subject}</strong></div>
            {open === it.id && <p style={{ fontSize: 13, whiteSpace: 'pre-wrap', margin: '6px 0 0' }}>{it.body}</p>}
          </div>
        ))}
      </div>
    </AiSection>
  );
}
