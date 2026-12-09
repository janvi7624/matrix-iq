'use client';

import { useEffect, useState } from 'react';
import { Check, Clock, ExternalLink, FileText, Paperclip, RefreshCcw, Save, Upload, X } from 'lucide-react';
import { TmsDeliveryStatus, TmsProcurementRecord, TmsPurchaseStatus, UserRole } from '@/lib/types';
import { TMS_DELIVERY_STATUS_LABEL, TMS_DELIVERY_STATUS_TONE, TMS_PURCHASE_STATUS_LABEL, TMS_PURCHASE_STATUS_TONE } from '@/lib/tmsLabels';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import PageBackButton from './ui/PageBackButton';
import historyStyles from './quotationHistory.module.css';
import rd from './tmsRecordDetail.module.css';
import pc from './tmsProcurementDetail.module.css';
import Link from './ui/AppLink';
import StatusBadge from './ui/StatusBadge';
import { useToast } from './ui/ToastProvider';
import EmptyState from './ui/EmptyState';
import { Field, FieldRow } from './ui/Field';
import Input from './ui/Input';
import Select from './ui/Select';
import Textarea from './ui/Textarea';
import styles from './tmsDetail.module.css';
import { SkeletonDetail } from './ui/Skeleton';
import DecisionModal from './ui/DecisionModal';
import { PROCUREMENT_STEPS, currentStepIndex, decisionPatch, nextActions, type ProcurementAction } from '@/lib/tmsProcurementFlow';

function formatDate(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('en-IN');
  } catch {
    return iso;
  }
}

function formatCurrency(value: number): string {
  return value ? `₹${value.toLocaleString('en-IN')}` : '-';
}

interface TmsProcurementDetailViewProps {
  procurementId: string;
  currentUser: { username: string; role: UserRole };
}

export default function TmsProcurementDetailView({ procurementId, currentUser }: TmsProcurementDetailViewProps) {
  const toast = useToast();
  const [decision, setDecision] = useState<'approve' | 'reject' | null>(null);
  const [decisionRemark, setDecisionRemark] = useState('');
  const [record, setRecord] = useState<TmsProcurementRecord | null>(null);
  const [status, setStatus] = useState('Loading...');
  const [uploading, setUploading] = useState(false);
  const [form, setForm] = useState({ vendor: '', quotedCost: '', finalCost: '', expectedDeliveryDate: '', actualDeliveryDate: '', remarks: '' });
  const [saving, setSaving] = useState(false);

  async function load() {
    setStatus('Loading...');
    try {
      const response = await fetch(`/api/tms/procurement/${procurementId}`);
      if (response.status === 404) {
        setStatus('This procurement record could not be found.');
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      const body: TmsProcurementRecord = await response.json();
      setRecord(body);
      setForm({
        vendor: body.vendor,
        quotedCost: body.quoted_cost ? String(body.quoted_cost) : '',
        finalCost: body.final_cost ? String(body.final_cost) : '',
        expectedDeliveryDate: body.expected_delivery_date,
        actualDeliveryDate: body.actual_delivery_date,
        remarks: body.remarks
      });
      setStatus('');
    } catch {
      setStatus('Could not load this procurement record.');
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [procurementId]);

  async function patch(body: Record<string, unknown>) {
    setSaving(true);
    try {
      const response = await fetch(`/api/tms/procurement/${procurementId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (!response.ok) {
        const errBody = await response.json().catch(() => null);
        throw new Error(errBody?.error || String(response.status));
      }
      await load();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save changes.');
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handlePurchaseStatusChange(next: TmsPurchaseStatus) {
    if (await patch({ purchaseStatus: next })) toast.success('Purchase status updated.');
  }

  async function handleDeliveryStatusChange(next: TmsDeliveryStatus) {
    if (await patch({ deliveryStatus: next })) toast.success('Delivery status updated.');
  }

  async function runAction(action: ProcurementAction) {
    if (action.tone === 'approve' && !action.patch) return openDecision('approve');
    if (action.tone === 'reject') return openDecision('reject');
    if (!action.patch || !record) return;
    const body: Record<string, unknown> = { ...action.patch };
    // Marking it received records today as the delivery date, unless one is set.
    if (action.patch.deliveryStatus === 'received' && !record.actual_delivery_date) body.actualDeliveryDate = new Date().toISOString().slice(0, 10);
    if (await patch(body)) toast.success(`${action.label} — saved.`);
  }

  function openDecision(d: 'approve' | 'reject') {
    setDecisionRemark('');
    setDecision(d);
  }

  async function confirmDecision() {
    if (!record || !decision) return;
    const ok = await patch(decisionPatch(record, decision, decisionRemark, currentUser.username, new Date().toISOString().slice(0, 10)));
    if (ok) {
      toast.success(decision === 'approve' ? 'Approved.' : 'Rejected — the request is cancelled.');
      setDecision(null);
    }
  }

  async function handleSaveDetails() {
    const ok = await patch({
      vendor: form.vendor,
      quotedCost: Number(form.quotedCost) || 0,
      finalCost: Number(form.finalCost) || 0,
      expectedDeliveryDate: form.expectedDeliveryDate,
      actualDeliveryDate: form.actualDeliveryDate,
      remarks: form.remarks
    });
    if (ok) toast.success('Procurement details saved.');
  }

  async function handleUpload(files: FileList | null) {
    if (!files || !files.length) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('folder', 'tms-procurement');
      Array.from(files).forEach((f) => formData.append('files', f));
      const uploadRes = await fetch('/api/uploads', { method: 'POST', body: formData });
      if (!uploadRes.ok) throw new Error(String(uploadRes.status));
      const { urls } = await uploadRes.json();
      const patchRes = await fetch(`/api/tms/procurement/${procurementId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'addDocument', urls })
      });
      if (!patchRes.ok) throw new Error(String(patchRes.status));
      await load();
      toast.success('Document uploaded.');
    } catch {
      toast.error('Could not upload the document.');
    } finally {
      setUploading(false);
    }
  }

  if (!record) {
    return (
      <AppShell title="Procurement" subtitle="">
        <div className={styles.headerRow}>
          <PageBackButton fallbackRoute="/tms/procurement" />
        </div>
        {!status || status === 'Loading...' ? (
          <SkeletonDetail panels={2} pairs={6} withTopRow={false} />
        ) : (
          <div className={historyStyles.status}>{status}</div>
        )}
      </AppShell>
    );
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const delivered = record.delivery_status === 'received' || record.purchase_status === 'cancelled';
  const late = !delivered && !!record.required_date && record.required_date < todayStr;
  const deliveryLate = !delivered && !!record.expected_delivery_date && record.expected_delivery_date < todayStr;
  const finalCost = record.final_cost || 0;
  const diff = finalCost && record.estimated_cost ? finalCost - record.estimated_cost : 0;
  const dirty =
    form.vendor !== record.vendor ||
    (Number(form.quotedCost) || 0) !== (record.quoted_cost || 0) ||
    (Number(form.finalCost) || 0) !== (record.final_cost || 0) ||
    form.expectedDeliveryDate !== record.expected_delivery_date ||
    form.actualDeliveryDate !== record.actual_delivery_date ||
    form.remarks !== record.remarks;
  const fileName = (url: string) => decodeURIComponent(url.split('/').pop() || url);
  const stepIndex = currentStepIndex(record);
  const actions = nextActions(record);
  const approvalDue = record.purchase_status === 'approval_pending';

  return (
    <AppShell title={record.item_name} subtitle={`${record.procurement_code} · ${record.project_name}`}>
      <div className={rd.topBar}>
        <PageBackButton fallbackRoute="/tms/procurement" />
        <StatusBadge tone={TMS_PURCHASE_STATUS_TONE[record.purchase_status]} label={TMS_PURCHASE_STATUS_LABEL[record.purchase_status]} />
        <StatusBadge tone={TMS_DELIVERY_STATUS_TONE[record.delivery_status]} label={`Delivery: ${TMS_DELIVERY_STATUS_LABEL[record.delivery_status]}`} />
        {deliveryLate && <span className={rd.pendingPill}><Clock size={13} aria-hidden="true" /> Delivery overdue</span>}
      </div>

      {/* ---- Summary ---- */}
      <section className={rd.summary}>
        <div className={rd.summaryHead}>
          <span className={rd.code}>{record.procurement_code}</span>
          <h2 className={rd.summaryTitle}>{record.item_name}</h2>
          <div className={rd.bigNumbers}>
            <div className={rd.bigNumber}><span>Quantity</span><strong>{record.quantity}</strong></div>
            <div className={rd.bigNumber}><span>Estimated</span><strong>{formatCurrency(record.estimated_cost)}</strong></div>
            <div className={rd.bigNumber}>
              <span>Final cost</span>
              <strong className={diff > 0 ? pc.over : diff < 0 ? pc.under : undefined}>{formatCurrency(finalCost)}</strong>
            </div>
          </div>
        </div>
        <dl className={rd.facts}>
          <div className={rd.fact}><dt>Project</dt><dd><Link className={rd.link} href={`/tms/projects/${record.project_id}`}>{record.project_name}</Link></dd></div>
          <div className={rd.fact}>
            <dt>From BOM</dt>
            <dd>{record.bom_request_id ? <Link className={rd.link} href={`/tms/bom-requests/${record.bom_request_id}`}>{record.bom_request_code || 'View BOM'}</Link> : 'Raised directly'}</dd>
          </div>
          <div className={rd.fact}><dt>Part number</dt><dd>{record.part_number || '—'}</dd></div>
          <div className={rd.fact}><dt>Request date</dt><dd>{formatDate(record.request_date)}</dd></div>
          <div className={rd.fact}><dt>Required by</dt><dd>{formatDate(record.required_date)}{late && <span className={rd.tagDanger}>Late</span>}</dd></div>
          <div className={rd.fact}><dt>Expected delivery</dt><dd>{formatDate(record.expected_delivery_date)}{deliveryLate && <span className={rd.tagWarn}>Overdue</span>}</dd></div>
          <div className={rd.fact}><dt>Delivered on</dt><dd>{record.actual_delivery_date ? <>{formatDate(record.actual_delivery_date)}<span className={rd.tagOk}>Received</span></> : '—'}</dd></div>
        </dl>
      </section>

      <div className={rd.layout}>
        <div className={rd.main}>
          {/* ---- Where it is, and what to do next ---- */}
          <section className={`${rd.panel} ${rd.panelAction}`}>
            <h3 className={rd.panelTitle}><RefreshCcw size={16} aria-hidden="true" /> Progress</h3>
            {stepIndex < 0 ? (
              <div className={pc.cancelledNote}><X size={15} /> This request was cancelled or rejected.</div>
            ) : (
              <ol className={pc.stepper} aria-label="Procurement progress">
                {PROCUREMENT_STEPS.map((step, i) => (
                  <li key={step.key} className={i < stepIndex ? pc.stepDone : i === stepIndex ? pc.stepNow : pc.step} aria-current={i === stepIndex ? 'step' : undefined}>
                    <span className={pc.stepDot}>{i < stepIndex ? <Check size={12} /> : i + 1}</span>
                    <span className={pc.stepLabel}>{step.label}</span>
                  </li>
                ))}
              </ol>
            )}

            {actions.length > 0 && (
              <div className={approvalDue ? pc.nextBoxAlert : pc.nextBox}>
                <div className={pc.nextTitle}>{approvalDue ? 'Waiting for your approval' : 'Next step'}</div>
                <div className={pc.nextButtons}>
                  {actions.map((a) => (
                    <CommonButton
                      key={a.key}
                      size="md"
                      variant={a.tone === 'approve' ? 'success' : a.tone === 'reject' ? 'destructiveSolid' : a.tone === 'primary' ? 'primary' : 'secondary'}
                      leadingIcon={a.tone === 'approve' ? <Check size={15} /> : a.tone === 'reject' ? <X size={15} /> : undefined}
                      disabled={saving}
                      onClick={() => runAction(a)}
                    >
                      {a.label}
                    </CommonButton>
                  ))}
                </div>
                {actions.find((a) => a.hint) && <p className={rd.hint}>{actions.find((a) => a.hint)?.hint}</p>}
              </div>
            )}

            <details className={pc.manual}>
              <summary>Change status manually</summary>
              <div className={pc.statusGrid}>
                <label className={pc.statusField}>
                  <span className={rd.textLabel}>Purchase status</span>
                  <Select value={record.purchase_status} disabled={saving} onChange={(e) => handlePurchaseStatusChange(e.target.value as TmsPurchaseStatus)}>
                    {(Object.keys(TMS_PURCHASE_STATUS_LABEL) as TmsPurchaseStatus[]).map((s) => (
                      <option key={s} value={s}>{TMS_PURCHASE_STATUS_LABEL[s]}</option>
                    ))}
                  </Select>
                </label>
                <label className={pc.statusField}>
                  <span className={rd.textLabel}>Delivery status</span>
                  <Select value={record.delivery_status} disabled={saving} onChange={(e) => handleDeliveryStatusChange(e.target.value as TmsDeliveryStatus)}>
                    {(Object.keys(TMS_DELIVERY_STATUS_LABEL) as TmsDeliveryStatus[]).map((s) => (
                      <option key={s} value={s}>{TMS_DELIVERY_STATUS_LABEL[s]}</option>
                    ))}
                  </Select>
                </label>
              </div>
              <p className={rd.hint}>For corrections only — each change saves straight away.</p>
            </details>
          </section>

          {/* ---- Vendor, costs & delivery ---- */}
          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>
              Vendor, cost &amp; delivery
              <span className={rd.grow} />
              {dirty && <span className={pc.unsaved}>Unsaved changes</span>}
            </h3>
            <FieldRow>
              <Field label="Vendor / OEM">
                <Input value={form.vendor} onChange={(e) => setForm((f) => ({ ...f, vendor: e.target.value }))} />
              </Field>
              <Field label="Quoted cost (₹)">
                <Input type="number" min="0" value={form.quotedCost} onChange={(e) => setForm((f) => ({ ...f, quotedCost: e.target.value }))} />
              </Field>
              <Field label="Final cost (₹)">
                <Input type="number" min="0" value={form.finalCost} onChange={(e) => setForm((f) => ({ ...f, finalCost: e.target.value }))} />
              </Field>
            </FieldRow>
            <FieldRow>
              <Field label="Expected delivery date">
                <Input type="date" value={form.expectedDeliveryDate} onChange={(e) => setForm((f) => ({ ...f, expectedDeliveryDate: e.target.value }))} />
              </Field>
              <Field label="Actual delivery date">
                <Input type="date" value={form.actualDeliveryDate} onChange={(e) => setForm((f) => ({ ...f, actualDeliveryDate: e.target.value }))} />
              </Field>
            </FieldRow>
            <Field label="Remarks">
              <Textarea rows={2} value={form.remarks} onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))} />
            </Field>
            <div className={pc.formFoot}>
              {diff !== 0 && (
                <span className={diff > 0 ? pc.over : pc.under}>
                  Final cost is {formatCurrency(Math.abs(diff))} {diff > 0 ? 'over' : 'under'} the estimate
                </span>
              )}
              <span className={rd.grow} />
              <CommonButton variant="primary" leadingIcon={<Save />} loading={saving} loadingLabel="Saving…" disabled={!dirty} onClick={handleSaveDetails}>
                Save details
              </CommonButton>
            </div>
          </section>
        </div>

        <aside className={rd.side}>
          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>Documents / Quotation <span className={rd.count}>{record.documents.length}</span></h3>
            <label className={`${rd.drop} ${uploading ? rd.dropBusy : ''}`}>
              <Upload size={16} aria-hidden="true" />
              {uploading ? 'Uploading…' : 'Upload a quotation or PO'}
              <input type="file" multiple disabled={uploading} onChange={(e) => handleUpload(e.target.files)} />
            </label>
            {record.documents.length === 0 ? (
              <EmptyState icon={Paperclip} title="No documents yet" message="Upload a vendor quotation or PO document." />
            ) : (
              <ul className={rd.files}>
                {record.documents.map((url) => (
                  <li key={url}>
                    <a className={rd.file} href={url} target="_blank" rel="noreferrer" title={fileName(url)}>
                      <span className={rd.fileIcon}><FileText size={15} /></span>
                      <span className={rd.fileName}>{fileName(url)}</span>
                      <ExternalLink size={14} className={rd.fileOpen} />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
      {decision && (
        <DecisionModal
          decision={decision}
          title={decision === 'approve' ? 'Approve this purchase?' : 'Reject this purchase?'}
          summary={[
            { label: 'Item', value: `${record.item_name} × ${record.quantity}` },
            { label: 'Project', value: record.project_name },
            { label: 'Vendor', value: record.vendor },
            { label: 'Cost', value: formatCurrency(record.quoted_cost || record.estimated_cost) }
          ]}
          remark={decisionRemark}
          onRemarkChange={setDecisionRemark}
          busy={saving}
          onConfirm={confirmDecision}
          onClose={() => setDecision(null)}
        />
      )}
    </AppShell>
  );
}
