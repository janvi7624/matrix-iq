'use client';

import { FormEvent, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/ui/AppLink';
import Select from '@/components/ui/Select';
import Input from '@/components/ui/Input';
import {
  CUSTOMIZATION_CATEGORIES,
  CUSTOMIZATION_FLOW,
  CUSTOMIZATION_PRIORITIES,
  CUSTOMIZATION_STATUS_LABEL,
  detailsEditable,
  invoicingAllowed,
  netOneTimeFee,
  platformMoveNeedsNote,
  platformNextStatuses,
  pricingEditable,
  publishingAllowed,
  type CustomizationEvent,
  type CustomizationMilestone,
  type CustomizationRecord,
  type CustomizationStatus
} from '@/lib/platform/customizationRules';
import { INVOICE_STATUS_LABEL, type InvoiceStatus } from '@/lib/platform/invoiceRules';
import { MODULE_STATUS_LABEL, type ModuleAvailability, type ModuleStatus, type ModuleTier } from '@/lib/moduleCatalog';
import styles from './platform.module.css';

// One customization request (docs/enterprise-saas-audit.md §5.2): status,
// details, internal planning, pricing and milestones, invoices, the module
// it delivers, and one timeline of comments, files and decisions.

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface Props {
  request: CustomizationRecord;
  milestones: CustomizationMilestone[];
  events: CustomizationEvent[];
  invoices: { id: string; number: string; status: InvoiceStatus; total: number; amountPaid: number; createdAt: string }[];
  linkedModule: { key: string; name: string; status: ModuleStatus; version: string; routes: number; availability: ModuleAvailability } | null;
  releases: { version: string; notes: string; releasedAt: string; releasedBy: string }[];
  linkableModules: { key: string; name: string; tier: ModuleTier; status: ModuleStatus }[];
  can: { manage: boolean; bill: boolean; modules: boolean };
}

async function send(url: string, method: string, body: unknown): Promise<string | null> {
  const isForm = body instanceof FormData;
  const response = await fetch(url, { method, headers: isForm ? undefined : { 'Content-Type': 'application/json' }, body: isForm ? body : JSON.stringify(body) });
  if (response.ok) return null;
  const data = await response.json().catch(() => ({}));
  return data?.error || 'Something went wrong.';
}

export default function CustomizationDetail(props: Props) {
  const { request: r, can } = props;
  const router = useRouter();
  const base = `/api/platform/customizations/${r.id}`;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(url: string, method: string, body: unknown, after?: () => void) {
    setBusy(true);
    setError('');
    const problem = await send(url, method, body);
    setBusy(false);
    if (problem) return setError(problem);
    after?.();
    router.refresh();
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {error && <div className={styles.error} role="alert">{error}</div>}
      <Progress status={r.status} />
      {can.manage && <StatusActions status={r.status} busy={busy} onMove={(to, note, done) => run(`${base}/status`, 'POST', { to, note }, done)} />}
      <div className={styles.twoCol}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <DetailsCard r={r} editable={can.manage && detailsEditable(r.status)} busy={busy} onSave={(body) => run(base, 'PATCH', { section: 'details', ...body })} />
          <PricingCard r={r} milestones={props.milestones} editable={can.manage && pricingEditable(r.status)} busy={busy} onSave={(body) => run(base, 'PATCH', { section: 'pricing', ...body })} />
          <Timeline events={props.events} requestId={r.id} canComment={can.manage} busy={busy} onComment={(form, done) => run(`${base}/comments`, 'POST', form, done)} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <PlanningCard r={r} editable={can.manage && detailsEditable(r.status)} busy={busy} onSave={(body) => run(base, 'PATCH', { section: 'planning', ...body })} />
          <InvoicesCard r={r} milestones={props.milestones} invoices={props.invoices} canBill={can.bill} busy={busy} onInvoice={(milestoneId) => run(`${base}/invoice`, 'POST', { milestoneId })} />
          <ModuleCard {...props} busy={busy} onAction={(body, done) => run(`${base}/module`, 'POST', body, done)} />
        </div>
      </div>
    </div>
  );
}

function Progress({ status }: { status: CustomizationStatus }) {
  const at = CUSTOMIZATION_FLOW.indexOf(status);
  return (
    <section className={styles.card} style={{ padding: 16 }}>
      <div className={styles.steps}>
        {CUSTOMIZATION_FLOW.map((s, i) => (
          <span key={s} className={`${styles.step} ${at >= 0 && i < at ? styles.stepDone : ''} ${s === status ? styles.stepNow : ''}`}>{CUSTOMIZATION_STATUS_LABEL[s]}</span>
        ))}
        {(status === 'REJECTED' || status === 'CANCELLED') && <span className={`${styles.step} ${styles.stepNow}`}>{CUSTOMIZATION_STATUS_LABEL[status]}</span>}
      </div>
    </section>
  );
}

const MOVE_HINT: Partial<Record<CustomizationStatus, string>> = {
  PROPOSAL_SENT: 'Sends the fee, milestones and delivery date to the client, who approves or declines it under Administration → Customization Requests. Pricing is then fixed.',
  APPROVED: 'Only when the client approved outside the app — note how and when.',
  CLIENT_APPROVAL: 'Asks the client to accept the delivery.',
  DEPLOYED: 'Only when the client accepted outside the app — note how and when.',
  REJECTED: 'Give the reason; it is shown to the client.',
  CANCELLED: 'Give the reason; it is shown to the client.'
};

function StatusActions({ status, busy, onMove }: { status: CustomizationStatus; busy: boolean; onMove: (to: CustomizationStatus, note: string, done: () => void) => void }) {
  const next = platformNextStatuses(status);
  const [to, setTo] = useState<CustomizationStatus | ''>('');
  const [note, setNote] = useState('');
  if (!next.length) return null;
  const needsNote = to ? platformMoveNeedsNote(status, to) : false;
  return (
    <section className={styles.card} style={{ padding: 16 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <strong style={{ marginRight: 4 }}>Move to</strong>
        {next.map((s) => (
          <button key={s} type="button" className={to === s ? styles.primary : styles.secondary} onClick={() => setTo(to === s ? '' : s)} disabled={busy}>
            {CUSTOMIZATION_STATUS_LABEL[s]}
          </button>
        ))}
      </div>
      {to && (
        <div className={styles.form} style={{ marginTop: 12 }}>
          {MOVE_HINT[to] && <div className={`${styles.notice} ${styles.fieldWide}`}>{MOVE_HINT[to]}</div>}
          <div className={`${styles.field} ${styles.fieldWide}`}>
            <label htmlFor="move-note">{needsNote ? 'Note (required — shown to the client)' : 'Note (optional — shown to the client)'}</label>
            <textarea id="move-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className={styles.actions}>
            <button type="button" className={styles.primary} disabled={busy || (needsNote && !note.trim())} onClick={() => onMove(to, note, () => { setTo(''); setNote(''); })}>
              Move to {CUSTOMIZATION_STATUS_LABEL[to]}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function DetailsCard({ r, editable, busy, onSave }: { r: CustomizationRecord; editable: boolean; busy: boolean; onSave: (body: Record<string, string>) => void }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ title: r.title, category: r.category, priority: r.priority as string, scope: r.scope, spec: r.spec });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <section className={styles.card}>
      <div className={styles.sectionHead} style={{ padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong>Request</strong>
        {editable && !editing && <button type="button" className={styles.secondary} onClick={() => setEditing(true)}>Edit</button>}
      </div>
      {!editing ? (
        <dl className={styles.dl} style={{ padding: '0 20px' }}>
          <dt>Category</dt><dd>{r.category || '—'}</dd>
          <dt>Priority</dt><dd>{r.priority}</dd>
          <dt>Requested</dt><dd>{r.requestedVia === 'organization' ? `By the client — ${r.requestedBy}` : `By NANTA${r.requestedBy ? ` for ${r.requestedBy}` : ''}`} · {r.createdAt.slice(0, 10)}</dd>
          <dt>Scope</dt><dd className={styles.preWrap}>{r.scope || '—'}</dd>
          <dt>Specification</dt><dd className={styles.preWrap}>{r.spec || '—'}</dd>
        </dl>
      ) : (
        <form className={styles.form} style={{ padding: 20 }} onSubmit={(e: FormEvent) => { e.preventDefault(); onSave(form); setEditing(false); }}>
          <div className={`${styles.field} ${styles.fieldWide}`}><label htmlFor="d-title">Title</label><input id="d-title" value={form.title} onChange={set('title')} maxLength={160} /></div>
          <div className={styles.field}>
            <label htmlFor="d-cat">Category</label>
            <Select id="d-cat" value={form.category} onChange={set('category')}>
              {[...new Set([...CUSTOMIZATION_CATEGORIES, form.category].filter(Boolean))].map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </div>
          <div className={styles.field}>
            <label htmlFor="d-pri">Priority</label>
            <Select id="d-pri" value={form.priority} onChange={set('priority')}>{CUSTOMIZATION_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}</Select>
          </div>
          <div className={`${styles.field} ${styles.fieldWide}`}><label htmlFor="d-scope">Scope</label><textarea id="d-scope" rows={5} value={form.scope} onChange={set('scope')} /></div>
          <div className={`${styles.field} ${styles.fieldWide}`}><label htmlFor="d-spec">Specification</label><textarea id="d-spec" rows={10} value={form.spec} onChange={set('spec')} /></div>
          <div className={styles.actions}>
            <button type="submit" className={styles.primary} disabled={busy}>Save</button>
            <button type="button" className={styles.secondary} onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      )}
    </section>
  );
}

function PlanningCard({ r, editable, busy, onSave }: { r: CustomizationRecord; editable: boolean; busy: boolean; onSave: (body: Record<string, unknown>) => void }) {
  const [form, setForm] = useState({ eta: r.eta ?? '', estimateHours: r.estimateHours === null ? '' : String(r.estimateHours), estimatedCost: r.estimatedCost === null ? '' : String(r.estimatedCost), assignees: r.assignees.join('\n') });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <section className={styles.card}>
      <div style={{ padding: '14px 20px', display: 'flex', gap: 8, alignItems: 'center' }}><strong>Planning</strong><span className={styles.internalTag}>Internal</span></div>
      <form className={styles.form} style={{ padding: '0 20px 20px' }} onSubmit={(e: FormEvent) => { e.preventDefault(); onSave(form); }}>
        <div className={styles.field}><label htmlFor="p-eta">Estimated delivery</label><Input id="p-eta" type="date" value={form.eta} onChange={set('eta')} disabled={!editable} /></div>
        <div className={styles.field}><label htmlFor="p-hours">Estimated hours</label><input id="p-hours" inputMode="decimal" value={form.estimateHours} onChange={set('estimateHours')} disabled={!editable} /></div>
        <div className={`${styles.field} ${styles.fieldWide}`}>
          <label htmlFor="p-cost">Estimated cost to us (₹)</label>
          <input id="p-cost" inputMode="decimal" value={form.estimatedCost} onChange={set('estimatedCost')} disabled={!editable} />
          <span className={styles.hint}>Never shown to the client. The delivery date is shown once the proposal goes out.</span>
        </div>
        <div className={`${styles.field} ${styles.fieldWide}`}>
          <label htmlFor="p-team">Developers / team (one per line)</label>
          <textarea id="p-team" rows={3} value={form.assignees} onChange={set('assignees')} disabled={!editable} />
        </div>
        {editable && <div className={styles.actions}><button type="submit" className={styles.secondary} disabled={busy}>Save planning</button></div>}
      </form>
    </section>
  );
}

interface MilestoneRow { title: string; amount: string; dueDate: string }

function PricingCard({ r, milestones, editable, busy, onSave }: { r: CustomizationRecord; milestones: CustomizationMilestone[]; editable: boolean; busy: boolean; onSave: (body: Record<string, unknown>) => void }) {
  const p = r.pricing;
  const [form, setForm] = useState({
    oneTimeFee: p.oneTimeFee === null ? '' : String(p.oneTimeFee),
    discount: String(p.discount),
    gstRate: String(p.gstRate),
    recurringFee: String(p.recurringFee),
    maintenanceFee: String(p.maintenanceFee)
  });
  const [rows, setRows] = useState<MilestoneRow[]>(milestones.map((m) => ({ title: m.title, amount: String(m.amount), dueDate: m.dueDate ?? '' })));
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const net = netOneTimeFee({ oneTimeFee: form.oneTimeFee === '' ? null : Number(form.oneTimeFee) || 0, discount: Number(form.discount) || 0 });
  const milestoneSum = rows.reduce((n, m) => n + (Number(m.amount) || 0), 0);
  const gst = Math.round(net * (Number(form.gstRate) || 0)) / 100;
  return (
    <section className={styles.card}>
      <div style={{ padding: '14px 20px', display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
        <strong>Pricing</strong>
        {!editable && <span className={styles.muted} style={{ fontSize: 12.5 }}>{pricingEditable(r.status) ? 'Read-only' : 'Fixed — the proposal has been sent'}</span>}
      </div>
      <form className={styles.form} style={{ padding: '0 20px 20px' }} onSubmit={(e: FormEvent) => { e.preventDefault(); onSave({ ...form, milestones: rows }); }}>
        <div className={styles.field}>
          <label htmlFor="f-fee">One-time development fee (₹)</label>
          <input id="f-fee" inputMode="decimal" value={form.oneTimeFee} onChange={set('oneTimeFee')} disabled={!editable} placeholder="Not set" />
        </div>
        <div className={styles.field}><label htmlFor="f-disc">Discount (₹)</label><input id="f-disc" inputMode="decimal" value={form.discount} onChange={set('discount')} disabled={!editable} /></div>
        <div className={styles.field}><label htmlFor="f-gst">GST %</label><input id="f-gst" inputMode="decimal" value={form.gstRate} onChange={set('gstRate')} disabled={!editable} /></div>
        <div className={styles.field}><span className={styles.hint} style={{ marginTop: 26 }}>Net {inr(net)} + GST {inr(gst)} = <strong>{inr(net + gst)}</strong>, charged once.</span></div>
        <div className={styles.field}>
          <label htmlFor="f-rec">Recurring module fee (₹ / month)</label>
          <input id="f-rec" inputMode="decimal" value={form.recurringFee} onChange={set('recurringFee')} disabled={!editable} />
        </div>
        <div className={styles.field}>
          <label htmlFor="f-mnt">Maintenance fee (₹ / month)</label>
          <input id="f-mnt" inputMode="decimal" value={form.maintenanceFee} onChange={set('maintenanceFee')} disabled={!editable} />
        </div>
        <div className={`${styles.notice} ${styles.fieldWide}`}>
          Leave both monthly fees at 0 unless the client agreed to them: then they pay only their usual subscription. Agreed fees go on monthly subscription invoices from delivery (Deployed) onwards.
        </div>
        <div className={`${styles.field} ${styles.fieldWide}`}>
          <label>Milestones (optional staged payments of the one-time fee)</label>
          <table className={`${styles.table} ${styles.lineTable}`}>
            <thead><tr><th>Milestone</th><th>Amount (₹)</th><th>Due</th><th /></tr></thead>
            <tbody>
              {rows.map((m, i) => (
                <tr key={i}>
                  <td><input aria-label="Milestone" value={m.title} disabled={!editable} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} /></td>
                  <td><input aria-label="Amount" inputMode="decimal" value={m.amount} disabled={!editable} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} /></td>
                  <td><Input aria-label="Due date" type="date" value={m.dueDate} disabled={!editable} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, dueDate: e.target.value } : x)))} /></td>
                  <td>{editable && <button type="button" className={styles.linkBtn} onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={4} className={styles.muted}>None — the fee is invoiced in one go.</td></tr>}
            </tbody>
          </table>
          {rows.length > 0 && (
            <span className={styles.hint} style={Math.abs(milestoneSum - net) > 0.005 ? { color: 'var(--mx-danger)' } : undefined}>
              Milestones add up to {inr(milestoneSum)}; they must equal the fee after discount ({inr(net)}) before the proposal is sent.
            </span>
          )}
          {editable && <div><button type="button" className={styles.secondary} onClick={() => setRows([...rows, { title: '', amount: '', dueDate: '' }])}>+ Milestone</button></div>}
        </div>
        {editable && <div className={styles.actions}><button type="submit" className={styles.primary} disabled={busy}>Save pricing</button></div>}
      </form>
    </section>
  );
}

function InvoicesCard({ r, milestones, invoices, canBill, busy, onInvoice }: { r: CustomizationRecord; milestones: CustomizationMilestone[]; invoices: Props['invoices']; canBill: boolean; busy: boolean; onInvoice: (milestoneId: string | null) => void }) {
  const allowed = invoicingAllowed(r.status);
  const liveFull = invoices.some((i) => i.status !== 'void' && !milestones.some((m) => m.invoiceId === i.id));
  return (
    <section className={styles.card}>
      <div style={{ padding: '14px 20px' }}><strong>One-time invoices</strong></div>
      <div className={styles.list}>
        {invoices.map((i) => (
          <Link key={i.id} href={`/platform/billing/${i.id}`} className={styles.listRow}>
            <div className={styles.listMain}><strong>{i.number}</strong><span className={styles.muted}>{INVOICE_STATUS_LABEL[i.status]} · paid {inr(i.amountPaid)}</span></div>
            <span>{inr(i.total)}</span>
          </Link>
        ))}
        {invoices.length === 0 && <div className={styles.listRow}><span className={styles.muted}>No invoices yet.</span></div>}
      </div>
      {canBill && (
        <div style={{ padding: '12px 20px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {!allowed && <span className={styles.muted} style={{ fontSize: 13 }}>Invoices can be raised once the client has approved the proposal.</span>}
          {allowed && milestones.length === 0 && !liveFull && netOneTimeFee(r.pricing) > 0 && (
            <button type="button" className={styles.primary} disabled={busy} onClick={() => onInvoice(null)}>Draft invoice for {inr(netOneTimeFee(r.pricing))} + GST</button>
          )}
          {allowed && milestones.map((m) => {
            const invoiced = !!m.invoiceId && m.invoiceStatus !== 'void';
            return (
              <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <span>{m.title} · {inr(m.amount)}{m.dueDate ? ` · due ${m.dueDate}` : ''}</span>
                {invoiced ? <span className={styles.muted}>{m.invoiceNumber}</span> : <button type="button" className={styles.secondary} disabled={busy} onClick={() => onInvoice(m.id)}>Draft invoice</button>}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ModuleCard({ request: r, linkedModule, releases, linkableModules, can, busy, onAction }: Props & { busy: boolean; onAction: (body: Record<string, unknown>, done: () => void) => void }) {
  const [key, setKey] = useState('');
  const [linkKey, setLinkKey] = useState('');
  const [version, setVersion] = useState('');
  const [notes, setNotes] = useState('');
  const suggestion = useMemo(() => r.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[^a-z]+/, '').slice(0, 40), [r.title]);
  return (
    <section className={styles.card}>
      <div style={{ padding: '14px 20px' }}><strong>Module</strong></div>
      <div style={{ padding: '0 20px 16px', display: 'flex', flexDirection: 'column', gap: 10, fontSize: 14 }}>
        {linkedModule ? (
          <>
            <div>
              <Link href={`/platform/modules/${encodeURIComponent(linkedModule.key)}`}><strong>{linkedModule.name}</strong></Link>{' '}
              <span className={styles.code}>{linkedModule.key}</span> v{linkedModule.version} · {MODULE_STATUS_LABEL[linkedModule.status]}
            </div>
            {linkedModule.status !== 'active' && (
              <div className={styles.notice}>When the reviewed code is deployed, add the module’s routes and navigation keys in Module Master and set it Active. Until then nobody can be given it.</div>
            )}
            {linkedModule.status === 'active' && linkedModule.routes === 0 && <div className={styles.notice}>This module owns no routes yet, so having it unlocks nothing.</div>}
            {can.modules && publishingAllowed(r.status) && (
              <div className={styles.form}>
                <div className={styles.field}><label htmlFor="m-ver">Release version (optional)</label><input id="m-ver" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="1.0.0" /></div>
                <div className={`${styles.field} ${styles.fieldWide}`}><label htmlFor="m-notes">Release notes</label><textarea id="m-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
                <div className={styles.actions}>
                  <button type="button" className={styles.primary} disabled={busy || linkedModule.status !== 'active'} onClick={() => onAction({ action: 'publish', version, notes }, () => { setVersion(''); setNotes(''); })}>
                    Give to {r.organizationName}
                  </button>
                </div>
                <span className={`${styles.hint} ${styles.fieldWide}`}>Grants the module to this organization only. No monthly price on the grant: an agreed recurring fee is billed from this request.</span>
              </div>
            )}
            {releases.length > 0 && (
              <div>
                <strong style={{ fontSize: 13 }}>Releases</strong>
                {releases.map((x) => <div key={x.version} className={styles.muted} style={{ fontSize: 13 }}>v{x.version} · {x.releasedAt.slice(0, 10)} · {x.releasedBy}{x.notes ? ` — ${x.notes}` : ''}</div>)}
              </div>
            )}
          </>
        ) : can.modules ? (
          <>
            <span className={styles.muted}>Register the custom module this request delivers (a draft for {r.organizationName} only), or link an existing one.</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <input aria-label="New module key" value={key} onChange={(e) => setKey(e.target.value)} placeholder={suggestion || 'module-key'} style={{ flex: 1 }} />
              <button type="button" className={styles.secondary} disabled={busy} onClick={() => onAction({ action: 'register', key: key || suggestion }, () => setKey(''))}>Register</button>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Select aria-label="Existing module" value={linkKey} onChange={(e: { target: { value: string } }) => setLinkKey(e.target.value)}>
                <option value="">Link an existing module…</option>
                {linkableModules.map((m) => <option key={m.key} value={m.key}>{m.name} ({m.key}{m.tier === 'custom' ? ', custom' : ''})</option>)}
              </Select>
              <button type="button" className={styles.secondary} disabled={busy || !linkKey} onClick={() => onAction({ action: 'link', key: linkKey }, () => setLinkKey(''))}>Link</button>
            </div>
          </>
        ) : (
          <span className={styles.muted}>No module linked.</span>
        )}
      </div>
    </section>
  );
}

function Timeline({ events, requestId, canComment, busy, onComment }: { events: CustomizationEvent[]; requestId: string; canComment: boolean; busy: boolean; onComment: (form: FormData, done: () => void) => void }) {
  const [body, setBody] = useState('');
  const [visibility, setVisibility] = useState<'internal' | 'client'>('internal');
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  function submit(e: FormEvent) {
    e.preventDefault();
    const form = new FormData();
    form.set('body', body);
    form.set('visibility', visibility);
    if (file) form.set('file', file);
    onComment(form, () => { setBody(''); setFile(null); setInputKey((k) => k + 1); });
  }
  return (
    <section className={styles.card}>
      <div style={{ padding: '14px 20px' }}><strong>Timeline</strong></div>
      <div className={styles.timeline}>
        {events.map((e) => (
          <div key={e.id} className={styles.timelineItem}>
            <span className={`${styles.timelineDot} ${e.visibility === 'client' ? styles.timelineDotClient : ''}`} aria-hidden="true" />
            <div>
              <div className={styles.timelineMeta}>
                <strong>{e.actorType === 'organization' ? `${e.actor} (client)` : e.actor || 'System'}</strong>
                <span>{new Date(e.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                <span className={e.visibility === 'client' ? styles.clientTag : styles.internalTag}>{e.visibility === 'client' ? 'Client sees' : 'Internal'}</span>
                {e.toStatus && <span>{e.fromStatus ? `${CUSTOMIZATION_STATUS_LABEL[e.fromStatus]} → ` : ''}{CUSTOMIZATION_STATUS_LABEL[e.toStatus]}</span>}
              </div>
              {e.body && <div className={styles.timelineBody}>{e.body}</div>}
              {e.attachment && (
                <a href={`/api/platform/customizations/${requestId}/attachments/${e.id}`} target="_blank" rel="noreferrer">
                  📎 {e.attachment.name} ({Math.max(1, Math.round(e.attachment.size / 1024))} KB)
                </a>
              )}
            </div>
          </div>
        ))}
      </div>
      {canComment && (
        <form className={styles.form} style={{ padding: 20, borderTop: '1px solid #eef1f5' }} onSubmit={submit}>
          <div className={`${styles.field} ${styles.fieldWide}`}>
            <label htmlFor="t-body">Comment</label>
            <textarea id="t-body" rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor="t-vis">Who sees it</label>
            <Select id="t-vis" value={visibility} onChange={(e: { target: { value: string } }) => setVisibility(e.target.value === 'client' ? 'client' : 'internal')}>
              <option value="internal">Internal — NANTA only</option>
              <option value="client">Client too</option>
            </Select>
          </div>
          <div className={styles.field}>
            <label htmlFor="t-file">Attach a document (PDF, image, Office file)</label>
            <input key={inputKey} id="t-file" type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
          <div className={styles.actions}><button type="submit" className={styles.primary} disabled={busy || (!body.trim() && !file)}>Add to timeline</button></div>
        </form>
      )}
    </section>
  );
}
