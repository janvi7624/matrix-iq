'use client';

import { useEffect, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import Link from '@/components/ui/AppLink';
import { AlertTriangle, CalendarClock, Check, ClipboardCheck, ChevronRight, ExternalLink, FileText, Layers, Pencil, Plus, ShoppingCart, Trash2, X } from 'lucide-react';
import { DeadlineExtensionReason, DeadlineExtensionStatus, TmsBomRequestRecord, TmsDeadlineExtensionRecord, TmsPriority, TmsProcurementRecord, TmsProjectPhaseRecord, TmsProjectPhaseStatus, TmsProjectRecord, TmsProjectStatus, TmsTaskRecord, UserRole } from '@/lib/types';
import { TMS_BOM_STATUS_LABEL, TMS_BOM_STATUS_TONE, TMS_PRIORITY_LABEL, TMS_PRIORITY_TONE, TMS_PROJECT_STATUS_LABEL, TMS_PROJECT_STATUS_TONE, TMS_PURCHASE_STATUS_LABEL, TMS_PURCHASE_STATUS_TONE, TMS_ROLE_LABEL, TMS_TASK_STATUS_LABEL, TMS_TASK_STATUS_TONE, progressForStatus, statusForProgress, tmsProjectProgress, todayIso } from '@/lib/tmsLabels';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import PageBackButton from './ui/PageBackButton';
import DecisionModal from './ui/DecisionModal';
import ProjectDocuments from './ProjectDocuments';
import historyStyles from './quotationHistory.module.css';
import calcStyles from './calculator.module.css';
import StatusBadge, { StatusTone } from './ui/StatusBadge';
import PriorityBadge from './ui/PriorityBadge';
import PersonPicker, { PersonPickerOption } from './ui/PersonPicker';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import EmptyState from './ui/EmptyState';
import { Field, FieldRow } from './ui/Field';
import Input from './ui/Input';
import Select from './ui/Select';
import Textarea from './ui/Textarea';
import Modal from './ui/Modal';
import StatTile from './ui/StatTile';
import SegmentedToggle from './ui/SegmentedToggle';
import Table, { TableColumn } from './ui/Table';
import TmsDeadlineExtendModal from './TmsDeadlineExtendModal';
import ActivityTimeline from './ui/ActivityTimeline';
import { TMS_MANAGER_TIER_ROLES } from '@/lib/tmsConstants';
import { classifyDeadline, DEADLINE_BUCKET_BAND, DEADLINE_BUCKET_LABEL } from '@/lib/deadlineBuckets';
import { BAND_COLOR } from './ui/HealthGauge';
import { AuditLogEntry } from '@/lib/types';
import styles from './tmsDetail.module.css';
import pd from './tmsProjectDetail.module.css';
import { fetchCached } from '@/lib/fetchCached';
import { SkeletonDetail, SkeletonList } from './ui/Skeleton';
import RowActions from './ui/RowActions';
import { TmsProjectCompletionCard, TmsProjectCompletionModal } from './TmsProjectCompletion';
import { asCompletionDetails, projectFileCount } from '@/lib/tmsProjectCompletion';

const PHASE_LABEL: Record<TmsProjectPhaseStatus, string> = {
  pending: 'Pending',
  in_progress: 'In Progress',
  completed: 'Completed'
};
const PHASE_TONE: Record<TmsProjectPhaseStatus, StatusTone> = {
  pending: 'pending',
  in_progress: 'confirmed',
  completed: 'won'
};

const EXTENSION_STATUS_LABEL: Record<DeadlineExtensionStatus, string> = {
  pending_manager: 'Pending Manager Approval',
  pending_admin: 'Pending Admin Approval',
  approved: 'Approved',
  rejected: 'Rejected'
};
const EXTENSION_STATUS_TONE: Record<DeadlineExtensionStatus, StatusTone> = {
  pending_manager: 'pending',
  pending_admin: 'pending',
  approved: 'confirmed',
  rejected: 'rejected'
};
const EXTENSION_REASON_LABEL: Record<DeadlineExtensionReason, string> = { user_end: 'From User End', client_end: 'From Client End' };

// The real pipeline every TMS project moves through (tms_projects.status —
// see lib/tmsLabels.ts's TMS_PROJECT_STATUS_LABEL for the source of truth).
// on_hold/cancelled are side-states, not sequential pipeline steps — a
// project can be "in_progress AND on_hold", so they're shown as a separate
// badge (already rendered above this stepper) rather than a step in it.
const PROJECT_PIPELINE: TmsProjectStatus[] = ['planning', 'not_started', 'in_progress', 'completed'];

function ProjectWorkflowStepper({ status }: { status: TmsProjectStatus }) {
  const isSideState = status === 'on_hold' || status === 'cancelled';
  const activeIndex = isSideState ? -1 : PROJECT_PIPELINE.indexOf(status);
  return (
    <div className={styles.pipelineRow}>
      {PROJECT_PIPELINE.map((step, i) => {
        const done = !isSideState && i < activeIndex;
        const current = !isSideState && i === activeIndex;
        return (
          <div key={step} className={styles.pipelineItem}>
            <div className={styles.pipelineStep}>
              <div className={`${styles.pipelineCircle} ${done ? styles.pipelineCircleDone : current ? styles.pipelineCircleCurrent : ''}`}>
                {done ? <Check size={13} /> : i + 1}
              </div>
              <span className={`${styles.pipelineLabel} ${current ? styles.pipelineLabelCurrent : ''}`}>
                {TMS_PROJECT_STATUS_LABEL[step]}
              </span>
            </div>
            {i < PROJECT_PIPELINE.length - 1 && (
              <div className={`${styles.pipelineConnector} ${done ? styles.pipelineConnectorDone : ''}`} />
            )}
          </div>
        );
      })}
      {isSideState && (
        <span className={styles.pipelineSideBadge}>
          <StatusBadge tone={TMS_PROJECT_STATUS_TONE[status]} label={`Currently: ${TMS_PROJECT_STATUS_LABEL[status]}`} />
        </span>
      )}
    </div>
  );
}

interface DetailResponse {
  project: TmsProjectRecord;
  tasks: TmsTaskRecord[];
  bomRequests: TmsBomRequestRecord[];
  procurements: TmsProcurementRecord[];
  deadlineExtensions: TmsDeadlineExtensionRecord[];
  activity: AuditLogEntry[];
  taskDerivedProgress: number | null;
}

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'tasks', label: 'Tasks' },
  { key: 'phases', label: 'Phases' },
  { key: 'bom', label: 'BOM Requests' },
  { key: 'procurement', label: 'Procurement' },
  { key: 'team', label: 'Team' },
  { key: 'deadline', label: 'Deadline History' },
  { key: 'activity', label: 'Activity' },
  { key: 'attachments', label: 'Attachments' }
] as const;
type TabKey = (typeof TABS)[number]['key'];

// Day arithmetic on a plain YYYY-MM-DD, so the "closing soon" bound needs no
// second read of the clock. Same shape as TmsProjectsView's addDays.
function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const next = new Date(y, m - 1, d + days);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
}

function formatDate(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('en-IN');
  } catch {
    return iso;
  }
}

function initialsOf(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function formatCurrency(value: number): string {
  return value ? `₹${value.toLocaleString('en-IN')}` : '-';
}

interface TmsProjectDetailViewProps {
  projectId: string;
  currentUser: { username: string; role: UserRole };
}

export default function TmsProjectDetailView({ projectId, currentUser }: TmsProjectDetailViewProps) {
  // Anyone who can open the project can now REQUEST an extension — the
  // tiered approval chain (see lib/tmsAccess.ts's resolveTmsDeadlineTier)
  // decides what happens next, not a hard "Manager/Admin only" block.
  // Client-side only, for showing the right Approve/Reject controls — the
  // server re-resolves this independently and is the real authority.
  const isAdminTier = currentUser.role === 'admin' || currentUser.role === 'superadmin';
  const isManagerTier = TMS_MANAGER_TIER_ROLES.has(currentUser.role) && !isAdminTier;
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<DetailResponse | null>(null);
  const [showExtendDeadline, setShowExtendDeadline] = useState(false);
  const [status, setStatus] = useState('Loading...');
  const [tab, setTab] = usePersistentFilter<TabKey>('tms.projectDetail.tab', 'overview');

  // BOM states where somebody still owes a decision. 'draft' is deliberately
  // out — it is the requester's own unsent work, not a queue anyone is
  // blocking on. The terminal states (payment_done, received, rejected,
  // sent_for_procurement, completed) are out for the same reason.
  const BOM_AWAITING = ['submitted', 'under_review', 'approved', 'admin_approved', 'finance_approved'];
  // Everything before the goods are actually on order. 'cancelled' is not a
  // pending state, and 'ordered' means purchasing has done its part.
  const PROCUREMENT_PENDING = ['requested', 'quotation_required', 'quotation_received', 'approval_pending', 'approved', 'po_created'];
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState<{ status: TmsProjectStatus; priority: TmsPriority; progressPercent: number; remarks: string; startDate: string; estimatedCloseDate: string; budget: string } | null>(null);
  const [saving, setSaving] = useState(false);
  // Close Project → Completion & Handover form (also used to edit the record later).
  const [completionOpen, setCompletionOpen] = useState(false);
  const [assignableUsers, setAssignableUsers] = useState<PersonPickerOption[]>([]);

  // Phase-wise delivery. Loaded separately from the project detail rather
  // than folded into it, so adding or completing a phase refreshes just this
  // list instead of re-fetching tasks, BOM and procurement with it.
  const [phases, setPhases] = useState<TmsProjectPhaseRecord[] | null>(null);
  const [phaseForm, setPhaseForm] = useState({ name: '', description: '', expectedEndDate: '' });
  const [phaseBusy, setPhaseBusy] = useState(false);

  async function loadPhases() {
    try {
      const response = await fetch(`/api/tms/projects/${projectId}/phases`);
      setPhases(response.ok ? await response.json() : []);
    } catch {
      setPhases([]);
    }
  }

  async function addPhase() {
    if (!phaseForm.name.trim()) {
      toast.error('Phase name is required.');
      return;
    }
    setPhaseBusy(true);
    try {
      const response = await fetch(`/api/tms/projects/${projectId}/phases`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(phaseForm)
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || String(response.status));
      setPhaseForm({ name: '', description: '', expectedEndDate: '' });
      await loadPhases();
      toast.success('Phase added.');
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : 'Could not add this phase.');
    } finally {
      setPhaseBusy(false);
    }
  }

  async function patchPhase(id: string, patch: Record<string, unknown>) {
    setPhaseBusy(true);
    try {
      const response = await fetch(`/api/tms/project-phases/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || String(response.status));
      await loadPhases();
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : 'Could not update this phase.');
    } finally {
      setPhaseBusy(false);
    }
  }

  async function deletePhase(phase: TmsProjectPhaseRecord) {
    if (!(await confirm({ message: `Delete phase "${phase.name}"? This cannot be undone.`, danger: true }))) return;
    setPhaseBusy(true);
    try {
      const response = await fetch(`/api/tms/project-phases/${phase.id}`, { method: 'DELETE' });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || String(response.status));
      }
      await loadPhases();
      toast.success('Phase deleted.');
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : 'Could not delete this phase.');
    } finally {
      setPhaseBusy(false);
    }
  }
  const [editingTeam, setEditingTeam] = useState(false);
  const [teamEditIds, setTeamEditIds] = useState<string[]>([]);
  // Which department the engineer list is showing. '' = this project's own
  // department(s), which is where it starts.
  const [teamDeptFilter, setTeamDeptFilter] = useState('');
  const [savingTeam, setSavingTeam] = useState(false);
  const [editingManager, setEditingManager] = useState(false);
  const [managerEditId, setManagerEditId] = useState<string[]>([]);
  const [savingManager, setSavingManager] = useState(false);
  const [decidingExtension, setDecidingExtension] = useState<{ id: string; decision: 'approve' | 'reject' } | null>(null);
  const [decisionRemark, setDecisionRemark] = useState('');
  const [deciding, setDeciding] = useState(false);

  useEffect(() => {
    fetchCached('/api/tms/assignable-users')
      .then((users: PersonPickerOption[]) => setAssignableUsers(users))
      .catch(() => setAssignableUsers([]));
  }, []);

  async function load() {
    setStatus('Loading...');
    try {
      const response = await fetch(`/api/tms/projects/${projectId}`);
      if (response.status === 404) {
        setStatus('This project could not be found — it may have been deleted.');
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      const body: DetailResponse = await response.json();
      setData(body);
      setStatus('');
    } catch {
      setStatus('Could not load this project.');
    }
  }

  useEffect(() => {
    load();
    loadPhases();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function handleDecideExtension() {
    if (!decidingExtension) return;
    if (decidingExtension.decision === 'reject' && !decisionRemark.trim()) {
      toast.error('A remark is required to reject this request.');
      return;
    }
    setDeciding(true);
    try {
      const response = await fetch(`/api/tms/deadline-extensions/${decidingExtension.id}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: decidingExtension.decision, decisionRemark: decisionRemark.trim() })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || String(response.status));
      }
      toast.success(decidingExtension.decision === 'approve' ? 'Extension approved.' : 'Extension rejected.');
      setDecidingExtension(null);
      setDecisionRemark('');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not record this decision.');
    } finally {
      setDeciding(false);
    }
  }

  async function handleUpload(files: FileList | null) {
    if (!files || !files.length || !data) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('folder', 'tms-projects');
      Array.from(files).forEach((f) => formData.append('files', f));
      const uploadRes = await fetch('/api/uploads', { method: 'POST', body: formData });
      if (!uploadRes.ok) throw new Error(String(uploadRes.status));
      const { urls } = await uploadRes.json();
      const patchRes = await fetch(`/api/tms/projects/${projectId}`, {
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

  function startEdit() {
    if (!data) return;
    setEditForm({
      status: data.project.status,
      priority: data.project.priority,
      progressPercent: tmsProjectProgress(data.project),
      remarks: data.project.remarks,
      // Start Date / Estimated Close / Budget were never editable from this
      // page at all (only settable, inconsistently, at creation) — a Sales
      // handoff always lands with these blank, with no way to fill them in
      // until now. Deadline is deliberately NOT here: it has its own
      // Set/Extend Deadline flow below (audited, tiered approval) and must
      // never be changed as a free-text field.
      startDate: data.project.start_date,
      estimatedCloseDate: data.project.estimated_close_date,
      budget: data.project.budget ? String(data.project.budget) : ''
    });
    setEditing(true);
  }

  // Status and Progress % move together (rules in lib/tmsLabels.ts). Undoing
  // Completed goes back to what the project had; if it was saved as Completed,
  // to the share of its tasks that are done.
  function changeEditStatus(next: TmsProjectStatus) {
    if (!data) return;
    const saved = tmsProjectProgress(data.project);
    const fromTasks = data.taskDerivedProgress ?? 0;
    const reopenProgress = data.project.status !== 'completed' ? saved : fromTasks < 100 ? fromTasks : 0;
    setEditForm((f) => f && { ...f, status: next, progressPercent: progressForStatus(f, next, reopenProgress) });
  }

  function changeEditProgress(raw: number) {
    if (!data) return;
    const value = Math.max(0, Math.min(100, raw || 0));
    const reopenStatus = data.project.status === 'completed' ? 'in_progress' : data.project.status;
    setEditForm((f) => f && { ...f, progressPercent: value, status: statusForProgress(f.status, value, reopenStatus) });
  }

  async function saveEdit() {
    if (!editForm) return;
    setSaving(true);
    try {
      const budgetNum = Number(editForm.budget);
      // Completed only through the handover form: save the rest, then open it.
      const completing = editForm.status === 'completed' && data?.project.status !== 'completed';
      const response = await fetch(`/api/tms/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // The 100% is saved with Completed, so closing the handover form
          // without saving doesn't leave an open project at 100%.
          ...(completing ? {} : { status: editForm.status, progressPercent: editForm.progressPercent }),
          priority: editForm.priority,
          remarks: editForm.remarks,
          startDate: editForm.startDate,
          estimatedCloseDate: editForm.estimatedCloseDate,
          ...(editForm.budget.trim() && Number.isFinite(budgetNum) ? { budget: budgetNum } : {})
        })
      });
      if (!response.ok) throw new Error(String(response.status));
      setEditing(false);
      await load();
      if (completing) {
        toast.info('Fill the handover details to mark the project Completed.');
        setCompletionOpen(true);
      } else toast.success('Project updated.');
    } catch {
      toast.error('Could not update this project.');
    } finally {
      setSaving(false);
    }
  }

  function startEditTeam() {
    if (!data) return;
    setTeamEditIds(data.project.team_member_ids);
    setEditingTeam(true);
  }

  async function saveTeam() {
    setSavingTeam(true);
    try {
      const response = await fetch(`/api/tms/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teamMemberIds: teamEditIds })
      });
      if (!response.ok) throw new Error(String(response.status));
      setEditingTeam(false);
      await load();
      toast.success('Assigned engineers updated.');
    } catch {
      toast.error('Could not update the assigned engineers.');
    } finally {
      setSavingTeam(false);
    }
  }

  // Project Manager has never been editable from this page — only set once,
  // at creation (native TMS, or lib/tmsHandoff.ts's Sales handoff). A project
  // that landed here without one (or whose manager left) had no way to fix
  // that except a direct DB edit. Same single-select-via-PersonPicker pattern
  // as Assigned Engineers above, just capped at one id.
  function startEditManager() {
    if (!data) return;
    setManagerEditId(data.project.project_manager_id ? [data.project.project_manager_id] : []);
    setEditingManager(true);
  }

  async function saveManager() {
    setSavingManager(true);
    try {
      const response = await fetch(`/api/tms/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectManagerId: managerEditId[0] || '' })
      });
      if (!response.ok) throw new Error(String(response.status));
      setEditingManager(false);
      await load();
      toast.success('Project manager updated.');
    } catch {
      toast.error('Could not update the project manager.');
    } finally {
      setSavingManager(false);
    }
  }

  if (!data) {
    return (
      <AppShell title="Project" subtitle="">
        <div className={styles.headerRow}>
          <PageBackButton fallbackRoute="/tms/projects" />
        </div>
        {!status || status === 'Loading...' ? (
          <SkeletonDetail panels={2} pairs={6} withTopRow={false} />
        ) : (
          <div className={historyStyles.status}>{status}</div>
        )}
      </AppShell>
    );
  }

  const { project, tasks, bomRequests, procurements, deadlineExtensions, activity } = data;

  // What actually needs a human on this project, built from records the hub
  // has already fetched — no extra request, no extra query (section 21).
  // Only non-zero items appear; an all-clear project renders no strip at all
  // rather than a row of reassuring zeros.
  const attention: { key: string; label: string; tab: TabKey }[] = (() => {
    const today = todayIso();
    const open = tasks.filter((t) => t.status !== 'completed' && t.status !== 'cancelled');
    const overdue = open.filter((t) => t.due_date && t.due_date < today).length;
    const blocked = open.filter((t) => t.status === 'blocked').length;
    const bomPending = bomRequests.filter((b) => BOM_AWAITING.includes(b.status)).length;
    const procPending = procurements.filter((p) => PROCUREMENT_PENDING.includes(p.purchase_status)).length;
    const due = project.deadline || project.estimated_close_date || '';
    const weekOut = addDaysIso(today, 7);
    const finished = project.status === 'completed' || project.status === 'cancelled';

    const out: { key: string; label: string; tab: TabKey }[] = [];
    // A freshly handed-off project with nobody owning it and nothing broken
    // down yet looks "clean" by every check below — no overdue tasks, no
    // blocked tasks, because there ARE no tasks. These two catch exactly
    // that silence, which is the actual problem (see lib/tmsHandoff.ts).
    if (!finished && !project.project_manager_id) out.push({ key: 'noManager', label: 'No project manager assigned', tab: 'team' });
    if (!finished && tasks.length === 0) out.push({ key: 'noTasks', label: 'No tasks created yet', tab: 'tasks' });
    if (!finished && !project.deadline) out.push({ key: 'noDeadline', label: 'No deadline set', tab: 'overview' });
    if (overdue) out.push({ key: 'overdue', label: `${overdue} overdue task${overdue === 1 ? '' : 's'}`, tab: 'tasks' });
    if (blocked) out.push({ key: 'blocked', label: `${blocked} blocked task${blocked === 1 ? '' : 's'}`, tab: 'tasks' });
    if (bomPending) out.push({ key: 'bom', label: `${bomPending} BOM request${bomPending === 1 ? '' : 's'} awaiting approval`, tab: 'bom' });
    if (procPending) out.push({ key: 'proc', label: `${procPending} procurement request${procPending === 1 ? '' : 's'} not yet ordered`, tab: 'procurement' });
    // Only while the project can still act on it.
    if (due && due >= today && due <= weekOut && !finished) out.push({ key: 'due', label: `Deadline ${formatDate(due)}`, tab: 'overview' });
    return out;
  })();
  const completion = asCompletionDetails(project.completion_details);
  const deadlineBucket = classifyDeadline(project.deadline, project.status === 'completed');
  const deadlineBand = DEADLINE_BUCKET_BAND[deadlineBucket];

  // Assigned Engineers offers the whole Technical Team, not just this
  // project's own department(s) (changed on request, Dec 2026). A project
  // manager routinely needs to borrow a specialist from another department
  // for part of the work, and the old department-only list made that
  // impossible — the engineer simply did not appear in the picker. The
  // project's own departments are listed first so the usual choice is still
  // the top of the list, and PersonPicker prints each person's department
  // beside their name, so borrowing someone is a visible, deliberate act
  // rather than an accident.
  //
  // Nothing downstream has to change for the borrowed person to work on the
  // project: membership of team_member_ids is itself an access grant in
  // lib/tmsProjectStore.ts (listForViewer / canAccessTmsProjectRow), so they
  // see the project, its tasks and its documents the same as anyone else on
  // the team.
  const projectDepartmentNames = new Set(project.department_names.length ? project.department_names : [project.department_name]);
  // The project manager OWNS the project, so that picker stays scoped to the
  // project's own department(s) — only the team can be drawn from elsewhere.
  const projectDepartmentUsers = assignableUsers.filter((u) => projectDepartmentNames.has(u.department));
  const teamDepartmentOptions = Array.from(new Set(assignableUsers.map((u) => u.department).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  const scopedAssignableUsers = assignableUsers
    .filter((u) => (teamDeptFilter ? u.department === teamDeptFilter : projectDepartmentNames.has(u.department)))
    .sort((a, b) => (a.name || a.username).localeCompare(b.name || b.username));
  // Shown above the picker in both places the team can be edited. Reusing one
  // element rather than repeating the markup keeps the two in step.
  const teamDepartmentSelect = (
    <Field label="Department">
      <Select value={teamDeptFilter} onChange={(e) => setTeamDeptFilter(e.target.value)}>
        <option value="">This project ({Array.from(projectDepartmentNames).filter(Boolean).join(', ') || 'no department'})</option>
        {teamDepartmentOptions.map((d) => (
          <option key={d} value={d}>{d}</option>
        ))}
      </Select>
    </Field>
  );

  const today = todayIso();
  const openTasks = tasks.filter((t) => t.status !== 'completed' && t.status !== 'cancelled');
  const overdueTasks = openTasks.filter((t) => t.due_date && t.due_date < today);
  const doneTasks = tasks.filter((t) => t.status === 'completed').length;
  const bomOpen = bomRequests.filter((b) => b.status === 'draft' || b.status === 'submitted' || b.status === 'under_review').length;
  const progress = tmsProjectProgress(project);
  const pendingExtensions = deadlineExtensions.filter((e) => e.status === 'pending_manager' || e.status === 'pending_admin').length;

  const tabCount: Partial<Record<TabKey, number>> = {
    tasks: tasks.length,
    phases: phases?.length ?? 0,
    bom: bomRequests.length,
    procurement: procurements.length,
    team: project.team_member_ids.length,
    deadline: deadlineExtensions.length,
    attachments: projectFileCount(project.attachments, completion)
  };

  const taskColumns: TableColumn<TmsTaskRecord>[] = [
    {
      key: 'task',
      header: 'Task',
      render: (t) => (
        <Link href={`/tms/tasks/${t.id}`} className={pd.rowTitle} title={t.name}>{t.name}</Link>
      )
    },
    { key: 'assignee', header: 'Assignee', headerClassName: pd.cPerson, cellClassName: pd.clip, render: (t) => t.assignee_name || <span className={pd.unassigned}>Unassigned</span> },
    {
      key: 'due',
      header: 'Due',
      headerClassName: pd.cDate,
      render: (t) => {
        const open = t.status !== 'completed' && t.status !== 'cancelled';
        const late = open && t.due_date && t.due_date < today;
        return (
          <div className={pd.twoLine}>
            <span className={late ? pd.danger : undefined}>{formatDate(t.due_date)}</span>
            {late && <span className={pd.tagDanger}>Overdue</span>}
          </div>
        );
      }
    },
    { key: 'priority', header: 'Priority', headerClassName: pd.cPriority, render: (t) => <PriorityBadge tone={TMS_PRIORITY_TONE[t.priority]} label={TMS_PRIORITY_LABEL[t.priority]} /> },
    { key: 'status', header: 'Status', headerClassName: pd.cStatus, render: (t) => <StatusBadge tone={TMS_TASK_STATUS_TONE[t.status]} label={TMS_TASK_STATUS_LABEL[t.status]} /> },
    { key: 'view', header: '', headerClassName: pd.cAction, render: (t) => <CommonButton variant="link" size="sm" href={`/tms/tasks/${t.id}`}>View</CommonButton> }
  ];

  const bomColumns: TableColumn<TmsBomRequestRecord>[] = [
    { key: 'code', header: 'Request', headerClassName: pd.cCode, render: (b) => <Link href={`/tms/bom-requests/${b.id}`} className={pd.code}>{b.bom_request_code}</Link> },
    {
      key: 'item',
      header: 'Item',
      render: (b) => (
        <div className={pd.twoLine}>
          <span className={pd.rowTitle} title={b.item_name}>{b.item_name}</span>
          {b.part_number && <span className={pd.sub}>{b.part_number}</span>}
        </div>
      )
    },
    { key: 'qty', header: 'Qty', headerClassName: pd.cQty, cellClassName: pd.num, render: (b) => b.quantity },
    { key: 'status', header: 'Status', headerClassName: pd.cWideStatus, render: (b) => <StatusBadge tone={TMS_BOM_STATUS_TONE[b.status]} label={TMS_BOM_STATUS_LABEL[b.status]} /> },
    { key: 'view', header: '', headerClassName: pd.cAction, render: (b) => <CommonButton variant="link" size="sm" href={`/tms/bom-requests/${b.id}`}>View</CommonButton> }
  ];

  const procColumns: TableColumn<TmsProcurementRecord>[] = [
    { key: 'code', header: 'Procurement', headerClassName: pd.cCode, render: (p) => <Link href={`/tms/procurement/${p.id}`} className={pd.code}>{p.procurement_code}</Link> },
    { key: 'item', header: 'Item', cellClassName: pd.clip, render: (p) => <span className={pd.rowTitle} title={p.item_name}>{p.item_name}</span> },
    {
      // Where the purchase came from; a dash means raised directly on the project.
      key: 'bom',
      header: 'From BOM',
      headerClassName: pd.cCode,
      render: (p) => (p.bom_request_id ? <Link href={`/tms/bom-requests/${p.bom_request_id}`} className={pd.code}>{p.bom_request_code || 'View BOM'}</Link> : <span className={pd.muted}>—</span>)
    },
    { key: 'vendor', header: 'Vendor', headerClassName: pd.cPerson, cellClassName: pd.clip, render: (p) => p.vendor || <span className={pd.muted}>—</span> },
    { key: 'status', header: 'Purchase status', headerClassName: pd.cWideStatus, render: (p) => <StatusBadge tone={TMS_PURCHASE_STATUS_TONE[p.purchase_status]} label={TMS_PURCHASE_STATUS_LABEL[p.purchase_status]} /> },
    { key: 'view', header: '', headerClassName: pd.cAction, render: (p) => <CommonButton variant="link" size="sm" href={`/tms/procurement/${p.id}`}>View</CommonButton> }
  ];

  const extColumns: TableColumn<TmsDeadlineExtensionRecord>[] = [
    {
      key: 'change',
      header: 'Deadline change',
      headerClassName: pd.cChange,
      render: (ext) => (
        <span className={pd.change}>
          {formatDate(ext.previousDeadline)} <span aria-hidden="true">→</span> <strong>{formatDate(ext.newDeadline)}</strong>
        </span>
      )
    },
    { key: 'reason', header: 'Reason', headerClassName: pd.cReason, render: (ext) => EXTENSION_REASON_LABEL[ext.reason] },
    {
      key: 'remark',
      header: 'Remark',
      render: (ext) => (
        <div className={pd.twoLine}>
          <span className={pd.clamp2} title={ext.remark}>{ext.remark || <span className={pd.muted}>—</span>}</span>
          {ext.decisionRemark && <span className={pd.sub} title={ext.decisionRemark}>Decision: {ext.decisionRemark}</span>}
        </div>
      )
    },
    { key: 'status', header: 'Status', headerClassName: pd.cWideStatus, render: (ext) => <StatusBadge tone={EXTENSION_STATUS_TONE[ext.status]} label={EXTENSION_STATUS_LABEL[ext.status]} /> },
    {
      key: 'by',
      header: 'Requested',
      headerClassName: pd.cPerson,
      render: (ext) => (
        <div className={pd.twoLine}>
          <span className={pd.clip}>{ext.extendedByName || '—'}</span>
          <span className={pd.sub}>{formatDate(ext.createdAt.slice(0, 10))}</span>
        </div>
      )
    },
    {
      key: 'actions',
      header: '',
      headerClassName: pd.cDecide,
      render: (ext) => {
        const canDecide = ext.status === 'pending_manager' ? isManagerTier || isAdminTier : ext.status === 'pending_admin' ? isAdminTier : false;
        return canDecide ? (
          <RowActions
            label="Extension request actions"
            actions={[
              { key: 'approve', pinned: true, label: 'Approve', icon: <Check />, variant: 'success', onClick: () => { setDecidingExtension({ id: ext.id, decision: 'approve' }); setDecisionRemark(''); } },
              { key: 'reject', pinned: true, label: 'Reject', icon: <X />, destructive: true, onClick: () => { setDecidingExtension({ id: ext.id, decision: 'reject' }); setDecisionRemark(''); } }
            ]}
          />
        ) : null;
      }
    }
  ];

  const tabAction = (label: string, href: string) => (
    <div className={pd.tabActions}>
      <span className={pd.grow} />
      <CommonButton variant="primary" leadingIcon={<Plus />} href={href}>{label}</CommonButton>
    </div>
  );

  return (
    <AppShell
      title={project.name}
      subtitle={`${project.project_code} · ${project.project_type === 'combined' && project.department_names.length ? project.department_names.join(', ') : project.department_name}`}
    >
      {/* ---- Top bar ---- */}
      <div className={pd.topBar}>
        <PageBackButton fallbackRoute="/tms/projects" />
        <StatusBadge tone={TMS_PROJECT_STATUS_TONE[project.status]} label={TMS_PROJECT_STATUS_LABEL[project.status]} />
        <PriorityBadge tone={TMS_PRIORITY_TONE[project.priority]} label={TMS_PRIORITY_LABEL[project.priority]} />
        {deadlineBand !== 'na' && (
          <span className={pd.deadlinePill} style={{ color: BAND_COLOR[deadlineBand] }}>● {DEADLINE_BUCKET_LABEL[deadlineBucket]}</span>
        )}
        <span className={pd.grow} />
        {project.sales_project_id && (
          <CommonButton variant="secondary" leadingIcon={<ExternalLink />} href={`/projects/${project.sales_project_id}`} target="_blank" rel="noopener noreferrer">
            Sales Project
          </CommonButton>
        )}
        {/* The deadline only ever moves through this audited, tiered-approval
            flow — first a direct "Set", every move after that an "Extend". */}
        <CommonButton variant="secondary" leadingIcon={<CalendarClock />} onClick={() => setShowExtendDeadline(true)}>
          {project.deadline ? 'Extend Deadline' : 'Set Deadline'}
        </CommonButton>
        {project.status !== 'completed' && project.status !== 'cancelled' && (
          <CommonButton variant="secondary" leadingIcon={<ClipboardCheck />} onClick={() => setCompletionOpen(true)}>Close Project</CommonButton>
        )}
        <CommonButton variant="primary" leadingIcon={<Pencil />} onClick={startEdit}>Edit</CommonButton>
      </div>

      {completionOpen && (
        <TmsProjectCompletionModal
          projectId={projectId}
          projectName={project.name}
          existing={completion}
          closing={project.status !== 'completed'}
          onClose={() => setCompletionOpen(false)}
          onSaved={() => {
            setCompletionOpen(false);
            void load();
          }}
        />
      )}

      {showExtendDeadline && (
        <TmsDeadlineExtendModal
          projectId={projectId}
          currentDeadline={project.deadline}
          onClose={() => setShowExtendDeadline(false)}
          onExtended={load}
        />
      )}

      {editing && editForm && (
        <Modal
          title="Edit project"
          ariaLabel="Edit project"
          size="wide"
          onClose={() => !saving && setEditing(false)}
          dismissible={!saving}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setEditing(false)} disabled={saving}>Cancel</CommonButton>
              <CommonButton variant="primary" onClick={saveEdit} loading={saving} loadingLabel="Saving…">Save changes</CommonButton>
            </>
          }
        >
          <FieldRow>
            <Field label="Status">
              <Select value={editForm.status} onChange={(e) => changeEditStatus(e.target.value as TmsProjectStatus)}>
                {(Object.keys(TMS_PROJECT_STATUS_LABEL) as TmsProjectStatus[]).map((s) => (
                  <option key={s} value={s}>{TMS_PROJECT_STATUS_LABEL[s]}</option>
                ))}
              </Select>
            </Field>
            <Field label="Priority">
              <Select value={editForm.priority} onChange={(e) => setEditForm((f) => f && { ...f, priority: e.target.value as TmsPriority })}>
                {(Object.keys(TMS_PRIORITY_LABEL) as TmsPriority[]).map((p) => (
                  <option key={p} value={p}>{TMS_PRIORITY_LABEL[p]}</option>
                ))}
              </Select>
            </Field>
            <Field label="Progress %">
              <Input type="number" min="0" max="100" value={editForm.progressPercent} onChange={(e) => changeEditProgress(Number(e.target.value))} />
            </Field>
          </FieldRow>
          <FieldRow>
            <Field label="Start date">
              <Input type="date" value={editForm.startDate} onChange={(e) => setEditForm((f) => f && { ...f, startDate: e.target.value })} />
            </Field>
            <Field label="Estimated close">
              <Input type="date" value={editForm.estimatedCloseDate} onChange={(e) => setEditForm((f) => f && { ...f, estimatedCloseDate: e.target.value })} />
            </Field>
            <Field label="Budget (₹)">
              <Input type="number" min={0} step="0.01" placeholder="e.g. 1250000" value={editForm.budget} onChange={(e) => setEditForm((f) => f && { ...f, budget: e.target.value })} />
            </Field>
          </FieldRow>
          <Field label="Notes / Remarks">
            <Textarea rows={3} value={editForm.remarks} onChange={(e) => setEditForm((f) => f && { ...f, remarks: e.target.value })} />
          </Field>
        </Modal>
      )}

      {/* ---- Counts ---- */}
      <div className={pd.statRow}>
        <StatTile label="Progress" value={`${progress}%`} tone="brand" />
        <StatTile label="Open tasks" value={`${openTasks.length}/${tasks.length}`} tone="info" onClick={() => setTab('tasks')} active={tab === 'tasks'} />
        <StatTile label="Overdue tasks" value={overdueTasks.length} tone={overdueTasks.length ? 'danger' : 'default'} onClick={() => setTab('tasks')} />
        <StatTile label="BOM requests" value={bomRequests.length} tone={bomOpen ? 'warning' : 'default'} onClick={() => setTab('bom')} active={tab === 'bom'} />
        <StatTile label="Procurement" value={procurements.length} onClick={() => setTab('procurement')} active={tab === 'procurement'} />
        <StatTile label="Deadline" value={project.deadline ? formatDate(project.deadline) : '—'} tone={pendingExtensions ? 'warning' : 'default'} onClick={() => setTab('deadline')} active={tab === 'deadline'} />
      </div>

      {/* ---- Tabs ---- */}
      <div className={pd.tabRow}>
        <SegmentedToggle<TabKey>
          value={tab}
          onChange={setTab}
          options={TABS.map((t) => ({
            value: t.key,
            label: (
              <>
                {t.label}
                {tabCount[t.key] ? <span className={pd.tabCount}>{tabCount[t.key]}</span> : null}
              </>
            )
          }))}
        />
      </div>

      {/* ================= Overview ================= */}
      {tab === 'overview' && (
        <div className={pd.layout}>
          <div className={pd.main}>
            {completion && <TmsProjectCompletionCard details={completion} canEdit={project.status !== 'cancelled'} onEdit={() => setCompletionOpen(true)} onShowFiles={() => setTab('attachments')} />}
            {!completion && project.status === 'completed' && (
              <section className={pd.panel}>
                <strong>No handover record yet.</strong> This project was completed before handover details were required.{' '}
                <CommonButton variant="outlined" size="sm" leadingIcon={<ClipboardCheck />} onClick={() => setCompletionOpen(true)}>Add handover details</CommonButton>
              </section>
            )}
            <section className={pd.panel}>
              <ProjectWorkflowStepper status={project.status} />
              <div className={pd.progressRow}>
                <span className={pd.progressLabel}>Progress</span>
                <span className={pd.progressTrack}><span className={pd.progressFill} style={{ width: `${progress}%` }} /></span>
                <strong className={pd.progressValue}>{progress}%</strong>
              </div>
              {project.sales_project_id && (
                <div className={pd.handoff}>
                  <span>
                    <strong>Handed off from Sales:</strong> {project.sales_person_name || 'a sales person'} assigned this project to {project.project_manager_name || 'the project manager'}.
                  </span>
                  <CommonButton variant="link" size="sm" leadingIcon={<ExternalLink />} href={`/projects/${project.sales_project_id}`} target="_blank" rel="noopener noreferrer">
                    View Sales Project
                  </CommonButton>
                </div>
              )}
            </section>

            <section className={pd.panel}>
              <h3 className={pd.panelTitle}>Project details</h3>
              <dl className={pd.facts}>
                <div className={pd.fact}><dt>Client</dt><dd>{project.client_name || '—'}</dd></div>
                <div className={pd.fact}><dt>Client contact</dt><dd>{project.client_contact || '—'}</dd></div>
                <div className={pd.fact}><dt>Category</dt><dd>{project.project_category || '—'}</dd></div>
                <div className={pd.fact}><dt>Budget</dt><dd>{formatCurrency(project.budget)}</dd></div>
                <div className={pd.fact}><dt>Start date</dt><dd>{formatDate(project.start_date)}</dd></div>
                <div className={pd.fact}><dt>Estimated close</dt><dd>{formatDate(project.estimated_close_date)}</dd></div>
                <div className={pd.fact}><dt>Deadline</dt><dd>{formatDate(project.deadline)}</dd></div>
                <div className={pd.fact}><dt>Actual close</dt><dd>{formatDate(project.actual_close_date)}</dd></div>
              </dl>
            </section>

            <section className={pd.panel}>
              <h3 className={pd.panelTitle}>Description</h3>
              <p className={project.description ? pd.text : pd.muted}>{project.description || 'No description provided.'}</p>
              <h3 className={pd.panelTitle}>Notes / Remarks</h3>
              <p className={project.remarks ? pd.text : pd.muted}>{project.remarks || 'No notes yet.'}</p>
            </section>
          </div>

          <aside className={pd.side}>
            {attention.length > 0 && (
              <section className={`${pd.panel} ${pd.attention}`}>
                <h3 className={pd.panelTitle}><AlertTriangle size={16} aria-hidden="true" /> Needs attention</h3>
                <ul className={pd.attentionList}>
                  {attention.map((a) => (
                    <li key={a.key}>
                      <button type="button" className={pd.attentionItem} onClick={() => setTab(a.tab)}>
                        {a.label}
                        <ChevronRight size={14} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className={pd.panel}>
              <h3 className={pd.panelTitle}>
                Team
                <span className={pd.grow} />
                {!editingTeam && (
                  <CommonButton variant="link" size="sm" leadingIcon={project.team_member_ids.length ? undefined : <Plus />} onClick={startEditTeam}>
                    {project.team_member_ids.length ? 'Edit' : 'Assign engineer'}
                  </CommonButton>
                )}
              </h3>
              <div className={pd.managerRow}>
                <span className={pd.avatar} aria-hidden="true">{initialsOf(project.project_manager_name)}</span>
                <div className={pd.twoLine}>
                  <span className={pd.rowTitle}>{project.project_manager_name || <span className={pd.unassigned}>No manager yet</span>}</span>
                  <span className={pd.sub}>Project manager</span>
                </div>
              </div>
              {editingTeam ? (
                <>
                  {teamDepartmentSelect}
                  <PersonPicker
                    options={scopedAssignableUsers}
                    selectedIds={teamEditIds}
                    onChange={setTeamEditIds}
                    multiple
                    placeholder="Search engineer…"
                    roleLabel={(role) => TMS_ROLE_LABEL[role] || role}
                    emptyMessage="No matching active Technical Team member in this department."
                  />
                  <div className={pd.tabActions}>
                    <span className={pd.grow} />
                    <CommonButton variant="secondary" size="sm" onClick={() => setEditingTeam(false)}>Cancel</CommonButton>
                    <CommonButton variant="primary" size="sm" onClick={saveTeam} loading={savingTeam} loadingLabel="Saving…">Save</CommonButton>
                  </div>
                </>
              ) : project.team_member_names.length === 0 ? (
                <p className={pd.muted}>No engineers assigned yet.</p>
              ) : (
                <div className={pd.pills}>
                  {project.team_member_names.map((name) => (
                    <span key={name} className={pd.pill}>{name}</span>
                  ))}
                </div>
              )}
            </section>

            <section className={pd.panel}>
              <h3 className={pd.panelTitle}>Work summary</h3>
              <ul className={pd.miniStats}>
                <li><span>Tasks done</span><strong>{doneTasks}/{tasks.length}</strong></li>
                <li><span>BOM pending</span><strong>{bomOpen}</strong></li>
                <li><span>BOM approved</span><strong>{bomRequests.filter((b) => b.status === 'approved' || b.status === 'admin_approved' || b.status === 'finance_approved').length}</strong></li>
                <li><span>BOM received / done</span><strong>{bomRequests.filter((b) => b.status === 'completed' || b.status === 'received').length}</strong></li>
                <li><span>Procurement items</span><strong>{procurements.length}</strong></li>
              </ul>
            </section>
          </aside>
        </div>
      )}

      {/* ================= Tasks ================= */}
      {tab === 'tasks' && (
        <>
          {tabAction('Add Task', `/tms/tasks?new=1&projectId=${project.id}`)}
          <Table
            columns={taskColumns}
            rows={tasks}
            rowKey={(t) => t.id}
            tableClassName={pd.fitTable}
            rowClassName={(t) => (t.status !== 'completed' && t.status !== 'cancelled' && t.due_date && t.due_date < today ? pd.rowOverdue : undefined)}
            empty={<EmptyState icon={Layers} title="No tasks yet" message="Break the work on this project into tasks so the team can pick them up and report progress." />}
          />
        </>
      )}

      {/* ================= Phases ================= */}
      {tab === 'phases' && (
        <div className={pd.layout}>
          <div className={pd.main}>
            <section className={pd.panel}>
              <h3 className={pd.panelTitle}>Delivery phases <span className={pd.tabCount}>{phases?.length ?? 0}</span></h3>
              {phases === null ? (
                <SkeletonList rows={3} avatar={false} />
              ) : phases.length === 0 ? (
                <EmptyState icon={Layers} title="No phases yet" message="Add a phase if this project is delivered in stages." />
              ) : (
                <ol className={pd.phaseList}>
                  {phases.map((phase, index) => {
                    // Overdue only matters while the phase is still open.
                    const overdue = phase.status !== 'completed' && !!phase.expected_end_date && phase.expected_end_date < today;
                    return (
                      <li key={phase.id} className={`${pd.phase} ${phase.status === 'completed' ? pd.phaseDone : ''}`}>
                        <span className={pd.phaseIndex}>{phase.status === 'completed' ? <Check size={14} /> : index + 1}</span>
                        <div className={pd.phaseBody}>
                          <div className={pd.phaseTop}>
                            <span className={pd.rowTitle}>{phase.name}</span>
                            <StatusBadge tone={PHASE_TONE[phase.status]} label={PHASE_LABEL[phase.status]} />
                            {overdue && <span className={pd.tagDanger}>Overdue</span>}
                          </div>
                          {phase.description && <p className={pd.text}>{phase.description}</p>}
                          <span className={pd.sub}>
                            {phase.expected_end_date ? `Expected ${formatDate(phase.expected_end_date)}` : 'No expected date set'}
                            {phase.completed_at ? ` · Completed ${formatDate(phase.completed_at)}` : ''}
                            {phase.created_by_name ? ` · Added by ${phase.created_by_name}` : ''}
                          </span>
                        </div>
                        <div className={pd.phaseActions}>
                          <Select auto value={phase.status} disabled={phaseBusy} onChange={(e) => void patchPhase(phase.id, { status: e.target.value as TmsProjectPhaseStatus })}>
                            {(Object.keys(PHASE_LABEL) as TmsProjectPhaseStatus[]).map((st) => (
                              <option key={st} value={st}>{PHASE_LABEL[st]}</option>
                            ))}
                          </Select>
                          <Input auto type="date" value={phase.expected_end_date} disabled={phaseBusy} onChange={(e) => void patchPhase(phase.id, { expectedEndDate: e.target.value })} />
                          <CommonButton variant="ghost" size="sm" iconOnly aria-label={`Delete ${phase.name}`} title="Delete phase" disabled={phaseBusy} onClick={() => void deletePhase(phase)}>
                            <Trash2 />
                          </CommonButton>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </div>
          <aside className={pd.side}>
            <section className={pd.panel}>
              <h3 className={pd.panelTitle}>Add a phase</h3>
              <p className={pd.muted}>For a project delivered in stages — each phase has its own expected end date, separate from the overall deadline.</p>
              <Field label="Phase name *">
                <Input value={phaseForm.name} disabled={phaseBusy} placeholder="e.g. Phase 1 — Site survey" onChange={(e) => setPhaseForm((f) => ({ ...f, name: e.target.value }))} />
              </Field>
              <Field label="Expected end date">
                <Input type="date" value={phaseForm.expectedEndDate} disabled={phaseBusy} onChange={(e) => setPhaseForm((f) => ({ ...f, expectedEndDate: e.target.value }))} />
              </Field>
              <Field label="Description">
                <Textarea rows={2} value={phaseForm.description} disabled={phaseBusy} placeholder="What is delivered in this phase (optional)." onChange={(e) => setPhaseForm((f) => ({ ...f, description: e.target.value }))} />
              </Field>
              <CommonButton variant="primary" leadingIcon={<Plus />} loading={phaseBusy} loadingLabel="Saving…" onClick={() => void addPhase()}>
                Add Phase
              </CommonButton>
            </section>
          </aside>
        </div>
      )}

      {/* ================= BOM ================= */}
      {tab === 'bom' && (
        <>
          {tabAction('Create BOM Request', `/tms/bom-requests?new=1&projectId=${project.id}`)}
          <Table
            columns={bomColumns}
            rows={bomRequests}
            rowKey={(b) => b.id}
            tableClassName={pd.fitTable}
            empty={<EmptyState icon={FileText} title="No material requirements yet" message="Raise a BOM request for any part or material this project needs. Approved requests go on to procurement." />}
          />
        </>
      )}

      {/* ================= Procurement ================= */}
      {tab === 'procurement' && (
        <>
          {tabAction('Create Procurement Request', `/tms/procurement?new=1&projectId=${project.id}`)}
          <Table
            columns={procColumns}
            rows={procurements}
            rowKey={(p) => p.id}
            tableClassName={pd.fitTable}
            empty={<EmptyState icon={ShoppingCart} title="Nothing being procured yet" message="Approved BOM requests come through here once they are sent to procurement. You can also raise a purchase directly." />}
          />
        </>
      )}

      {/* ================= Team ================= */}
      {tab === 'team' && (
        <div className={pd.teamGrid}>
          <section className={pd.panel}>
            <h3 className={pd.panelTitle}>
              Project manager
              <span className={pd.grow} />
              {!editingManager && (
                <CommonButton variant="link" size="sm" leadingIcon={project.project_manager_id ? undefined : <Plus />} onClick={startEditManager}>
                  {project.project_manager_id ? 'Change' : 'Assign manager'}
                </CommonButton>
              )}
            </h3>
            {editingManager ? (
              <>
                <PersonPicker
                  options={projectDepartmentUsers}
                  selectedIds={managerEditId}
                  onChange={setManagerEditId}
                  placeholder="Search for a project manager…"
                  roleLabel={(role) => TMS_ROLE_LABEL[role] || role}
                  emptyMessage="No matching active Technical Team members found in this project's department."
                />
                <div className={pd.tabActions}>
                  <span className={pd.grow} />
                  <CommonButton variant="secondary" size="sm" onClick={() => setEditingManager(false)}>Cancel</CommonButton>
                  <CommonButton variant="primary" size="sm" onClick={saveManager} loading={savingManager} loadingLabel="Saving…">Save</CommonButton>
                </div>
              </>
            ) : (
              <div className={pd.managerRow}>
                <span className={pd.avatar} aria-hidden="true">{initialsOf(project.project_manager_name)}</span>
                <span className={pd.rowTitle}>{project.project_manager_name || <span className={pd.unassigned}>Unassigned</span>}</span>
              </div>
            )}
          </section>
          <section className={pd.panel}>
            <h3 className={pd.panelTitle}>
              Assigned engineers <span className={pd.tabCount}>{project.team_member_names.length}</span>
              <span className={pd.grow} />
              {!editingTeam && (
                <CommonButton variant="link" size="sm" leadingIcon={project.team_member_ids.length ? undefined : <Plus />} onClick={startEditTeam}>
                  {project.team_member_ids.length ? 'Edit' : 'Assign engineer'}
                </CommonButton>
              )}
            </h3>
            {editingTeam ? (
              <>
                {teamDepartmentSelect}
                <PersonPicker
                  options={scopedAssignableUsers}
                  selectedIds={teamEditIds}
                  onChange={setTeamEditIds}
                  multiple
                  placeholder="Search engineer…"
                  roleLabel={(role) => TMS_ROLE_LABEL[role] || role}
                  emptyMessage="No matching active Technical Team member in this department."
                />
                <div className={pd.tabActions}>
                  <span className={pd.grow} />
                  <CommonButton variant="secondary" size="sm" onClick={() => setEditingTeam(false)}>Cancel</CommonButton>
                  <CommonButton variant="primary" size="sm" onClick={saveTeam} loading={savingTeam} loadingLabel="Saving…">Save</CommonButton>
                </div>
              </>
            ) : project.team_member_names.length === 0 ? (
              <p className={pd.muted}>No engineers assigned yet.</p>
            ) : (
              <ul className={pd.peopleList}>
                {project.team_member_names.map((name) => (
                  <li key={name} className={pd.managerRow}>
                    <span className={pd.avatar} aria-hidden="true">{initialsOf(name)}</span>
                    <span className={pd.rowTitle}>{name}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* ================= Activity ================= */}
      {tab === 'activity' && (
        <section className={pd.panel}>
          <ActivityTimeline
            entries={activity.map((a) => ({ id: a.id, label: a.action, by: a.by, at: a.at }))}
            empty="No activity recorded for this project yet."
          />
        </section>
      )}

      {/* ================= Deadline history ================= */}
      {tab === 'deadline' && (
        <>
          <div className={pd.tabActions}>
            <span className={pd.grow} />
            <CommonButton variant="primary" leadingIcon={<CalendarClock />} onClick={() => setShowExtendDeadline(true)}>
              {project.deadline ? 'Extend Deadline' : 'Set Deadline'}
            </CommonButton>
          </div>
          <Table
            columns={extColumns}
            rows={deadlineExtensions}
            rowKey={(ext) => ext.id}
            tableClassName={pd.fitTable}
            empty={<EmptyState icon={FileText} title="No deadline extensions yet" message="Extensions to this project's deadline will appear here." />}
          />
        </>
      )}

      {decidingExtension && (() => {
        const ext = deadlineExtensions.find((e) => e.id === decidingExtension.id);
        return (
          <DecisionModal
            decision={decidingExtension.decision}
            title={`${decidingExtension.decision === 'approve' ? 'Approve' : 'Reject'} deadline extension`}
            summary={ext ? [
              { label: 'Project', value: project.name },
              { label: 'Deadline', value: `${formatDate(ext.previousDeadline)} → ${formatDate(ext.newDeadline)}` },
              { label: 'Reason', value: EXTENSION_REASON_LABEL[ext.reason] },
              { label: 'Requested by', value: ext.extendedByName || '' },
              ...(ext.remark ? [{ label: 'Their note', value: ext.remark }] : [])
            ] : []}
            remark={decisionRemark}
            onRemarkChange={setDecisionRemark}
            busy={deciding}
            onConfirm={handleDecideExtension}
            onClose={() => setDecidingExtension(null)}
          />
        );
      })()}

      {tab === 'attachments' && (
        <ProjectDocuments projectId={projectId} uploading={uploading} onUpload={handleUpload} refreshKey={`${project.attachments.length}:${completion?.updatedAt ?? ''}`} />
      )}
    </AppShell>
  );
}
