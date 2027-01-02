'use client';

import { FormEvent, ReactNode, useMemo, useState } from 'react';
import { Blocks, CalendarClock, ClipboardList, Eye, IndianRupee, Plus, ReceiptText, Trash2 } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import CommonButton from '@/components/ui/CommonButton';
import EmptyState from '@/components/ui/EmptyState';
import Input from '@/components/ui/Input';
import Select from '@/components/ui/Select';
import { Card, Facts, LongText, NextCard } from '@/components/customization/parts';
import c from '@/components/customization/customization.module.css';
import {
  CUSTOMIZATION_CATEGORIES,
  CUSTOMIZATION_PRIORITIES,
  detailsEditable,
  invoicingAllowed,
  netOneTimeFee,
  parseMilestones,
  parsePlanning,
  parsePricingInput,
  platformMoveNeedsNote,
  pricingEditable,
  proposalProblem,
  publishingAllowed,
  type CustomizationMilestone,
  type CustomizationPricing,
  type CustomizationRecord,
  type CustomizationStatus
} from '@/lib/platform/customizationRules';
import { formatDay, formatInr, oneTimeTotals, PLATFORM_GUIDE, platformMoves, type PlatformMove } from '@/lib/platform/customizationGuide';
import { INVOICE_STATUS_LABEL, type InvoiceStatus } from '@/lib/platform/invoiceRules';
import { MODULE_STATUS_LABEL, type ModuleAvailability, type ModuleStatus, type ModuleTier } from '@/lib/moduleCatalog';
import styles from './platform.module.css';

// The sub-tabs of one customization request on the Platform (shell:
// CustomizationDetail.tsx). Forms keep their state in hooks the shell calls,
// so it can mark a tab with unsaved changes and hold back a proposal.

export interface CustomizationInvoice { id: string; number: string; status: InvoiceStatus; total: number; amountPaid: number; createdAt: string }
export interface LinkedModule { key: string; name: string; status: ModuleStatus; version: string; routes: number; availability: ModuleAvailability }
/** Saves something; true once it is saved. */
export type Save = (body: Record<string, unknown>, done: string) => Promise<boolean>;

type TextEvent = { target: { value: string } };

/** What saving the form would store, as text to compare; null when it can't be saved as typed. */
function asSaved(read: () => unknown): string | null {
  try {
    return JSON.stringify(read());
  } catch {
    return null;
  }
}

/* ----------------------------------- next step ----------------------------------- */

const MOVE_VARIANT = { main: 'primary', other: 'outlined', stop: 'destructive' } as const;

export function NextStep({ r, milestones, reason, canManage, busy, unsaved, onOpen, onMove }: {
  r: CustomizationRecord;
  milestones: CustomizationMilestone[];
  /** Why it was rejected or cancelled. */
  reason: string;
  canManage: boolean;
  busy: boolean;
  /** The tab with unsaved changes the client would otherwise not get, if any. */
  unsaved: 'pricing' | 'planning' | null;
  onOpen: (tab: 'pricing' | 'planning') => void;
  onMove: (to: CustomizationStatus, note: string) => Promise<boolean>;
}) {
  const [picked, setPicked] = useState<PlatformMove | null>(null);
  const [note, setNote] = useState('');
  const guide = PLATFORM_GUIDE[r.status];
  const moves = canManage ? platformMoves(r.status) : [];
  const problem = unsaved ? `You have unsaved changes under ${unsaved === 'pricing' ? 'Pricing' : 'Planning'}. Save them first, or the client gets the old values.` : proposalProblem(r.pricing, milestones);
  const held = (m: PlatformMove) => m.to === 'PROPOSAL_SENT' && !!problem;
  const needsNote = picked ? platformMoveNeedsNote(r.status, picked.to) : false;
  const close = () => { setPicked(null); setNote(''); };
  const totals = oneTimeTotals(r.pricing);
  const monthly = r.pricing.recurringFee + r.pricing.maintenanceFee;

  return (
    <NextCard tone={guide.tone} title={guide.title} text={reason ? <>Reason given: {reason}<br />{guide.text}</> : guide.text}>
      {!picked && moves.length > 0 && (
        <>
          <div className={c.nextActions}>
            {moves.map((m) => (
              <CommonButton key={m.to} variant={MOVE_VARIANT[m.kind]} disabled={busy || held(m)} onClick={() => setPicked(m)}>{m.label}</CommonButton>
            ))}
          </div>
          {moves.some(held) && (
            <p className={c.muted}>
              {problem} <CommonButton variant="link" size="sm" onClick={() => onOpen(unsaved ?? 'pricing')}>Open {unsaved === 'planning' ? 'Planning' : 'Pricing'}</CommonButton>
            </p>
          )}
        </>
      )}
      {picked && (
        <div className={c.nextForm}>
          <p className={c.nextText}><strong>{picked.label}.</strong> {picked.hint}</p>
          {picked.to === 'PROPOSAL_SENT' && (
            <Facts
              items={[
                ['Pay once', `${formatInr(totals.total)} incl. GST`],
                ['Every month', monthly > 0 ? `${formatInr(monthly)} + GST` : 'Nothing extra'],
                ['Payment steps', milestones.length ? String(milestones.length) : 'One payment'],
                ['Delivery date', formatDay(r.eta) || 'Not set. The client will see “Not set yet”.']
              ]}
            />
          )}
          <label className={c.label} htmlFor="move-note">{needsNote ? 'Note (required)' : 'Note (optional)'}</label>
          <textarea id="move-note" className={c.input} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="The client can read this" />
          <div className={c.row}>
            <CommonButton variant={picked.kind === 'stop' ? 'destructiveSolid' : 'primary'} loading={busy} disabled={needsNote && !note.trim()} onClick={async () => { if (await onMove(picked.to, note)) close(); }}>{picked.label}</CommonButton>
            <CommonButton variant="ghost" disabled={busy} onClick={close}>Go back</CommonButton>
          </div>
        </div>
      )}
    </NextCard>
  );
}

/* ---------------------------------- requirements ---------------------------------- */

export function RequirementsPanel({ r, canManage, busy, editing, onEditing, onSave }: { r: CustomizationRecord; canManage: boolean; busy: boolean; editing: boolean; onEditing: (on: boolean) => void; onSave: Save }) {
  const editable = canManage && detailsEditable(r.status);
  if (editing && editable) return <RequirementsForm r={r} busy={busy} onClose={() => onEditing(false)} onSave={onSave} />;
  return (
    <>
      <Card title="What the client asked for" icon={ClipboardList} hint={r.requestedVia === 'organization' ? `Written by ${r.requestedBy} on ${formatDay(r.createdAt)}.` : `Recorded by NANTA on ${formatDay(r.createdAt)}${r.requestedBy ? `, for ${r.requestedBy}` : ''}.`} actions={editable && <CommonButton variant="outlined" size="sm" onClick={() => onEditing(true)}>Edit</CommonButton>}>
        <LongText text={r.scope} empty="No description was given. Ask the client under Messages." />
      </Card>
      <Card title="Specification" icon={ClipboardList} hint="What will be built, in your words. The client can read it.">
        <LongText text={r.spec} empty="Not written yet. Write it before you send the proposal, so both sides agree on the work." />
      </Card>
    </>
  );
}

function RequirementsForm({ r, busy, onClose, onSave }: { r: CustomizationRecord; busy: boolean; onClose: () => void; onSave: Save }) {
  const [form, setForm] = useState({ title: r.title, category: r.category, priority: r.priority as string, scope: r.scope, spec: r.spec });
  const set = (k: keyof typeof form) => (e: TextEvent) => setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <Card title="Edit the request" icon={ClipboardList} hint="The client can read all of this.">
      <form className={styles.form} onSubmit={async (e: FormEvent) => { e.preventDefault(); if (await onSave({ section: 'details', ...form }, 'Request saved.')) onClose(); }}>
        <div className={`${styles.field} ${styles.fieldWide}`}><label htmlFor="d-title">Title</label><input id="d-title" value={form.title} onChange={set('title')} maxLength={160} /></div>
        <div className={styles.field}>
          <label htmlFor="d-cat">Type</label>
          <Select id="d-cat" value={form.category} onChange={set('category')}>
            {[...new Set([...CUSTOMIZATION_CATEGORIES, form.category].filter(Boolean))].map((x) => <option key={x} value={x}>{x}</option>)}
          </Select>
        </div>
        <div className={styles.field}>
          <label htmlFor="d-pri">Priority</label>
          <Select id="d-pri" value={form.priority} onChange={set('priority')}>{CUSTOMIZATION_PRIORITIES.map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}</Select>
        </div>
        <div className={`${styles.field} ${styles.fieldWide}`}><label htmlFor="d-scope">What the client asked for</label><textarea id="d-scope" rows={5} value={form.scope} onChange={set('scope')} /></div>
        <div className={`${styles.field} ${styles.fieldWide}`}><label htmlFor="d-spec">Specification</label><textarea id="d-spec" rows={10} value={form.spec} onChange={set('spec')} placeholder="Screens, fields, who can do what, approvals, reports…" /></div>
        <div className={styles.actions}>
          <CommonButton variant="ghost" onClick={onClose} disabled={busy}>Cancel</CommonButton>
          <CommonButton type="submit" variant="primary" loading={busy}>Save</CommonButton>
        </div>
      </form>
    </Card>
  );
}

/* ------------------------------------- pricing ------------------------------------- */

interface PaymentRow { title: string; amount: string; dueDate: string }

export function usePricingForm(r: CustomizationRecord, milestones: CustomizationMilestone[]) {
  const p = r.pricing;
  const [form, setForm] = useState({
    oneTimeFee: p.oneTimeFee === null ? '' : String(p.oneTimeFee),
    discount: String(p.discount),
    gstRate: String(p.gstRate),
    recurringFee: String(p.recurringFee),
    maintenanceFee: String(p.maintenanceFee)
  });
  const [rows, setRows] = useState<PaymentRow[]>(milestones.map((m) => ({ title: m.title, amount: String(m.amount), dueDate: m.dueDate ?? '' })));
  const typed = asSaved(() => [parsePricingInput(form), parseMilestones(rows)]);
  const saved = JSON.stringify([parsePricingInput({ ...p }), milestones.map(({ title, amount, dueDate }) => ({ title, amount, dueDate }))]);
  return { form, setForm, rows, setRows, dirty: pricingEditable(r.status) && typed !== saved };
}

export function PricingPanel({ r, milestones, canManage, busy, state, onSave }: { r: CustomizationRecord; milestones: CustomizationMilestone[]; canManage: boolean; busy: boolean; state: ReturnType<typeof usePricingForm>; onSave: Save }) {
  const { form, setForm, rows, setRows, dirty } = state;
  const editable = canManage && pricingEditable(r.status);
  if (!editable) {
    return (
      <div className={c.columns}>
        <CostCard title="Agreed price" pricing={r.pricing} hint={pricingEditable(r.status) ? 'Your role can’t change pricing.' : r.status === 'PROPOSAL_SENT' ? 'Fixed, because the proposal has been sent. Choose “Revise the proposal” above to change it.' : 'Fixed since the proposal was sent.'} />
        <Card title="Payment steps" icon={ReceiptText}>
          {milestones.length ? (
            <ol className={c.payments}>
              {milestones.map((m) => <li key={m.id}><div className={c.paymentsMain}><strong>{m.title}</strong>{m.dueDate && <span className={c.muted}>Due {formatDay(m.dueDate)}</span>}</div><span className={c.paymentsAmount}>{formatInr(m.amount)}</span></li>)}
            </ol>
          ) : (
            <p className={c.muted}>One payment for the whole fee.</p>
          )}
        </Card>
      </div>
    );
  }

  const set = (k: keyof typeof form) => (e: TextEvent) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setRow = (i: number, patch: Partial<PaymentRow>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const n = (v: string) => Number(v) || 0;
  const preview: CustomizationPricing = { oneTimeFee: form.oneTimeFee === '' ? null : n(form.oneTimeFee), discount: n(form.discount), gstRate: n(form.gstRate), recurringFee: n(form.recurringFee), maintenanceFee: n(form.maintenanceFee) };
  const net = netOneTimeFee(preview);
  const left = Math.round((net - rows.reduce((sum, m) => sum + n(m.amount), 0)) * 100) / 100;
  return (
    <div className={c.columns}>
      <Card title="Set the price" icon={IndianRupee} hint="The client sees this only when you send the proposal.">
        <form className={styles.form} onSubmit={(e: FormEvent) => { e.preventDefault(); void onSave({ section: 'pricing', ...form, milestones: rows }, 'Pricing saved.'); }}>
          <h4 className={styles.section}>Paid once</h4>
          <div className={styles.field}>
            <label htmlFor="f-fee">Development fee (₹)</label>
            <input id="f-fee" inputMode="decimal" value={form.oneTimeFee} onChange={set('oneTimeFee')} placeholder="0 if it is free" />
          </div>
          <div className={styles.field}><label htmlFor="f-disc">Discount (₹)</label><input id="f-disc" inputMode="decimal" value={form.discount} onChange={set('discount')} /></div>
          <div className={styles.field}><label htmlFor="f-gst">GST %</label><input id="f-gst" inputMode="decimal" value={form.gstRate} onChange={set('gstRate')} /></div>

          <div className={`${styles.field} ${styles.fieldWide}`}>
            <label>Payment steps (optional)</label>
            <span className={styles.hint}>Split the fee into parts, for example 50% at the start and 50% on delivery. Leave empty for one payment.</span>
            {rows.length > 0 && (
              <div className={styles.tableWrap}>
                <table className={`${styles.table} ${styles.lineTable}`}>
                  <thead><tr><th>Step</th><th>Amount (₹)</th><th>Due date</th><th><span className="mx-sr-only">Remove</span></th></tr></thead>
                  <tbody>
                    {rows.map((m, i) => (
                      <tr key={i}>
                        <td><input aria-label={`Step ${i + 1} name`} value={m.title} onChange={(e) => setRow(i, { title: e.target.value })} placeholder="On approval" /></td>
                        <td><input aria-label={`Step ${i + 1} amount`} inputMode="decimal" value={m.amount} onChange={(e) => setRow(i, { amount: e.target.value })} /></td>
                        <td><Input aria-label={`Step ${i + 1} due date`} type="date" value={m.dueDate} onChange={(e) => setRow(i, { dueDate: e.target.value })} /></td>
                        <td><CommonButton variant="ghost" size="sm" iconOnly leadingIcon={<Trash2 />} aria-label={`Remove step ${i + 1}`} onClick={() => setRows(rows.filter((_, j) => j !== i))} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {rows.length > 0 && Math.abs(left) > 0.005 && <span className={c.error}>{left > 0 ? `${formatInr(left)} is still not covered by a step.` : `The steps are ${formatInr(-left)} more than the fee.`} They must add up to {formatInr(net)} before GST.</span>}
            <div><CommonButton variant="outlined" size="sm" leadingIcon={<Plus />} onClick={() => setRows([...rows, { title: '', amount: left > 0 ? String(left) : '', dueDate: '' }])}>Add a step</CommonButton></div>
          </div>

          <h4 className={styles.section}>Paid every month</h4>
          <div className={styles.field}>
            <label htmlFor="f-rec">Module fee (₹ / month)</label>
            <input id="f-rec" inputMode="decimal" value={form.recurringFee} onChange={set('recurringFee')} />
          </div>
          <div className={styles.field}>
            <label htmlFor="f-mnt">Maintenance (₹ / month)</label>
            <input id="f-mnt" inputMode="decimal" value={form.maintenanceFee} onChange={set('maintenanceFee')} />
          </div>
          <span className={`${styles.hint} ${styles.fieldWide}`}>Keep both at 0 unless the client agreed to them. They are added to the monthly subscription invoice from delivery onwards.</span>
          <SaveRow busy={busy} dirty={dirty} label="Save pricing" />
        </form>
      </Card>
      <CostCard title="What the client will see" pricing={preview} />
    </div>
  );
}

function SaveRow({ busy, dirty, label }: { busy: boolean; dirty: boolean; label: string }) {
  return (
    <div className={styles.actions} style={{ alignItems: 'center' }}>
      <span className={c.muted} role="status">{dirty ? 'You have unsaved changes.' : 'Everything is saved.'}</span>
      <CommonButton type="submit" variant="primary" loading={busy} disabled={!dirty}>{label}</CommonButton>
    </div>
  );
}

function CostCard({ title, pricing: p, hint }: { title: string; pricing: CustomizationPricing; hint?: string }) {
  const totals = oneTimeTotals(p);
  return (
    <Card title={title} icon={Eye} hint={hint}>
      <dl className={c.money}>
        <dt>Development fee</dt><dd>{p.oneTimeFee === null ? 'Not set' : formatInr(p.oneTimeFee)}</dd>
        {p.discount > 0 && <><dt>Discount</dt><dd>− {formatInr(p.discount)}</dd></>}
        <dt>GST ({p.gstRate}%)</dt><dd>{formatInr(totals.gst)}</dd>
        <dt className={c.total}>Pay once</dt><dd className={c.total}>{formatInr(totals.total)}</dd>
      </dl>
      <dl className={c.money}>
        <dt>Module fee, monthly</dt><dd>{p.recurringFee > 0 ? `${formatInr(p.recurringFee)} + GST` : 'None'}</dd>
        {p.maintenanceFee > 0 && <><dt>Maintenance, monthly</dt><dd>{formatInr(p.maintenanceFee)} + GST</dd></>}
      </dl>
    </Card>
  );
}

/* ------------------------------------ planning ------------------------------------ */

export function usePlanningForm(r: CustomizationRecord) {
  const [form, setForm] = useState({ eta: r.eta ?? '', estimateHours: r.estimateHours === null ? '' : String(r.estimateHours), estimatedCost: r.estimatedCost === null ? '' : String(r.estimatedCost), assignees: r.assignees.join('\n') });
  const saved = JSON.stringify({ eta: r.eta, estimateHours: r.estimateHours, estimatedCost: r.estimatedCost, assignees: r.assignees });
  return { form, setForm, dirty: detailsEditable(r.status) && asSaved(() => parsePlanning(form)) !== saved };
}

export function PlanningPanel({ r, canManage, busy, state, onSave }: { r: CustomizationRecord; canManage: boolean; busy: boolean; state: ReturnType<typeof usePlanningForm>; onSave: Save }) {
  const { form, setForm, dirty } = state;
  const editable = canManage && detailsEditable(r.status);
  const set = (k: keyof typeof form) => (e: TextEvent) => setForm((f) => ({ ...f, [k]: e.target.value }));
  if (!editable) {
    return (
      <Card title="Planning" icon={CalendarClock} hint="Only NANTA sees this, except the delivery date.">
        <Facts items={[['Delivery date', formatDay(r.eta) || 'Not set'], ['Estimated hours', r.estimateHours ?? 'Not set'], ['Our cost', r.estimatedCost === null ? 'Not set' : formatInr(r.estimatedCost)], ['Team', r.assignees.join(', ') || 'Nobody yet']]} />
      </Card>
    );
  }
  return (
    <Card title="Planning" icon={CalendarClock} hint="Only NANTA sees this, except the delivery date.">
      <form className={styles.form} onSubmit={(e: FormEvent) => { e.preventDefault(); void onSave({ section: 'planning', ...form }, 'Planning saved.'); }}>
        <div className={styles.field}>
          <label htmlFor="p-eta">Delivery date</label>
          <Input id="p-eta" type="date" value={form.eta} onChange={set('eta')} />
          <span className={styles.hint}>The client sees it once the proposal is sent.</span>
        </div>
        <div className={styles.field}><label htmlFor="p-hours">Estimated hours</label><input id="p-hours" inputMode="decimal" value={form.estimateHours} onChange={set('estimateHours')} /></div>
        <div className={styles.field}>
          <label htmlFor="p-cost">Our cost (₹)</label>
          <input id="p-cost" inputMode="decimal" value={form.estimatedCost} onChange={set('estimatedCost')} />
          <span className={styles.hint}>Never shown to the client.</span>
        </div>
        <div className={styles.field}>
          <label htmlFor="p-team">Team (one name per line)</label>
          <textarea id="p-team" rows={3} value={form.assignees} onChange={set('assignees')} />
        </div>
        <SaveRow busy={busy} dirty={dirty} label="Save planning" />
      </form>
    </Card>
  );
}

/* ------------------------------------ invoices ------------------------------------ */

export function InvoicesPanel({ r, milestones, invoices, canBill, busy, onInvoice }: { r: CustomizationRecord; milestones: CustomizationMilestone[]; invoices: CustomizationInvoice[]; canBill: boolean; busy: boolean; onInvoice: (milestoneId: string | null) => void }) {
  const allowed = invoicingAllowed(r.status);
  const live = invoices.filter((i) => i.status !== 'void');
  const liveFull = live.some((i) => !milestones.some((m) => m.invoiceId === i.id));
  const net = netOneTimeFee(r.pricing);
  const canInvoiceAll = allowed && !milestones.length && !liveFull && net > 0;
  return (
    <>
      {allowed && (milestones.length > 0 || canInvoiceAll) && (
        <Card title="To invoice" icon={IndianRupee} hint="Creates a draft. You check it and send it under Billing & invoices.">
          <ol className={c.payments}>
            {canInvoiceAll && (
              <li>
                <div className={c.paymentsMain}><strong>Development fee</strong><span className={c.muted}>One payment</span></div>
                <span className={c.paymentsAmount}>{formatInr(net)} + GST</span>
                {canBill && <CommonButton variant="primary" size="sm" disabled={busy} onClick={() => onInvoice(null)}>Create draft</CommonButton>}
              </li>
            )}
            {milestones.map((m) => {
              const invoiced = !!m.invoiceId && m.invoiceStatus !== 'void';
              return (
                <li key={m.id}>
                  <div className={c.paymentsMain}><strong>{m.title}</strong><span className={c.muted}>{m.dueDate ? `Due ${formatDay(m.dueDate)}` : 'No due date'}</span></div>
                  <span className={c.paymentsAmount}>{formatInr(m.amount)} + GST</span>
                  {invoiced ? <span className={c.muted}>Invoiced: {m.invoiceNumber}</span> : canBill && <CommonButton variant="outlined" size="sm" disabled={busy} onClick={() => onInvoice(m.id)}>Create draft</CommonButton>}
                </li>
              );
            })}
          </ol>
        </Card>
      )}
      <Card title="Invoices" icon={ReceiptText}>
        {invoices.length ? (
          <ol className={c.payments}>
            {invoices.map((i) => (
              <li key={i.id}>
                <div className={c.paymentsMain}><strong>{i.number}</strong><span className={c.muted}>{INVOICE_STATUS_LABEL[i.status]} · {formatDay(i.createdAt)} · {formatInr(i.amountPaid)} paid</span></div>
                <span className={c.paymentsAmount}>{formatInr(i.total)}</span>
                <CommonButton href={`/platform/billing/${i.id}`} variant="outlined" size="sm" aria-label={`Open invoice ${i.number}`}>Open</CommonButton>
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState icon={ReceiptText} title="No invoices yet" message={allowed ? (net > 0 ? 'Create the first draft above.' : 'This request has no one-time fee, so there is nothing to invoice.') : 'You can invoice the client once they approve the proposal.'} />
        )}
      </Card>
    </>
  );
}

/* ------------------------------------- module ------------------------------------- */

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children?: ReactNode }) {
  return (
    <li className={`${c.step} ${done ? c.stepDone : ''}`}>
      <span className={c.stepNo} aria-hidden="true">{done ? '✓' : n}</span>
      <div className={c.stepBody}><strong>{title}{done && <span className="mx-sr-only"> (done)</span>}</strong>{children}</div>
    </li>
  );
}

export function ModulePanel({ r, linkedModule: mod, releases, linkableModules, given, canManage, busy, onAction }: {
  r: CustomizationRecord;
  linkedModule: LinkedModule | null;
  releases: { version: string; notes: string; releasedAt: string; releasedBy: string }[];
  linkableModules: { key: string; name: string; tier: ModuleTier; status: ModuleStatus }[];
  /** The module has been handed to the client from this request. */
  given: boolean;
  canManage: boolean;
  busy: boolean;
  onAction: (body: Record<string, unknown>, done: string) => Promise<boolean>;
}) {
  const [key, setKey] = useState('');
  const [linkKey, setLinkKey] = useState('');
  const [version, setVersion] = useState('');
  const [notes, setNotes] = useState('');
  const suggestion = useMemo(() => r.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[^a-z]+/, '').slice(0, 40), [r.title]);
  const active = mod?.status === 'active';
  const mayPublish = publishingAllowed(r.status);
  return (
    <>
      <Card title="Deliver the module" icon={Blocks} hint={`Three steps to put this in ${r.organizationName}’s workspace.`}>
        <ol className={c.steps}>
          <Step n={1} done={!!mod} title="Register the module">
            {mod ? (
              <p className={c.muted}><Link href={`/platform/modules/${encodeURIComponent(mod.key)}`}><strong>{mod.name}</strong></Link> <span className={styles.code}>{mod.key}</span> · version {mod.version} · {MODULE_STATUS_LABEL[mod.status]}</p>
            ) : canManage ? (
              <>
                <p className={c.muted}>Create a new module for {r.organizationName} only, or link one that already exists.</p>
                <div className={styles.inlineRow}>
                  <input aria-label="New module key" value={key} onChange={(e) => setKey(e.target.value)} placeholder={suggestion || 'module-key'} />
                  <CommonButton variant="primary" size="sm" disabled={busy} onClick={async () => { if (await onAction({ action: 'register', key: key || suggestion }, 'Module registered.')) setKey(''); }}>Create new</CommonButton>
                </div>
                <div className={styles.inlineRow}>
                  <Select searchable aria-label="Existing module" value={linkKey} onChange={(e: TextEvent) => setLinkKey(e.target.value)}>
                    <option value="">Choose an existing module…</option>
                    {linkableModules.map((m) => <option key={m.key} value={m.key}>{m.name} ({m.key}{m.tier === 'custom' ? ', custom' : ''})</option>)}
                  </Select>
                  <CommonButton variant="outlined" size="sm" disabled={busy || !linkKey} onClick={async () => { if (await onAction({ action: 'link', key: linkKey }, 'Module linked.')) setLinkKey(''); }}>Link</CommonButton>
                </div>
              </>
            ) : (
              <p className={c.muted}>No module is linked yet.</p>
            )}
          </Step>
          <Step n={2} done={!!active && mod!.routes > 0} title="Activate it in Module Master">
            {mod && !active && <p className={c.muted}>Once the reviewed code is deployed, add its routes and navigation keys there and set it Active. Until then nobody can be given it.</p>}
            {mod && active && mod.routes === 0 && <p className={c.muted}>It is active but has no routes yet, so having it unlocks nothing.</p>}
            {mod && canManage && !(active && mod.routes > 0) && <div><CommonButton href={`/platform/modules/${encodeURIComponent(mod.key)}`} variant="outlined" size="sm">Open in Module Master</CommonButton></div>}
          </Step>
          <Step n={3} done={given} title={`Give it to ${r.organizationName}`}>
            {!mayPublish && <p className={c.muted}>Possible from Testing onwards.</p>}
            {mod && canManage && mayPublish && (
              <div className={styles.form}>
                <div className={styles.field}><label htmlFor="m-ver">Version (optional)</label><input id="m-ver" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="1.0.0" /></div>
                <div className={`${styles.field} ${styles.fieldWide}`}><label htmlFor="m-notes">What is in this version (optional)</label><textarea id="m-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
                <span className={`${styles.hint} ${styles.fieldWide}`}>Only this organization gets it. An agreed monthly fee is billed from this request, not from the module.</span>
                <div className={styles.fieldWide}>
                  <CommonButton variant="primary" disabled={busy || !active} onClick={async () => { if (await onAction({ action: 'publish', version, notes }, given ? 'Module updated for the client.' : 'The client now has the module.')) { setVersion(''); setNotes(''); } }}>{given ? 'Give the new version' : 'Give the module'}</CommonButton>
                </div>
              </div>
            )}
          </Step>
        </ol>
      </Card>
      {releases.length > 0 && (
        <Card title="Versions" icon={Blocks}>
          <ol className={c.payments}>
            {releases.map((x) => <li key={x.version}><div className={c.paymentsMain}><strong>Version {x.version}</strong><span className={c.muted}>{formatDay(x.releasedAt)} · {x.releasedBy}</span>{x.notes && <span>{x.notes}</span>}</div></li>)}
          </ol>
        </Card>
      )}
    </>
  );
}
