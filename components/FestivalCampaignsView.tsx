'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Send, Undo2, X, Eye, Mail, Megaphone } from 'lucide-react';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import calcStyles from './calculator.module.css';
import { SkeletonTable } from './ui/Skeleton';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import StatTile from './ui/StatTile';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { RefreshButton } from './ui/ListControls';
import f from './festivals.module.css';
import Modal from './ui/Modal';
import { useConfirm } from './ui/ConfirmDialog';

const SEND_BACK_REASONS = ['Wrong size — needs 1200 × 600 px', 'Logo missing or unclear', 'Greeting text has a mistake', 'Colours / design not on brand', 'File over 1 MB'];

interface Campaign {
  id: string;
  festival_name: string;
  festival_date: string;
  marketing_request_id: string;
  marketing_request_status: string;
  marketing_request_assignee: string;
  status: 'awaiting_creative' | 'pending_approval' | 'approved' | 'sending' | 'sent' | 'skipped';
  headline: string;
  message: string;
  has_banner: boolean;
  approved_by_name: string;
  approved_at: string;
  rejection_reason: string;
  sent_at: string;
  recipient_count: number;
  sent_count: number;
  failed_count: number;
  dry_run: boolean;
}

interface Row {
  festival_id: string;
  festival_name: string;
  festival_date: string;
  campaign: Campaign | null;
}

interface Overview {
  rows: Row[];
  recipients: { total: number; invalid: number; duplicates: number; unsubscribed: number };
  needsConsent: boolean;
  liveSending: boolean;
}

const STATUS_LABEL: Record<Campaign['status'], { text: string; color: string }> = {
  awaiting_creative: { text: 'Waiting for Marketing banner', color: 'var(--mx-warning)' },
  pending_approval: { text: 'Needs your approval', color: 'var(--mx-danger)' },
  approved: { text: 'Approved — will send on the day', color: 'var(--mx-success)' },
  sending: { text: 'Sending…', color: 'var(--mx-primary, #2563eb)' },
  sent: { text: 'Sent', color: 'var(--mx-success)' },
  skipped: { text: 'Not sent (not approved in time)', color: 'var(--mx-muted, #6b7280)' }
};

const STATUS_PILL: Record<Campaign['status'], string> = {
  awaiting_creative: f.pillWarn,
  pending_approval: f.pillBad,
  approved: f.pillInfo,
  sending: f.pillInfo,
  sent: f.pillOk,
  skipped: f.pillMuted
};

function formatDate(value: string): string {
  if (!value) return '—';
  return new Date(value + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', weekday: 'short' });
}

function daysAway(date: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((new Date(date + 'T00:00:00').getTime() - today.getTime()) / 86_400_000);
}

// Client festival greeting campaigns — the HR / Marketing manager / Admin
// review screen. MatrixIQ raises the banner request to Marketing on its own
// (lib/festivalCampaignStore.ts); this is where the result is checked,
// worded, test-sent and approved before it reaches every client.
/** `embedded`: rendered inside another page's shell (the Festival Greetings
    "Client festival emails" tab) instead of as its own page. */
export default function FestivalCampaignsView({ embedded = false }: { embedded?: boolean } = {}) {
  const [data, setData] = useState<Overview | null>(null);
  const [status, setStatus] = useState('Loading…');
  const [openId, setOpenId] = useState<string | null>(null);
  const [headline, setHeadline] = useState('');
  const [message, setMessage] = useState('');
  const [previewHtml, setPreviewHtml] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/festival-campaigns');
      if (!response.ok) {
        setStatus(response.status === 403 ? 'Only HR, the Marketing manager or an Admin can review festival emails.' : 'Could not load festival campaigns.');
        return;
      }
      setData(await response.json());
      setStatus('');
    } catch {
      setStatus('Could not reach the server.');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const open = data?.rows.find((r) => r.campaign?.id === openId)?.campaign || null;

  const loadPreview = useCallback(async (id: string, h: string, m: string) => {
    const params = new URLSearchParams({ headline: h, message: m });
    const response = await fetch(`/api/festival-campaigns/${id}/preview?${params.toString()}`);
    setPreviewHtml(response.ok ? await response.text() : '<p style="font-family:sans-serif">Preview unavailable.</p>');
  }, []);

  function startReview(c: Campaign) {
    setOpenId(c.id);
    setHeadline(c.headline);
    setMessage(c.message);
    setNotice(null);
    loadPreview(c.id, c.headline, c.message);
  }

  async function call(url: string, body: unknown, success: string, method: 'POST' | 'PATCH' = 'POST'): Promise<boolean> {
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setNotice({ kind: 'error', text: result.error || 'Something went wrong.' });
        return false;
      }
      setNotice({ kind: 'ok', text: success.replace('{to}', result.to || '') });
      await load();
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function saveWording() {
    if (!open) return;
    if (await call(`/api/festival-campaigns/${open.id}`, { headline, message }, 'Wording saved.', 'PATCH')) loadPreview(open.id, headline, message);
  }

  async function approve() {
    if (!open) return;
    const total = data?.recipients.total ?? 0;
    if (!(await confirmDialog({ title: `Approve the ${open.festival_name} email?`, message: `It will go to ${total} client email address(es) on ${formatDate(open.festival_date)} morning.`, confirmLabel: 'Approve' }))) return;
    await call(`/api/festival-campaigns/${open.id}/approve`, { headline, message }, 'Approved. It will go out on the festival morning.');
  }

  function sendBack() {
    if (!open) return;
    setSendBackReason('');
    setSendBackOpen(true);
  }

  async function submitSendBack() {
    if (!open || !sendBackReason.trim()) return;
    if (await call(`/api/festival-campaigns/${open.id}/reject`, { reason: sendBackReason.trim() }, 'Sent back to Marketing.')) {
      setSendBackOpen(false);
      setOpenId(null);
    }
  }

  async function testSend() {
    if (!open) return;
    await call(`/api/festival-campaigns/${open.id}/test`, {}, 'Test email sent to {to}.');
  }

  async function raiseNow(row: Row) {
    if (!(await confirmDialog({ title: 'Raise banner request?', message: `Marketing will get the ${row.festival_name} banner request now.`, confirmLabel: 'Raise request' }))) return;
    await call('/api/festival-campaigns', { festivalId: row.festival_id }, 'Banner request raised to Marketing.');
  }

  const confirmDialog = useConfirm();
  const [sendBackOpen, setSendBackOpen] = useState(false);
  const [sendBackReason, setSendBackReason] = useState('');

  const sendBackModal = sendBackOpen && open && (
    <Modal
      title="Send back to Marketing"
      ariaLabel="Send the banner back to Marketing"
      onClose={() => setSendBackOpen(false)}
      dismissible={!busy}
      footer={
        <>
          <CommonButton onClick={() => setSendBackOpen(false)} disabled={busy}>Cancel</CommonButton>
          <CommonButton variant="primary" leadingIcon={<Undo2 />} onClick={submitSendBack} disabled={busy || !sendBackReason.trim()}>
            {busy ? 'Sending…' : 'Send back'}
          </CommonButton>
        </>
      }
    >
      <p className={f.sendBackIntro}>
        <strong>{open.festival_name}</strong> banner goes back to Marketing to fix. They’ll see your note on the request.
      </p>
      <div className={f.sendBackChips}>
        {SEND_BACK_REASONS.map((r) => (
          <button
            key={r}
            type="button"
            className={f.sendBackChip}
            onClick={() => setSendBackReason((v) => (v.includes(r) ? v : v.trim() ? `${v.trim()}\n${r}` : r))}
          >
            + {r}
          </button>
        ))}
      </div>
      <label className={calcStyles.label} htmlFor="fc-sendback">What should Marketing change? *</label>
      <textarea
        id="fc-sendback"
        className={calcStyles.formControl}
        rows={4}
        autoFocus
        placeholder="e.g. Make the greeting text bigger and use the new logo."
        value={sendBackReason}
        onChange={(e) => setSendBackReason(e.target.value)}
      />
    </Modal>
  );

  const editable = open && ['awaiting_creative', 'pending_approval', 'approved'].includes(open.status);

  const rows = data?.rows ?? [];
  const pager = usePagination(rows, 25);
  const counts = {
    needsApproval: rows.filter((r) => r.campaign?.status === 'pending_approval').length,
    approved: rows.filter((r) => r.campaign?.status === 'approved').length,
    sent: rows.filter((r) => r.campaign?.status === 'sent').length
  };

  const columns: TableColumn<Row>[] = [
    {
      key: 'festival',
      header: 'Festival',
      render: (row) => {
        const away = daysAway(row.festival_date);
        return (
          <div className={f.nameCell}>
            <span className={f.name}>{row.festival_name}</span>
            <span className={f.sub}>
              {formatDate(row.festival_date)} · {away === 0 ? 'Today' : away > 0 ? `in ${away} day${away === 1 ? '' : 's'}` : 'past'}
            </span>
          </div>
        );
      }
    },
    {
      key: 'marketing',
      header: 'Marketing request',
      render: (row) => {
        const c = row.campaign;
        const away = daysAway(row.festival_date);
        return c?.marketing_request_id ? (
          <a href="/marketing-requests" onClick={(e) => e.stopPropagation()}>
            {c.marketing_request_status.replace(/_/g, ' ') || 'open'}
            {c.marketing_request_assignee ? ` · ${c.marketing_request_assignee}` : ''}
          </a>
        ) : (
          <span className={f.muted}>{away > 0 ? 'Raised automatically 10 days before' : '—'}</span>
        );
      }
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => {
        const c = row.campaign;
        if (!c) return <span className={`${f.pill} ${f.pillMuted}`}>Not started</span>;
        return (
          <div className={f.nameCell}>
            <span className={`${f.pill} ${STATUS_PILL[c.status]}`}>{STATUS_LABEL[c.status].text}</span>
            {c.status === 'sent' && (
              <span className={f.sub}>
                {c.dry_run ? 'Dry run — ' : ''}{c.sent_count} sent{c.failed_count ? `, ${c.failed_count} failed` : ''}
              </span>
            )}
            {c.status === 'approved' && c.approved_by_name && <span className={f.sub}>by {c.approved_by_name}</span>}
            {c.status === 'awaiting_creative' && c.rejection_reason && <span className={f.sub}>Sent back: {c.rejection_reason}</span>}
          </div>
        );
      }
    },
    {
      key: 'action',
      header: '',
      render: (row) => {
        const c = row.campaign;
        const away = daysAway(row.festival_date);
        return c ? (
          <CommonButton size="sm" variant={c.status === 'pending_approval' ? 'primary' : 'secondary'} leadingIcon={<Eye />} onClick={() => startReview(c)}>
            {c.status === 'pending_approval' ? 'Review & approve' : 'View'}
          </CommonButton>
        ) : away > 0 ? (
          <CommonButton size="sm" leadingIcon={<Megaphone />} onClick={() => raiseNow(row)} disabled={busy}>
            Request banner now
          </CommonButton>
        ) : null;
      }
    }
  ];

  const body = (
    <>
      {data && (
        <>
          <div className={f.statRow}>
            <StatTile value={data.recipients.total} label="Client recipients" tone="brand" />
            <StatTile value={counts.needsApproval} label="Needs approval" tone={counts.needsApproval ? 'danger' : 'default'} />
            <StatTile value={counts.approved} label="Approved, waiting to send" tone={counts.approved ? 'info' : 'default'} />
            <StatTile value={counts.sent} label="Sent" tone="success" />
          </div>
          <div className={f.liveBar}>
            <span className={`${f.pill} ${data.liveSending ? f.pillOk : f.pillWarn}`}>
              {data.liveSending ? 'Live sending ON' : 'Live sending OFF — dry run'}
            </span>
            <span>
              Skipped: <strong>{data.recipients.invalid}</strong> invalid · <strong>{data.recipients.duplicates}</strong> duplicate ·{' '}
              <strong>{data.recipients.unsubscribed}</strong> unsubscribed
              {data.needsConsent && ' · Clients without marketing consent in Obedien are skipped when it is sent'}
            </span>
            <RefreshButton onRefresh={load} pushRight />
          </div>
        </>
      )}

      {notice && !open && <p className={`${f.notice} ${notice.kind === 'ok' ? f.noticeOk : f.noticeError}`}>{notice.text}</p>}

      {status === 'Loading…' && !data ? (
        <SkeletonTable columns={4} rows={5} />
      ) : status ? (
        <ErrorState message={status} onRetry={load} />
      ) : (
        <>
          <Table
            columns={columns}
            rows={pager.rows}
            rowKey={(row) => row.festival_id}
            empty={<EmptyState icon={Mail} title="No festivals to email about" message="Add festivals to the calendar and their client emails appear here." />}
          />
          <TablePager {...pager.props} noun="festivals" />
        </>
      )}

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${open.festival_name} client email`}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', overflowY: 'auto', padding: '24px 12px' }}
          onClick={(e) => { if (e.target === e.currentTarget) setOpenId(null); }}
        >
          <div className={calcStyles.sectionPanel} style={{ width: '100%', maxWidth: 1100, background: 'var(--mx-surface, #fff)' }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>{open.festival_name} — {formatDate(open.festival_date)}</h2>
              <span style={{ marginLeft: 12, color: STATUS_LABEL[open.status].color, fontWeight: 600 }}>{STATUS_LABEL[open.status].text}</span>
              <CommonButton variant="ghost" iconOnly leadingIcon={<X />} style={{ marginLeft: 'auto' }} onClick={() => setOpenId(null)} aria-label="Close" />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 20 }}>
              <div>
                {!open.has_banner && open.status !== 'awaiting_creative' && (
                  <p style={{ color: 'var(--mx-warning)' }}>No banner image was delivered — the email will use the festive coloured header instead.</p>
                )}
                {open.status === 'awaiting_creative' && (
                  <p className={calcStyles.small}>Marketing is still working on the banner. You can prepare the wording meanwhile.</p>
                )}
                <div className={calcStyles.field}>
                  <label className={calcStyles.label} htmlFor="fc-headline">Headline</label>
                  <input id="fc-headline" className={calcStyles.formControl} value={headline} maxLength={200} disabled={!editable} onChange={(e) => setHeadline(e.target.value)} />
                </div>
                <div className={calcStyles.field} style={{ marginTop: 8 }}>
                  <label className={calcStyles.label} htmlFor="fc-message">Message (blank line = new paragraph)</label>
                  <textarea id="fc-message" className={calcStyles.formControl} rows={8} value={message} maxLength={5000} disabled={!editable} onChange={(e) => setMessage(e.target.value)} />
                </div>
                <p className={calcStyles.small}>Each client is greeted by name (&ldquo;Dear Mr. Sharma,&rdquo;) and the email ends with a thank-you line, your logo and an unsubscribe link.</p>

                {notice && <p style={{ color: notice.kind === 'ok' ? 'var(--mx-success)' : 'var(--mx-danger)' }}>{notice.text}</p>}

                <div className={calcStyles.inlineFlexGap8} style={{ flexWrap: 'wrap', marginTop: 12 }}>
                  {editable && (
                    <CommonButton leadingIcon={<Eye />} onClick={() => loadPreview(open.id, headline, message)} disabled={busy}>
                      Refresh preview
                    </CommonButton>
                  )}
                  {editable && (
                    <CommonButton onClick={saveWording} disabled={busy}>Save wording</CommonButton>
                  )}
                  <CommonButton leadingIcon={<Send />} onClick={testSend} disabled={busy}>
                    Send test to me
                  </CommonButton>
                  {open.status === 'pending_approval' && (
                    <CommonButton variant="primary" leadingIcon={<CheckCircle2 />} onClick={approve} disabled={busy}>
                      Approve for {data?.recipients.total ?? 0} clients
                    </CommonButton>
                  )}
                  {(open.status === 'pending_approval' || open.status === 'approved') && (
                    <CommonButton leadingIcon={<Undo2 />} onClick={sendBack} disabled={busy}>
                      Send back to Marketing
                    </CommonButton>
                  )}
                </div>
              </div>

              <div>
                <div className={calcStyles.label} style={{ marginBottom: 6 }}>Preview (as a client sees it)</div>
                <iframe
                  title="Email preview"
                  srcDoc={previewHtml}
                  // No scripts. Same-origin only so the not-yet-public banner loads with your session.
                  sandbox="allow-same-origin"
                  style={{ width: '100%', height: 640, border: '1px solid var(--mx-border, #e5e7eb)', borderRadius: 8, background: '#fff' }}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );

  if (embedded) return <>{body}{sendBackModal}</>;
  return (
    <AppShell fillPage title="Festival Client Emails" subtitle="Banner from Marketing → approval → sent to every client in Client Master on the festival morning">
      {body}
      {sendBackModal}
    </AppShell>
  );
}
