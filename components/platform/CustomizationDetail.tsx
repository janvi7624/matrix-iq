'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Blocks, CalendarClock, ClipboardList, FolderOpen, History, IndianRupee, LayoutDashboard, MessageSquare, ReceiptText } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import CommonButton from '@/components/ui/CommonButton';
import { CommonChipGroup } from '@/components/ui/CommonChip';
import { useToast } from '@/components/ui/ToastProvider';
import { Card, Facts, FileList, HistoryList, LongText, MessageComposer, MessageThread, rememberTab, StageTracker, SubTabs, TabPanel, useLinkedTab, type SubTab } from '@/components/customization/parts';
import c from '@/components/customization/customization.module.css';
import { invoicingAllowed, type CustomizationEvent, type CustomizationMilestone, type CustomizationRecord } from '@/lib/platform/customizationRules';
import { formatDay, formatInr, isMessage, oneTimeTotals, stoppedReason } from '@/lib/platform/customizationGuide';
import type { ModuleStatus, ModuleTier } from '@/lib/moduleCatalog';
import {
  InvoicesPanel,
  ModulePanel,
  NextStep,
  PlanningPanel,
  PricingPanel,
  RequirementsPanel,
  usePlanningForm,
  usePricingForm,
  type CustomizationInvoice,
  type LinkedModule
} from './customizationPanels';

// One customization request on the Platform (docs/enterprise-saas-audit.md
// §5.2): where it stands, the next step, and every part of it in a sub-tab
// (customizationPanels.tsx).

const TABS = ['overview', 'requirements', 'pricing', 'planning', 'invoices', 'module', 'messages', 'files', 'history'] as const;
type TabKey = (typeof TABS)[number];
const tabFrom = (tab: string | null | undefined): TabKey => TABS.find((t) => t === tab) ?? 'overview';

interface Props {
  request: CustomizationRecord;
  milestones: CustomizationMilestone[];
  events: CustomizationEvent[];
  invoices: CustomizationInvoice[];
  linkedModule: LinkedModule | null;
  releases: { version: string; notes: string; releasedAt: string; releasedBy: string }[];
  linkableModules: { key: string; name: string; tier: ModuleTier; status: ModuleStatus }[];
  can: { manage: boolean; bill: boolean; modules: boolean };
  /** ?tab= in the address. */
  initialTab: string | null;
}

async function send(url: string, method: string, body: unknown): Promise<string | null> {
  const isForm = body instanceof FormData;
  try {
    const response = await fetch(url, { method, headers: isForm ? undefined : { 'Content-Type': 'application/json' }, body: isForm ? body : JSON.stringify(body) });
    if (response.ok) return null;
    const data = await response.json().catch(() => ({}));
    return data?.error || 'Something went wrong. Try again.';
  } catch {
    return 'Could not reach the server. Check your connection and try again.';
  }
}

export default function CustomizationDetail({ request: r, milestones, events, invoices, linkedModule, releases, linkableModules, can, initialTab }: Props) {
  const router = useRouter();
  const toast = useToast();
  const base = `/api/platform/customizations/${r.id}`;
  const href = (eventId: string) => `${base}/attachments/${eventId}`;
  const [tab, setTab] = useState<TabKey>(tabFrom(initialTab));
  useLinkedTab((linked) => setTab(tabFrom(linked)));
  const [audience, setAudience] = useState<'client' | 'internal'>('client');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const pricing = usePricingForm(r, milestones);
  const planning = usePlanningForm(r);

  const open = (next: TabKey) => {
    setTab(next);
    rememberTab(next);
  };

  async function run(url: string, method: string, body: unknown, done: string): Promise<boolean> {
    setBusy(true);
    const problem = await send(url, method, body);
    setBusy(false);
    if (problem) {
      toast.error(problem);
      return false;
    }
    toast.success(done);
    router.refresh();
    return true;
  }
  const save = (body: Record<string, unknown>, done: string) => run(base, 'PATCH', body, done);

  const messages = events.filter(isMessage);
  const shared = messages.filter((e) => e.visibility === 'client');
  const internal = messages.filter((e) => e.visibility === 'internal');
  const lastFromClient = shared.filter((e) => e.actorType === 'organization').slice(-1);
  const totals = oneTimeTotals(r.pricing);
  const monthly = r.pricing.recurringFee + r.pricing.maintenanceFee;
  const liveInvoices = invoices.filter((i) => i.status !== 'void');
  const sum = (key: 'total' | 'amountPaid') => liveInvoices.reduce((n, i) => n + i[key], 0);

  const tabs: SubTab<TabKey>[] = [
    { key: 'overview', label: 'Overview', icon: LayoutDashboard },
    { key: 'requirements', label: 'Requirements', icon: ClipboardList, note: editing ? 'You are editing this' : undefined },
    { key: 'pricing', label: 'Pricing', icon: IndianRupee, note: pricing.dirty && can.manage ? 'Unsaved changes' : undefined },
    { key: 'planning', label: 'Planning', icon: CalendarClock, note: planning.dirty && can.manage ? 'Unsaved changes' : undefined },
    { key: 'invoices', label: 'Invoices', icon: ReceiptText, count: invoices.length },
    { key: 'module', label: 'Module', icon: Blocks },
    { key: 'messages', label: 'Messages', icon: MessageSquare, count: messages.length },
    { key: 'files', label: 'Files', icon: FolderOpen, count: events.filter((e) => e.attachment).length },
    { key: 'history', label: 'History', icon: History }
  ];

  return (
    <div className={c.stack}>
      <StageTracker status={r.status} side="platform" />
      <NextStep
        key={r.status}
        r={r}
        milestones={milestones}
        reason={stoppedReason(r.status, events)}
        canManage={can.manage}
        busy={busy}
        unsaved={pricing.dirty ? 'pricing' : planning.dirty ? 'planning' : null}
        onOpen={open}
        onMove={(to, note) => run(`${base}/status`, 'POST', { to, note }, 'Status updated.')}
      />

      <SubTabs id="customization" tabs={tabs} value={tab} onChange={open} label="Request details" />

      <TabPanel id="customization" tab="overview" active={tab}>
        <Card title="Summary" icon={LayoutDashboard}>
          <Facts
            items={[
              ['Organization', <Link key="o" href={`/platform/organizations/${r.organizationId}`}>{r.organizationName}</Link>],
              ['Requested by', r.requestedVia === 'organization' ? r.requestedBy : r.requestedBy ? `${r.requestedBy} (recorded by NANTA)` : 'NANTA'],
              ['Received', formatDay(r.createdAt)],
              ['Type', r.category || 'Request'],
              ['Priority', <span key="p" className={c.capital}>{r.priority}</span>],
              ['One-time price', r.pricing.oneTimeFee === null ? 'Not set yet' : `${formatInr(totals.total)} incl. GST`],
              ['Monthly price', monthly > 0 ? `${formatInr(monthly)} + GST` : 'None'],
              ['Delivery date', formatDay(r.eta) || 'Not set yet'],
              ['Team', r.assignees.join(', ') || 'Nobody yet'],
              ['Module', linkedModule?.name ?? 'Not linked yet'],
              ['Invoiced', invoicingAllowed(r.status) ? `${formatInr(sum('total'))} (${formatInr(sum('amountPaid'))} paid)` : ''],
              ['Approved', r.approvedAt ? `${formatDay(r.approvedAt)}${r.approvedBy ? ` by ${r.approvedBy}` : ''}` : ''],
              ['Delivered', formatDay(r.deliveredAt)]
            ]}
          />
        </Card>
        <div className={c.columns}>
          <Card title="What the client asked for" icon={ClipboardList} actions={<CommonButton variant="link" size="sm" onClick={() => open('requirements')}>Requirements</CommonButton>}>
            <LongText text={r.scope} empty="No description was given. Ask the client under Messages." />
          </Card>
          <Card title="Last message from the client" icon={MessageSquare} actions={<CommonButton variant="link" size="sm" onClick={() => { setAudience('client'); open('messages'); }}>Messages</CommonButton>}>
            <MessageThread events={lastFromClient} side="platform" href={href} empty="The client has not written anything yet." />
          </Card>
        </div>
      </TabPanel>

      <TabPanel id="customization" tab="requirements" active={tab}>
        <RequirementsPanel r={r} canManage={can.manage} busy={busy} editing={editing} onEditing={setEditing} onSave={save} />
      </TabPanel>

      <TabPanel id="customization" tab="pricing" active={tab}>
        <PricingPanel r={r} milestones={milestones} canManage={can.manage} busy={busy} state={pricing} onSave={save} />
      </TabPanel>

      <TabPanel id="customization" tab="planning" active={tab}>
        <PlanningPanel r={r} canManage={can.manage} busy={busy} state={planning} onSave={save} />
      </TabPanel>

      <TabPanel id="customization" tab="invoices" active={tab}>
        <InvoicesPanel r={r} milestones={milestones} invoices={invoices} canBill={can.bill} busy={busy} onInvoice={(milestoneId) => void run(`${base}/invoice`, 'POST', { milestoneId }, 'Draft invoice created.')} />
      </TabPanel>

      <TabPanel id="customization" tab="module" active={tab}>
        <ModulePanel r={r} linkedModule={linkedModule} releases={releases} linkableModules={linkableModules} given={events.some((e) => e.kind === 'release')} canManage={can.modules} busy={busy} onAction={(body, done) => run(`${base}/module`, 'POST', body, done)} />
      </TabPanel>

      <TabPanel id="customization" tab="messages" active={tab}>
        <Card
          title={audience === 'client' ? 'Messages with the client' : 'Internal notes'}
          icon={MessageSquare}
          hint={audience === 'client' ? `${r.organizationName} can read everything here.` : 'Only NANTA can read these.'}
          actions={
            <CommonChipGroup
              ariaLabel="Which messages"
              value={audience}
              onChange={(v) => v && setAudience(v)}
              showCheck={false}
              options={[{ value: 'client' as const, label: 'With the client', count: shared.length }, { value: 'internal' as const, label: 'Internal notes', count: internal.length }]}
            />
          }
        >
          {audience === 'client' ? (
            <MessageThread events={shared} side="platform" href={href} empty="Ask the client a question or send an update below." />
          ) : (
            <MessageThread events={internal} side="platform" href={href} empty="Keep notes for your team here. The client never sees them." />
          )}
          {/* Two separate drafts: text written as an internal note can never end up in a message to the client. */}
          {can.manage && (
            <>
              <div hidden={audience !== 'client'}>
                <MessageComposer label="Message to the client" placeholder="Write to the client…" sendLabel="Send to client" note={`${r.organizationName} will see this.`} busy={busy} onError={toast.error} onSend={(form) => run(`${base}/comments`, 'POST', form, 'Sent to the client.')} />
              </div>
              <div hidden={audience !== 'internal'}>
                <MessageComposer internal label="Internal note" placeholder="Write a note for your team…" sendLabel="Save note" note="The client will not see this." busy={busy} onError={toast.error} onSend={(form) => run(`${base}/comments`, 'POST', form, 'Note saved.')} />
              </div>
            </>
          )}
        </Card>
      </TabPanel>

      <TabPanel id="customization" tab="files" active={tab}>
        <Card title="Files" icon={FolderOpen} hint="Everything attached to this request. Add a file with a message or an internal note." actions={can.manage && <CommonButton variant="outlined" onClick={() => open('messages')}>Add a file</CommonButton>}>
          <FileList events={events} side="platform" href={href} empty="Files sent by the client or your team appear here." />
        </Card>
      </TabPanel>

      <TabPanel id="customization" tab="history" active={tab}>
        <Card title="Everything that happened" icon={History} hint="Newest first.">
          <HistoryList events={events} side="platform" />
        </Card>
      </TabPanel>
    </div>
  );
}
