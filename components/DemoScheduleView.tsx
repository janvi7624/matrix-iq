'use client';

import { FormEvent, Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { UserCheck, Wrench, Send, FileText, Eye, CheckCircle2, Ban, Trash2, Plus, Presentation, Pencil, Lock, PartyPopper, ClipboardPen } from 'lucide-react';
import approvalStyles from './demoApproval.module.css';
import { DemoMode, DemoOutcome, DemoPriority, DemoProductLine, DemoRequestStatus, DemoScheduleRecord, DomainKey, QuotationRecord, UserRole } from '@/lib/types';
import { TechnicalRosterEntry } from '@/lib/technicalRoster';
import { TMS_ROLE_KEYS } from '@/lib/tmsConstants';
import { DOMAIN_DISPLAY_NAME } from '@/lib/domainLabels';
import { useDomainLeadLabels } from '@/lib/domainLeads';
import DemoProductPicker from './DemoProductPicker';
import AppShell from './AppShell';
import TeamCheckboxes from './TeamCheckboxes';
import historyStyles from './quotationHistory.module.css';
import calcStyles from './calculator.module.css';
import { nowDatetimeInputValue } from '@/lib/dateHelpers';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import ProjectSelect from './ui/ProjectSelect';
import Button from './ui/Button';
import CommonButton from './ui/CommonButton';
import StatusBadge, { StatusTone } from './ui/StatusBadge';
import { DEMO_STATUS_LABEL, stagesForMode } from '@/lib/demoStages';
import WorkflowStepper, { StepperStep } from './ui/WorkflowStepper';
import { fetchCached } from '@/lib/fetchCached';
import DemoBrief from './DemoBrief';
import DemoOutcomeForm, { isOutcomeDue, isOutcomeOpen } from './DemoOutcomeForm';
import outcomeStyles from './demoOutcome.module.css';
import { demoAddressProblem, parseDemoAddress } from '@/lib/demoAddress';
import briefStyles from './demoBrief.module.css';
import { demoObjectiveProblem } from '@/lib/demoObjective';
import { SkeletonTable } from './ui/Skeleton';
import { fetchList, lastList } from '@/lib/listMemory';
import RowActions from './ui/RowActions';
import Select from '@/components/ui/Select';
import Modal from './ui/Modal';
import Drawer from './ui/Drawer';
import { createPortal } from 'react-dom';
import StatTile from './ui/StatTile';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import TablePager, { usePagination } from './ui/TablePager';
import { RefreshButton } from './ui/ListControls';
import dm from './demoSchedule.module.css';
import { usePersistentFilter } from '@/lib/persistentFilter';


const EMPTY_FORM = {
  projectId: '',
  quotationId: '',
  clientName: '',
  company: '',
  location: '',
  // Site address, sent as parts; the server composes `location` (lib/demoAddress.ts).
  addressLine: '',
  city: '',
  state: '',
  pincode: '',
  mode: 'onsite' as DemoMode,
  productDomains: [] as DomainKey[],
  productsRequired: [] as DemoProductLine[],
  priority: 'medium' as DemoPriority,
  assignedTechnicalPersonId: '',
  technicalMembers: [] as string[],
  scheduledAt: '',
  assignedRep: '',
  demoObjective: '',
  notes: ''
};

// STATUS_LABEL and the two stage chains now live in lib/demoStages.ts so the
// partner portal renders the identical pipeline instead of a second copy
// that drifts. Imported rather than redefined here.
const STATUS_LABEL = DEMO_STATUS_LABEL;

// The sales person can edit their request until Back Office raises a DC
// (app/api/demo-schedule/[id]/revise). Past pending_technical an edit
// resets both approvals and restarts the chain.
const EDITABLE_STATUSES: DemoRequestStatus[] = ['draft', 'pending_technical', 'pending_manager', 'pending_backoffice', 'ready_for_demo'];
const REAPPROVAL_STATUSES: DemoRequestStatus[] = ['pending_manager', 'pending_backoffice', 'ready_for_demo'];

async function apiError(response: Response, fallback: string): Promise<string> {
  const data = await response.json().catch(() => null);
  return (data && typeof data.error === 'string' && data.error) || fallback;
}

const STATUS_TONE: Record<DemoRequestStatus, StatusTone> = {
  draft: 'cancelled',
  pending_technical: 'pending',
  pending_manager: 'pending',
  pending_backoffice: 'pending',
  ready_for_demo: 'confirmed',
  dc_generated: 'confirmed',
  material_dispatched: 'confirmed',
  demo_completed: 'done',
  material_returned: 'done',
  dc_closed: 'done',
  cancelled: 'rejected'
};

// Cancellation can happen from any status and doesn't record which stage it
// was cancelled at, so a cancelled demo gets a plain badge instead of a
// fabricated stepper position.
function buildDemoSteps(record: DemoScheduleRecord): StepperStep[] | null {
  if (record.status === 'cancelled') return null;
  // A virtual demo never goes through Back Office, so showing it four steps it
  // will never reach would make a finished demo look permanently unfinished.
  // Manager approval lands on 'ready_for_demo' instead of 'pending_backoffice'.
  const stages = stagesForMode(record.mode);
  const idx = record.status === 'draft' ? -1 : stages.findIndex((s) => s.key === record.status);
  return stages.map((s, i) => {
    let meta: string | undefined;
    if (s.key === 'pending_manager' && record.technical_approval.decision) {
      meta = `${record.technical_approval.decision} by ${record.technical_approval.decided_by}`;
    } else if ((s.key === 'pending_backoffice' || s.key === 'ready_for_demo') && record.manager_approval.decision) {
      meta = `${record.manager_approval.decision} by ${record.manager_approval.decided_by}`;
    }
    return { key: s.key, label: s.label, state: i <= idx ? 'done' : i === idx + 1 ? 'current' : 'upcoming', meta };
  });
}

const PRIORITY_LABEL: Record<DemoPriority, string> = { low: 'Low', medium: 'Medium', high: 'High' };

const OUTCOME_LABEL: Record<Exclude<DemoOutcome, ''>, string> = {
  successful: 'Successful',
  need_followup: 'Need Follow-up',
  pending_decision: 'Pending Decision',
  cancelled: 'Cancelled'
};

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDateTime(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('en-IN');
  } catch {
    return iso;
  }
}

function TechnicalApprovalForm({ demoId, onDone }: { demoId: string; onDone: (updated: DemoScheduleRecord) => void }) {
  const [availability, setAvailability] = useState<'available' | 'not_available' | ''>('');
  const [remarks, setRemarks] = useState('');
  const [expectedArrivalTime, setExpectedArrivalTime] = useState('');
  const [newScheduledAt, setNewScheduledAt] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function decide(decision: 'approved' | 'rejected' | 'reschedule') {
    setBusy(true);
    try {
      const response = await fetch(`/api/demo-schedule/${demoId}/technical-approval`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, availability, remarks, expectedArrivalTime, newScheduledAt })
      });
      if (!response.ok) throw new Error(String(response.status));
      onDone(await response.json());
    } catch {
      toast.error('Could not save the technical approval decision.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={approvalStyles.panel}>
      <div className={approvalStyles.header}>
        <span className={approvalStyles.headerIcon}><Wrench size={16} /></span>
        <div>
          <h3 className={approvalStyles.title}>Technical availability</h3>
          <p className={approvalStyles.subtitle}>Confirm whether you can attend this demo, then approve, reject or propose a new time.</p>
        </div>
      </div>
      <div className={approvalStyles.body}>
        <div className={approvalStyles.grid}>
          <div className={approvalStyles.field}>
            <span className={approvalStyles.label}>Availability</span>
            <div className={approvalStyles.choice} role="radiogroup" aria-label="Availability">
              <button type="button" role="radio" aria-checked={availability === 'available'} className={`${approvalStyles.choiceBtn} ${availability === 'available' ? approvalStyles.choiceYes : ''}`} onClick={() => setAvailability('available')}>Available</button>
              <button type="button" role="radio" aria-checked={availability === 'not_available'} className={`${approvalStyles.choiceBtn} ${availability === 'not_available' ? approvalStyles.choiceNo : ''}`} onClick={() => setAvailability('not_available')}>Not available</button>
            </div>
          </div>
          <label className={approvalStyles.field}>
            <span className={approvalStyles.label}>Expected arrival time</span>
            <input className={approvalStyles.control} placeholder="e.g. 10:30 AM" value={expectedArrivalTime} onChange={(e) => setExpectedArrivalTime(e.target.value)} />
          </label>
          <label className={approvalStyles.field}>
            <span className={approvalStyles.label}>Reschedule to <span className={approvalStyles.hint}>(only for Reschedule)</span></span>
            <input type="datetime-local" className={approvalStyles.control} min={nowDatetimeInputValue()} value={newScheduledAt} onChange={(e) => setNewScheduledAt(e.target.value)} />
          </label>
        </div>
        <label className={approvalStyles.field}>
          <span className={approvalStyles.label}>Remarks</span>
          <textarea className={approvalStyles.control} rows={2} placeholder="Anything the sales team should know" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </label>
      </div>
      <div className={approvalStyles.footer}>
        <span className={approvalStyles.footerNote}>Pick a new date &amp; time above before choosing Reschedule.</span>
        <Button variant="secondary" loading={busy} onClick={() => decide('reschedule')}>Reschedule</Button>
        <Button variant="danger" icon="✕" loading={busy} loadingLabel="Rejecting…" onClick={() => decide('rejected')}>Reject</Button>
        <Button variant="success" icon="✓" loading={busy} loadingLabel="Approving…" onClick={() => decide('approved')}>Approve</Button>
      </div>
    </div>
  );
}

function ManagerApprovalForm({ demoId, technicalRoster, onDone }: { demoId: string; technicalRoster: TechnicalRosterEntry[]; onDone: (updated: DemoScheduleRecord) => void }) {
  const [remarks, setRemarks] = useState('');
  const [reassignedEngineerId, setReassignedEngineerId] = useState('');
  const [newScheduledAt, setNewScheduledAt] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function decide(decision: 'approved' | 'rejected' | 'modified') {
    setBusy(true);
    try {
      const response = await fetch(`/api/demo-schedule/${demoId}/manager-approval`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, remarks, reassignedEngineerId, newScheduledAt })
      });
      if (!response.ok) throw new Error(String(response.status));
      onDone(await response.json());
    } catch {
      toast.error('Could not save the manager approval decision.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={approvalStyles.panel}>
      <div className={approvalStyles.header}>
        <span className={approvalStyles.headerIcon}><UserCheck size={16} /></span>
        <div>
          <h3 className={approvalStyles.title}>Manager review</h3>
          <p className={approvalStyles.subtitle}>Approve as planned, or change the engineer or time first.</p>
        </div>
      </div>
      <div className={approvalStyles.body}>
        <div className={approvalStyles.grid}>
          <label className={approvalStyles.field}>
            <span className={approvalStyles.label}>Assign different engineer <span className={approvalStyles.hint}>(optional)</span></span>
            <Select value={reassignedEngineerId} onChange={(e) => setReassignedEngineerId(e.target.value)}>
              <option value="">-- Keep as assigned --</option>
              {technicalRoster.map((person) => (
                <option key={person.id} value={person.id}>{person.name}</option>
              ))}
            </Select>
          </label>
          <label className={approvalStyles.field}>
            <span className={approvalStyles.label}>Modify schedule <span className={approvalStyles.hint}>(optional)</span></span>
            <input type="datetime-local" className={approvalStyles.control} min={nowDatetimeInputValue()} value={newScheduledAt} onChange={(e) => setNewScheduledAt(e.target.value)} />
          </label>
        </div>
        <label className={approvalStyles.field}>
          <span className={approvalStyles.label}>Remarks</span>
          <textarea className={approvalStyles.control} rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </label>
      </div>
      <div className={approvalStyles.footer}>
        <Button variant="secondary" loading={busy} onClick={() => decide('modified')}>Save Changes (Modify)</Button>
        <Button variant="danger" icon="✕" loading={busy} loadingLabel="Rejecting…" onClick={() => decide('rejected')}>Reject</Button>
        <Button variant="success" icon="✓" loading={busy} loadingLabel="Approving…" onClick={() => decide('approved')}>Approve</Button>
      </div>
    </div>
  );
}

// Manager Settings — "Sync Manager & Assigned Person Approval". Saved per
// manager; a demo is synced only when every manager who may approve it has
// theirs on, which is why the hint says "your" approval rather than "the".
function ApprovalSyncSetting() {
  const toast = useToast();
  const [state, setState] = useState<{ enabled: boolean; canToggle: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch('/api/demo-schedule/approval-sync')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => setState(json ? { enabled: !!json.enabled, canToggle: !!json.canToggle } : null))
      .catch(() => setState(null));
  }, []);

  if (!state?.canToggle) return null;

  async function toggle(next: boolean) {
    setSaving(true);
    try {
      const response = await fetch('/api/demo-schedule/approval-sync', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next })
      });
      if (!response.ok) {
        toast.error(await apiError(response, 'Could not save this setting. Please try again.'));
        return;
      }
      setState((prev) => (prev ? { ...prev, enabled: next } : prev));
      toast.success(next ? 'Approval sync is on — either you or the assigned person can approve a demo.' : 'Approval sync is off — both approvals are required again.');
    } catch {
      toast.error('Could not save this setting. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={dm.managerSetting}>
      <div className={dm.managerSettingText}>
        <span className={dm.managerSettingTitle}>Sync Manager &amp; Assigned Person Approval</span>
        <span className={dm.managerSettingHint}>
          On: a demo is approved as soon as either you or the assigned person approves it — the other approval is not required.
          Off: both must approve, and the demo stays pending until they have. Rejection always cancels the demo either way.
        </span>
      </div>
      <label className={`${dm.switch} ${state.enabled ? dm.switchOn : ''}`} htmlFor="demo-approval-sync">
        <input
          id="demo-approval-sync"
          type="checkbox"
          role="switch"
          checked={state.enabled}
          disabled={saving}
          onChange={(e) => toggle(e.target.checked)}
        />
        <span className={dm.switchTrack} aria-hidden="true" />
        {state.enabled ? 'On' : 'Off'}
      </label>
    </div>
  );
}

type ManagersByDept = Record<string, { id: string; username: string; name: string }[]>;
type DemoAction = 'technical' | 'manager' | 'complete' | 'submit' | 'report' | null;

// What (if anything) the current user must do on this demo. Drives the
// "Needs my action" filter and the row highlight; mirrors the server gates.
function pendingActionFor(
  record: DemoScheduleRecord,
  currentUser: { username: string; role: UserRole; isPrivileged: boolean },
  technicalRoster: TechnicalRosterEntry[],
  managersByDepartment: ManagersByDept
): DemoAction {
  const isAdminOverride = currentUser.role === 'admin' || currentUser.role === 'superadmin';
  const assigned = technicalRoster.find((p) => p.id === record.assigned_technical_person_id);
  const isAssignedMe = !!assigned && assigned.username === currentUser.username;
  if (record.status === 'pending_technical' && (record.assigned_technical_person_id ? isAssignedMe || isAdminOverride : isAdminOverride)) return 'technical';
  const domainManagers = assigned?.department ? managersByDepartment[assigned.department] || [] : [];
  // Demo Approval Sync: with it on, the manager's turn does not wait for the
  // assigned person, so a pending_technical demo is already theirs to act on.
  const managerStageOpen = record.status === 'pending_manager' || (record.status === 'pending_technical' && record.approval_sync === true);
  if (managerStageOpen && (domainManagers.length ? domainManagers.some((m) => m.username === currentUser.username) || isAdminOverride : currentUser.isPrivileged)) return 'manager';
  if ((record.status === 'material_dispatched' || record.status === 'ready_for_demo') && isAssignedMe) return 'complete';
  if (record.status === 'draft' && record.created_by === currentUser.username) return 'submit';
  // The demo has happened and its sales person has not said how it went.
  if (isOutcomeOpen(record) && !record.outcome && (record.created_by === currentUser.username || record.assigned_rep === currentUser.username)) return 'report';
  return null;
}

const ACTION_LABEL: Record<Exclude<DemoAction, null>, string> = {
  technical: 'Your response needed',
  manager: 'Your approval needed',
  complete: 'Mark done after the demo',
  submit: 'Draft — submit it',
  report: 'Fill the demo report'
};

function DemoRow({
  record,
  currentUser,
  technicalRoster,
  managersByDepartment,
  onCancel,
  onSubmitDraft,
  onEdit,
  onFillReport,
  initiallyOpen,
  onAssignTechnical,
  onMarkCompleted,
  onDelete,
  onApprovalDone
}: {
  record: DemoScheduleRecord;
  currentUser: { username: string; role: UserRole; isPrivileged: boolean };
  technicalRoster: TechnicalRosterEntry[];
  managersByDepartment: Record<string, { id: string; username: string; name: string }[]>;
  onCancel: (id: string) => void;
  onSubmitDraft: (id: string) => void;
  onEdit: (record: DemoScheduleRecord) => void;
  /** Opens the big "How did the demo go?" pop-up for this demo. */
  onFillReport: (id: string) => void;
  /** Arrived via /demo-schedule?open=<id> (a notification) — start with the details panel open. */
  initiallyOpen?: boolean;
  onAssignTechnical: (id: string, technicalPersonId: string) => void;
  onMarkCompleted: (id: string) => void;
  onDelete: (id: string) => void;
  onApprovalDone: (updated: DemoScheduleRecord) => void;
}) {
  // Role Management's isPrivileged flag, resolved server-side — NOT
  // re-derived from role name, since an admin can toggle a role's
  // privileged status independently of what the role is called.
  const isPrivileged = currentUser.isPrivileged;
  const isTechnical = currentUser.role === 'engineer' || isPrivileged;
  const isOwner = record.created_by === currentUser.username;

  // Strict routing: once a real person is assigned, only they (or an
  // admin/superadmin override) can act on the technical step — nobody else,
  // not even a manager or another technical-role account. An unassigned
  // demo requires the admin/superadmin override too (matches
  // app/api/demo-schedule/[id]/technical-approval/route.ts exactly, so this
  // button never shows when the action would actually be rejected
  // server-side). The manager step keeps its own domain-manager-or-override
  // rule, unaffected.
  const isAdminOverride = currentUser.role === 'admin' || currentUser.role === 'superadmin';
  const assignedRosterEntry = technicalRoster.find((p) => p.id === record.assigned_technical_person_id);
  const canActTechnical = record.assigned_technical_person_id
    ? assignedRosterEntry?.username === currentUser.username || isAdminOverride
    : isAdminOverride;
  const domainManagers = assignedRosterEntry?.department ? managersByDepartment[assignedRosterEntry.department] || [] : [];
  const canActManager = domainManagers.length ? domainManagers.some((m) => m.username === currentUser.username) || isAdminOverride : isPrivileged;
  // Mirrors pendingActionFor / the manager-approval route: sync lets the
  // manager decide while the demo is still awaiting the assigned person.
  const managerStageOpen = record.status === 'pending_manager' || (record.status === 'pending_technical' && record.approval_sync === true);
  const [expanded, setExpanded] = useState(!!initiallyOpen);
  const [saving, setSaving] = useState(false);
  const outcomeOpen = isOutcomeOpen(record);
  const canReport = isOwner || record.assigned_rep === currentUser.username || isPrivileged;

  const myAction = pendingActionFor(record, currentUser, technicalRoster, managersByDepartment);

  return (
    <>
      <tr onClick={(e) => { if (!(e.target as HTMLElement).closest('button, a, input, select, textarea, [role="menu"]')) setExpanded(true); }} style={{ cursor: 'pointer', ...(myAction ? { boxShadow: 'inset 3px 0 0 var(--mx-brand, #dc2626)', background: 'var(--mx-brand-subtle, rgba(220,38,38,0.05))' } : {}) }}>
        <td>
          <button type="button" title="Open the full demo brief" className={historyStyles.toggleBtn} onClick={() => setExpanded(true)}>+</button>
        </td>
        <td>{formatDateTime(record.scheduled_at)}</td>
        <td>
          <strong>{record.client_name}</strong>{record.company ? ` (${record.company})` : ''}
          {record.demo_objective && (
            <div className={calcStyles.small} title={record.demo_objective} style={{ marginTop: 3, color: 'var(--mx-ink-muted)' }}>
              <span style={{ fontWeight: 600, color: 'var(--mx-ink)' }}>Objective:</span>{' '}
              {record.demo_objective.length > 70 ? record.demo_objective.slice(0, 70) + '…' : record.demo_objective}
            </div>
          )}
          {myAction && (
            <span className={briefStyles.tag} style={{ marginTop: 4, background: 'var(--mx-brand, #dc2626)', color: '#fff', textTransform: 'none' }}>
              ● {ACTION_LABEL[myAction]}
            </span>
          )}
        </td>
        <td>
          {record.product_domains.length ? record.product_domains.map((d) => DOMAIN_DISPLAY_NAME[d]).join(', ') : '-'}
          {record.products_required.length > 0 && (
            <div className={calcStyles.small}>{record.products_required.map((p) => `${p.product} ×${p.quantity}`).join(', ')}</div>
          )}
        </td>
        <td>{PRIORITY_LABEL[record.priority]}</td>
        <td>
          {record.assigned_technical_person || (
            record.status === 'pending_technical'
              ? <span className={briefStyles.tag} style={{ background: 'var(--mx-danger-subtle, #fee2e2)', color: 'var(--mx-danger, #b91c1c)', textTransform: 'none' }} title="Nobody can approve this until a technical person is assigned">⚠ Not assigned — nobody can approve</span>
              : '-'
          )}
        </td>
        <td>
          <StatusBadge tone={STATUS_TONE[record.status]} label={STATUS_LABEL[record.status]} />
          {/* A partner request arrives as a draft owned by their relationship
              manager, which otherwise looks identical to that person's own
              abandoned draft. Saying where it came from is what turns it
              into something actionable. */}
          {record.partner_name && (
            <div className={calcStyles.small}>
              <strong>Partner request</strong> — {record.partner_name}
            </div>
          )}
          {record.outcome && <div className={calcStyles.small}>Outcome: {OUTCOME_LABEL[record.outcome]}</div>}
        </td>
        <td>{record.created_by_name || record.created_by}</td>
        <td>
          <div className={historyStyles.actionGroupButtons}>
          {(record.status === 'draft' || (record.status === 'pending_technical' && !record.assigned_technical_person_id)) && (isOwner || isPrivileged) && (
            <>
              {/* The sales person assigns the technical person before this
                  goes for approval — a partner can never pick one (see the
                  PATCH guard in app/api/demo-schedule/[id]). Shown inline so
                  the whole action is one row, not a trip to another screen. */}
              <Select dropdownSize="sm" auto
                value={record.assigned_technical_person_id || ''}
                onChange={(e) => onAssignTechnical(record.id, e.target.value)}
                aria-label="Assign technical person"
              >
                <option value="">— Assign technical person —</option>
                {technicalRoster.map((person) => (
                  <option key={person.id} value={person.id}>{person.name || person.username}</option>
                ))}
              </Select>
            </>
          )}
          {/* The one thing the sales person has to do after a demo — a big,
              labelled button on the row itself, not hidden in a menu. */}
          {myAction === 'report' && (
            <CommonButton size="sm" variant="primary" leadingIcon={<ClipboardPen />} onClick={() => onFillReport(record.id)}>
              Fill report
            </CommonButton>
          )}
          {/* A virtual demo has no dispatch to wait for, so it becomes
              completable as soon as the manager has approved it. */}
          <RowActions
            label={`Actions for demo ${record.client_name || record.id}`}
            actions={[
              {
                key: 'report',
                label: record.outcome ? 'Update demo report' : 'Fill demo report',
                icon: <ClipboardPen />,
                hidden: !(isOutcomeOpen(record) && canReport),
                onClick: () => onFillReport(record.id)
              },
              {
                key: 'edit',
                label: REAPPROVAL_STATUSES.includes(record.status) ? 'Edit request (needs re-approval)' : 'Edit request',
                icon: <Pencil />,
                hidden: !(EDITABLE_STATUSES.includes(record.status) && (isOwner || isPrivileged)),
                onClick: () => onEdit(record)
              },
              { key: 'submit', label: 'Submit for Approval', icon: <Send />, variant: 'primary', hidden: !(record.status === 'draft' && isOwner), onClick: () => onSubmitDraft(record.id) },
              { key: 'generate-dc', label: 'Generate DC', icon: <FileText />, variant: 'primary', hidden: record.status !== 'pending_backoffice', href: `/backoffice?demoId=${record.id}` },
              {
                key: 'view-dc',
                label: 'View DC',
                icon: <Eye />,
                hidden: !(record.status === 'dc_generated' || record.status === 'material_dispatched' || record.status === 'material_returned'),
                href: `/backoffice?demoId=${record.id}`
              },
              {
                key: 'complete',
                label: 'Mark Demo Completed',
                icon: <CheckCircle2 />,
                variant: 'success',
                hidden: !((record.status === 'material_dispatched' || record.status === 'ready_for_demo') && (isTechnical || currentUser.role === 'backoffice')),
                onClick: () => onMarkCompleted(record.id)
              },
              {
                key: 'cancel',
                label: 'Cancel demo',
                icon: <Ban />,
                hidden: !(!['cancelled', 'dc_closed', 'material_returned', 'demo_completed'].includes(record.status) && (isOwner || isPrivileged)),
                onClick: () => onCancel(record.id)
              },
              { key: 'delete', label: 'Delete', icon: <Trash2 />, destructive: true, hidden: !isPrivileged, onClick: () => onDelete(record.id) }
            ]}
          />
          </div>
        </td>
      </tr>

      {record.status === 'pending_technical' && canActTechnical && (
        <tr>
          <td colSpan={9}>
            <div className={historyStyles.wideCellPin}>
              <div style={{ display: 'grid', gap: 12 }}>
                <DemoBrief record={record} />
                <TechnicalApprovalForm demoId={record.id} onDone={onApprovalDone} />
              </div>
            </div>
          </td>
        </tr>
      )}
      {managerStageOpen && canActManager && (
        <tr>
          <td colSpan={9}>
            <div className={historyStyles.wideCellPin}>
              <div style={{ display: 'grid', gap: 12 }}>
                <DemoBrief record={record} compact />
                <ManagerApprovalForm demoId={record.id} technicalRoster={technicalRoster} onDone={onApprovalDone} />
              </div>
            </div>
          </td>
        </tr>
      )}

      {expanded && typeof document !== 'undefined' && createPortal(
        <Drawer
          title={<>{record.client_name}{record.company ? ` · ${record.company}` : ''}</>}
          ariaLabel="Demo details"
          onClose={() => setExpanded(false)}
          size="lg"
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setExpanded(false)}>Close</CommonButton>
              {outcomeOpen && canReport && (
                <CommonButton type="submit" form={`demo-outcome-${record.id}`} variant="primary" loading={saving} loadingLabel="Saving…">
                  {record.outcome ? 'Update report' : 'Save report'}
                </CommonButton>
              )}
            </>
          }
        >
           <div className={dm.drawerStack}>
            {/* Already shown above the approval form when one is open. */}
            {!(record.status === 'pending_technical' && canActTechnical) && !(managerStageOpen && canActManager) && (
              <DemoBrief record={record} />
            )}
            {(() => {
              const steps = buildDemoSteps(record);
              return steps ? (
                <section className={dm.drawerSection}>
                  <h4 className={dm.drawerSectionTitle}>Workflow progress</h4>
                  <div className={dm.drawerScrollX}><WorkflowStepper steps={steps} /></div>
                </section>
              ) : null;
            })()}
            {(record.technical_approval.decision || record.manager_approval.decision) && (
            <section className={dm.drawerSection}>
              <h4 className={dm.drawerSectionTitle}>Approvals</h4>
              <div className={dm.drawerApprovals}>
            {record.technical_approval.decision && (
              <div className={`${calcStyles.field} ${calcStyles.mb8}`}>
                <label className={calcStyles.label}>Technical approval</label>
                <div className={calcStyles.small}>
                  {record.technical_approval.decision}{record.technical_approval.synced ? ' automatically (approval sync)' : ''} by {record.technical_approval.decided_by} — {record.technical_approval.availability || 'n/a'}
                  {record.technical_approval.expected_arrival_time ? `, ETA ${record.technical_approval.expected_arrival_time}` : ''}
                  {record.technical_approval.remarks ? `. ${record.technical_approval.remarks}` : ''}
                </div>
              </div>
            )}
            {record.manager_approval.decision && (
              <div className={`${calcStyles.field} ${calcStyles.mb8}`}>
                <label className={calcStyles.label}>Manager approval</label>
                <div className={calcStyles.small}>
                  {record.manager_approval.decision}{record.manager_approval.synced ? ' automatically (approval sync)' : ''} by {record.manager_approval.decided_by}
                  {record.manager_approval.reassigned_engineer ? `, reassigned to ${record.manager_approval.reassigned_engineer}` : ''}
                  {record.manager_approval.remarks ? `. ${record.manager_approval.remarks}` : ''}
                </div>
              </div>
            )}
              </div>
            </section>
            )}
            <section className={dm.drawerSection}>
              <h4 className={dm.drawerSectionTitle}>Demo outcome &amp; report</h4>
              {!outcomeOpen ? (
                <div className={outcomeStyles.locked}>
                  <Lock size={18} />
                  <div>
                    <strong>Opens after the demo</strong>
                    {record.status === 'cancelled'
                      ? 'This demo was cancelled — there is no outcome to report.'
                      : 'Once the demo is marked completed you can log how it went. When the DC is closed you will be asked for it automatically.'}
                  </div>
                </div>
              ) : canReport ? (
                <DemoOutcomeForm
                  record={record}
                  formId={`demo-outcome-${record.id}`}
                  onBusyChange={setSaving}
                  onSaved={onApprovalDone}
                />
              ) : (
                <div className={outcomeStyles.locked}>
                  <div>
                    <strong>{record.outcome ? OUTCOME_LABEL[record.outcome] : 'Not reported yet'}</strong>
                    {record.suggested_next_action || 'The sales person fills this in after the demo.'}
                  </div>
                </div>
              )}
            </section>
           </div>
        </Drawer>,
        document.body
      )}
    </>
  );
}

function DemoScheduleContent({ currentUser }: { currentUser: { username: string; role: UserRole; isPrivileged: boolean } }) {
  // TMS accounts (technical-manager/team-lead/engineer/technician) can see
  // this queue but not submit new requests — matches the server-side gate
  // in app/api/demo-schedule/route.ts's POST.
  const canCreate = !(TMS_ROLE_KEYS as readonly string[]).includes(currentUser.role);
  const searchParams = useSearchParams();
  const [records, setRecords] = useState<DemoScheduleRecord[]>([]);
  const [projectQuotations, setProjectQuotations] = useState<QuotationRecord[]>([]);
  const [technicalRoster, setTechnicalRoster] = useState<TechnicalRosterEntry[]>([]);
  const [managersByDepartment, setManagersByDepartment] = useState<Record<string, { id: string; username: string; name: string }[]>>({});
  const [loaded, setLoaded] = useState(false);
  const domainLeadLabels = useDomainLeadLabels();
  const [status, setStatus] = useState('Loading...');
  const [form, setForm] = useState({ ...EMPTY_FORM, projectId: searchParams.get('projectId') || '' });
  const [creating, setCreating] = useState(false);
  // Set while the request form is editing an existing demo instead of creating one.
  const [editing, setEditing] = useState<DemoScheduleRecord | null>(null);
  const toast = useToast();
  const confirm = useConfirm();
  const [view, setView] = usePersistentFilter<'action' | 'upcoming' | 'done' | 'all'>('demoSchedule.list.view', 'all');

  const actionOf = (r: DemoScheduleRecord) => pendingActionFor(r, currentUser, technicalRoster, managersByDepartment);
  const actionCount = records.filter((r) => actionOf(r)).length;
  const DONE: string[] = ['demo_completed', 'material_returned', 'dc_closed', 'cancelled'];
  const visible = records
    .filter((r) =>
      view === 'action' ? !!actionOf(r) : view === 'upcoming' ? !DONE.includes(r.status) && r.status !== 'draft' : view === 'done' ? DONE.includes(r.status) : true
    )
    // Anything waiting on me first, then the soonest demo.
    .sort((a, b) => Number(!!actionOf(b)) - Number(!!actionOf(a)) || (a.scheduled_at || '').localeCompare(b.scheduled_at || ''));


  async function load() {
    setStatus('Loading...');
    const last = lastList<DemoScheduleRecord[]>('/api/demo-schedule');
    if (last) {
      setRecords(last);
      setLoaded(true);
    }
    try {
      const data = await fetchList<DemoScheduleRecord[]>('/api/demo-schedule');
      setRecords(data);
      setStatus(data.length ? `${data.length} demo${data.length === 1 ? '' : 's'} found.` : '');
      setLoaded(true);
    } catch {
      setStatus('Could not reach the demo schedule API. Try refreshing.');
    }
  }

  useEffect(() => {
    load();
    fetchCached('/api/technical-roster')
      .then((data: TechnicalRosterEntry[]) => setTechnicalRoster(data))
      .catch(() => setTechnicalRoster([]));
    fetchCached('/api/departments/managers')
      .then((data: Record<string, { id: string; username: string; name: string }[]>) => setManagersByDepartment(data))
      .catch(() => setManagersByDepartment({}));
  }, []);

  // Prefill (company/location/clientName) now happens directly in
  // ProjectSelect's onChange from the full record it already has — this
  // effect only needs the project's quotations, which aren't part of that
  // record.
  useEffect(() => {
    if (!form.projectId) {
      setProjectQuotations([]);
      return;
    }
    fetch(`/api/projects/${form.projectId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => setProjectQuotations(json?.quotations || []))
      .catch(() => setProjectQuotations([]));
  }, [form.projectId]);


  async function handleCreate(e: FormEvent, submit: boolean) {
    e.preventDefault();
    if (!form.projectId || !form.clientName.trim() || !form.scheduledAt) {
      toast.error('Project, client name, and scheduled date/time are required.');
      return;
    }
    const goesForApproval = editing ? editing.status !== 'draft' : submit;
    if (goesForApproval) {
      const problem =
        (form.mode !== 'virtual' && demoAddressProblem(form)) ||
        (form.productsRequired.filter((l) => l.product.trim()).length === 0 && 'Add the products going for the demo (product + quantity) — not in "Demo objective".') ||
        (!form.assignedTechnicalPersonId && 'Choose the technical person — they are the one who approves this demo.') ||
        demoObjectiveProblem(form.demoObjective);
      if (problem) {
        toast.error(problem);
        return;
      }
    }
    if (editing && REAPPROVAL_STATUSES.includes(editing.status)) {
      const ok = await confirm({ message: 'This demo is already approved. Saving your changes resets the approvals and sends it back for technical approval, then manager approval again. Continue?' });
      if (!ok) return;
    }
    setCreating(true);
    try {
      const response = editing
        ? await fetch(`/api/demo-schedule/${editing.id}/revise`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(form)
          })
        : await fetch('/api/demo-schedule', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...form, submit })
          });
      if (!response.ok) {
        toast.error(await apiError(response, 'Could not save this demo request. Please try again.'));
        return;
      }
      if (editing) toast.success(editing.status === 'draft' ? 'Draft updated.' : 'Changes saved — sent to the technical person for approval.');
      setForm(EMPTY_FORM);
      setEditing(null);
      setShowForm(false);
      await load();
    } catch {
      toast.error('Could not save this demo request. Please try again.');
    } finally {
      setCreating(false);
    }
  }

  async function patchRecord(id: string, patch: Record<string, unknown>) {
    try {
      const response = await fetch(`/api/demo-schedule/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      if (!response.ok) {
        toast.error(await apiError(response, 'Could not update this request. Please try again.'));
        return;
      }
      const updated: DemoScheduleRecord = await response.json();
      setRecords((prev) => prev.map((r) => (r.id === id ? updated : r)));
    } catch {
      toast.error('Could not update this request. Please try again.');
    }
  }

  function handleEdit(record: DemoScheduleRecord) {
    setForm({
      projectId: record.project_id || '',
      quotationId: record.quotation_id || '',
      clientName: record.client_name || '',
      company: record.company || '',
      location: record.location || '',
      ...parseDemoAddress(record.location || ''),
      mode: record.mode === 'virtual' ? 'virtual' : 'onsite',
      productDomains: record.product_domains || [],
      productsRequired: record.products_required || [],
      priority: record.priority || 'medium',
      assignedTechnicalPersonId: record.assigned_technical_person_id || '',
      technicalMembers: record.technical_members || [],
      // datetime-local wants "YYYY-MM-DDTHH:mm" in local time.
      scheduledAt: record.scheduled_at ? toLocalInput(record.scheduled_at) : '',
      assignedRep: record.assigned_rep || '',
      demoObjective: record.demo_objective || '',
      notes: record.notes || ''
    });
    setEditing(record);
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    if (editing) {
      setEditing(null);
      setForm(EMPTY_FORM);
    }
  }

  function handleSubmitDraft(id: string) {
    patchRecord(id, { status: 'pending_technical' });
  }

  // Assigning the technical person on a draft. The server re-checks that the
  // caller is this demo's sales owner — see app/api/demo-schedule/[id].
  function handleAssignTechnical(id: string, technicalPersonId: string) {
    patchRecord(id, { assignedTechnicalPersonId: technicalPersonId });
  }

  async function handleCancel(id: string) {
    if (!(await confirm({ message: 'Cancel this demo request?' }))) return;
    patchRecord(id, { status: 'cancelled' });
  }

  function handleMarkCompleted(id: string) {
    patchRecord(id, { status: 'demo_completed' });
  }

  function handleApprovalDone(updated: DemoScheduleRecord) {
    setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
  }

  async function handleDelete(id: string) {
    if (!(await confirm({ message: 'Delete this demo request? This cannot be undone.', danger: true }))) return;
    try {
      const response = await fetch(`/api/demo-schedule/${id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(String(response.status));
      setRecords((prev) => prev.filter((r) => r.id !== id));
    } catch {
      toast.error('Could not delete this demo request.');
    }
  }

  // ---- "How did the demo go?" pop-up ----
  // Raised once a demo is over end-to-end (DC closed, or a virtual demo
  // marked done) and its sales person still has not logged the outcome.
  // "Remind me later" only skips it for this visit — it comes back next time.
  const [outcomeSkipped, setOutcomeSkipped] = useState<string[]>([]);
  const [outcomeSaving, setOutcomeSaving] = useState(false);
  const outcomeQueue = records.filter(
    (r) => isOutcomeDue(r) && (r.created_by === currentUser.username || r.assigned_rep === currentUser.username) && !outcomeSkipped.includes(r.id)
  );
  // A specific demo picked by the user (row button / banner / ?report=<id>
  // from the notification) wins over the automatic queue.
  const [reportFor, setReportFor] = useState<string | null>(() => searchParams.get('report'));
  const pickedReport = reportFor ? records.find((r) => r.id === reportFor && isOutcomeOpen(r)) : undefined;
  const outcomeFor = pickedReport || outcomeQueue[0];
  const openParam = searchParams.get('open');
  // Every demo of mine that has happened and still has no report — for the banner.
  const reportsToFill = records.filter(
    (r) => isOutcomeOpen(r) && !r.outcome && (r.created_by === currentUser.username || r.assigned_rep === currentUser.username)
  );
  function closeOutcomePopup(id: string) {
    setOutcomeSkipped((ids) => [...ids, id]);
    setReportFor(null);
  }

  // ---- List: counts as tiles, search, paged ----
  const [search, setSearch] = usePersistentFilter('demoSchedule.list.search', '');
  // Arriving with ?projectId= (from a project or site visit) opens the form.
  const [showForm, setShowForm] = useState(() => canCreate && Boolean(searchParams.get('projectId')));
  const upcomingCount = records.filter((r) => !DONE.includes(r.status) && r.status !== 'draft').length;
  const doneCount = records.filter((r) => DONE.includes(r.status)).length;
  const q = search.trim().toLowerCase();
  const shown = q
    ? visible.filter((r) => `${r.client_name || ''} ${r.company || ''} ${r.created_by || ''} ${r.location || ''}`.toLowerCase().includes(q))
    : visible;
  const pager = usePagination(shown, 25);
  const pickView = (next: typeof view) => setView(next);

  return (
    <AppShell fillPage title="Demo Schedule" subtitle="Request a demo — technical availability, then manager approval, then Back Office handles materials.">
        {loaded && reportsToFill.length > 0 && (
          <div className={dm.reportBanner} role="status">
            <span className={dm.reportBannerIcon}><ClipboardPen size={22} /></span>
            <div className={dm.reportBannerText}>
              <strong>
                {reportsToFill.length === 1 ? '1 demo is waiting for your report' : `${reportsToFill.length} demos are waiting for your report`}
              </strong>
              <span>
                {reportsToFill.slice(0, 3).map((r) => r.client_name).join(', ')}
                {reportsToFill.length > 3 ? ` and ${reportsToFill.length - 3} more` : ''} — tell us how it went. Takes 1 minute.
              </span>
            </div>
            <CommonButton variant="primary" leadingIcon={<ClipboardPen />} onClick={() => { setOutcomeSkipped([]); setReportFor(reportsToFill[0].id); }}>
              Fill report now
            </CommonButton>
          </div>
        )}

        <ApprovalSyncSetting />

        <div className={dm.statRow}>
          <StatTile label="All demos" value={loaded ? records.length : '…'} onClick={() => pickView('all')} active={view === 'all'} />
          <StatTile label="Needs my action" value={loaded ? actionCount : '…'} tone={actionCount ? 'danger' : 'default'} onClick={() => pickView('action')} active={view === 'action'} />
          <StatTile label="Upcoming" value={loaded ? upcomingCount : '…'} tone="info" onClick={() => pickView('upcoming')} active={view === 'upcoming'} />
          <StatTile label="Completed" value={loaded ? doneCount : '…'} tone="success" onClick={() => pickView('done')} active={view === 'done'} />
        </div>

        <FilterBar>
          <SearchInput value={search} onChange={(v) => setSearch(v)} placeholder="Search client, company, location, requested by…" />
          <RefreshButton onRefresh={load} loading={status === 'Loading...'} label="Refresh demos" pushRight />
          {canCreate && (
            <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => { setEditing(null); setForm({ ...EMPTY_FORM }); setShowForm(true); }}>
              Request a demo
            </CommonButton>
          )}
        </FilterBar>

        {!loaded && status === 'Loading...' ? (
          <SkeletonTable columns={9} rows={6} />
        ) : !loaded ? (
          <ErrorState message={status} onRetry={load} />
        ) : (
          <>
            <div className={historyStyles.tableWrap}>
            <table className={historyStyles.table}>
              <thead>
                <tr>
                  <th></th>
                  <th>Scheduled</th>
                  <th>Client</th>
                  <th>Domain(s) / Products</th>
                  <th>Priority</th>
                  <th>Assigned Technical</th>
                  <th>Status</th>
                  <th>Requested By</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 ? (
                  <tr>
                    <td colSpan={9}>
                      <EmptyState
                        icon={Presentation}
                        title={records.length === 0 ? 'No demo requests yet' : view === 'action' && !q ? 'Nothing is waiting on you right now 🎉' : 'No demos in this view'}
                        message={records.length === 0 ? 'Request a demo to start the approval flow.' : 'Try another view or clear the search.'}
                        action={records.length === 0 && canCreate ? <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setShowForm(true)}>Request a demo</CommonButton> : undefined}
                      />
                    </td>
                  </tr>
                ) : (
                  pager.rows.map((r) => (
                    <DemoRow
                      key={r.id}
                      record={r}
                      currentUser={currentUser}
                      technicalRoster={technicalRoster}
                      managersByDepartment={managersByDepartment}
                      onCancel={handleCancel}
                      onSubmitDraft={handleSubmitDraft}
                      onEdit={handleEdit}
                      onFillReport={(id) => setReportFor(id)}
                      initiallyOpen={openParam === r.id}
                      onAssignTechnical={handleAssignTechnical}
                      onMarkCompleted={handleMarkCompleted}
                      onDelete={handleDelete}
                      onApprovalDone={handleApprovalDone}
                    />
                  ))
                )}
              </tbody>
            </table>
            </div>
            <TablePager {...pager.props} noun="demos" />
          </>
        )}

        {outcomeFor && !showForm && (
          <Modal
            key={outcomeFor.id}
            title="Demo outcome"
            ariaLabel="Log the demo outcome"
            size="wide"
            dismissible={!outcomeSaving}
            onClose={() => closeOutcomePopup(outcomeFor.id)}
            footer={
              <>
                <CommonButton variant="ghost" disabled={outcomeSaving} onClick={() => closeOutcomePopup(outcomeFor.id)}>
                  Remind me later
                </CommonButton>
                <CommonButton type="submit" form={`demo-outcome-popup-${outcomeFor.id}`} variant="primary" loading={outcomeSaving} loadingLabel="Saving…">
                  Save outcome
                </CommonButton>
              </>
            }
          >
            <div className={outcomeStyles.promptHead}>
              <span className={outcomeStyles.promptIcon}><PartyPopper size={22} /></span>
              <div>
                <p className={outcomeStyles.promptTitle}>
                  {outcomeFor.client_name}{outcomeFor.company ? ` · ${outcomeFor.company}` : ''} — demo is done
                </p>
                <p className={outcomeStyles.promptSub}>
                  {outcomeFor.status === 'dc_closed' ? 'Material is back and the DC is closed' : 'The demo was marked completed'} ({formatDateTime(outcomeFor.scheduled_at)}).
                  Tell us how it went so the deal keeps moving.
                </p>
              </div>
              {outcomeQueue.length > 1 && <span className={outcomeStyles.promptCount}>1 of {outcomeQueue.length}</span>}
            </div>
            <DemoOutcomeForm
              record={outcomeFor}
              formId={`demo-outcome-popup-${outcomeFor.id}`}
              onBusyChange={setOutcomeSaving}
              onSaved={(updated) => { setReportFor(null); handleApprovalDone(updated); }}
            />
          </Modal>
        )}

        {canCreate && showForm && (
          <Modal
            title={editing ? 'Edit demo request' : 'Request a demo'}
            ariaLabel={editing ? 'Edit demo request' : 'Request a demo'}
            size="wide"
            onClose={closeForm}
            dismissible={!creating}
            footer={
              <>
                <CommonButton variant="ghost" disabled={creating} onClick={closeForm}>
                  Cancel
                </CommonButton>
                {editing ? (
                  <CommonButton type="submit" form="demo-request-form" variant="primary" loading={creating} loadingLabel="Saving…">
                    {editing.status === 'draft' ? 'Save draft' : 'Save & send for approval'}
                  </CommonButton>
                ) : (
                  <>
                    <CommonButton variant="secondary" disabled={creating} onClick={(e) => handleCreate(e, false)}>
                      Save as Draft
                    </CommonButton>
                    <CommonButton type="submit" form="demo-request-form" variant="primary" loading={creating} loadingLabel="Sending…">
                      Submit for Technical Approval
                    </CommonButton>
                  </>
                )}
              </>
            }
          >
          <form id="demo-request-form" onSubmit={(e) => handleCreate(e, true)}>
          {editing && editing.status !== 'draft' && (
            <div className={dm.editNotice} role="note">
              {REAPPROVAL_STATUSES.includes(editing.status)
                ? <><strong>Already approved.</strong> Saving changes resets the technical and manager approvals — the request goes through the full approval cycle again.</>
                : <><strong>Waiting for technical approval.</strong> Your changes go straight to the technical person you choose below.</>}
            </div>
          )}
          <div className={`${calcStyles.row} ${calcStyles.columns}`}>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Project *</label>
              {editing ? (<input className={calcStyles.formControl} value={editing.company ? `${editing.company} — linked project (cannot change)` : 'Linked project (cannot change)'} readOnly disabled />) : (<ProjectSelect
                value={form.projectId}
                required
                onChange={(projectId, project) =>
                  setForm((f) => ({
                    ...f,
                    projectId,
                    quotationId: '',
                    company: project?.company || f.company,
                    addressLine: f.addressLine || project?.address || '',
                    clientName: project?.client_name || f.clientName
                  }))
                }
              />)}
            </div>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Quotation</label>
              <Select value={form.quotationId} onChange={(e) => setForm((f) => ({ ...f, quotationId: e.target.value }))} disabled={!form.projectId}>
                <option value="">-- None / not linked yet --</option>
                {projectQuotations.map((q) => (
                  <option key={q.id} value={q.id}>{q.quotation_number} — ₹{q.total.toLocaleString('en-IN')}</option>
                ))}
              </Select>
            </div>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Client name *</label>
              <input className={calcStyles.formControl} value={form.clientName} onChange={(e) => setForm((f) => ({ ...f, clientName: e.target.value }))} required />
            </div>
          </div>
          <div className={`${calcStyles.row} ${calcStyles.columns}`}>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Company</label>
              <input className={calcStyles.formControl} value={form.company} onChange={(e) => setForm((f) => ({ ...f, company: e.target.value }))} />
            </div>
            {/* Decides the whole rest of the pipeline: an onsite demo needs a
                delivery challan, dispatch and return; a virtual one needs none
                of it and is done once the demo has happened. */}
            <div className={calcStyles.field}>
              <label className={calcStyles.label} htmlFor="demo-mode">How is the demo given?</label>
              <Select
                id="demo-mode"
                value={form.mode}
                onChange={(e) => setForm((f) => ({ ...f, mode: e.target.value as DemoMode }))}
              >
                <option value="onsite">At the client&apos;s site — equipment is sent</option>
                <option value="virtual">Virtual / online — nothing is sent</option>
              </Select>
              <span className={calcStyles.small}>
                {form.mode === 'virtual'
                  ? 'No delivery challan, dispatch or material return. Approved by the manager, then marked done after the demo.'
                  : 'Goes to Back Office for a delivery challan after approval.'}
              </span>
            </div>
          </div>

          {/* Back Office ships material and raises the DC from this, so an
              on-site demo needs the full address — a city name alone is not
              enough. Virtual demos only need the city. */}
          <fieldset className={dm.addressBox}>
            <legend className={dm.addressLegend}>
              {form.mode === 'virtual' ? 'Client location' : 'Demo site address *'}
              <span>{form.mode === 'virtual' ? 'Optional for a virtual demo' : 'Where the material is delivered — Back Office uses this for the challan'}</span>
            </legend>
            <div className={calcStyles.field}>
              <label className={calcStyles.label} htmlFor="demo-address">Address (building, street, area){form.mode !== 'virtual' && ' *'}</label>
              <textarea
                id="demo-address"
                className={calcStyles.formControl}
                rows={2}
                placeholder="e.g. 4th floor, L&T Knowledge City, NH-8, Ajwa-Waghodia Crossing"
                value={form.addressLine}
                onChange={(e) => setForm((f) => ({ ...f, addressLine: e.target.value }))}
              />
            </div>
            <div className={dm.addressGrid}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="demo-city">City{form.mode !== 'virtual' && ' *'}</label>
                <input id="demo-city" className={calcStyles.formControl} placeholder="e.g. Vadodara" value={form.city} onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))} />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="demo-state">State{form.mode !== 'virtual' && ' *'}</label>
                <input id="demo-state" className={calcStyles.formControl} placeholder="e.g. Gujarat" value={form.state} onChange={(e) => setForm((f) => ({ ...f, state: e.target.value }))} />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="demo-pin">PIN code{form.mode !== 'virtual' && ' *'}</label>
                <input
                  id="demo-pin"
                  className={calcStyles.formControl}
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="6 digits"
                  value={form.pincode}
                  onChange={(e) => setForm((f) => ({ ...f, pincode: e.target.value.replace(/D/g, '').slice(0, 6) }))}
                />
              </div>
            </div>
          </fieldset>

          <div className={dm.productsHint}>
            <strong>Products going for the demo *</strong> — pick each product and quantity below. Don&apos;t list them in &ldquo;Demo objective&rdquo;; Back Office can only challan what is listed here.
          </div>
          <DemoProductPicker
            domains={form.productDomains}
            onDomainsChange={(next) => setForm((f) => ({ ...f, productDomains: next }))}
            lines={form.productsRequired}
            onChange={(next) => setForm((f) => ({ ...f, productsRequired: next }))}
          />

          <div className={`${calcStyles.row} ${calcStyles.columns}`}>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Demo date &amp; time *</label>
              <input type="datetime-local" className={calcStyles.formControl} min={nowDatetimeInputValue()} value={form.scheduledAt} onChange={(e) => setForm((f) => ({ ...f, scheduledAt: e.target.value }))} required />
            </div>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Priority</label>
              <Select value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as DemoPriority }))}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </Select>
            </div>
          </div>
          <div className={`${calcStyles.row} ${calcStyles.columns}`}>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Assigned technical person *</label>
              <Select value={form.assignedTechnicalPersonId} onChange={(e) => setForm((f) => ({ ...f, assignedTechnicalPersonId: e.target.value }))}>
                <option value="">-- Select --</option>
                {technicalRoster.map((person) => (
                  <option key={person.id} value={person.id}>{person.name}</option>
                ))}
              </Select>
              <span className={calcStyles.small}>They get the request and approve it first. Needed to submit.</span>
            </div>
            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Assigned rep</label>
              <input className={calcStyles.formControl} placeholder="Defaults to you" value={form.assignedRep} onChange={(e) => setForm((f) => ({ ...f, assignedRep: e.target.value }))} />
            </div>
          </div>
          <TeamCheckboxes
            label="Technical team member(s) attending"
            options={technicalRoster.map((person) => person.name)}
            selected={form.technicalMembers}
            onChange={(next) => setForm((f) => ({ ...f, technicalMembers: next }))}
          />
          <div className={calcStyles.field}>
            <label className={calcStyles.label} htmlFor="demo-objective">Demo objective — what does the client need? *</label>
            <textarea id="demo-objective" aria-required="true" aria-describedby="demo-objective-hint" className={calcStyles.formControl} rows={2} placeholder="e.g. Client is comparing VC room solutions for 12 meeting rooms — show auto-framing and wireless sharing" value={form.demoObjective} onChange={(e) => setForm((f) => ({ ...f, demoObjective: e.target.value }))} />
            <span id="demo-objective-hint" className={calcStyles.small}>The technical person reads this first and decides from it. Write what the client needs and what to show. Needed to submit.</span>
          </div>
          <div className={calcStyles.field}>
            <label className={calcStyles.label}>Notes</label>
            <textarea className={calcStyles.formControl} rows={2} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
          </div>
          {form.productDomains.length > 0 && (
            <div className={`${calcStyles.small} ${calcStyles.mb8}`}>
              This request will need approval from: {domainLeadLabels(form.productDomains)} (technical), then a manager.
            </div>
          )}
        </form>
          </Modal>
        )}

    </AppShell>
  );
}

export default function DemoScheduleView({ currentUser }: { currentUser: { username: string; role: UserRole; isPrivileged: boolean } }) {
  return (
    <Suspense fallback={<AppShell title="Demo Schedule" subtitle="Request and approve product demos.">{null}</AppShell>}>
      <DemoScheduleContent currentUser={currentUser} />
    </Suspense>
  );
}
