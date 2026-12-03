'use client';

import { useEffect, useState } from 'react';
import CommonButton from '@/components/ui/CommonButton';
import CommonChip from '@/components/ui/CommonChip';
import PageBackButton from '@/components/ui/PageBackButton';
import { AuditLogEntry, ProjectRecord, TravelScheduleRecord, TravelScheduleStatus, UserRole } from '@/lib/types';
import { TRAVEL_STATUS_LABEL, TRAVEL_STATUS_TONE, travelPendingLabel } from '@/lib/travelLabels';
import AppShell from './AppShell';
import StatusBadge from './ui/StatusBadge';
import { SkeletonDetail } from './ui/Skeleton';
import WorkflowStepper, { StepperStep } from './ui/WorkflowStepper';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import TravelScheduleForm, { EMPTY_TRAVEL_EXTRA_FIELDS, travelExtraFieldsFromRecord, travelExtraFieldsToPayload } from './TravelScheduleForm';
import ProjectSelect from './ui/ProjectSelect';
import historyStyles from './quotationHistory.module.css';
import calcStyles from './calculator.module.css';
import styles from './travelDetail.module.css';
import { fetchCached, OPTIONS_TTL_MS } from '@/lib/fetchCached';
import rd from './tmsRecordDetail.module.css';
import { ArrowRight, CalendarDays, Check, Clock, ExternalLink, FileText, Hotel, Pencil, PlaneTakeoff, Send, Trash2, Undo2, Users, Wallet, X } from 'lucide-react';
import { normalizeModeOfTravel } from '@/lib/travelOptions';
import Select from './ui/Select';

function formatDate(iso: string): string {
  if (!iso) return '-';
  try { return new Date(iso).toLocaleDateString('en-IN'); } catch { return iso; }
}

function formatTime12h(time: string): string {
  if (!time) return '-';
  const [h, m] = time.split(':').map(Number);
  if (isNaN(h) || isNaN(m)) return time;
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 || 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
}

function formatCurrency(value: number): string {
  return value ? `₹${value.toLocaleString('en-IN')}` : '-';
}

function projectLabel(p: ProjectRecord): string {
  return `${p.client_name || ''}${p.company ? ` — ${p.company}` : ''}`;
}

function friendlyDocName(url: string, record: TravelScheduleRecord, docType: string): string {
  const ext = url.split('.').pop() || '';
  const project = (record.project_names?.[0] || record.project_name || '').replace(/[^a-zA-Z0-9]/g, '');
  const person = (record.created_by || '').replace(/[^a-zA-Z0-9.]/g, '');
  const from = (record.origin || '').replace(/[^a-zA-Z0-9]/g, '');
  const to = (record.destination || '').replace(/[^a-zA-Z0-9]/g, '');
  return `${project || 'NoProject'}_${person}_${from}_${to}_${docType}.${ext}`;
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  submit: 'Submitted for approval',
  manager_approve: 'Approved by Manager',
  manager_request_changes: 'Changes requested by Manager',
  hr_approve: 'Approved by HR',
  hr_request_changes: 'Changes requested by HR',
  admin_approve: 'Approved by Admin',
  admin_request_changes: 'Sent back by Admin',
  complete_booking: 'Ticket booking completed',
  hr_final_approve: 'Final verification by HR',
  hr_final_request_changes: 'Sent back by HR (Final Verification)',
};

function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] || action;
}

function auditActionToneClass(action: string): string {
  if (action.includes('request_changes')) return styles.auditBarDanger;
  if (action.includes('approve') || action === 'complete_booking') return styles.auditBarSuccess;
  return styles.auditBarBrand;
}

interface TravelScheduleDetailViewProps {
  requestId: string;
  currentUser: { id: string; username: string; role: UserRole; isPrivileged: boolean };
}

function buildSteps(record: TravelScheduleRecord): StepperStep[] {
  const status = record.status;
  const ORDER: TravelScheduleStatus[] = [
    'draft', 'submitted', 'manager_approved', 'hr_reviewed',
    'admin_approved', 'ticket_booking', 'completed'
  ];
  const LABELS: Record<string, string> = {
    draft: 'Employee Creates Request',
    submitted: 'Department Manager Review',
    manager_approved: 'HR Review & Travel Planning',
    hr_reviewed: 'Admin Department Review',
    admin_approved: 'Accounts — Ticket Booking',
    ticket_booking: 'HR Final Verification',
    completed: 'Travel Confirmed'
  };

  if (status === 'changes_requested') {
    return ORDER.map((key) => ({
      key,
      label: LABELS[key],
      state: 'skipped' as const,
      meta: key === 'draft' ? `Changes requested by ${record.change_requested_by || 'reviewer'}` : undefined
    }));
  }

  const currentIdx = ORDER.indexOf(status);
  return ORDER.map((key, i) => {
    let state: 'done' | 'current' | 'upcoming';
    if (i < currentIdx) state = 'done';
    else if (i === currentIdx) state = status === 'completed' ? 'done' : 'current';
    else state = 'upcoming';

    let meta: string | undefined;
    if (key === 'submitted' && record.manager_name) meta = `${record.manager_name} · ${formatDate(record.manager_action_at)}`;
    if (key === 'manager_approved' && record.hr_reviewer_name) meta = `${record.hr_reviewer_name} · ${formatDate(record.hr_reviewed_at)}`;
    if (key === 'hr_reviewed' && record.admin_reviewer_name) meta = `${record.admin_reviewer_name} · ${formatDate(record.admin_reviewed_at)}`;
    if (key === 'admin_approved' && record.accounts_handler_name) meta = `${record.accounts_handler_name} · ${formatDate(record.accounts_completed_at)}`;
    if (key === 'ticket_booking' && record.hr_final_verifier_name) meta = `${record.hr_final_verifier_name} · ${formatDate(record.hr_final_verified_at)}`;

    return { key, label: LABELS[key], state, meta };
  });
}

type ActionPanel = 'manager_approve' | 'manager_changes' | 'hr_approve' | 'hr_changes' | 'admin_approve' | 'admin_changes' | 'booking' | 'hr_final_approve' | 'hr_final_changes' | null;

export default function TravelScheduleDetailView({ requestId, currentUser }: TravelScheduleDetailViewProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const [record, setRecord] = useState<TravelScheduleRecord | null>(null);
  const [auditHistory, setAuditHistory] = useState<AuditLogEntry[]>([]);
  const [status, setStatus] = useState('Loading...');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [departmentManagers, setDepartmentManagers] = useState<Record<string, { username: string }[]>>({});
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({ origin: '', destination: '', startDate: '', endDate: '', requiredArrivalTime: '', expectedDepartureTime: '', linkedClient: '', projectIds: [] as string[], companionIds: [] as string[], ...EMPTY_TRAVEL_EXTRA_FIELDS });
  const [allUsers, setAllUsers] = useState<{ id: string; username: string; name: string }[]>([]);
  const [allProjects, setAllProjects] = useState<ProjectRecord[]>([]);
  const [saving, setSaving] = useState(false);
  const [activePanel, setActivePanel] = useState<ActionPanel>(null);
  const [actionRemarks, setActionRemarks] = useState('');
  const [actionCost, setActionCost] = useState('');
  const [actionBookingDetails, setActionBookingDetails] = useState('');
  const [adminSendBackTo, setAdminSendBackTo] = useState('employee');
  const [pendingHrDocUrls, setPendingHrDocUrls] = useState<string[]>([]);
  const [pendingTicketDocUrls, setPendingTicketDocUrls] = useState<string[]>([]);

  function openPanel(panel: ActionPanel) {
    setActionRemarks('');
    setActionCost('');
    setAdminSendBackTo('employee');
    setPendingHrDocUrls([]);
    setPendingTicketDocUrls([]);
    setActionBookingDetails('');
    setActivePanel(panel);
  }

  useEffect(() => {
    fetchCached('/api/departments/managers')
      .then(setDepartmentManagers)
      .catch(() => setDepartmentManagers({}));
    fetchCached('/api/users/lite').then(setAllUsers).catch(() => setAllUsers([]));
    fetchCached('/api/projects', OPTIONS_TTL_MS).then(setAllProjects).catch(() => setAllProjects([]));
  }, []);

  async function load() {
    setStatus('Loading...');
    try {
      const response = await fetch(`/api/travel-schedule/${requestId}`);
      if (response.status === 404) { setStatus('Travel request not found.'); return; }
      if (!response.ok) throw new Error(String(response.status));
      const data = await response.json();
      const { audit_history, ...rest } = data;
      setRecord(rest);
      setAuditHistory(audit_history || []);
      setStatus('');
    } catch {
      setStatus('Could not load this travel request.');
    }
  }

  useEffect(() => { load(); }, [requestId]);

  async function callAction(path: string, body?: Record<string, unknown>) {
    setBusy(true);
    try {
      const response = await fetch(`/api/travel-schedule/${requestId}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
      });
      if (!response.ok) {
        const errBody = await response.json().catch(() => null);
        throw new Error(errBody?.error || String(response.status));
      }
      setActivePanel(null);
      await load();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Action failed.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  // Action handlers
  async function handleSubmit() {
    if (!(await confirm({ message: 'Submit this travel request for approval?' }))) return;
    if (await callAction('/submit')) toast.success('Request submitted.');
  }

  async function handleManagerApprove() {
    if (await callAction('/manager-decide', { decision: 'approve', remarks: actionRemarks.trim() })) toast.success('Approved by manager.');
  }

  async function handleManagerRequestChanges() {
    if (!actionRemarks.trim()) { toast.error('Please add remarks describing the required changes.'); return; }
    if (await callAction('/manager-decide', { decision: 'request_changes', remarks: actionRemarks.trim() })) toast.success('Changes requested.');
  }

  async function handleHrApprove() {
    const estimatedCost = actionCost ? parseFloat(actionCost) : undefined;
    if (await callAction('/hr-review', { decision: 'approve', remarks: actionRemarks.trim(), estimatedCost, hrDocuments: pendingHrDocUrls.length ? pendingHrDocUrls : undefined })) toast.success('HR review completed.');
  }

  async function handleHrRequestChanges() {
    if (!actionRemarks.trim()) { toast.error('Please add remarks describing the required changes.'); return; }
    if (await callAction('/hr-review', { decision: 'request_changes', remarks: actionRemarks.trim() })) toast.success('Changes requested.');
  }

  async function handleAdminApprove() {
    if (await callAction('/admin-decide', { decision: 'approve', remarks: actionRemarks.trim() })) toast.success('Approved by admin.');
  }

  async function handleAdminRequestChanges() {
    if (!actionRemarks.trim()) { toast.error('Please add remarks describing the required changes.'); return; }
    if (await callAction('/admin-decide', { decision: 'request_changes', remarks: actionRemarks.trim(), sendBackTo: adminSendBackTo })) {
      const target = adminSendBackTo === 'manager' ? 'Manager' : adminSendBackTo === 'hr' ? 'HR' : 'Employee';
      toast.success(`Sent back to ${target} for review.`);
    }
  }

  async function handleCompleteBooking() {
    if (!actionBookingDetails.trim()) { toast.error('Please enter booking/ticket details.'); return; }
    const actualCost = actionCost ? parseFloat(actionCost) : undefined;
    if (await callAction('/complete-booking', { bookingDetails: actionBookingDetails.trim(), actualCost, ticketDocuments: pendingTicketDocUrls.length ? pendingTicketDocUrls : undefined })) toast.success('Booking completed.');
  }

  async function handleHrFinalApprove() {
    if (await callAction('/hr-final-verify', { decision: 'approve', remarks: actionRemarks.trim() })) toast.success('Travel confirmed and sent to employee.');
  }

  async function handleHrFinalRequestChanges() {
    if (!actionRemarks.trim()) { toast.error('Please add remarks describing what needs correction.'); return; }
    if (await callAction('/hr-final-verify', { decision: 'request_changes', remarks: actionRemarks.trim() })) toast.success('Sent back for corrections.');
  }

  async function handleUploadHrDocs(files: FileList | null) {
    if (!files || !files.length) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('folder', 'travel-hr-docs');
      Array.from(files).forEach((f) => formData.append('files', f));
      const uploadRes = await fetch('/api/uploads', { method: 'POST', body: formData });
      if (!uploadRes.ok) throw new Error(String(uploadRes.status));
      const { urls } = await uploadRes.json();
      setPendingHrDocUrls((prev) => [...prev, ...urls]);
      toast.success(`${urls.length} document${urls.length > 1 ? 's' : ''} uploaded. Click Approve to submit.`);
    } catch {
      toast.error('Could not upload documents.');
    } finally {
      setUploading(false);
    }
  }

  async function handleUploadTicketDocs(files: FileList | null) {
    if (!files || !files.length) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('folder', 'travel-tickets');
      Array.from(files).forEach((f) => formData.append('files', f));
      const uploadRes = await fetch('/api/uploads', { method: 'POST', body: formData });
      if (!uploadRes.ok) throw new Error(String(uploadRes.status));
      const { urls } = await uploadRes.json();
      setPendingTicketDocUrls((prev) => [...prev, ...urls]);
      toast.success(`${urls.length} document${urls.length > 1 ? 's' : ''} uploaded. Click Complete Booking to submit.`);
    } catch {
      toast.error('Could not upload ticket documents.');
    } finally {
      setUploading(false);
    }
  }

  function startEditing() {
    if (!record) return;
    setEditForm({
      origin: record.origin, destination: record.destination,
      startDate: record.start_date, endDate: record.end_date,
      requiredArrivalTime: record.required_arrival_time, expectedDepartureTime: record.expected_departure_time,
      linkedClient: record.linked_client,
      projectIds: Array.isArray(record.project_ids) ? [...record.project_ids] : [],
      companionIds: Array.isArray(record.companion_ids) ? [...record.companion_ids] : [],
      ...travelExtraFieldsFromRecord(record)
    });
    setEditing(true);
  }

  async function handleSaveEdit() {
    if (!editForm.destination.trim() || !editForm.startDate) {
      toast.error('Destination and arrival date are required.');
      return;
    }
    if (editForm.endDate && editForm.endDate < editForm.startDate) {
      toast.error('Departure date cannot be before the arrival date.');
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(`/api/travel-schedule/${requestId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...editForm, ...travelExtraFieldsToPayload(editForm) })
      });
      if (!response.ok) {
        const errBody = await response.json().catch(() => null);
        throw new Error(errBody?.error || String(response.status));
      }
      setEditing(false);
      await load();
      toast.success('Travel request updated.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save changes.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!(await confirm({ message: 'Are you sure you want to delete this travel request? This cannot be undone.' }))) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/travel-schedule/${requestId}`, { method: 'DELETE' });
      if (!response.ok) {
        const errBody = await response.json().catch(() => null);
        throw new Error(errBody?.error || String(response.status));
      }
      toast.success('Travel request deleted.');
      window.location.href = '/travel-schedule';
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not delete.');
    } finally {
      setBusy(false);
    }
  }

  if (!record) {
    return (
      <AppShell title="Travel Request" subtitle="">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <PageBackButton fallbackRoute="/travel-schedule" />
        </div>
        {!status || status === 'Loading...' ? (
          <SkeletonDetail panels={2} pairs={6} withTopRow={false} />
        ) : (
          <div className={historyStyles.status}>{status}</div>
        )}
      </AppShell>
    );
  }

  const isCreator = record.created_by === currentUser.username;
  const isOverride = currentUser.role === 'admin' || currentUser.role === 'superadmin';
  const isHrManager = (departmentManagers['HR'] || []).some((m) => m.username === currentUser.username);
  const isAdminManager = (departmentManagers['Admin'] || departmentManagers['Administration'] || []).some((m) => m.username === currentUser.username);
  const isAccountsManager = (departmentManagers['Accounts'] || []).some((m) => m.username === currentUser.username);

  const canEdit = (record.status === 'draft' || record.status === 'changes_requested') && (isCreator || isOverride);
  const canSubmit = canEdit;
  const canManagerDecide = record.status === 'submitted' && (currentUser.isPrivileged || isOverride);
  const canHrReview = record.status === 'manager_approved' && (isHrManager || isOverride || currentUser.isPrivileged);
  const canAdminDecide = record.status === 'hr_reviewed' && (isAdminManager || isOverride || currentUser.isPrivileged);
  const canCompleteBooking = record.status === 'admin_approved' && (isAccountsManager || isOverride || currentUser.isPrivileged);
  const canHrFinalVerify = record.status === 'ticket_booking' && (isHrManager || isOverride || currentUser.isPrivileged);
  const canDelete = isOverride;

  return (
    <AppShell title={`Travel Request ${record.request_code}`} subtitle={`${record.origin} → ${record.destination}`}>
      <div className={rd.topBar}>
        <PageBackButton fallbackRoute="/travel-schedule" />
        <StatusBadge tone={TRAVEL_STATUS_TONE[record.status] || 'pending'} label={TRAVEL_STATUS_LABEL[record.status]} />
        {record.status !== 'completed' && record.status !== 'changes_requested' && (
          <span className={rd.pendingPill}><Clock size={13} aria-hidden="true" /> {travelPendingLabel(record.status)}</span>
        )}
        <span className={rd.grow} />
        {canDelete && (
          <CommonButton variant="ghost" leadingIcon={<Trash2 />} disabled={busy} onClick={handleDelete} className={styles.deleteBtn}>Delete</CommonButton>
        )}
        {canEdit && !editing && (
          <CommonButton variant="secondary" leadingIcon={<Pencil />} onClick={startEditing}>Edit</CommonButton>
        )}
        {canSubmit && !editing && (
          <CommonButton variant="primary" leadingIcon={<Send />} disabled={busy} onClick={handleSubmit}>Submit for Approval</CommonButton>
        )}
        {canManagerDecide && (
          <>
            <CommonButton variant="destructive" leadingIcon={<Undo2 />} disabled={busy} onClick={() => openPanel('manager_changes')}>Request Changes</CommonButton>
            <CommonButton variant="success" leadingIcon={<Check />} disabled={busy} onClick={() => openPanel('manager_approve')}>Manager Approve</CommonButton>
          </>
        )}
        {canHrReview && (
          <>
            <CommonButton variant="destructive" leadingIcon={<Undo2 />} disabled={busy} onClick={() => openPanel('hr_changes')}>Request Changes</CommonButton>
            <CommonButton variant="success" leadingIcon={<Check />} disabled={busy} onClick={() => openPanel('hr_approve')}>HR Approve</CommonButton>
          </>
        )}
        {canAdminDecide && (
          <>
            <CommonButton variant="destructive" leadingIcon={<Undo2 />} disabled={busy} onClick={() => openPanel('admin_changes')}>Request Changes</CommonButton>
            <CommonButton variant="success" leadingIcon={<Check />} disabled={busy} onClick={() => openPanel('admin_approve')}>Admin Approve</CommonButton>
          </>
        )}
        {canCompleteBooking && (
          <CommonButton variant="primary" leadingIcon={<PlaneTakeoff />} disabled={busy} onClick={() => openPanel('booking')}>Complete Booking</CommonButton>
        )}
        {canHrFinalVerify && (
          <>
            <CommonButton variant="destructive" leadingIcon={<Undo2 />} disabled={busy} onClick={() => openPanel('hr_final_changes')}>Send Back</CommonButton>
            <CommonButton variant="success" leadingIcon={<Check />} disabled={busy} onClick={() => openPanel('hr_final_approve')}>Verify &amp; Confirm</CommonButton>
          </>
        )}
      </div>

      {/* Inline action panels — replace window.prompt */}
      {activePanel && (
        <div className={`${calcStyles.sectionPanel} ${styles.actionPanel} ${activePanel.includes('changes') ? styles.actionPanelDanger : styles.actionPanelNeutral}`}>
          <div className={styles.actionPanelHeader}>
            <h4 className={`${calcStyles.h2} ${calcStyles.h2Reset}`}>
              {activePanel === 'manager_approve' && 'Manager Approval'}
              {activePanel === 'manager_changes' && 'Request Changes (Manager)'}
              {activePanel === 'hr_approve' && 'HR Review & Approval'}
              {activePanel === 'hr_changes' && 'Request Changes (HR)'}
              {activePanel === 'admin_approve' && 'Admin Approval'}
              {activePanel === 'admin_changes' && 'Request Changes (Admin)'}
              {activePanel === 'booking' && 'Complete Ticket Booking'}
              {activePanel === 'hr_final_approve' && 'Final Verification & Confirmation'}
              {activePanel === 'hr_final_changes' && 'Send Back for Corrections'}
            </h4>
            <CommonButton variant="ghost" size="sm" iconOnly aria-label="Close" onClick={() => setActivePanel(null)}><X /></CommonButton>
          </div>

          {/* Remarks field - shown for all panels */}
          <div className={calcStyles.field}>
            <label className={calcStyles.label}>
              {activePanel.includes('changes') ? 'What changes are needed? *' : 'Remarks (optional)'}
            </label>
            <textarea className={calcStyles.formControl} rows={3} value={actionRemarks} onChange={(e) => setActionRemarks(e.target.value)}
              placeholder={activePanel.includes('changes') ? 'Describe the required changes...' : 'Add any remarks or notes...'} />
          </div>

          {/* Send back to - shown for admin request changes */}
          {activePanel === 'admin_changes' && (
            <div className={`${calcStyles.field} ${calcStyles.mt8}`}>
              <label className={calcStyles.label}>Send back to *</label>
              <Select value={adminSendBackTo} onChange={(e) => setAdminSendBackTo(e.target.value)}>
                <option value="employee">Employee (for corrections)</option>
                <option value="manager">Department Manager (re-verify)</option>
                <option value="hr">HR Department (re-verify)</option>
              </Select>
            </div>
          )}

          {/* Cost field - shown for HR approve and booking */}
          {(activePanel === 'hr_approve' || activePanel === 'booking') && (
            <div className={`${calcStyles.field} ${calcStyles.mt8}`}>
              <label className={calcStyles.label}>{activePanel === 'hr_approve' ? 'Estimated Travel Cost (optional)' : 'Actual Journey Cost (optional)'}</label>
              <input type="number" className={calcStyles.formControl} value={actionCost} onChange={(e) => setActionCost(e.target.value)} placeholder="e.g. 15000" />
            </div>
          )}

          {/* Booking details - shown for booking panel */}
          {activePanel === 'booking' && (
            <div className={`${calcStyles.field} ${calcStyles.mt8}`}>
              <label className={calcStyles.label}>Booking / Ticket Details *</label>
              <textarea className={calcStyles.formControl} rows={3} value={actionBookingDetails} onChange={(e) => setActionBookingDetails(e.target.value)}
                placeholder="Enter ticket numbers, PNR, flight/train details, timings..." />
            </div>
          )}

          {/* HR document upload - shown for HR approve */}
          {activePanel === 'hr_approve' && (
            <div className={`${calcStyles.field} ${calcStyles.mt8}`}>
              <label className={calcStyles.label}>Attach Documents (optional)</label>
              <input type="file" multiple disabled={uploading} onChange={(e) => { handleUploadHrDocs(e.target.files); e.target.value = ''; }} />
              {uploading && <div className={historyStyles.status}>Uploading...</div>}
              {pendingHrDocUrls.length > 0 && (
                <ul className={styles.docList}>
                  {pendingHrDocUrls.map((url) => <li key={url}>{url.split('/').pop()}</li>)}
                </ul>
              )}
            </div>
          )}

          {/* Ticket document upload - shown for booking */}
          {activePanel === 'booking' && (
            <div className={`${calcStyles.field} ${calcStyles.mt8}`}>
              <label className={calcStyles.label}>Attach Ticket Documents (optional)</label>
              <input type="file" multiple disabled={uploading} onChange={(e) => { handleUploadTicketDocs(e.target.files); e.target.value = ''; }} />
              {uploading && <div className={historyStyles.status}>Uploading...</div>}
              {pendingTicketDocUrls.length > 0 && (
                <ul className={styles.docList}>
                  {pendingTicketDocUrls.map((url) => <li key={url}>{url.split('/').pop()}</li>)}
                </ul>
              )}
            </div>
          )}

          <div className={styles.actionButtonsRow}>
            {activePanel === 'manager_approve' && <CommonButton variant="primary" size="md" disabled={busy} onClick={handleManagerApprove}>{busy ? 'Processing...' : 'Approve'}</CommonButton>}
            {activePanel === 'manager_changes' && <CommonButton variant="destructiveSolid" size="md" disabled={busy} onClick={handleManagerRequestChanges}>{busy ? 'Processing...' : 'Request Changes'}</CommonButton>}
            {activePanel === 'hr_approve' && <CommonButton variant="primary" size="md" disabled={busy} onClick={handleHrApprove}>{busy ? 'Processing...' : 'Approve & Forward to Admin'}</CommonButton>}
            {activePanel === 'hr_changes' && <CommonButton variant="destructiveSolid" size="md" disabled={busy} onClick={handleHrRequestChanges}>{busy ? 'Processing...' : 'Request Changes'}</CommonButton>}
            {activePanel === 'admin_approve' && <CommonButton variant="primary" size="md" disabled={busy} onClick={handleAdminApprove}>{busy ? 'Processing...' : 'Approve & Send to Accounts'}</CommonButton>}
            {activePanel === 'admin_changes' && <CommonButton variant="destructiveSolid" size="md" disabled={busy} onClick={handleAdminRequestChanges}>{busy ? 'Processing...' : 'Request Changes'}</CommonButton>}
            {activePanel === 'booking' && <CommonButton variant="primary" size="md" disabled={busy} onClick={handleCompleteBooking}>{busy ? 'Processing...' : 'Complete Booking'}</CommonButton>}
            {activePanel === 'hr_final_approve' && <CommonButton variant="primary" size="md" disabled={busy} onClick={handleHrFinalApprove}>{busy ? 'Processing...' : 'Verify & Send to Employee'}</CommonButton>}
            {activePanel === 'hr_final_changes' && <CommonButton variant="destructiveSolid" size="md" disabled={busy} onClick={handleHrFinalRequestChanges}>{busy ? 'Processing...' : 'Send Back'}</CommonButton>}
            <CommonButton variant="secondary" size="md" onClick={() => setActivePanel(null)}>Cancel</CommonButton>
          </div>
        </div>
      )}

      {record.status === 'changes_requested' && record.change_request_remarks && (
        <div className={`${rd.banner} ${rd.bannerDanger}`} role="alert">
          <Undo2 size={18} aria-hidden="true" />
          <div className={rd.bannerText}>
            <strong>Changes requested by {record.change_requested_by}</strong>
            <span>{record.change_request_remarks}</span>
          </div>
        </div>
      )}

      {!editing && (
        <section className={styles.trip}>
          <div className={styles.tripHead}>
            <span className={rd.code}>{record.request_code}</span>
            {record.mode_of_travel && <span className={styles.modePill}><PlaneTakeoff size={13} aria-hidden="true" /> {normalizeModeOfTravel(record.mode_of_travel)}</span>}
            <span className={rd.grow} />
            {(record.estimated_cost > 0 || record.actual_cost > 0) && (
              <div className={rd.bigNumbers}>
                <div className={rd.bigNumber}><span>Estimated</span><strong>{formatCurrency(record.estimated_cost)}</strong></div>
                <div className={rd.bigNumber}><span>Actual</span><strong>{formatCurrency(record.actual_cost)}</strong></div>
              </div>
            )}
          </div>
          <div className={styles.route}>
            <div className={styles.routeEnd}>
              <span className={styles.routeLabel}>From</span>
              <strong className={styles.routeCity}>{record.origin || '—'}</strong>
              <span className={styles.routeMeta}><CalendarDays size={13} aria-hidden="true" /> Reach by {formatDate(record.start_date)}{record.required_arrival_time ? ` · ${formatTime12h(record.required_arrival_time)}` : ''}</span>
            </div>
            <div className={styles.routeLine} aria-hidden="true"><span><ArrowRight size={16} /></span></div>
            <div className={`${styles.routeEnd} ${styles.routeEndRight}`}>
              <span className={styles.routeLabel}>To</span>
              <strong className={styles.routeCity}>{record.destination || '—'}</strong>
              <span className={styles.routeMeta}><CalendarDays size={13} aria-hidden="true" /> Leave {record.end_date ? formatDate(record.end_date) : '—'}{record.expected_departure_time ? ` · ${formatTime12h(record.expected_departure_time)}` : ''}</span>
            </div>
          </div>
        </section>
      )}

      <div className={rd.layout}>
        <div className={rd.main}>
          {editing ? (
            <div className={calcStyles.sectionPanel}>
              <h3 className={`${calcStyles.h2} ${calcStyles.h2Flush}`}>Edit Travel Request</h3>
              <div className={`${calcStyles.row} ${calcStyles.columns}`}>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Origin *</label>
                  <input className={calcStyles.formControl} value={editForm.origin} onChange={(e) => setEditForm((f) => ({ ...f, origin: e.target.value }))} required />
                </div>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Destination *</label>
                  <input className={calcStyles.formControl} value={editForm.destination} onChange={(e) => setEditForm((f) => ({ ...f, destination: e.target.value }))} required />
                </div>
              </div>
              <h4 className={`${calcStyles.label} ${styles.subHeading}`}>When do you need to reach the destination?</h4>
              <div className={`${calcStyles.row} ${calcStyles.columns}`}>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Arrival Date *</label>
                  <input type="date" className={calcStyles.formControl} value={editForm.startDate} onChange={(e) => { const startDate = e.target.value; setEditForm((f) => ({ ...f, startDate, endDate: f.endDate && startDate && f.endDate < startDate ? '' : f.endDate })); }} required />
                </div>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Arrival Time</label>
                  <input type="time" className={calcStyles.formControl} value={editForm.requiredArrivalTime} onChange={(e) => setEditForm((f) => ({ ...f, requiredArrivalTime: e.target.value }))} />
                </div>
              </div>
              <h4 className={`${calcStyles.label} ${styles.subHeading}`}>When do you want to leave the destination?</h4>
              <div className={`${calcStyles.row} ${calcStyles.columns}`}>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Departure Date</label>
                  <input type="date" className={calcStyles.formControl} min={editForm.startDate || undefined} value={editForm.endDate} onChange={(e) => setEditForm((f) => ({ ...f, endDate: e.target.value }))} />
                </div>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Departure Time</label>
                  <input type="time" className={calcStyles.formControl} value={editForm.expectedDepartureTime} onChange={(e) => setEditForm((f) => ({ ...f, expectedDepartureTime: e.target.value }))} />
                </div>
              </div>
              <div className={`${calcStyles.row} ${calcStyles.columns} ${calcStyles.mt12}`}>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Project(s)</label>
                  {editForm.projectIds.length > 0 && (
                    <div className={styles.companionPillRow}>
                      {editForm.projectIds.map((id) => {
                        const project = allProjects.find((p) => p.id === id);
                        return (
                          <CommonChip
                            key={id}
                            size="sm"
                            label={project ? projectLabel(project) : id}
                            onRemove={() => setEditForm((f) => ({ ...f, projectIds: f.projectIds.filter((c) => c !== id) }))}
                          />
                        );
                      })}
                    </div>
                  )}
                  <ProjectSelect
                    value=""
                    placeholder="— Add a project to visit —"
                    onChange={(projectId, project) => {
                      if (!projectId || editForm.projectIds.includes(projectId)) return;
                      if (project) setAllProjects((prev) => (prev.some((p) => p.id === project.id) ? prev : [project, ...prev]));
                      setEditForm((f) => ({
                        ...f,
                        projectIds: [...f.projectIds, projectId],
                        linkedClient: f.projectIds.length === 0 ? (project?.company || project?.client_name || f.linkedClient) : f.linkedClient
                      }));
                    }}
                  />
                </div>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Linked Client</label>
                  <input className={calcStyles.formControl} value={editForm.linkedClient} onChange={(e) => setEditForm((f) => ({ ...f, linkedClient: e.target.value }))} />
                </div>
              </div>
              <div className={calcStyles.mt8}>
                <TravelScheduleForm
                  value={editForm}
                  onChange={(patch) => setEditForm((f) => ({ ...f, ...patch }))}
                  requesterOrigin={editForm.origin}
                  requesterDestination={editForm.destination}
                  requesterTravelDate={editForm.startDate}
                />
              </div>
              <div className={`${calcStyles.field} ${calcStyles.mt12}`}>
                <label className={calcStyles.label}>Travel Companions</label>
                <Select
                  value=""
                  onChange={(e) => {
                    const id = e.target.value;
                    if (id && !editForm.companionIds.includes(id)) {
                      setEditForm((f) => ({ ...f, companionIds: [...f.companionIds, id] }));
                    }
                  }}
                >
                  <option value="">— Add companion —</option>
                  {allUsers.filter((u) => u.username !== currentUser.username && !editForm.companionIds.includes(u.id)).map((u) => (
                    <option key={u.id} value={u.id}>{u.name || u.username}</option>
                  ))}
                </Select>
                {editForm.companionIds.length > 0 && (
                  <div className={styles.companionPillRow}>
                    {editForm.companionIds.map((id) => {
                      const user = allUsers.find((u) => u.id === id);
                      return (
                        <CommonChip
                          key={id}
                          size="sm"
                          label={user?.name || user?.username || id}
                          onRemove={() => setEditForm((f) => ({ ...f, companionIds: f.companionIds.filter((c) => c !== id) }))}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
              <div className={styles.actionButtonsRow}>
                <CommonButton variant="primary" size="md" disabled={saving} onClick={handleSaveEdit}>{saving ? 'Saving...' : 'Save Changes'}</CommonButton>
                <CommonButton variant="secondary" size="md" onClick={() => setEditing(false)}>Cancel</CommonButton>
              </div>
            </div>
          ) : (
            <>
              <section className={rd.panel}>
                <h3 className={rd.panelTitle}>Trip details</h3>
                <dl className={styles.factsGrid}>
                  <div className={rd.fact}><dt>Requested by</dt><dd>{record.created_by} · {formatDate(record.created_at)}</dd></div>
                  <div className={rd.fact}><dt>Purpose</dt><dd>{record.purpose || '—'}{record.purpose === 'Others' && record.purpose_other ? ` — ${record.purpose_other}` : ''}</dd></div>
                  <div className={rd.fact}><dt>Linked client</dt><dd>{record.linked_client || '—'}</dd></div>
                  <div className={rd.fact}><dt>Mode of travel</dt><dd>{record.mode_of_travel ? normalizeModeOfTravel(record.mode_of_travel) : '—'}</dd></div>
                </dl>
                <div className={styles.chipBlock}>
                  <span className={rd.textLabel}>{record.project_names && record.project_names.length > 1 ? 'Projects' : 'Project'}</span>
                  {record.project_names && record.project_names.length > 0 ? (
                    <span className={styles.chips}>{record.project_names.map((name, i) => <span key={i} className={styles.chip}>{name}</span>)}</span>
                  ) : <span className={rd.muted}>None</span>}
                </div>
                {record.travel_suggestion && (
                  <div className={rd.textBlock}>
                    <span className={rd.textLabel}>Employee&apos;s suggestion</span>
                    <p className={rd.text}>{record.travel_suggestion}</p>
                  </div>
                )}
              </section>

              {((record.companion_names && record.companion_names.length > 0) || (record.co_travellers && record.co_travellers.length > 0)) && (
                <section className={rd.panel}>
                  <h3 className={rd.panelTitle}><Users size={16} aria-hidden="true" /> Travelling together</h3>
                  {record.companion_names && record.companion_names.length > 0 && (
                    <div className={styles.chipBlock}>
                      <span className={rd.textLabel}>Companions</span>
                      <span className={styles.chips}>{record.companion_names.map((name, i) => <span key={i} className={styles.personChip}><span className={styles.personInitial}>{name.slice(0, 1).toUpperCase()}</span>{name}</span>)}</span>
                    </div>
                  )}
                  {record.co_travellers && record.co_travellers.length > 0 && (
                    <div className={styles.chipBlock}>
                      <span className={rd.textLabel}>Co-travellers</span>
                      <span className={styles.chips}>
                        {record.co_travellers.map((c, i) => (
                          <span key={i} className={styles.personChip}>
                            <span className={styles.personInitial}>{(c.name || '?').slice(0, 1).toUpperCase()}</span>
                            {c.name}{c.origin && c.destination ? ` · ${c.origin} → ${c.destination}` : ''}
                          </span>
                        ))}
                      </span>
                    </div>
                  )}
                </section>
              )}

              {(record.hotel_accommodation?.required || record.advance_request?.required) && (
                <div className={styles.extrasGrid}>
                  {record.hotel_accommodation?.required && (
                    <section className={rd.panel}>
                      <h3 className={rd.panelTitle}><Hotel size={16} aria-hidden="true" /> Hotel accommodation</h3>
                      <dl className={styles.factsGrid}>
                        <div className={rd.fact}><dt>Check-in</dt><dd>{formatDate(record.hotel_accommodation.checkInDate)}</dd></div>
                        <div className={rd.fact}><dt>Check-out</dt><dd>{formatDate(record.hotel_accommodation.checkOutDate)}</dd></div>
                        <div className={rd.fact}><dt>Preferred area</dt><dd>{record.hotel_accommodation.preferredArea || '—'}</dd></div>
                        <div className={rd.fact}><dt>Suggested hotel</dt><dd>{record.hotel_accommodation.suggestedHotel || '—'}</dd></div>
                        <div className={rd.fact}><dt>Guests</dt><dd>{record.hotel_accommodation.numberOfGuests || '—'}</dd></div>
                      </dl>
                      {record.hotel_accommodation.additionalRequirement && <p className={rd.hint}>Note: {record.hotel_accommodation.additionalRequirement}</p>}
                    </section>
                  )}
                  {record.advance_request?.required && (
                    <section className={rd.panel}>
                      <h3 className={rd.panelTitle}><Wallet size={16} aria-hidden="true" /> Advance request</h3>
                      <strong className={styles.advance}>{formatCurrency(record.advance_request.requestedAmount)}</strong>
                      {record.advance_request.remark && <p className={rd.hint}>{record.advance_request.remark}</p>}
                    </section>
                  )}
                </div>
              )}
            </>
          )}

          {record.booking_details && (
            <section className={`${rd.panel} ${styles.bookingPanel}`}>
              <h3 className={rd.panelTitle}><PlaneTakeoff size={16} aria-hidden="true" /> Booking details</h3>
              <p className={rd.text}>{record.booking_details}</p>
            </section>
          )}

          {(record.ticket_documents.length > 0 || record.hr_documents.length > 0) && (
            <section className={rd.panel}>
              <h3 className={rd.panelTitle}>Documents <span className={rd.count}>{record.ticket_documents.length + record.hr_documents.length}</span></h3>
              {record.ticket_documents.length > 0 && (
                <div className={styles.chipBlock}>
                  <span className={rd.textLabel}>Tickets</span>
                  <ul className={rd.files}>
                    {record.ticket_documents.map((url, i) => {
                      const name = friendlyDocName(url, record, `Ticket${record.ticket_documents.length > 1 ? i + 1 : ''}`);
                      return (
                        <li key={url}>
                          <a className={rd.file} href={url} target="_blank" rel="noreferrer" download={name} title={name}>
                            <span className={rd.fileIcon}><FileText size={15} /></span>
                            <span className={rd.fileName}>{name}</span>
                            <ExternalLink size={14} className={rd.fileOpen} />
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {record.hr_documents.length > 0 && (
                <div className={styles.chipBlock}>
                  <span className={rd.textLabel}>HR documents</span>
                  <ul className={rd.files}>
                    {record.hr_documents.map((url, i) => {
                      const name = friendlyDocName(url, record, `DOC${record.hr_documents.length > 1 ? i + 1 : ''}`);
                      return (
                        <li key={url}>
                          <a className={rd.file} href={url} target="_blank" rel="noreferrer" download={name} title={name}>
                            <span className={rd.fileIcon}><FileText size={15} /></span>
                            <span className={rd.fileName}>{name}</span>
                            <ExternalLink size={14} className={rd.fileOpen} />
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </section>
          )}

        </div>

        <aside className={rd.side}>
          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>Workflow progress</h3>
            <WorkflowStepper steps={buildSteps(record)} />
          </section>
          {/* Approval History — from audit log */}
          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>Approval history <span className={rd.count}>{auditHistory.length}</span></h3>
            {auditHistory.length === 0 ? (
              <div className={styles.mutedNote}>No activity yet.</div>
            ) : (
              <div className={styles.auditScroll}>
                {[...auditHistory].reverse().map((entry) => (
                  <div key={entry.id} className={styles.auditEntry}>
                    <div className={`${styles.auditBar} ${auditActionToneClass(entry.action)}`} />
                    <div className={styles.auditBody}>
                      <div><strong>{auditActionLabel(entry.action)}</strong> by {entry.by}</div>
                      <div className={styles.auditMeta}>{formatDate(entry.at)}{entry.new_status ? ` — Status: ${TRAVEL_STATUS_LABEL[entry.new_status as TravelScheduleStatus] || entry.new_status}` : ''}</div>
                      {entry.remarks && <div className={styles.auditRemark}>&ldquo;{entry.remarks}&rdquo;</div>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>
    </AppShell>
  );
}
