'use client';

import { useState } from 'react';
import { ClipboardList, FolderOpen, History, IndianRupee, LayoutDashboard, MessageSquare } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import EmptyState from '@/components/ui/EmptyState';
import PageBackButton from '@/components/ui/PageBackButton';
import { useToast } from '@/components/ui/ToastProvider';
import type { ClientCustomizationView, ClientDecision } from '@/lib/platform/customizationRules';
import { CLIENT_GUIDE, formatDay, formatInr, isMessage, oneTimeTotals, stoppedReason } from '@/lib/platform/customizationGuide';
import { Card, Facts, FileList, FilePicker, HistoryList, LongText, MessageComposer, MessageThread, NextCard, rememberTab, StageTracker, StatusPill, SubTabs, TabPanel, type SubTab } from './parts';
import s from './customization.module.css';

// One request as the organization sees it: where it stands, what to do now,
// and everything about it in sub-tabs. Only what clientView() returns is here.

const TABS = ['overview', 'requirements', 'proposal', 'messages', 'files', 'history'] as const;
type TabKey = (typeof TABS)[number];

async function post(url: string, body: FormData | object): Promise<string | null> {
  const isForm = body instanceof FormData;
  try {
    const response = await fetch(url, { method: 'POST', headers: isForm ? undefined : { 'Content-Type': 'application/json' }, body: isForm ? body : JSON.stringify(body) });
    if (response.ok) return null;
    const data = await response.json().catch(() => ({}));
    return String(data?.error || 'Something went wrong. Try again.');
  } catch {
    return 'Could not reach the server. Check your connection and try again.';
  }
}

export default function ClientRequestDetail({ r, initialTab, onBack, onChanged }: { r: ClientCustomizationView; initialTab: string | null; onBack: () => void; onChanged: () => Promise<void> }) {
  const toast = useToast();
  const [tab, setTab] = useState<TabKey>((TABS as readonly string[]).includes(initialTab ?? '') ? (initialTab as TabKey) : 'overview');
  const [busy, setBusy] = useState(false);
  const guide = CLIENT_GUIDE[r.status];
  const base = `/api/admin/customizations/${r.id}`;
  const href = (eventId: string) => `${base}/attachments/${eventId}`;
  const closed = r.status === 'COMPLETED' || r.status === 'CANCELLED';
  const messages = r.events.filter(isMessage);
  const files = r.events.filter((e) => e.attachment);
  const totals = r.pricing ? oneTimeTotals(r.pricing) : null;
  const monthly = r.pricing ? r.pricing.recurringFee + r.pricing.maintenanceFee : 0;
  const reason = stoppedReason(r.status, r.events);

  const open = (next: TabKey) => {
    setTab(next);
    rememberTab(next);
  };

  async function send(url: string, body: FormData | object, done: string): Promise<boolean> {
    setBusy(true);
    const problem = await post(url, body);
    if (problem) toast.error(problem);
    else {
      toast.success(done);
      await onChanged();
    }
    setBusy(false);
    return !problem;
  }

  const tabs: SubTab<TabKey>[] = [
    { key: 'overview', label: 'Overview', icon: LayoutDashboard },
    { key: 'requirements', label: 'Requirements', icon: ClipboardList },
    { key: 'proposal', label: 'Proposal & cost', icon: IndianRupee, note: r.status === 'PROPOSAL_SENT' ? 'Waiting for your approval' : undefined },
    { key: 'messages', label: 'Messages', icon: MessageSquare, count: messages.length },
    { key: 'files', label: 'Files', icon: FolderOpen, count: files.length },
    { key: 'history', label: 'History', icon: History }
  ];

  return (
    <div className={s.stack}>
      <header className={s.detailHead}>
        <PageBackButton onBack={onBack} label="Back to all requests" />
        <div className={s.detailTitle}>
          <h2>{r.title}</h2>
          <p className={s.muted}>{r.number}{r.category ? ` · ${r.category}` : ''} · sent {formatDay(r.createdAt)}</p>
        </div>
        <StatusPill tone={guide.tone}>{guide.label}</StatusPill>
      </header>

      <StageTracker status={r.status} side="client" />

      <NextCard tone={guide.tone} title={guide.title} text={reason ? <>Reason given: {reason}<br />{guide.text}</> : guide.text}>
        {r.decision && (
          <Decision
            key={r.status}
            r={r}
            busy={busy}
            onSeeProposal={() => open('proposal')}
            onDecide={(decision, comment) =>
              send(`${base}/decision`, { decision, comment }, decision === 'reject' ? 'Sent to NANTA TECH.' : r.status === 'PROPOSAL_SENT' ? 'Proposal approved.' : 'Delivery accepted.')
            }
          />
        )}
      </NextCard>

      <SubTabs id="request" tabs={tabs} value={tab} onChange={open} label="Request details" />

      <TabPanel id="request" tab="overview" active={tab}>
        <Card title="Summary" icon={LayoutDashboard}>
          <Facts
            items={[
              ['Type', r.category || 'Request'],
              ['Priority', <span key="p" className={s.capital}>{r.priority}</span>],
              ['Requested by', r.requestedBy],
              ['Sent on', formatDay(r.createdAt)],
              ['Last update', formatDay(r.updatedAt)],
              ['Expected delivery', r.pricing ? formatDay(r.eta) || 'Not set yet' : 'Shown with your proposal'],
              ['One-time cost', totals ? `${formatInr(totals.total)} incl. GST` : 'Shown with your proposal'],
              ['Monthly cost', r.pricing ? (monthly > 0 ? `${formatInr(monthly)} + GST` : 'None') : '']
            ]}
          />
        </Card>
        <div className={s.columns}>
          <Card title="What you asked for" icon={ClipboardList}>
            <LongText text={r.scope} empty="No description was given." />
          </Card>
          <Card title="Latest message" icon={MessageSquare} actions={<CommonButton variant="link" size="sm" onClick={() => open('messages')}>{messages.length ? 'All messages' : 'Write a message'}</CommonButton>}>
            <MessageThread events={messages.slice(-1)} side="client" href={href} empty="Questions and replies will appear here." />
          </Card>
        </div>
      </TabPanel>

      <TabPanel id="request" tab="requirements" active={tab}>
        <Card title="What you asked for" icon={ClipboardList} hint={`Written by ${r.requestedBy || 'your team'} on ${formatDay(r.createdAt)}.`}>
          <LongText text={r.scope} empty="No description was given. Add the details under Messages." />
        </Card>
        <Card title="What will be built" icon={ClipboardList} hint="Written by NANTA TECH from your request.">
          <LongText text={r.spec} empty="Not written yet. NANTA TECH adds it while reviewing your request." />
        </Card>
      </TabPanel>

      <TabPanel id="request" tab="proposal" active={tab}>
        <Proposal r={r} />
      </TabPanel>

      <TabPanel id="request" tab="messages" active={tab}>
        <Card title="Messages with NANTA TECH" icon={MessageSquare}>
          <MessageThread events={messages} side="client" href={href} empty={closed ? 'Nothing was written on this request.' : 'Ask a question or add details below.'} />
          {closed ? (
            <p className={s.muted}>This request is closed, so no new messages can be sent.</p>
          ) : (
            <MessageComposer label="Write a message" placeholder="Ask a question or add details…" sendLabel="Send" note="NANTA TECH will see this." busy={busy} onError={toast.error} onSend={(form) => send(`${base}/comments`, form, 'Message sent.')} />
          )}
        </Card>
      </TabPanel>

      <TabPanel id="request" tab="files" active={tab}>
        <Card
          title="Files"
          icon={FolderOpen}
          hint="Requirement documents, screenshots and anything NANTA TECH shares. 20 MB each at most."
          actions={!closed && (
            <FilePicker
              label="Add a file"
              loading={busy}
              onError={toast.error}
              onFiles={([file]) => {
                const form = new FormData();
                form.set('file', file);
                void send(`${base}/comments`, form, `${file.name} added.`);
              }}
            />
          )}
        >
          <FileList events={r.events} side="client" href={href} empty="Add documents or screenshots that show what you need." />
        </Card>
      </TabPanel>

      <TabPanel id="request" tab="history" active={tab}>
        <Card title="What happened so far" icon={History}>
          <HistoryList events={r.events} side="client" />
        </Card>
      </TabPanel>
    </div>
  );
}

/** Approve or decline a proposal; accept a delivery or ask for changes. The second click confirms, with the amount in view. */
function Decision({ r, busy, onDecide, onSeeProposal }: { r: ClientCustomizationView; busy: boolean; onDecide: (decision: ClientDecision, comment: string) => Promise<boolean>; onSeeProposal: () => void }) {
  const [choice, setChoice] = useState<ClientDecision | null>(null);
  const [note, setNote] = useState('');
  const isProposal = r.status === 'PROPOSAL_SENT';
  const words = isProposal ? { approve: 'Approve proposal', reject: 'Decline' } : { approve: 'Accept delivery', reject: 'Ask for changes' };
  const totals = r.pricing ? oneTimeTotals(r.pricing) : null;
  const monthly = r.pricing ? r.pricing.recurringFee + r.pricing.maintenanceFee : 0;

  if (!choice) {
    return (
      <div className={s.nextActions}>
        <CommonButton variant="success" onClick={() => setChoice('approve')}>{words.approve}</CommonButton>
        <CommonButton variant="outlined" onClick={() => setChoice('reject')}>{words.reject}</CommonButton>
        {isProposal && <CommonButton variant="link" onClick={onSeeProposal}>See the full proposal</CommonButton>}
      </div>
    );
  }
  const rejecting = choice === 'reject';
  return (
    <div className={s.nextForm}>
      {!rejecting && isProposal && totals && (
        <p className={s.nextText}>
          {totals.total > 0 ? <>You agree to pay <strong>{formatInr(totals.total)}</strong> once (including GST){monthly > 0 && <> and <strong>{formatInr(monthly)}</strong> + GST every month after delivery</>}.</> : monthly > 0 ? <>You agree to pay <strong>{formatInr(monthly)}</strong> + GST every month after delivery.</> : <>There is nothing to pay for this request.</>}{' '}
          Work starts after you approve{totals.total > 0 ? ', and you will receive an invoice' : ''}.
        </p>
      )}
      <label className={s.label} htmlFor="decision-note">{rejecting ? (isProposal ? 'Why are you declining?' : 'What needs to change?') : 'Add a note (optional)'}</label>
      <textarea id="decision-note" className={s.input} rows={3} value={note} onChange={(e) => setNote(e.target.value)} autoFocus={rejecting} placeholder={rejecting ? (isProposal ? 'For example: the cost is above our budget' : 'For example: the report is missing the site name') : ''} />
      <div className={s.row}>
        <CommonButton variant={rejecting ? 'destructive' : 'success'} loading={busy} disabled={rejecting && !note.trim()} onClick={() => onDecide(choice, note)}>
          {rejecting ? (isProposal ? 'Decline proposal' : 'Send changes') : isProposal ? 'Yes, approve' : 'Yes, accept'}
        </CommonButton>
        <CommonButton variant="ghost" disabled={busy} onClick={() => setChoice(null)}>Go back</CommonButton>
      </div>
    </div>
  );
}

function Proposal({ r }: { r: ClientCustomizationView }) {
  const p = r.pricing;
  if (!p) {
    return (
      <Card title="Proposal & cost" icon={IndianRupee}>
        <EmptyState icon={IndianRupee} title="No proposal yet" message="NANTA TECH sends the cost and delivery date after reviewing your request. Nothing is charged until you approve it." />
      </Card>
    );
  }
  const totals = oneTimeTotals(p);
  return (
    <div className={s.columns}>
      <Card title="What it costs" icon={IndianRupee}>
        <dl className={s.money}>
          <dt>Development fee</dt><dd>{formatInr(p.oneTimeFee ?? 0)}</dd>
          {p.discount > 0 && <><dt>Discount</dt><dd>− {formatInr(p.discount)}</dd></>}
          <dt>GST ({p.gstRate}%)</dt><dd>{formatInr(totals.gst)}</dd>
          <dt className={s.total}>Pay once</dt><dd className={s.total}>{formatInr(totals.total)}</dd>
        </dl>
        <dl className={s.money}>
          <dt>Monthly charge</dt><dd>{p.recurringFee > 0 ? `${formatInr(p.recurringFee)} + GST` : 'None'}</dd>
          {p.maintenanceFee > 0 && <><dt>Monthly maintenance</dt><dd>{formatInr(p.maintenanceFee)} + GST</dd></>}
        </dl>
        <p className={s.muted}>{p.recurringFee + p.maintenanceFee > 0 ? 'Monthly charges start after delivery and are added to your subscription invoice.' : 'There is no extra monthly charge. It is included in your subscription.'}</p>
      </Card>
      <div className={s.stack}>
        <Card title="When you get it" icon={History}>
          <Facts items={[['Expected delivery', formatDay(r.eta) || 'Not set yet']]} />
        </Card>
        {r.milestones.length > 0 && (
          <Card title="Payment steps" icon={IndianRupee} hint="The development fee is paid in parts. GST is added to each.">
            <ol className={s.payments}>
              {r.milestones.map((m, i) => (
                <li key={i}>
                  <div className={s.paymentsMain}><strong>{m.title}</strong><span className={s.muted}>{[m.dueDate && `Due ${formatDay(m.dueDate)}`, m.invoiced ? 'Invoiced' : 'Not invoiced yet'].filter(Boolean).join(' · ')}</span></div>
                  <span className={s.paymentsAmount}>{formatInr(m.amount)}</span>
                </li>
              ))}
            </ol>
          </Card>
        )}
      </div>
    </div>
  );
}
