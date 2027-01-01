'use client';

import { useMemo, useRef, useState } from 'react';
import { Bot, Boxes, ClipboardCheck, Cpu, Download, Eye, FileText, FolderOpen, Hash, Mail, MonitorSpeaker, PackageCheck, Paperclip, Pencil, Phone, Plus, ShieldCheck, StickyNote, Trash2, Upload, UserCheck, Wrench } from 'lucide-react';
import Modal from './ui/Modal';
import CommonButton from './ui/CommonButton';
import CommonChip from './ui/CommonChip';
import Input from './ui/Input';
import Select from './ui/Select';
import Textarea from './ui/Textarea';
import ProjectProductPicker from './ui/ProjectProductPicker';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import { PROJECT_DEPARTMENTS, PROJECT_DEPARTMENT_LABEL, type ProjectDepartment } from '@/lib/projectDepartmentOptions';
import { prunePicks } from '@/lib/projectDepartmentProducts';
import {
  EMPTY_CONTACT,
  WARRANTY_TENURES,
  departmentSummary,
  emptyCompletion,
  productSummary,
  serialProductOptions,
  toInput,
  validateCompletion,
  type CompletionErrors,
  type CompletionInput,
  type HandoverContact,
  type TmsCompletionDetails
} from '@/lib/tmsProjectCompletion';
import calc from './calculator.module.css';
import s from './tmsProjectCompletion.module.css';

const DEPT_ICON: Record<ProjectDepartment, typeof Cpu> = { ai: Cpu, av: MonitorSpeaker, robotics: Bot, other: Boxes };
const OTHER_SERIAL_PRODUCT = '__other__';

function fileName(url: string): string {
  const last = decodeURIComponent(url.split('?')[0].split('/').pop() || url);
  return last.replace(/^\d{10,}-[0-9a-f]{6,}-/i, '');
}

function Err({ msg }: { msg?: string }) {
  return msg ? <div className={s.error}>{msg}</div> : null;
}

function Section({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className={s.section}>
      <header className={s.sectionHead}>
        <span className={s.step}>{n}</span>
        <div>
          <h3 className={s.sectionTitle}>{title}</h3>
          {hint && <p className={s.sectionHint}>{hint}</p>}
        </div>
      </header>
      {children}
    </section>
  );
}

interface ModalProps {
  projectId: string;
  projectName: string;
  existing: TmsCompletionDetails | null;
  /** true = project is not completed yet; submitting closes it. */
  closing: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function TmsProjectCompletionModal({ projectId, projectName, existing, closing, onClose, onSaved }: ModalProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const [form, setForm] = useState<CompletionInput>(() => (existing ? toInput(existing) : emptyCompletion()));
  const [errors, setErrors] = useState<CompletionErrors>({});
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const submitting = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof CompletionInput>(key: K, value: CompletionInput[K]) =>
    setForm((f) => {
      const next = { ...f, [key]: value };
      if (tried) setErrors(validateCompletion(next));
      return next;
    });

  const productOptions = useMemo(() => serialProductOptions(form), [form]);

  function toggleDept(d: ProjectDepartment) {
    const departments = form.departments.includes(d) ? form.departments.filter((x) => x !== d) : [...form.departments, d];
    setForm((f) => {
      const next = { ...f, departments, products: prunePicks(f.products, departments), otherDepartment: departments.includes('other') ? f.otherDepartment : '' };
      if (tried) setErrors(validateCompletion(next));
      return next;
    });
  }

  function setContact(i: number, patch: Partial<HandoverContact>) {
    set('contacts', form.contacts.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  }

  function setSerial(i: number, patch: Partial<{ product: string; serial: string }>) {
    set('serials', form.serials.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  }

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('folder', 'tms-projects');
      Array.from(files).forEach((f) => fd.append('files', f));
      const res = await fetch('/api/uploads', { method: 'POST', body: fd });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || 'Upload failed');
      set('reports', [...form.reports, ...((body.urls as string[]) ?? [])]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not upload the file.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function submit() {
    if (submitting.current) return;
    setTried(true);
    const errs = validateCompletion(form);
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.error('Fill the highlighted fields first.');
      return;
    }
    const ok = await confirm({
      title: closing ? 'Close project?' : 'Update handover details?',
      message: closing
        ? `"${projectName}" will be marked Completed with these handover details. You can still correct the details later.`
        : 'The previous version is kept in the change history.',
      confirmLabel: closing ? 'Close project' : 'Save changes'
    });
    if (!ok) return;
    submitting.current = true;
    setSaving(true);
    try {
      const res = await fetch(`/api/tms/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'complete', completion: form })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (body?.errors) setErrors(body.errors);
        throw new Error(body?.error || 'Could not save.');
      }
      toast.success(closing ? 'Project closed — handover details saved.' : 'Handover details updated.');
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <Modal
      title={closing ? 'Close Project — Completion & Handover' : 'Edit Completion & Handover'}
      ariaLabel="Project completion and handover details"
      size="wide"
      onClose={onClose}
      dismissible={!saving}
      footer={
        <>
          <CommonButton variant="secondary" onClick={onClose} disabled={saving}>Cancel</CommonButton>
          <CommonButton variant="primary" leadingIcon={<ClipboardCheck />} onClick={submit} loading={saving} loadingLabel="Saving…" disabled={uploading}>
            {closing ? 'Close Project' : 'Save changes'}
          </CommonButton>
        </>
      }
    >
      <p className={s.intro}>Fields marked <b>*</b> are required. This record stays on the project for future reference.</p>

      <Section n={1} title="Delivery details" hint="What was delivered — pick every department involved.">
        <label className={calc.label}>Department *</label>
        <div className={s.chips}>
          {PROJECT_DEPARTMENTS.map((d) => {
            const Icon = DEPT_ICON[d];
            return (
              <CommonChip
                key={d}
                label={PROJECT_DEPARTMENT_LABEL[d].toUpperCase()}
                leadingIcon={<Icon size={14} />}
                selected={form.departments.includes(d)}
                showCheck
                onClick={() => toggleDept(d)}
                disabled={saving}
              />
            );
          })}
        </div>
        <Err msg={errors.departments} />
        {form.departments.includes('other') && (
          <div className={s.field}>
            <label className={calc.label} htmlFor="tc-other-dept">Other department / category *</label>
            <Input id="tc-other-dept" maxLength={120} value={form.otherDepartment} placeholder="e.g. Solar, IT networking" onChange={(e) => set('otherDepartment', e.target.value)} />
            <Err msg={errors.otherDepartment} />
          </div>
        )}
        {form.departments.length > 0 && (
          <div className={s.field}>
            <label className={calc.label}>Products delivered *</label>
            <ProjectProductPicker departments={form.departments} value={form.products} onChange={(v) => set('products', v)} disabled={saving} />
            <Err msg={errors.products} />
          </div>
        )}
      </Section>

      <Section n={2} title="Installation details">
        <label className={s.check}>
          <input type="checkbox" checked={!form.installationRequired} onChange={(e) => set('installationRequired', !e.target.checked)} disabled={saving} />
          Delivery only — no installation involved
        </label>
        {form.installationRequired && (
          <div className={s.field}>
            <label className={calc.label} htmlFor="tc-install">Installation date *</label>
            <Input id="tc-install" type="date" max={new Date().toISOString().slice(0, 10)} value={form.installationDate} onChange={(e) => set('installationDate', e.target.value)} />
            <Err msg={errors.installationDate} />
          </div>
        )}
      </Section>

      <Section n={3} title="Warranty details">
        <label className={calc.label}>Warranty covers? *</label>
        <div className={s.chips}>
          <CommonChip label="YES" selected={form.warranty} onClick={() => set('warranty', true)} disabled={saving} />
          <CommonChip label="NO" selected={!form.warranty} onClick={() => setForm((f) => ({ ...f, warranty: false, warrantyTenure: '' }))} disabled={saving} />
        </div>
        {form.warranty && (
          <div className={s.field}>
            <label className={calc.label} htmlFor="tc-tenure">Warranty tenure *</label>
            <Input id="tc-tenure" list="tc-tenures" maxLength={60} value={form.warrantyTenure} placeholder="e.g. 1 year" onChange={(e) => set('warrantyTenure', e.target.value)} />
            <datalist id="tc-tenures">{WARRANTY_TENURES.map((t) => <option key={t} value={t} />)}</datalist>
            <Err msg={errors.warrantyTenure} />
          </div>
        )}
      </Section>

      <Section n={4} title="Handover details" hint="Who the products / project were handed over to.">
        {form.contacts.map((c, i) => (
          <div key={i} className={s.card}>
            <div className={s.cardHead}>
              <span>Contact {form.contacts.length > 1 ? i + 1 : ''}</span>
              {form.contacts.length > 1 && (
                <button type="button" className={s.iconBtn} aria-label="Remove contact" onClick={() => set('contacts', form.contacts.filter((_, j) => j !== i))}>
                  <Trash2 size={14} />
                </button>
              )}
            </div>
            <div className={s.grid}>
              <div>
                <label className={calc.label}>Contact person name *</label>
                <Input maxLength={120} value={c.name} onChange={(e) => setContact(i, { name: e.target.value })} />
                <Err msg={errors[`contact.${i}.name`]} />
              </div>
              <div>
                <label className={calc.label}>Contact number *</label>
                <Input type="tel" inputMode="tel" maxLength={25} value={c.phone} placeholder="+91 98765 43210" onChange={(e) => setContact(i, { phone: e.target.value })} />
                <Err msg={errors[`contact.${i}.phone`]} />
              </div>
              <div>
                <label className={calc.label}>Designation / role *</label>
                <Input maxLength={120} value={c.designation} placeholder="e.g. Facility Manager" onChange={(e) => setContact(i, { designation: e.target.value })} />
                <Err msg={errors[`contact.${i}.designation`]} />
              </div>
              <div>
                <label className={calc.label}>Company / organization</label>
                <Input maxLength={160} value={c.company} onChange={(e) => setContact(i, { company: e.target.value })} />
              </div>
              <div>
                <label className={calc.label}>Email address</label>
                <Input type="email" maxLength={160} value={c.email} onChange={(e) => setContact(i, { email: e.target.value })} />
                <Err msg={errors[`contact.${i}.email`]} />
              </div>
            </div>
          </div>
        ))}
        <Err msg={errors.contacts} />
        {form.contacts.length < 10 && (
          <CommonButton variant="outlined" size="sm" leadingIcon={<Plus />} onClick={() => set('contacts', [...form.contacts, { ...EMPTY_CONTACT }])}>Add another contact</CommonButton>
        )}
      </Section>

      <Section n={5} title="Serial number details" hint="One row per unit. Add several rows for the same product when more than one unit was delivered.">
        {form.serials.length > 0 && (
          <div className={s.serials}>
            {form.serials.map((row, i) => {
              const known = productOptions.includes(row.product);
              return (
                <div key={i} className={s.serialRow}>
                  <div className={s.serialProduct}>
                    <Select
                      value={known ? row.product : OTHER_SERIAL_PRODUCT}
                      onChange={(e) => setSerial(i, { product: e.target.value === OTHER_SERIAL_PRODUCT ? '' : e.target.value })}
                      aria-label="Product"
                    >
                      {productOptions.map((p) => <option key={p} value={p}>{p}</option>)}
                      <option value={OTHER_SERIAL_PRODUCT}>Other / type it…</option>
                    </Select>
                    {!known && <Input maxLength={200} value={row.product} placeholder="Product name" onChange={(e) => setSerial(i, { product: e.target.value })} />}
                  </div>
                  <div className={s.serialValue}>
                    <Input maxLength={120} value={row.serial} placeholder="Serial number" onChange={(e) => setSerial(i, { serial: e.target.value })} />
                    <Err msg={errors[`serial.${i}`]} />
                  </div>
                  <button type="button" className={s.iconBtn} aria-label="Remove serial" onClick={() => set('serials', form.serials.filter((_, j) => j !== i))}>
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
        <CommonButton
          variant="outlined"
          size="sm"
          leadingIcon={<Plus />}
          onClick={() => set('serials', [...form.serials, { product: form.serials.at(-1)?.product ?? productOptions[0] ?? '', serial: '' }])}
        >
          Add serial number
        </CommonButton>
      </Section>

      <Section n={6} title="Additional information" hint="Optional — pending work, special instructions, observations, exceptions.">
        <Textarea rows={4} maxLength={4000} value={form.otherDetails} onChange={(e) => set('otherDetails', e.target.value)} />
      </Section>

      <Section n={7} title="Project report & attachments" hint="Installation report, completion report, handover document or supporting files.">
        {form.reports.length > 0 && (
          <ul className={s.files}>
            {form.reports.map((u) => (
              <li key={u}>
                <FileText size={14} />
                <a href={u} target="_blank" rel="noopener noreferrer">{fileName(u)}</a>
                <button type="button" className={s.iconBtn} aria-label="Remove file" onClick={() => set('reports', form.reports.filter((x) => x !== u))}>
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.jpg,.jpeg,.png,.webp,.zip"
          onChange={(e) => void upload(e.target.files)}
        />
        <CommonButton variant="outlined" size="sm" leadingIcon={<Upload />} onClick={() => fileRef.current?.click()} loading={uploading} loadingLabel="Uploading…">
          Upload report *
        </CommonButton>
        <Err msg={errors.reports} />
      </Section>
    </Modal>
  );
}

function formatDate(v: string): string {
  if (!v) return '—';
  const d = new Date(v.length === 10 ? `${v}T00:00:00` : v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatDateTime(v: string): string {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Read-only record on the project page. */
export function TmsProjectCompletionCard({ details, canEdit, onEdit, onShowFiles }: { details: TmsCompletionDetails; canEdit: boolean; onEdit: () => void; onShowFiles?: () => void }) {
  const [showHistory, setShowHistory] = useState(false);
  return (
    <div className={s.view}>
      <div className={s.viewHead}>
        <h3 className={s.viewTitle}><ClipboardCheck size={16} /> Completion &amp; Handover Details</h3>
        {canEdit && <CommonButton variant="outlined" size="sm" leadingIcon={<Pencil />} onClick={onEdit}>Edit</CommonButton>}
      </div>

      <div className={s.facts}>
        <div className={s.fact}>
          <span className={s.label}><Boxes size={13} /> Departments</span>
          <span className={s.factValue}>{departmentSummary(details) || '—'}</span>
        </div>
        <div className={s.fact}>
          <span className={s.label}><Wrench size={13} /> Installation</span>
          <span className={s.factValue}>{details.installationRequired ? formatDate(details.installationDate) : 'Delivery only'}</span>
        </div>
        <div className={s.fact}>
          <span className={s.label}><ShieldCheck size={13} /> Warranty</span>
          <span className={details.warranty ? `${s.factValue} ${s.ok}` : s.factValue}>{details.warranty ? details.warrantyTenure : 'No warranty'}</span>
        </div>
      </div>

      <div className={s.block}>
        <span className={s.label}><PackageCheck size={13} /> Products delivered</span>
        <span className={s.blockText}>{productSummary(details) || '—'}</span>
      </div>

      <div className={s.block}>
        <span className={s.label}><UserCheck size={13} /> Handed over to</span>
        <div className={s.people}>
          {details.contacts.map((c, i) => (
            <div key={i} className={s.person}>
              <span className={s.personName}>{c.name}</span>
              {(c.designation || c.company) && <span className={s.muted}>{[c.designation, c.company].filter(Boolean).join(' · ')}</span>}
              {c.phone && <a className={s.personLink} href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}><Phone size={12} /> {c.phone}</a>}
              {c.email && <a className={s.personLink} href={`mailto:${c.email}`}><Mail size={12} /> {c.email}</a>}
            </div>
          ))}
        </div>
      </div>

      <div className={s.block}>
        <span className={s.label}><Hash size={13} /> Serial numbers{details.serials.length ? ` (${details.serials.length})` : ''}</span>
        {details.serials.length ? (
          <ul className={s.serialList}>
            {details.serials.map((x, i) => <li key={i}><span className={s.muted}>{x.product || '—'}</span> <b>{x.serial}</b></li>)}
          </ul>
        ) : <span className={s.muted}>None recorded</span>}
      </div>

      {details.otherDetails && (
        <div className={s.block}>
          <span className={s.label}><StickyNote size={13} /> Other details</span>
          <p className={s.note}>{details.otherDetails}</p>
        </div>
      )}

      <div className={s.block}>
        <div className={s.blockHead}>
          <span className={s.label}><Paperclip size={13} /> Reports{details.reports.length ? ` (${details.reports.length})` : ''}</span>
          {onShowFiles && details.reports.length > 0 && (
            <CommonButton variant="link" size="sm" leadingIcon={<FolderOpen />} onClick={onShowFiles}>All project files</CommonButton>
          )}
        </div>
        {details.reports.length ? (
          <ul className={s.reports}>
            {details.reports.map((u) => {
              const name = fileName(u);
              return (
                <li key={u} className={s.report}>
                  <span className={s.reportIcon}><FileText size={16} /></span>
                  <span className={s.reportName} title={name}>{name}</span>
                  <CommonButton variant="outlined" size="sm" leadingIcon={<Eye />} href={u} native target="_blank" rel="noreferrer" aria-label={`View ${name}`}>View</CommonButton>
                  <CommonButton variant="ghost" size="sm" iconOnly leadingIcon={<Download />} href={u} native download={name} aria-label={`Download ${name}`} title="Download" />
                </li>
              );
            })}
          </ul>
        ) : <span className={s.muted}>No report uploaded</span>}
      </div>

      <div className={s.meta}>
        Submitted by <b>{details.submittedByName || details.submittedBy}</b> on {formatDateTime(details.submittedAt)}
        {details.history?.length ? (
          <>
            {' · '}last edited by <b>{details.updatedByName || details.updatedBy}</b> on {formatDateTime(details.updatedAt)}
            {' · '}
            <button type="button" className={s.link} onClick={() => setShowHistory((v) => !v)}>
              {showHistory ? 'Hide' : 'Show'} change history ({details.history.length})
            </button>
          </>
        ) : null}
      </div>
      {showHistory && (
        <ol className={s.history}>
          {[...details.history].reverse().map((h, i) => (
            <li key={i}>
              <b>{h.byName || h.by}</b> edited on {formatDateTime(h.at)}. Before: {departmentSummary(h.previous)} · {productSummary(h.previous) || 'no products'} ·
              {' '}{h.previous.installationRequired ? `installed ${formatDate(h.previous.installationDate)}` : 'no installation'} ·
              {' '}{h.previous.warranty ? `warranty ${h.previous.warrantyTenure}` : 'no warranty'} · {h.previous.serials.length} serial(s) · {h.previous.reports.length} file(s)
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
