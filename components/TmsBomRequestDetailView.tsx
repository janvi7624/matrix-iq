'use client';

import { useEffect, useState } from 'react';
import CommonButton from './ui/CommonButton';
import PageBackButton from './ui/PageBackButton';
import { TmsBomRequestRecord, UserRole } from '@/lib/types';
import { TMS_BOM_STATUS_LABEL, TMS_BOM_STATUS_TONE } from '@/lib/tmsLabels';
import { bomPendingWithLabel } from '@/lib/tmsBomApprovalChain';
import TmsBomApprovalTrail from './TmsBomApprovalTrail';
import AppShell from './AppShell';
import historyStyles from './quotationHistory.module.css';
import rd from './tmsRecordDetail.module.css';
import Link from './ui/AppLink';
import StatusBadge from './ui/StatusBadge';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import { usePrompt } from './ui/PromptDialog';
import EmptyState from './ui/EmptyState';
import { SkeletonDetail } from './ui/Skeleton';
import styles from './tmsDetail.module.css';
import { Check, Clock, CreditCard, ExternalLink, FileText, PackageCheck, Paperclip, Send, ShoppingCart, Upload, X, XCircle } from 'lucide-react';
import { fetchCached } from '@/lib/fetchCached';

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

interface TmsBomRequestDetailViewProps {
  requestId: string;
  currentUser: { id: string; username: string; role: UserRole; isPrivileged: boolean };
}

export default function TmsBomRequestDetailView({ requestId, currentUser }: TmsBomRequestDetailViewProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const promptText = usePrompt();
  const [record, setRecord] = useState<TmsBomRequestRecord | null>(null);
  const [status, setStatus] = useState('Loading...');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [isAccountsManager, setIsAccountsManager] = useState(currentUser.isPrivileged);

  useEffect(() => {
    if (currentUser.isPrivileged) return;
    fetchCached('/api/departments/managers')
      .then((byDepartment: Record<string, { username: string }[]>) => {
        setIsAccountsManager((byDepartment['Accounts'] || []).some((m) => m.username === currentUser.username));
      })
      .catch(() => setIsAccountsManager(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function load() {
    setStatus('Loading...');
    try {
      const response = await fetch(`/api/tms/bom-requests/${requestId}`);
      if (response.status === 404) {
        setStatus('This BOM request could not be found.');
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      setRecord(await response.json());
      setStatus('');
    } catch {
      setStatus('Could not load this BOM request.');
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestId]);

  async function callAction(path: string, body?: Record<string, unknown>) {
    setBusy(true);
    try {
      const response = await fetch(`/api/tms/bom-requests/${requestId}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
      });
      if (!response.ok) {
        const errBody = await response.json().catch(() => null);
        throw new Error(errBody?.error || String(response.status));
      }
      await load();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Action failed.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit() {
    if (await callAction('/submit')) toast.success('Request submitted for review.');
  }

  async function handleApprove() {
    if (!(await confirm({ message: 'Approve this BOM request?' }))) return;
    if (await callAction('/approve')) toast.success('Request approved.');
  }

  async function handleReject() {
    const reason = await promptText({ title: 'Reason for declining this request:', validate: (v) => (v ? null : 'A reason is required.') });
    if (!reason) return;
    if (await callAction('/reject', { reason })) toast.success('Request declined.');
  }

  async function handleSendToProcurement() {
    if (!(await confirm({ message: 'Send this approved request to Procurement?' }))) return;
    if (await callAction('/send-to-procurement')) toast.success('Sent to Procurement.');
  }

  async function handleAdminApprove() {
    if (!(await confirm({ message: 'Approve this BOM request (Administration)?' }))) return;
    if (await callAction('/admin-approve')) toast.success('Approved by Administration.');
  }

  async function handleAdminReject() {
    const reason = await promptText({ title: 'Reason for declining this request:', validate: (v) => (v ? null : 'A reason is required.') });
    if (!reason) return;
    if (await callAction('/admin-reject', { reason })) toast.success('Request declined.');
  }

  async function handleFinanceApprove() {
    if (!(await confirm({ message: 'Approve this BOM request for payment?' }))) return;
    if (await callAction('/finance-approve')) toast.success('Approved by Finance.');
  }

  async function handleFinanceReject() {
    const reason = await promptText({ title: 'Reason for declining this request:', validate: (v) => (v ? null : 'A reason is required.') });
    if (!reason) return;
    if (await callAction('/finance-reject', { reason })) toast.success('Request declined.');
  }

  async function handleMarkPayment(files: FileList | null) {
    if (!files || !files.length) {
      toast.error('A payment proof attachment is required.');
      return;
    }
    setUploadingProof(true);
    try {
      const formData = new FormData();
      formData.append('folder', 'tms-bom-payment-proof');
      Array.from(files).forEach((f) => formData.append('files', f));
      const uploadRes = await fetch('/api/uploads', { method: 'POST', body: formData });
      if (!uploadRes.ok) throw new Error(String(uploadRes.status));
      const { urls } = await uploadRes.json();
      if (await callAction('/mark-payment', { proofUrls: urls })) toast.success('Payment marked done.');
    } catch {
      toast.error('Could not upload the payment proof.');
    } finally {
      setUploadingProof(false);
    }
  }

  async function handleMarkReceived() {
    if (!(await confirm({ message: 'Confirm the material has been received?' }))) return;
    if (await callAction('/mark-received')) toast.success('Marked as received.');
  }

  async function handleUpload(files: FileList | null) {
    if (!files || !files.length) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('folder', 'tms-bom-requests');
      Array.from(files).forEach((f) => formData.append('files', f));
      const uploadRes = await fetch('/api/uploads', { method: 'POST', body: formData });
      if (!uploadRes.ok) throw new Error(String(uploadRes.status));
      const { urls } = await uploadRes.json();
      const patchRes = await fetch(`/api/tms/bom-requests/${requestId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'addAttachment', urls })
      });
      if (!patchRes.ok) throw new Error(String(patchRes.status));
      await load();
      toast.success('Attachment uploaded.');
    } catch {
      toast.error('Could not upload the attachment.');
    } finally {
      setUploading(false);
    }
  }

  if (!record) {
    return (
      <AppShell title="BOM Request" subtitle="">
        <div className={styles.headerRowTight}>
          <PageBackButton fallbackRoute="/tms/bom-requests" label="Back to BOM Requests" />
        </div>
        {!status || status === 'Loading...' ? (
          <SkeletonDetail panels={2} pairs={6} withTopRow={false} />
        ) : (
          <div className={historyStyles.status}>{status}</div>
        )}
      </AppShell>
    );
  }

  const isRequester = !!currentUser.id && currentUser.id === record.requested_by_id;
  const financeStageEnabled = record.finance_stage_enabled !== false;
  const pendingLabel = bomPendingWithLabel(record, financeStageEnabled);
  const finished = ['received', 'completed', 'rejected', 'sent_for_procurement'].includes(record.status);
  const todayStr = new Date().toISOString().slice(0, 10);
  const late = !finished && !!record.required_date && record.required_date < todayStr;
  // Payable at finance_approved, and at admin_approved when there is no
  // Finance Approver configured — matching what the mark-payment route
  // accepts, so Accounts is never shown a request it cannot pay.
  const canMarkPayment = (record.status === 'finance_approved' || (record.status === 'admin_approved' && !financeStageEnabled)) && isAccountsManager;
  const fileName = (url: string) => decodeURIComponent(url.split('/').pop() || url);

  const fileList = (urls: string[]) => (
    <ul className={rd.files}>
      {urls.map((url) => (
        <li key={url}>
          <a className={rd.file} href={url} target="_blank" rel="noreferrer" title={fileName(url)}>
            <span className={rd.fileIcon}><FileText size={15} /></span>
            <span className={rd.fileName}>{fileName(url)}</span>
            <ExternalLink size={14} className={rd.fileOpen} />
          </a>
        </li>
      ))}
    </ul>
  );

  return (
    <AppShell title={record.item_name} subtitle={`${record.bom_request_code} · ${record.project_name}`}>
      {/* ---- Top bar: back, status, who has it, and the actions ---- */}
      <div className={rd.topBar}>
        <PageBackButton fallbackRoute="/tms/bom-requests" label="Back to BOM Requests" />
        <StatusBadge tone={TMS_BOM_STATUS_TONE[record.status]} label={TMS_BOM_STATUS_LABEL[record.status]} />
        {pendingLabel && <span className={rd.pendingPill}><Clock size={13} aria-hidden="true" /> {pendingLabel}</span>}
        <span className={rd.grow} />
        {record.status === 'draft' && (
          <CommonButton variant="primary" leadingIcon={<Send />} disabled={busy} onClick={handleSubmit}>Submit for review</CommonButton>
        )}
        {(record.status === 'submitted' || record.status === 'under_review') && (
          <>
            {record.viewer_can_reject && (
              <CommonButton variant="destructive" leadingIcon={<X />} disabled={busy} onClick={handleReject}>Reject</CommonButton>
            )}
            {record.viewer_can_approve && (
              <CommonButton variant="success" leadingIcon={<Check />} disabled={busy} onClick={handleApprove}>Approve</CommonButton>
            )}
          </>
        )}
        {record.status === 'approved' && (
          <>
            {record.viewer_can_admin_approve && (
              <>
                <CommonButton variant="destructive" leadingIcon={<X />} disabled={busy} onClick={handleAdminReject}>Reject</CommonButton>
                <CommonButton variant="success" leadingIcon={<Check />} disabled={busy} onClick={handleAdminApprove}>Approve (Management)</CommonButton>
              </>
            )}
            <CommonButton variant="primary" leadingIcon={<ShoppingCart />} disabled={busy} onClick={handleSendToProcurement}>Send to Procurement</CommonButton>
          </>
        )}
        {record.status === 'admin_approved' && record.viewer_can_finance_approve && (
          <>
            <CommonButton variant="destructive" leadingIcon={<X />} disabled={busy} onClick={handleFinanceReject}>Reject</CommonButton>
            <CommonButton variant="success" leadingIcon={<Check />} disabled={busy} onClick={handleFinanceApprove}>Approve (Finance)</CommonButton>
          </>
        )}
        {record.status === 'payment_done' && (isRequester || currentUser.isPrivileged) && (
          <CommonButton variant="primary" leadingIcon={<PackageCheck />} disabled={busy} onClick={handleMarkReceived}>Mark Material Received</CommonButton>
        )}
      </div>

      {record.status === 'rejected' && (
        <div className={`${rd.banner} ${rd.bannerDanger}`} role="alert">
          <XCircle size={18} aria-hidden="true" />
          <div className={rd.bannerText}>
            <strong>This request was declined</strong>
            <span>{record.rejection_reason || 'No reason was recorded.'}</span>
          </div>
        </div>
      )}

      {/* ---- Summary ---- */}
      <section className={rd.summary}>
        <div className={rd.summaryHead}>
          <span className={rd.code}>{record.bom_request_code}</span>
          <h2 className={rd.summaryTitle}>{record.item_name}</h2>
          <div className={rd.bigNumbers}>
            <div className={rd.bigNumber}><span>Quantity</span><strong>{record.quantity}</strong></div>
            <div className={rd.bigNumber}><span>Est. cost</span><strong>{formatCurrency(record.estimated_cost)}</strong></div>
          </div>
        </div>
        <dl className={rd.facts}>
          <div className={rd.fact}><dt>Project</dt><dd><Link className={rd.link} href={`/tms/projects/${record.project_id}`}>{record.project_name}</Link></dd></div>
          <div className={rd.fact}><dt>Requested by</dt><dd>{record.requested_by_name || '—'}</dd></div>
          <div className={rd.fact}><dt>Department</dt><dd>{record.department_name || '—'}</dd></div>
          <div className={rd.fact}><dt>Request date</dt><dd>{formatDate(record.request_date)}</dd></div>
          <div className={rd.fact}>
            <dt>Required by</dt>
            <dd>{formatDate(record.required_date)}{late && <span className={rd.tagDanger}>Late</span>}</dd>
          </div>
          <div className={rd.fact}><dt>Part no. / Model</dt><dd>{record.part_number || '—'}</dd></div>
          <div className={rd.fact}><dt>Preferred brand</dt><dd>{record.preferred_brand || '—'}</dd></div>
        </dl>
      </section>

      <div className={rd.layout}>
        <div className={rd.main}>
          {canMarkPayment && (
            <section className={`${rd.panel} ${rd.panelAction}`}>
              <h3 className={rd.panelTitle}><CreditCard size={16} aria-hidden="true" /> Mark payment done</h3>
              <p className={rd.hint}>Attach a payment proof (receipt, transfer confirmation, etc.) to mark this request paid.</p>
              <label className={`${rd.drop} ${uploadingProof ? rd.dropBusy : ''}`}>
                <Upload size={16} aria-hidden="true" />
                {uploadingProof ? 'Uploading…' : 'Upload payment proof'}
                <input type="file" multiple disabled={uploadingProof} onChange={(e) => handleMarkPayment(e.target.files)} />
              </label>
            </section>
          )}

          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>Item details</h3>
            <div className={rd.textBlocks}>
              <div className={rd.textBlock}>
                <span className={rd.textLabel}>Specification</span>
                <p className={record.specification ? rd.text : rd.muted}>{record.specification || 'Not given.'}</p>
              </div>
              <div className={rd.textBlock}>
                <span className={rd.textLabel}>Item description</span>
                <p className={record.item_description ? rd.text : rd.muted}>{record.item_description || 'Not given.'}</p>
              </div>
              <div className={rd.textBlock}>
                <span className={rd.textLabel}>Remarks</span>
                <p className={record.remarks ? rd.text : rd.muted}>{record.remarks || 'None.'}</p>
              </div>
            </div>
          </section>

          {record.payment_proof_attachments.length > 0 && (
            <section className={rd.panel}>
              <h3 className={rd.panelTitle}>Payment proof <span className={rd.count}>{record.payment_proof_attachments.length}</span></h3>
              {fileList(record.payment_proof_attachments)}
            </section>
          )}

          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>Attachments <span className={rd.count}>{record.attachments.length}</span></h3>
            <label className={`${rd.drop} ${uploading ? rd.dropBusy : ''}`}>
              <Upload size={16} aria-hidden="true" />
              {uploading ? 'Uploading…' : 'Upload a quotation, spec sheet or reference'}
              <input type="file" multiple disabled={uploading} onChange={(e) => handleUpload(e.target.files)} />
            </label>
            {record.attachments.length === 0 ? (
              <EmptyState icon={Paperclip} title="No attachments yet" message="Upload a quotation, spec sheet, or reference document." />
            ) : (
              fileList(record.attachments)
            )}
          </section>
        </div>

        {/* The whole chain, not just the current step — who cleared each
            step and when, and what is still outstanding. */}
        <aside className={rd.side}>
          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>Approval chain</h3>
            <TmsBomApprovalTrail record={record} financeStageEnabled={financeStageEnabled} />
          </section>
        </aside>
      </div>
    </AppShell>
  );
}
