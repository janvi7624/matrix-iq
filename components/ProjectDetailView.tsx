'use client';

import { FormEvent, KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from '@/components/ui/AppLink';
import { Building2, AlertTriangle, BellRing, ArrowRightLeft, FileText, Handshake, Lock, MapPin, MessageSquare, Monitor, Package, Paperclip, Receipt, StickyNote, UserPlus, Users, Wrench, Clock, Hourglass, Download, Pencil, CheckCircle2, XCircle, Check, X, Printer, MoreVertical, PlayCircle, PauseCircle, Trophy, HelpCircle } from 'lucide-react';
import { EMPTY_EXTERNAL, externalContactError, type ExternalTechContact } from '@/lib/externalTechnicalTeam';
import ProjectCloseRequests from './ProjectCloseRequests';
import {
  CustomerResponseRecord,
  DeadlineExtensionReason,
  DeadlineExtensionStatus,
  DeliveryChallanRecord,
  DemoScheduleRecord,
  InstallationRecord,
  MarketingRequestRecord,
  NegotiationRecord,
  PoRecord,
  ProjectDeadlineExtensionRecord,
  ProjectPriority,
  ProjectRecord,
  ProjectStage,
  ProjectStatus,
  QuotationRecord,
  SiteVisitRecord,
  UserRole,
  ProjectHandoverRecord,
  ProjectTechnicalRequestView
} from '@/lib/types';
import { ASSIGNABLE_STAGES, closingProbabilityStyle, FORWARD_STAGES, stageIndex, STAGE_LABEL, projectProgressPercent, isStageStepDone } from '@/lib/projectStages';
import { TechnicalRosterEntry } from '@/lib/technicalRoster';
import { isTechnicalRole } from '@/lib/technicalRoles';
import { DOMAIN_DISPLAY_NAME } from '@/lib/domainLabels';
import { STAGE_LABEL as VISIT_STAGE_LABEL } from '@/lib/siteVisitReminder';
import { parseFollowUpNotes } from '@/lib/followUp';
import { exportListToPdf } from '@/lib/exportPdf';
import { MARKETING_STATUS_LABEL } from '@/lib/marketingRequestHelpers';
import { getPoPaymentStatus } from '@/lib/poPaymentStatus';
import { checkProjectCompleteness, PROJECT_FIELD_LABEL } from '@/lib/projectCompleteness';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import PageBackButton from './ui/PageBackButton';
import { SkeletonDetail } from './ui/Skeleton';
import historyStyles from './quotationHistory.module.css';
import ma from './mentorApproval.module.css';
import { downloadQuotationFromRecord } from '@/lib/quotationPdfFromRecord';
import calcStyles from './calculator.module.css';
import ProjectDepartmentField from './ui/ProjectDepartmentField';
import { DepartmentAmounts, ProjectDepartment, formatProjectDepartments, PROJECT_DEPARTMENT_LABEL } from '@/lib/projectDepartmentOptions';
import { departmentProductsError, pickedProductLabels, type DepartmentProducts } from '@/lib/projectDepartmentProducts';
import styles from './projectDetail.module.css';
import sp from './salesProjectDetail.module.css';
import { todayDateInputValue } from '@/lib/dateHelpers';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import StatusBadge, { StatusTone } from './ui/StatusBadge';
import ProjectDeadlineExtendModal from './ProjectDeadlineExtendModal';
import ProjectDailyActivityLog from './ProjectDailyActivityLog';
import PartnerSubmissionReviewPanel from './PartnerSubmissionReviewPanel';
import Modal, { ModalCancelButton, ModalOkButton } from './ui/Modal';
import { lostReasonLabel } from '@/lib/salesStageRules';
import ChoiceCards from './ui/ChoiceCards';
import ProjectSourceField from './ui/ProjectSourceField';
import ProjectLeadField from './ui/ProjectLeadField';
import OpportunityTypeField from './ui/OpportunityTypeField';
import { useProjectLeads } from './ui/useProjectLeads';
import { OPPORTUNITY_TYPE_LABEL, OpportunityType, nextLeadOnTypeChange } from '@/lib/projectLeadOptions';
import { fetchCached, invalidateProjectCaches } from '@/lib/fetchCached';
import { usePersistentFilter } from '@/lib/persistentFilter';
import RowActions from './ui/RowActions';
import Select from './ui/Select';
import Textarea from './ui/Textarea';
import { useOrgBranding } from '@/lib/shellDataStore';

// Every editable field on the Overview card, named as PATCH /api/projects/[id]
// names it, so the save below is a straight copy of what changed.
//
// These all used to behave in one of two broken ways: the selects and dates
// saved silently the instant you touched them (no confirmation — so it read as
// "nothing happened"), and the two numbers saved on EVERY KEYSTROKE, each save
// reloading the page's data and overwriting whatever had been typed since.
// Now the whole card is one form with one Save.
type OverviewField =
  | 'projectName' | 'projectBrief'
  | 'clientName' | 'company' | 'contactPerson' | 'altContactPhone' | 'phone' | 'email' | 'address' | 'source'
  | 'priority' | 'status' | 'stage' | 'coldCallResponded' | 'nextFollowUpDate'
  | 'closingProbabilityPercent' | 'approxPrice'
  | 'projectLeadId' | 'opportunityType'
  // Commit's own stage gate (lib/salesStageRules.ts STAGE_GATES.commit) — the
  // only two fields it demands, and until now the only way to fill them was
  // to already know their exact field names and send them in a hand-crafted
  // PATCH, since nothing on screen asked for either. Plain Overview fields,
  // same as every other gate's own fields (approxPrice for Quotation), so
  // they can be filled in any time before the move to Commit, not only at
  // the moment it is blocked.
  | 'expectedPoDate' | 'confirmedByContact';

const NUMERIC_OVERVIEW_FIELDS: OverviewField[] = ['closingProbabilityPercent', 'approxPrice'];

// Every overview field is PATCHed under its own name, because that is what
// app/api/projects/[id] reads — except project_name, which that route reads
// in snake_case (it arrived through the proposal form's fill-back path, see
// QuotationProposalForm's fillBack). Translated here rather than renaming the
// field to snake_case and leaving one odd member in the union above.
const OVERVIEW_PATCH_KEY: Partial<Record<OverviewField, string>> = { projectName: 'project_name' };

// The saved value of one field, always as the string an input holds. Pure and
// module-level so "what is on screen" and "what counts as changed" can never
// answer this question differently.
function savedOverviewValue(project: ProjectRecord, field: OverviewField): string {
  switch (field) {
    case 'projectName': return project.project_name || '';
    case 'projectBrief': return project.project_brief || '';
    case 'clientName': return project.client_name || '';
    case 'company': return project.company || '';
    case 'contactPerson': return project.contact_person || '';
    case 'altContactPhone': return project.alt_contact_phone || '';
    case 'phone': return project.phone || '';
    case 'email': return project.email || '';
    case 'address': return project.address || '';
    case 'source': return project.source || '';
    case 'priority': return project.priority;
    case 'status': return project.status;
    case 'stage': return project.stage;
    case 'coldCallResponded': return project.cold_call_responded || '';
    case 'nextFollowUpDate': return project.next_follow_up_date || '';
    case 'closingProbabilityPercent': return project.closing_probability_percent === '' ? '' : String(project.closing_probability_percent);
    case 'approxPrice': return project.approx_price === '' ? '' : String(project.approx_price);
    case 'projectLeadId': return project.project_lead_id || '';
    case 'opportunityType': return project.opportunity_type || '';
    case 'expectedPoDate': return project.expected_po_date || '';
    case 'confirmedByContact': return project.confirmed_by_contact || '';
  }
}

// Mirrors exactly what the PATCH route accepts, so a bad value is caught here
// with wording a person can act on instead of coming back as a 400.
export function validateOverviewField(field: OverviewField, raw: string): string {
  const value = raw.trim();
  if (field === 'source' && !value) return 'Source is required.';
  if (field === 'opportunityType' && !value) return 'Opportunity Type is required.';
  if (field === 'projectLeadId' && !value) return 'Project Lead / Mentor is required.';
  if (!value || !NUMERIC_OVERVIEW_FIELDS.includes(field)) return '';
  const num = Number(value);
  if (field === 'approxPrice') {
    if (!Number.isFinite(num)) return 'Enter the price as a number, e.g. 1250000.';
    if (num <= 0) return 'The price has to be more than zero. Clear the field if it is not known yet.';
    return '';
  }
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0 || num > 100) return 'Closing probability is a whole number between 0 and 100.';
  return '';
}

interface DetailResponse {
  project: ProjectRecord;
  siteVisits: SiteVisitRecord[];
  quotations: QuotationRecord[];
  demos: DemoScheduleRecord[];
  responses: CustomerResponseRecord[];
  negotiations: NegotiationRecord[];
  purchaseOrders: PoRecord[];
  installations: InstallationRecord[];
  deliveryChallans: DeliveryChallanRecord[];
  marketingRequests: MarketingRequestRecord[];
  deadlineExtensions: ProjectDeadlineExtensionRecord[];
  deadlineTier: 'plain' | 'manager' | 'admin';
  linkedLead: { id: string; name: string } | null;
  // Technical-person requests still waiting for approval — several different
  // people can be pending on the same project at once.
  technicalRequests: ProjectTechnicalRequestView[];
  // Whether the viewer may hand this project to a sales person (its new
  // owner) — lib/projectSalesOwner.ts canAssignSalesPerson.
  canAssignSalesPerson: boolean;
}

const STATUS_LABEL: Record<ProjectStatus, string> = { active: 'Active', on_hold: 'On Hold', won: 'Won', lost: 'Lost' };
const PRIORITY_LABEL: Record<ProjectPriority, string> = { low: 'Low', medium: 'Medium', high: 'High' };

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'timeline', label: 'Timeline' },
  { key: 'dailyTasks', label: 'Daily Report Tasks' },
  { key: 'quotations', label: 'Quotations' },
  { key: 'siteVisits', label: 'Site Visits' },
  { key: 'demo', label: 'Demo' },
  { key: 'responses', label: 'Customer Responses' },
  { key: 'negotiations', label: 'Negotiations' },
  { key: 'dc', label: 'Delivery Challans' },
  { key: 'marketing', label: 'Marketing Requests' },
  { key: 'po', label: 'Purchase Orders' },
  { key: 'installation', label: 'Installation' },
  { key: 'documents', label: 'Documents' },
  { key: 'activity', label: 'Activity Logs' },
  { key: 'notes', label: 'Notes' },
  { key: 'deadline', label: 'Deadline History' }
] as const;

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
type TabKey = (typeof TABS)[number]['key'];

const DC_STATUS_LABEL: Record<DeliveryChallanRecord['status'], string> = { prepared: 'Prepared', dispatched: 'Dispatched', returned: 'Returned', closed: 'Closed' };

function formatDate(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('en-IN');
  } catch {
    return iso;
  }
}

function formatDateTime(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('en-IN');
  } catch {
    return iso;
  }
}

const EMPTY_NEGOTIATION = { discussionDate: '', person: '', discussion: '', offerGiven: '', discount: '', revisedPrice: '', expectedClosure: '', remarks: '' };
const EMPTY_PO = { poNumber: '', poDate: '', amount: '', advanceReceived: '', paymentTerms: '', remarks: '' };
const EMPTY_INSTALLATION = { installationDate: '', assignedEngineer: '', remarks: '' };
const EMPTY_RESPONSE = { feedback: '', responseType: '' as CustomerResponseRecord['response_type'], responseOther: '', expectedDecisionDate: '', remarks: '' };

interface ProjectDetailViewProps {
  projectId: string;
  currentUser: { id?: string; username: string; role: UserRole; isPrivileged: boolean };
}

/**
 * One quotation on a project's Quotations tab.
 *
 * The row used to be a bare line of text — number and total — so the only
 * way to actually see a quotation listed here was to leave the project, find
 * it again in Quotation History, and open it there. Download reuses the same
 * helper the main list uses (which rebuilds the PDF from the stored
 * products_json, or opens the uploaded file for a proposal), and Revise
 * reuses the same reviseId route, so all three surfaces behave identically.
 */
function ProjectQuotationRow({ quotation }: { quotation: QuotationRecord }) {
  const toast = useToast();
  // The organization's logo/letterhead for the quotation PDF.
  const branding = useOrgBranding();
  const [busy, setBusy] = useState(false);

  async function handleDownload() {
    setBusy(true);
    try {
      const outcome = await downloadQuotationFromRecord(quotation, branding);
      if (outcome === 'nothing-to-download') {
        toast.error('This quotation has no PDF and no uploaded file to open.');
      }
    } catch {
      toast.error('Could not build this quotation PDF.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`${historyStyles.miniCardRow} ${historyStyles.miniCardRowSplit}`}>
      <div>
        <strong>{quotation.quotation_number}</strong>
        {quotation.revision_number > 0 ? ` · rev ${quotation.revision_number}` : ''}
        {' — ₹'}
        {quotation.total.toLocaleString('en-IN')}
        {quotation.status ? ` · ${quotation.status}` : ''}
      </div>
      <div className={historyStyles.rowActionsInline}>
        {/* Revise leads, as it does in the main list: it is the action
            people come to a past quotation for. */}
        <CommonButton variant="secondary" size="sm" leadingIcon={<Pencil />} href={`/quotation?reviseId=${quotation.id}`}>
          Revise
        </CommonButton>
        <CommonButton variant="secondary" size="sm" leadingIcon={<Download />} loading={busy} loadingLabel="Working…" onClick={handleDownload}>
          Download
        </CommonButton>
      </div>
    </div>
  );
}

export default function ProjectDetailView({ projectId, currentUser }: ProjectDetailViewProps) {
  const toast = useToast();
  const confirm = useConfirm();
  // Role Management's isPrivileged flag, resolved server-side — NOT
  // re-derived from role name, since an admin can toggle a role's
  // privileged status independently of what the role is called.
  const isPrivileged = currentUser.isPrivileged;
  // Sales members offered when accepting a partner submission. Fetched from
  // the lead-assignee endpoint (same "who counts as a sales rep" rule), with
  // /api/users/lite as the fallback for a viewer that endpoint refuses —
  // better a wider list than an empty dropdown that blocks the review.
  const [salesPeople, setSalesPeople] = useState<{ id: string; username: string; name: string }[]>([]);
  const isTechnical = isTechnicalRole(currentUser.role);
  const [data, setData] = useState<DetailResponse | null>(null);
  const [status, setStatus] = useState('Loading...');
  const [tab, setTab] = usePersistentFilter<TabKey>('projects.detail.tab', 'overview');
  const [showMoreActions, setShowMoreActions] = useState(false);
  const [remarkText, setRemarkText] = useState('');
  const [savingRemark, setSavingRemark] = useState(false);
  const [showExtendDeadline, setShowExtendDeadline] = useState(false);
  const [decidingExtension, setDecidingExtension] = useState<{ id: string; decision: 'approve' | 'reject' } | null>(null);
  const [decisionRemark, setDecisionRemark] = useState('');
  const [deciding, setDeciding] = useState(false);

  const [negForm, setNegForm] = useState(EMPTY_NEGOTIATION);
  const [poForm, setPoForm] = useState(EMPTY_PO);
  const [instForm, setInstForm] = useState(EMPTY_INSTALLATION);
  const [respForm, setRespForm] = useState(EMPTY_RESPONSE);
  const [busySection, setBusySection] = useState('');
  const [noteText, setNoteText] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [technicalRoster, setTechnicalRoster] = useState<TechnicalRosterEntry[]>([]);
  const [showHandover, setShowHandover] = useState(false);
  const [handoverToUserId, setHandoverToUserId] = useState('');
  const [handoverRemarks, setHandoverRemarks] = useState('');
  const [submittingHandover, setSubmittingHandover] = useState(false);
  const [allUsers, setAllUsers] = useState<{ id: string; username: string; name: string }[]>([]);
  const [pendingHandover, setPendingHandover] = useState<ProjectHandoverRecord | null>(null);
  const [handoverLogs, setHandoverLogs] = useState<ProjectHandoverRecord[]>([]);
  const [respondingHandover, setRespondingHandover] = useState(false);
  const [showDeclineForm, setShowDeclineForm] = useState(false);
  const [declineReason, setDeclineReason] = useState('');
  const [showHandoverHistory, setShowHandoverHistory] = useState(false);
  const [showAssignSalesPerson, setShowAssignSalesPerson] = useState(false);
  const [assignSalesPersonId, setAssignSalesPersonId] = useState('');
  const [submittingSalesPerson, setSubmittingSalesPerson] = useState(false);
  const [orgUsers, setOrgUsers] = useState<{ id: string; username: string; name: string }[]>([]);
  const [confirmingAssignment, setConfirmingAssignment] = useState(false);
  const [mentorApproving, setMentorApproving] = useState(false);
  const [mentorReminding, setMentorReminding] = useState(false);
  const [mentorReminded, setMentorReminded] = useState(false);
  const [showClarifyInput, setShowClarifyInput] = useState(false);
  const [clarificationText, setClarificationText] = useState('');
  // Technical person: picking one opens a request (approved by the engineer
  // or their department manager) — see lib/projectTechnicalRequest.ts.
  const [techPick, setTechPick] = useState<{ personId: string; note: string; neededBy: string } | null>(null);
  const [submittingTechPick, setSubmittingTechPick] = useState(false);
  // Which pending request (by id) currently has its Decline reason box open —
  // several requests can be pending at once, but only one decision is ever
  // being made at a time.
  const [decliningRequestId, setDecliningRequestId] = useState<string | null>(null);
  const [techDeclineReason, setTechDeclineReason] = useState('');
  const [techAssignIds, setTechAssignIds] = useState<Record<string, string>>({});
  const [decidingTech, setDecidingTech] = useState(false);
  // "Assign / Change Sales Person" — hands the project to a sales person as
  // its owner (unlike Assign Team, which only relabels it). Open to admins
  // and managers as well as to the technical person who created the project;
  // the server decides in lib/projectSalesOwner.ts canAssignSalesPerson and
  // tells us through data.canAssignSalesPerson. The sales team is fetched the
  // first time the picker opens.
  const [showSalesOwner, setShowSalesOwner] = useState(false);
  const [salesOwnerId, setSalesOwnerId] = useState('');
  const [savingSalesOwner, setSavingSalesOwner] = useState(false);
  const [salesUsers, setSalesUsers] = useState<{ id: string; username: string; name: string; department: string }[] | null>(null);

  useEffect(() => {
    fetchCached('/api/technical-roster')
      .then((rows: TechnicalRosterEntry[]) => setTechnicalRoster(rows))
      .catch(() => setTechnicalRoster([]));
  }, []);

  // Fetch users for the handover dropdown (server filters by department rules)
  useEffect(() => {
    fetchCached('/api/users/list?scope=handover')
      .then((users: { id: string; username: string; name: string }[]) => setAllUsers(users))
      .catch(() => setAllUsers([]));
  }, []);

  // The sales team for the "Assign Team" / sales person picker. Not the
  // handover-scoped list (limited to the viewer's own department — too
  // narrow, since an Admin correcting this label often isn't in Sales), and
  // no longer the whole org either: this labels a project's sales person, so
  // offering technical/accounts/HR staff here only produced a label the
  // Projects list then showed as fact. The server enforces the same rule.
  useEffect(() => {
    fetchCached('/api/users/list?scope=sales')
      .then((users: { id: string; username: string; name: string }[]) => setOrgUsers(users))
      .catch(() => setOrgUsers([]));
  }, []);

  // Check for pending handover requests on this project
  function loadHandoverStatus() {
    fetch(`/api/projects/${projectId}/handover`)
      .then((r) => (r.ok ? r.json() : []))
      .then((requests: ProjectHandoverRecord[]) => {
        const pending = requests.find((r) => r.status === 'pending');
        setPendingHandover(pending || null);
        setHandoverLogs(requests);
      })
      .catch(() => { setPendingHandover(null); setHandoverLogs([]); });
  }
  useEffect(() => { loadHandoverStatus(); }, [projectId]);

  async function submitHandover() {
    if (!handoverToUserId) { toast.error('Please select a person'); return; }
    setSubmittingHandover(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/handover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toUserId: handoverToUserId, remarks: handoverRemarks.trim() })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Request failed' }));
        toast.error(err.error || 'Failed to send handover request');
        return;
      }
      toast.success('Handover request sent! Waiting for approval.');
      setShowHandover(false);
      setHandoverToUserId('');
      setHandoverRemarks('');
      loadHandoverStatus();
    } catch {
      toast.error('Network error');
    } finally {
      setSubmittingHandover(false);
    }
  }

  async function respondToHandover(approved: boolean, responseRemarks: string) {
    if (!pendingHandover) return;
    setRespondingHandover(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/handover/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handoverRequestId: pendingHandover.id, approved, responseRemarks })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Request failed' }));
        toast.error(err.error || 'Failed to respond');
        return;
      }
      toast.success(approved ? 'Handover accepted! Project transferred to you.' : 'Handover declined.');
      // Accepting hands the project TO this viewer, so it now belongs in
      // their own project pickers. Kept unconditional rather than only on
      // approval, for the same reason the rule itself is uniform.
      invalidateProjectCaches();
      loadHandoverStatus();
      if (approved) load();
    } catch {
      toast.error('Network error');
    } finally {
      setRespondingHandover(false);
    }
  }

  async function load() {
    setStatus('Loading...');
    try {
      const response = await fetch(`/api/projects/${projectId}`);
      if (response.status === 404) {
        setStatus('This project could not be found — it may have been deleted.');
        return;
      }
      if (response.status === 403) {
        setStatus('You do not have permission to view this project.');
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      const json: DetailResponse = await response.json();
      setData(json);
      setStatus('');
    } catch {
      setStatus('Could not load this project. Try refreshing.');
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    if (!data?.project.partner_id) return;
    let cancelled = false;
    // .catch(() => null) before the handler, not after it: a failed request
    // has to fall through to the /api/users/lite branch below exactly as the
    // old `r.ok ? … : null` did. Rejecting here instead would skip the
    // fallback and leave the picker empty.
    fetchCached('/api/leads/assignees')
      .catch(() => null)
      .then((body) => {
        if (cancelled) return;
        if (body?.assignees) setSalesPeople(body.assignees);
        else return fetchCached('/api/users/lite').then((u) => { if (!cancelled) setSalesPeople(u); });
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [data?.project.partner_id]);

  const canEdit = useMemo(() => isPrivileged || data?.project.created_by === currentUser.username, [isPrivileged, data, currentUser.username]);

  // Lead -> Project automation — confirm/clarify actions on an
  // auto-created project awaiting the assignee's review.
  async function handleConfirmAssignment() {
    setConfirmingAssignment(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/confirm-assignment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error(body?.error || 'Could not confirm this assignment.');
        return;
      }
      toast.success('Assignment confirmed.');
      // Confirming makes this viewer the project's technical person, which is
      // one of the things resolveOwnerWhere uses to decide who sees it.
      invalidateProjectCaches();
      await load();
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setConfirmingAssignment(false);
    }
  }

  // Project Lead / Mentor approval (lib/projectMentorApproval.ts).
  async function handleMentorApprove() {
    setMentorApproving(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/mentor-approve`, { method: 'POST' });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error(body?.error || 'Could not approve this project.');
        return;
      }
      toast.success('Project approved.');
      invalidateProjectCaches();
      await load();
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setMentorApproving(false);
    }
  }

  // Nudge the Project Lead / Mentor. The button disables itself once sent so
  // one click does not become five — the server deliberately keeps no
  // cooldown of its own (see the route).
  async function handleMentorRemind() {
    setMentorReminding(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/mentor-approve/remind`, { method: 'POST' });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(body?.error || 'Could not send the reminder.');
        return;
      }
      setMentorReminded(true);
      toast.success(`Reminder sent to ${body?.remindedName || 'the Project Lead / Mentor'}.`);
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setMentorReminding(false);
    }
  }

  async function handleRequestClarification() {
    if (!clarificationText.trim()) return;
    setConfirmingAssignment(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/confirm-assignment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clarification: clarificationText.trim() }) });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error(body?.error || 'Could not send this request.');
        return;
      }
      toast.success('Clarification request sent.');
      setShowClarifyInput(false);
      setClarificationText('');
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setConfirmingAssignment(false);
    }
  }

  // Client/contact master fields — the Project Dashboard is meant to be the
  // single place these can be edited (every other module only references a
  // project by id, never patches these), but until now this view only
  // rendered them as static text even though PATCH /api/projects/[id]
  // already accepted them. Local draft + explicit Save (not per-keystroke
  // patching) so typing doesn't fire a request per character or fight the
  // reload this component does after every save.
  // Only the fields actually touched are held here; everything else reads
  // straight from the saved project. That is what lets an edit survive the
  // page's own refetches (a patch elsewhere in this view used to be able to
  // clobber an unsaved edit) while an untouched field can never go stale —
  // including after Close Project, which sets status and stage from outside
  // this card.
  const [overviewDraft, setOverviewDraft] = useState<Partial<Record<OverviewField, string>>>({});
  const [savingDetails, setSavingDetails] = useState(false);
  const [savingSkipped, setSavingSkipped] = useState(false);
  const [savingDepartments, setSavingDepartments] = useState(false);
  // null = no unsaved edit; an array = what the picker is currently showing,
  // not yet written. Kept separate from the saved value so ticking the second
  // box of a combined deal doesn't fire a save of the half-finished pick.
  const [departmentDraft, setDepartmentDraft] = useState<ProjectDepartment[] | null>(null);
  const [departmentAmountDraft, setDepartmentAmountDraft] = useState<DepartmentAmounts | null>(null);
  const [productDraft, setProductDraft] = useState<DepartmentProducts | null>(null);
  const projectLeads = useProjectLeads();

  const overviewValue = (field: OverviewField): string =>
    overviewDraft[field] ?? (data?.project ? savedOverviewValue(data.project, field) : '');

  function setOverviewField(field: OverviewField, value: string) {
    setOverviewDraft((draft) => ({ ...draft, [field]: value }));
  }

  // A field typed back to its saved value is not a change, so the Save bar
  // disappears again instead of offering to save nothing.
  const changedOverviewFields = useMemo(() => {
    const p = data?.project;
    if (!p) return [] as OverviewField[];
    return (Object.keys(overviewDraft) as OverviewField[]).filter((field) => (overviewDraft[field] ?? '') !== savedOverviewValue(p, field));
  }, [overviewDraft, data?.project]);

  async function handleSaveDetails() {
    if (!changedOverviewFields.length) return;
    for (const field of changedOverviewFields) {
      const problem = validateOverviewField(field, overviewDraft[field] ?? '');
      if (problem) {
        toast.error(problem);
        return;
      }
    }
    const patch: Record<string, unknown> = {};
    for (const field of changedOverviewFields) {
      const value = (overviewDraft[field] ?? '').trim();
      const key = OVERVIEW_PATCH_KEY[field] ?? field;
      patch[key] = NUMERIC_OVERVIEW_FIELDS.includes(field) && value !== '' ? Number(value) : value;
    }
    setSavingDetails(true);
    try {
      if (await patchProject(patch)) {
        // Cleared only on success, so a rejected save leaves the values on
        // screen to be corrected rather than silently reverting them.
        setOverviewDraft({});
        toast.success(changedOverviewFields.length === 1 ? 'Change saved.' : `${changedOverviewFields.length} changes saved.`);
      }
    } finally {
      setSavingDetails(false);
    }
  }

  // Returns whether the change was actually saved, so a caller holding
  // unsaved input (the numeric fields below) can keep it on screen to be
  // retried instead of silently reverting to the old value.
  async function patchProject(patch: Record<string, unknown>): Promise<boolean> {
    try {
      const response = await fetch(`/api/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || String(response.status));
      }
      // Every edit on this screen goes through here — client name, company,
      // stage, status — and all of them can change what a project picker on
      // another screen shows.
      invalidateProjectCaches();
      await load();
      return true;
    } catch (error) {
      // Show the server's own wording when it explained itself; a bare status
      // code means nothing to the person reading it.
      const message = error instanceof Error ? error.message : '';
      toast.error(!message || /^\d+$/.test(message) ? 'Could not save this change. Please try again.' : message);
      return false;
    }
  }

  // Kept out of the Overview card's draft on purpose: this is a checkbox, one
  // deliberate click per stage, so there is nothing to type and nothing to lose
  // by saving it straight away.
  // Saved on the spot rather than through overviewDraft, which is a
  // string-per-field map and cannot carry a list. Same approach as
  // toggleSkippedStage below, the other list-valued edit on this page.
  async function saveDepartments(next: ProjectDepartment[], nextAmounts: DepartmentAmounts, nextProducts?: DepartmentProducts) {
    const productError = nextProducts ? departmentProductsError(nextProducts, next) : null;
    if (productError) {
      toast.error(productError);
      return;
    }
    setSavingDepartments(true);
    try {
      await patchProject({ departments: next, departmentAmounts: nextAmounts, ...(nextProducts ? { departmentProducts: nextProducts } : {}) });
      setProductDraft(null);
      // Only drop the draft once the write succeeded — a failed save must
      // leave the person's pick on screen to retry, not silently revert it.
      setDepartmentDraft(null);
      setDepartmentAmountDraft(null);
    } finally {
      setSavingDepartments(false);
    }
  }

  async function toggleSkippedStage(stage: ProjectStage, skip: boolean) {
    const current = data?.project.skipped_stages ?? [];
    const next = skip ? [...current, stage] : current.filter((s) => s !== stage);
    setSavingSkipped(true);
    try {
      await patchProject({ skippedStages: next });
    } finally {
      setSavingSkipped(false);
    }
  }

  // Enter anywhere on the card saves it, so the keyboard path matches the
  // button. Escape puts every field back to what is stored.
  function overviewKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      void handleSaveDetails();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOverviewDraft({});
    }
  }

  // External team (name / company / number / email) instead of an internal person.
  const [externalDraft, setExternalDraft] = useState<ExternalTechContact | null>(null);
  const [externalError, setExternalError] = useState('');
  const [savingExternal, setSavingExternal] = useState(false);
  async function saveExternal() {
    if (!externalDraft || !data) return;
    const err = externalContactError(externalDraft);
    setExternalError(err ?? '');
    if (err) return;
    setSavingExternal(true);
    const ok = await patchProject({ externalTechnicalTeam: [...(data.project.external_technical_team ?? []), externalDraft] });
    setSavingExternal(false);
    if (ok) {
      setExternalDraft(null);
      toast.success('External team added.');
    }
  }
  async function removeExternal(index: number) {
    if (!data) return;
    const list = data.project.external_technical_team ?? [];
    if (!(await confirm({ message: `Remove external team ${list[index]?.name ?? ''} from this project?`, danger: true }))) return;
    await patchProject({ externalTechnicalTeam: list.filter((_, i) => i !== index) });
  }

  function handleTechnicalPersonSelect(value: string) {
    if (!value) return;
    if (value === '__external__') {
      setExternalError('');
      setExternalDraft({ ...EMPTY_EXTERNAL });
      return;
    }
    setTechPick({ personId: value, note: '', neededBy: '' });
  }

  // A project can have several technical people at once, all equal — this
  // removes just the one picked, not the whole team (see
  // lib/projectTechnicalRequest.ts's removeTechnicalPerson).
  async function handleRemoveTechnicalPerson(personId: string, personName: string) {
    if (!(await confirm({ message: `Remove ${personName} from this project?`, danger: true }))) return;
    await patchProject({ removeTechnicalPersonId: personId });
  }

  async function submitTechnicalPick() {
    if (!techPick) return;
    setSubmittingTechPick(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/technical-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(techPick)
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(body?.error || 'Could not send this request.');
        return;
      }
      const name = technicalRoster.find((p) => p.id === techPick.personId)?.name || 'They';
      toast.success(body?.mode === 'assigned' ? `${name} is now the technical person.` : `Request sent. ${name} will be assigned once it's approved.`);
      setTechPick(null);
      await load();
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setSubmittingTechPick(false);
    }
  }

  async function withdrawTechnicalRequest(requestId: string, personName: string) {
    if (!(await confirm({ message: `Withdraw the request for ${personName}?` }))) return;
    const response = await fetch(`/api/projects/${projectId}/technical-request?requestId=${encodeURIComponent(requestId)}`, { method: 'DELETE' });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      toast.error(body?.error || 'Could not withdraw the request.');
    } else {
      toast.success('Request withdrawn.');
    }
    await load();
  }

  async function decideTechnicalRequest(requestId: string, decision: 'approve' | 'decline') {
    const request = data?.technicalRequests.find((r) => r.id === requestId);
    if (!request) return;
    if (decision === 'decline' && !techDeclineReason.trim()) {
      toast.error('Give a reason so the sales team knows what to do next.');
      return;
    }
    setDecidingTech(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/technical-request/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: request.id, decision, remarks: decision === 'decline' ? techDeclineReason.trim() : '', assignUserId: techAssignIds[request.id] || '' })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(body?.error || 'Could not save your decision.');
        await load();
        return;
      }
      toast.success(decision === 'approve' ? 'Approved — the technical person is assigned.' : 'Request declined.');
      setDecliningRequestId(null);
      setTechDeclineReason('');
      // Every panel's override is dropped, not just this request's: load()
      // refetches the list, so any override still held for a request that has
      // since changed underneath us would be stale.
      setTechAssignIds({});
      await load();
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setDecidingTech(false);
    }
  }

  async function handleDecideExtension() {
    if (!decidingExtension) return;
    if (decidingExtension.decision === 'reject' && !decisionRemark.trim()) {
      toast.error('A remark is required to reject this request.');
      return;
    }
    setDeciding(true);
    try {
      const response = await fetch(`/api/projects/deadline-extensions/${decidingExtension.id}/decide`, {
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

  async function handleAddNote(e: FormEvent) {
    e.preventDefault();
    if (!noteText.trim()) return;
    setSavingNote(true);
    try {
      await patchProject({ action: 'addNote', text: noteText });
      setNoteText('');
    } finally {
      setSavingNote(false);
    }
  }

  async function handleUploadAttachment(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setUploadingAttachment(true);
    try {
      const body = new FormData();
      body.append('folder', 'project');
      Array.from(fileList).forEach((f) => body.append('files', f));
      const response = await fetch('/api/uploads', { method: 'POST', body });
      if (!response.ok) throw new Error(String(response.status));
      const uploaded: { urls: string[] } = await response.json();
      await patchProject({ action: 'addAttachment', urls: uploaded.urls });
    } catch {
      toast.error('Could not upload one or more attachments.');
    } finally {
      setUploadingAttachment(false);
    }
  }

  async function handleAddRemark(e: FormEvent) {
    e.preventDefault();
    if (!remarkText.trim()) return;
    setSavingRemark(true);
    try {
      await patchProject({ action: 'addRemark', remarks: remarkText });
      setRemarkText('');
    } finally {
      setSavingRemark(false);
    }
  }

  async function handleAddNegotiation(e: FormEvent) {
    e.preventDefault();
    if (!negForm.discussionDate) {
      toast.error('Discussion date is required.');
      return;
    }
    setBusySection('negotiation');
    try {
      const response = await fetch('/api/negotiation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, ...negForm, revisedPrice: Number(negForm.revisedPrice) || 0 })
      });
      if (!response.ok) throw new Error(String(response.status));
      setNegForm(EMPTY_NEGOTIATION);
      await load();
    } catch {
      toast.error('Could not save this negotiation entry.');
    } finally {
      setBusySection('');
    }
  }

  async function handleDeleteNegotiation(id: string) {
    if (!(await confirm({ message: 'Delete this negotiation entry?', danger: true }))) return;
    await fetch(`/api/negotiation/${id}`, { method: 'DELETE' });
    await load();
  }

  async function handleAddPo(e: FormEvent) {
    e.preventDefault();
    if (!poForm.poNumber.trim()) {
      toast.error('PO number is required.');
      return;
    }
    setBusySection('po');
    try {
      const response = await fetch('/api/po', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, ...poForm, amount: Number(poForm.amount) || 0, advanceReceived: Number(poForm.advanceReceived) || 0 })
      });
      if (!response.ok) throw new Error(String(response.status));
      // Recording the PO closes the deal as won (see POST /api/po) — say so,
      // and say why when it could not, since that also means the sales target
      // will not count this deal yet.
      const saved = await response.json().catch(() => null);
      if (saved?.wonBlockedReason) toast.error(saved.wonBlockedReason);
      else if (saved?.projectClosedAsWon) toast.success('PO saved — project closed as won.');
      setPoForm(EMPTY_PO);
      await load();
    } catch {
      toast.error('Could not save this PO.');
    } finally {
      setBusySection('');
    }
  }

  async function handleDeletePo(id: string) {
    if (!(await confirm({ message: 'Delete this PO?', danger: true }))) return;
    await fetch(`/api/po/${id}`, { method: 'DELETE' });
    await load();
  }

  async function handleAddInstallation(e: FormEvent) {
    e.preventDefault();
    if (!instForm.installationDate) {
      toast.error('Installation date is required.');
      return;
    }
    setBusySection('installation');
    try {
      const response = await fetch('/api/installation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, ...instForm })
      });
      if (!response.ok) throw new Error(String(response.status));
      setInstForm(EMPTY_INSTALLATION);
      await load();
    } catch {
      toast.error('Could not save this installation.');
    } finally {
      setBusySection('');
    }
  }

  async function handleInstallationStatus(id: string, statusValue: InstallationRecord['status']) {
    const response = await fetch(`/api/installation/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: statusValue })
    });
    // Completing an installation also closes the deal as won — unless the Won
    // checklist blocks it. Say why, rather than leaving someone to wonder
    // why the project's status did not move.
    const body = await response.json().catch(() => null);
    if (body?.wonBlockedReason) toast.error(body.wonBlockedReason);
    await load();
  }

  async function handleAddResponse(e: FormEvent) {
    e.preventDefault();
    setBusySection('response');
    try {
      const response = await fetch('/api/customer-response', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, ...respForm })
      });
      if (!response.ok) throw new Error(String(response.status));
      setRespForm(EMPTY_RESPONSE);
      await load();
    } catch {
      toast.error('Could not save this response.');
    } finally {
      setBusySection('');
    }
  }

  function handleExportPdf() {
    if (!data) return;
    exportListToPdf(
      `Project ${data.project.id} — Activity Timeline`,
      ['Date', 'Stage', 'Event', 'By', 'Remarks'],
      data.project.timeline.map((t) => [formatDateTime(t.at), STAGE_LABEL[t.stage as ProjectStage] || t.stage, t.label, t.by, t.remarks]),
      `project-${data.project.id}-timeline.pdf`
    );
  }

  function handleAssignTeam() {
    if (!data) return;
    const current = orgUsers.find((u) => u.name === data.project.sales_person || u.username === data.project.sales_person);
    setAssignSalesPersonId(current?.id || '');
    setShowAssignSalesPerson(true);
  }

  async function submitAssignSalesPerson() {
    if (!assignSalesPersonId) { toast.error('Please select a person'); return; }
    setSubmittingSalesPerson(true);
    try {
      await patchProject({ salesPersonId: assignSalesPersonId });
      setShowAssignSalesPerson(false);
    } finally {
      setSubmittingSalesPerson(false);
    }
  }

  function openSalesOwnerPicker() {
    setSalesOwnerId('');
    setShowSalesOwner(true);
    if (salesUsers) return;
    // Already loaded eagerly into orgUsers on mount, so this is normally a
    // cache hit rather than a second request for the same list.
    fetchCached('/api/users/list?scope=sales')
      .then((users: { id: string; username: string; name: string; department: string }[]) => setSalesUsers(users))
      .catch(() => {
        // Left unloaded so the next open tries again.
        toast.error('Could not load the sales team.');
        setShowSalesOwner(false);
      });
  }

  async function submitSalesOwner() {
    if (!salesOwnerId) return;
    setSavingSalesOwner(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/sales-person`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ salesPersonId: salesOwnerId })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(body?.error || 'Could not assign the sales person.');
        return;
      }
      const name = salesUsers?.find((u) => u.id === salesOwnerId)?.name || body?.project?.sales_person_name || body?.project?.sales_person;
      toast.success(name ? `${name} is now the sales person.` : 'Sales person assigned.');
      setShowSalesOwner(false);
      await load();
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setSavingSalesOwner(false);
    }
  }

  // The Close Project dialog — one place to set the outcome: Active, On Hold,
  // Won or Lost. Lost then asks why (lib/salesStageRules.ts LOST_REASONS —
  // the server rejects any other value). The Status dropdown opens the same
  // dialog with Lost pre-picked, so the two are always in step.
  const [closeLostOpen, setCloseLostOpen] = useState(false);
  // 'other' = close for a reason outside the Lost list: sent to the manager
  // for approval (components/ProjectCloseRequests.tsx), not closed directly.
  const [closeChoice, setCloseChoice] = useState<ProjectStatus | 'other' | ''>('');
  const [lostReason, setLostReason] = useState('');
  const [otherReason, setOtherReason] = useState('');
  const [closeReqKey, setCloseReqKey] = useState(0);
  const [holdReason, setHoldReason] = useState('');
  const [savingClose, setSavingClose] = useState(false);

  // The Won checklist dialog. The server has always demanded project_name,
  // company, a quotation, and PO details before allowing Won (see
  // lib/salesStageRules.ts's STATUS_GATES and the PATCH route's won-closing
  // gate) — what was missing was anywhere on screen that said so before the
  // request came back with a wall of text naming fields nobody knew were
  // required. This dialog shows the checklist live and, for the three plain
  // text fields plus the PO, lets it be completed right here instead of
  // bouncing to the Overview tab and back.
  const [closeWonOpen, setCloseWonOpen] = useState(false);
  const [wonDraft, setWonDraft] = useState({ projectName: '', company: '', projectBrief: '', poNumber: '', poValue: '', poDate: '' });
  const [savingWon, setSavingWon] = useState(false);

  // Opens the "Close as Won" checklist: every missing item is shown red with
  // a box to fill it right there (or a link to it), so nobody has to close an
  // error toast and hunt for the field.
  function openCloseWon() {
    if (!data) return;
    if (!data.project.assigned_technical_person_id && !data.technicalRequests.length && !(data.project.external_technical_team ?? []).length) {
      toast.error('Assign a technical owner first — use "Request a technical person" (or add an External team) in the Assigned Technical People field below, then close as won.');
      return;
    }
    setWonDraft({
      projectName: String(overviewValue('projectName') || data.project.project_name || ''),
      company: String(overviewValue('company') || data.project.company || ''),
      projectBrief: String(overviewValue('projectBrief') || data.project.project_brief || ''),
      poNumber: '',
      poValue: '',
      poDate: ''
    });
    setCloseWonOpen(true);
  }

  async function handleCloseProject() {
    if (!data) return;
    setCloseChoice('');
    setLostReason('');
    setCloseLostOpen(true);
  }

  // ?action=close opens the SAME Close dialog the toolbar opens — no second
  // copy of the Won/Lost gates (PO + technical person for Won, a written
  // reason for Lost), which is the whole point: callers elsewhere link here
  // instead of re-implementing a flow that would then drift. Fires once, and
  // only after the project has loaded, since the dialog needs the project.
  const closeParam = useSearchParams().get('action') === 'close';
  const closeAutoOpened = useRef(false);
  useEffect(() => {
    // The SAME guard the toolbar's Close button carries (canEdit && !isClosed)
    // — a deep link must not open a dialog the button itself would not offer.
    // isClosed itself is declared further down (it needs `project`, which only
    // exists after the !data early return), so its test is repeated here
    // rather than referenced: naming it in this effect's dependency array
    // would read the const during render, before its own declaration runs.
    if (!closeParam || closeAutoOpened.current || !data || !canEdit) return;
    const p = data.project;
    if (p.stage === 'closed_lost' || p.status === 'lost' || p.status === 'won' || p.stage === 'completed') return;
    closeAutoOpened.current = true;
    setCloseChoice('');
    setLostReason('');
    setCloseLostOpen(true);
  }, [closeParam, data, canEdit]);

  async function handleConfirmClose() {
    if (!data || !closeChoice) return;
    if (closeChoice === 'won') {
      setCloseLostOpen(false);
      // The API enforces this regardless; checked here so the person gets a
      // useful instruction instead of a rejected request. Deliberately
      // points at the existing Technical Person picker rather than asking
      // inline: an assignment has to go through that approval request (with
      // its note and needed-by), and a second way to start one would fork
      // that flow. Kept as its own early check, outside the checklist dialog
      // below — unlike the others, there is nothing to type here, only a
      // picker to use, so a dialog row for it would just repeat this toast.
      openCloseWon();
      return;
    }
    if (closeChoice === 'other') {
      setSavingClose(true);
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/close-request`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: otherReason.trim() })
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error(d.error || 'Could not send the close request.');
          return;
        }
        toast.success('Sent to your manager for approval.');
        setOtherReason('');
        setCloseLostOpen(false);
        setCloseReqKey((k) => k + 1);
        void load();
      } finally {
        setSavingClose(false);
      }
      return;
    }
    setSavingClose(true);
    try {
      // Lost needs a reason: the Lost gate rejects the transition without one.
      const saved =
        closeChoice === 'lost'
          ? lostReason
            ? await patchProject({ stage: 'closed_lost', lostReason: lostReason.trim() })
            : false
          : closeChoice === 'on_hold'
            ? holdReason.trim()
              ? await patchProject({ status: 'on_hold', holdReason: holdReason.trim() })
              : false
            : await patchProject({ status: closeChoice });
      if (saved) setCloseLostOpen(false);
    } finally {
      setSavingClose(false);
    }
  }

  async function handleConfirmCloseWon() {
    const hasLinkedPo = (data?.purchaseOrders.length ?? 0) > 0;
    const patch: Record<string, unknown> = { status: 'won' };
    // project_name is the one field the PATCH route reads in snake_case (see
    // OVERVIEW_PATCH_KEY's comment above) — every other field here is
    // camelCase, matching the route's body.company/body.projectBrief.
    if (wonDraft.projectName.trim()) patch.project_name = wonDraft.projectName.trim();
    if (wonDraft.company.trim()) patch.company = wonDraft.company.trim();
    if (wonDraft.projectBrief.trim()) patch.projectBrief = wonDraft.projectBrief.trim();
    // A PO already on record (the Purchase Orders tab) is what the server
    // judges the gate against regardless — these are only sent as the
    // fallback it uses when none exists yet, same as typing them straight
    // into the Purchase Orders tab would do.
    if (!hasLinkedPo) {
      if (wonDraft.poNumber.trim()) patch.poNumber = wonDraft.poNumber.trim();
      if (wonDraft.poValue.trim()) patch.poValue = Number(wonDraft.poValue);
      if (wonDraft.poDate) patch.poDate = wonDraft.poDate;
    }
    setSavingWon(true);
    try {
      if (await patchProject(patch)) setCloseWonOpen(false);
    } finally {
      setSavingWon(false);
    }
  }

  if (status && !data) {
    return (
      <AppShell title="Project Detail" subtitle="Loading…">
          <div className={styles.topActionsRow}>
            <PageBackButton fallbackRoute="/projects" />
          </div>
          {status === 'Loading...' ? <SkeletonDetail panels={3} pairs={6} withTopRow={false} /> : <div className={historyStyles.status}>{status}</div>}
      </AppShell>
    );
  }
  if (!data) return null;

  const { project, siteVisits, quotations, demos, responses, negotiations, purchaseOrders, installations, deliveryChallans, marketingRequests, deadlineExtensions, deadlineTier, linkedLead, technicalRequests, canAssignSalesPerson } = data;
  const currentIdx = stageIndex(project.stage);
  // "Close as Won" checklist — recomputed on every render so each row's icon
  // and the button's disabled state track wonDraft live as it is typed.
  // Quotation and PO are existence checks against separate tables (never
  // fields on wonDraft itself), mirroring exactly what the PATCH route
  // checks server-side.
  const wonHasProjectName = wonDraft.projectName.trim().length > 0;
  const wonHasCompany = wonDraft.company.trim().length > 0;
  const wonHasBrief = wonDraft.projectBrief.trim().length > 0;
  const wonHasQuotation = quotations.length > 0;
  const wonHasLinkedPo = purchaseOrders.length > 0;
  const wonHasPoDraft = wonDraft.poNumber.trim().length > 0 && wonDraft.poValue.trim().length > 0 && !!wonDraft.poDate;
  const wonHasPo = wonHasLinkedPo || wonHasPoDraft;
  const wonReady = wonHasProjectName && wonHasCompany && wonHasBrief && wonHasQuotation && wonHasPo;
  // Installation/Completed are retired Project Progress stages (existing
  // records may still carry them, but no project can be set to them going
  // forward) — the select still needs to render the CURRENT value correctly
  // for those legacy records without offering it as a choice for anyone else.
  // 'closed_lost' is deliberately NOT offered in the stage dropdown. Losing a
  // deal requires a reason (the Lost gate in lib/salesStageRules.ts), and the
  // Close Project action is what collects it — picking Closed Lost from here
  // would stage an edit that the server then refuses, with nowhere on screen to
  // answer it. That was the bug.
  //
  // Won already works this way: an outcome reached through Close Project, not a
  // stage anyone picks. Lost now matches.
  //
  // Still rendered when the project is ALREADY closed lost, so the select shows
  // its real current value rather than silently appearing to be something else.
  const stageSelectOptions = (ASSIGNABLE_STAGES.includes(project.stage) ? ASSIGNABLE_STAGES : [...ASSIGNABLE_STAGES, project.stage])
    .filter((s) => s !== 'closed_lost' || project.stage === 'closed_lost');
  // status === 'won' covers a project closed via the current "Close Project
  // → Won" path (which no longer sets stage to the retired 'completed'
  // value) — stage === 'completed' is kept for existing legacy records.
  const isClosed = project.stage === 'closed_lost' || project.status === 'lost' || project.status === 'won' || project.stage === 'completed';
  const isOverdue = !isClosed && !!project.next_follow_up_date && project.next_follow_up_date < new Date().toISOString().slice(0, 10);
  // A linked quotation counts even before quote_value has been filled in.
  const progressPercent = project.status === 'lost' ? 100 : projectProgressPercent({ ...project, quote_value: quotations.length ? Math.max(Number(project.quote_value) || 0, 1) : project.quote_value });
  const totalPoAmount = purchaseOrders.reduce((sum, po) => sum + po.amount, 0);
  const totalAdvance = purchaseOrders.reduce((sum, po) => sum + po.advance_received, 0);
  // Expected PO Date / Customer contact who confirmed are end-of-pipeline
  // fields and were clutter on an ordinary Prospect or Demo deal, where
  // there is nothing to put in them yet. They are NOT deferred to Won
  // though: they are the Commit gate's own fields
  // (lib/salesStageRules.ts STAGE_GATES.commit), and that gate fires on the
  // move INTO Commit — so they have to be fillable BEFORE the stage is
  // saved, not after. Keying off the DRAFT stage is what makes that work:
  // picking "Commit" in the Current stage select reveals the two boxes
  // immediately, in the same unsaved card, and one Save applies all three.
  // Hiding them from the draft stage instead of project.stage is the whole
  // trick — the other way round, Commit could never be reached from here.
  //
  // Also shown on a Won deal, on the retired past-pipeline stages
  // (stageIndex maps those past the last step), and whenever either field
  // already holds a value, so a legacy record stays readable and
  // correctable rather than hiding data somebody entered.
  const draftStageIdx = stageIndex(overviewValue('stage') as ProjectStage);
  const showCommitGateFields =
    project.status === 'won' ||
    draftStageIdx >= stageIndex('commit') ||
    !!project.expected_po_date ||
    !!project.confirmed_by_contact;
  // Payment is purely post-win: before a PO exists every figure in it is
  // zero. Shown once the deal is Won, or whenever real PO money is on the
  // project regardless of status, so a legacy record never hides a payment.
  const showPaymentCard = project.status === 'won' || totalPoAmount > 0 || totalAdvance > 0;
  const followUps = quotations
    .flatMap((q) => parseFollowUpNotes(q.follow_up_notes_json).map((n) => ({ ...n, quotationNumber: q.quotation_number })))
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  const latestQuotation = [...quotations].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
  const latestDemo = [...demos].sort((a, b) => (a.scheduled_at < b.scheduled_at ? 1 : -1))[0];
  // Every formally assigned technical person (project.assigned_technical_people
  // — set once a technical-person request is approved or a direct assignment
  // is made, see lib/projectTechnicalRequest.ts's applyTechnicalAssignment)
  // has to be in this set explicitly: a freshly-approved project with no demo
  // or site visit logged yet would otherwise have nothing here at all and the
  // card would wrongly read "Unassigned" despite real, approved assignments.
  const technicalTeam = [
    ...new Set(
      [...project.assigned_technical_people.map((p) => p.name), ...demos.flatMap((d) => d.technical_members), ...demos.map((d) => d.assigned_technical_person), ...siteVisits.flatMap((v) => v.team_technical)].filter(
        Boolean
      )
    )
  ];
  const skippedStages = project.skipped_stages ?? [];
  // Show Save only once the pick actually differs from what is stored — both
  // sides are canonically ordered by parseProjectDepartments/the picker, so a
  // plain join comparison is exact, not order-dependent.
  // Dirty when either the department list OR the split changed — editing only
  // an amount has to offer Save too.
  const departmentDirty =
    (departmentDraft !== null && departmentDraft.join(',') !== (project.departments ?? []).join(',')) ||
    (departmentAmountDraft !== null &&
      JSON.stringify(departmentAmountDraft) !== JSON.stringify(project.department_amounts ?? {})) ||
    (productDraft !== null && JSON.stringify(productDraft) !== JSON.stringify(project.department_products ?? {}));
  const salesTeam = [...new Set([project.sales_person, ...siteVisits.flatMap((v) => v.team_sales)].filter(Boolean))];
  // "Change" once the project already has one — correcting a wrong sales
  // person is the everyday case for an admin, and "Assign" reads as if the
  // field were empty.
  const salesOwnerActionLabel = project.sales_person ? 'Change Sales Person' : 'Assign Sales Person';
  // Latest reason given for putting the deal on hold (timeline remark).
  const holdNote = [...project.timeline].filter((t) => t.label === 'Put on hold').sort((a, b) => (a.at < b.at ? 1 : -1))[0]?.remarks || '';
  const lastActivity = [...project.timeline].sort((a, b) => (a.at < b.at ? 1 : -1))[0];
  const tabCounts: Partial<Record<TabKey, number>> = {
    timeline: project.timeline.length,
    quotations: quotations.length,
    siteVisits: siteVisits.length,
    demo: demos.length,
    responses: responses.length,
    negotiations: negotiations.length,
    dc: deliveryChallans.length,
    marketing: marketingRequests.length,
    po: purchaseOrders.length,
    installation: installations.length,
    documents: project.attachments.length,
    notes: project.notes.length,
    deadline: deadlineExtensions.length
  };

  return (
    <AppShell title={project.client_name || project.company || `Project ${project.id}`} subtitle={`Project ${project.id} — the central workspace for this deal.`}>
        <div className={sp.topBar}>
          <PageBackButton fallbackRoute="/projects" />
          <span className={sp.grow} />
          <CommonButton variant="secondary" leadingIcon={<Package />} href={`/interior/designs?project=${project.id}`}>Interior Designs</CommonButton>
          <CommonButton variant="secondary" leadingIcon={<Download />} onClick={handleExportPdf}>Export Timeline PDF</CommonButton>
          <CommonButton variant="secondary" leadingIcon={<Printer />} onClick={() => window.print()}>Print</CommonButton>
        </div>

        {linkedLead && (
          <div className={historyStyles.status} style={{ marginBottom: 8 }}>
            Created From Lead: <strong>{linkedLead.name}</strong>{' '}
            <CommonButton variant="secondary" size="sm" href="/leads" style={{ marginLeft: 8 }}>Open Lead</CommonButton>
          </div>
        )}

        {project.partner_id && (
          <PartnerSubmissionReviewPanel project={project} salesPeople={salesPeople} onReviewed={load} />
        )}

        {/* Project Lead / Mentor approval gate. Three audiences, three
            different things to do about it:
              - the lead themselves: approve it;
              - an admin: approve in the lead's absence (same rule as
                app/api/projects/[id]/mentor-approve/route.ts) — the copy must
                not tell them they ARE the lead, because the timeline records
                a stand-in differently;
              - whoever raised or sells the project: nudge the lead.
            Anyone else just sees why the project is stuck. */}
        {project.mentor_approval_status === 'pending' && (() => {
          const leadName = project.project_lead_name || 'the Project Lead / Mentor';
          const isTheLead = project.project_lead_id === currentUser.id;
          const isAdmin = currentUser.role === 'admin' || currentUser.role === 'superadmin';
          // Mirrors the remind route's own check, so the button is only
          // offered to someone the server will actually accept it from.
          const canRemind =
            !isTheLead &&
            !!project.project_lead_id &&
            (isAdmin || project.created_by === currentUser.username || project.sales_person === currentUser.username);
          const isActionable = isTheLead || isAdmin || canRemind;

          const remindButton = canRemind && (
            mentorReminded ? (
              <span className={ma.sentNote}><Check size={15} /> Reminder sent to {leadName}</span>
            ) : (
              <CommonButton variant="secondary" leadingIcon={<BellRing size={15} />} disabled={mentorReminding} onClick={handleMentorRemind}>
                {mentorReminding ? 'Sending…' : `Remind ${leadName}`}
              </CommonButton>
            )
          );

          return (
            <div className={`${ma.panel} ${isActionable ? '' : ma.panelMuted}`}>
              <span className={ma.icon} aria-hidden="true">
                {isTheLead ? <BellRing size={18} /> : <Hourglass size={18} />}
              </span>
              <div className={ma.body}>
                {isTheLead ? (
                  <>
                    <span className={ma.title}>Your approval is needed</span>
                    <span className={ma.text}>
                      You are the Project Lead / Mentor on this project. It can&apos;t be closed as won, lost or put on hold until you approve it.
                    </span>
                    <div className={ma.actions}>
                      <CommonButton variant="primary" leadingIcon={<Check size={15} />} disabled={mentorApproving} onClick={handleMentorApprove}>
                        {mentorApproving ? 'Approving…' : 'Approve Project'}
                      </CommonButton>
                    </div>
                  </>
                ) : (
                  <>
                    <span className={ma.title}>
                      Waiting for approval from <span className={ma.who}>{leadName}</span>
                    </span>
                    <span className={ma.text}>
                      Until they approve, this project can&apos;t be closed as won, lost or put on hold.
                      {isAdmin && ' As an admin you can approve on their behalf if they are unavailable — the timeline will record it as an admin approval.'}
                    </span>
                    {(isAdmin || canRemind) && (
                      <div className={ma.actions}>
                        {remindButton}
                        {isAdmin && (
                          <CommonButton variant="secondary" leadingIcon={<Check size={15} />} disabled={mentorApproving} onClick={handleMentorApprove}>
                            {mentorApproving ? 'Approving…' : 'Approve on their behalf'}
                          </CommonButton>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })()}

        {project.lead_confirmation_status === 'pending_confirmation' && project.created_by === currentUser.username && (
          <div className={`${historyStyles.detailPanel} ${historyStyles.detailPanelFlush}`} style={{ borderLeft: '4px solid var(--mx-warning, #d97706)', marginBottom: 16 }}>
            <strong>New assignment — please confirm.</strong> This project was created automatically from a lead assigned to you.
            {!showClarifyInput ? (
              <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
                <CommonButton variant="primary" disabled={confirmingAssignment} onClick={handleConfirmAssignment}>
                  {confirmingAssignment ? 'Confirming…' : 'Confirm Assignment'}
                </CommonButton>
                <CommonButton variant="secondary" disabled={confirmingAssignment} onClick={() => setShowClarifyInput(true)}>
                  Request Clarification
                </CommonButton>
              </div>
            ) : (
              <div style={{ marginTop: 10 }}>
                <textarea
                  className={calcStyles.formControl}
                  rows={2}
                  placeholder="What do you need clarified before confirming?"
                  value={clarificationText}
                  onChange={(e) => setClarificationText(e.target.value)}
                />
                <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
                  <CommonButton variant="secondary" onClick={() => setShowClarifyInput(false)}>Cancel</CommonButton>
                  <CommonButton variant="primary" disabled={confirmingAssignment || !clarificationText.trim()} onClick={handleRequestClarification}>
                    Send Request
                  </CommonButton>
                </div>
              </div>
            )}
          </div>
        )}

        {project.lead_confirmation_status && (() => {
          const completeness = checkProjectCompleteness(project);
          if (completeness.isComplete) return null;
          const FIELD_LABEL = PROJECT_FIELD_LABEL;
          return (
            <div className={`${historyStyles.detailPanel} ${historyStyles.detailPanelFlush}`} style={{ marginBottom: 16 }}>
              <strong>Complete Project Details</strong> — still missing: {completeness.missingFields.map((f) => FIELD_LABEL[f]).join(', ')}. Use the fields below to fill these in.
            </div>
          );
        })()}

        {/* Technical-person approval — shown to the requested engineer, their
            department manager, or an admin. Nothing is assigned (no TMS
            project, no "assigned" email) until this is approved. Several
            different people can be pending at once, so this renders one
            panel per request this viewer may decide. */}
        {technicalRequests.filter((r) => r.can_decide).map((technicalRequest) => {
          const isMe = technicalRequest.requested_username === currentUser.username;
          const isAdmin = currentUser.role === 'admin' || currentUser.role === 'superadmin';
          const teamOptions = technicalRoster.filter((p) => p.id === technicalRequest.requested_user_id || isAdmin || p.department === technicalRequest.requested_department);
          const isDeclining = decliningRequestId === technicalRequest.id;
          const pickedId = techAssignIds[technicalRequest.id];
          const sendingOther = pickedId && pickedId !== technicalRequest.requested_user_id ? technicalRoster.find((p) => p.id === pickedId) : undefined;
          return (
            <div key={technicalRequest.id} className={`${calcStyles.sectionPanel} ${styles.amberPanel}`}>
              <div className={styles.amberPanelTitle}>Technical Assignment — Your Approval Needed</div>
              <div className={styles.amberPanelBody}>
                <strong>{technicalRequest.requested_by_name}</strong> wants <strong>{isMe ? 'you' : technicalRequest.requested_name}</strong>
                {!isMe && technicalRequest.requested_department ? ` (${technicalRequest.requested_department})` : ''} as the technical person for this project.
                {' '}Nobody is assigned until you approve.
                {technicalRequest.needed_by && <div className={styles.amberRemarkNote}>Needed on site by: <strong>{formatDate(technicalRequest.needed_by)}</strong></div>}
                {technicalRequest.note && <div className={styles.amberRemarkNote}>Note: {technicalRequest.note}</div>}
              </div>

              {!isDeclining ? (
                <>
                  {technicalRequest.can_reassign && teamOptions.length > 1 && (
                    <div className={`${calcStyles.field} ${calcStyles.mb12}`}>
                      <label className={calcStyles.label} htmlFor={`tech-assign-${technicalRequest.id}`}>Assign</label>
                      <Select id={`tech-assign-${technicalRequest.id}`} value={pickedId || technicalRequest.requested_user_id} onChange={(e) => setTechAssignIds((m) => ({ ...m, [technicalRequest.id]: e.target.value }))}>
                        {teamOptions.map((p) => (
                          <option key={p.id} value={p.id}>{p.name}{p.id === technicalRequest.requested_user_id ? ' (requested)' : ''}</option>
                        ))}
                      </Select>
                    </div>
                  )}
                  <div className={styles.actionsRow8}>
                    <CommonButton variant="success" disabled={decidingTech} onClick={() => decideTechnicalRequest(technicalRequest.id, 'approve')}>
                      {decidingTech ? 'Saving…' : sendingOther ? `Approve — send ${sendingOther.name}` : 'Approve'}
                    </CommonButton>
                    <CommonButton variant="destructive" disabled={decidingTech} onClick={() => { setDecliningRequestId(technicalRequest.id); setTechAssignIds((m) => ({ ...m, [technicalRequest.id]: '' })); }}>Decline</CommonButton>
                  </div>
                </>
              ) : (
                <div className={styles.declineFormPanel}>
                  <div className={styles.declineFormTitle}>Reason for declining</div>
                  <textarea
                    aria-label="Reason for declining"
                    className={`${calcStyles.formControl} ${calcStyles.mb10}`}
                    rows={3}
                    value={techDeclineReason}
                    onChange={(e) => setTechDeclineReason(e.target.value)}
                    placeholder="e.g. Already on site at another client that day — ask again for next week, or request Janvi."
                  />
                  <div className={styles.actionsRow8}>
                    <CommonButton variant="destructive" disabled={decidingTech || !techDeclineReason.trim()} onClick={() => decideTechnicalRequest(technicalRequest.id, 'decline')}>
                      {decidingTech ? 'Submitting…' : 'Submit Decline'}
                    </CommonButton>
                    <CommonButton variant="secondary" onClick={() => { setDecliningRequestId(null); setTechDeclineReason(''); }}>Cancel</CommonButton>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* ---- Hero: who, where in the pipeline, how far ---- */}
        <section className={sp.hero}>
          <div className={sp.heroMain}>
            <div className={sp.heroTitleRow}>
              <h2 className={sp.heroTitle}>{project.client_name || project.company || 'Unnamed client'}</h2>
              <span className={`${sp.stagePill} ${isClosed && project.status === 'lost' ? sp.pillDanger : project.status === 'won' ? sp.pillSuccess : sp.pillInfo}`}>
                {project.status === 'lost' ? 'Closed Lost' : project.status === 'won' ? STATUS_LABEL[project.status] : STAGE_LABEL[project.stage]}
              </span>
              <span className={sp.pillNeutral}>{PRIORITY_LABEL[project.priority]} priority</span>
              {isOverdue && <span className={sp.pillDanger}><AlertTriangle size={12} aria-hidden="true" /> Follow-up overdue</span>}
            </div>
            <dl className={sp.heroFacts}>
              <div><dt>Company</dt><dd>{project.company || '—'}</dd></div>
              <div><dt>Contact</dt><dd>{project.client_name || '—'}{project.phone ? ` · ${project.phone}` : ''}</dd></div>
              <div><dt>Sales person</dt><dd>{project.sales_person_name || project.sales_person || '—'}</dd></div>
              <div><dt>Status</dt><dd>{project.status === 'lost' ? 'Closed Lost' : STATUS_LABEL[project.status]}</dd></div>
            </dl>
          </div>
          <div
            className={`${sp.ring} ${project.status === 'lost' ? sp.ringLost : project.status === 'won' ? sp.ringWon : ''}`}
            style={{ ['--pct' as string]: `${progressPercent}` }}
            role="img"
            aria-label={`${progressPercent}% progress`}
          >
            <span className={sp.ringValue}>{progressPercent}%</span>
            <span className={sp.ringLabel}>Progress</span>
          </div>
        </section>

        {/* Always visible, independent of the open tab — a technical person
            landing here needs to know what the project actually is. Edited
            from the Overview tab's Project Brief field. */}
        <section className={sp.brief}>
          <span className={sp.briefLabel}><FileText size={14} aria-hidden="true" /> Project brief</span>
          {project.project_brief ? (
            <p className={sp.briefText}>{project.project_brief}</p>
          ) : (
            <p className={sp.briefEmpty}>
              {/* Wording depends on whether the Won gate is still ahead of this deal. */}
              {project.status === 'won'
                ? 'Not written yet — the technical team taking this over needs it.'
                : 'Not written yet — required before this project can close as Won.'}
              {canEdit && (
                <>
                  {' '}
                  <CommonButton variant="link" size="sm" onClick={() => setTab('overview')}>Add it in Overview</CommonButton>
                </>
              )}
            </p>
          )}
        </section>

        <ProjectCloseRequests projectId={project.id} refreshKey={closeReqKey} onDecided={() => { void load(); }} />

        {/* ---- Pipeline stepper ---- */}
        <section className={sp.pipeline}>
          {project.status === 'on_hold' && holdNote && (
            <div className={calcStyles.small} style={{ marginBottom: 8 }}>
              <PauseCircle size={14} aria-hidden="true" style={{ verticalAlign: '-2px' }} /> <strong>On Hold</strong> — {holdNote}
            </div>
          )}
          {isClosed && project.stage === 'closed_lost' ? (
            // The reason is shown, not just stored.
            <span className={sp.lostLine}>
              <XCircle size={16} aria-hidden="true" /> Closed Lost
              {project.lost_reason ? ` — ${lostReasonLabel(project.lost_reason)}` : ''}
            </span>
          ) : (
            <ol className={sp.steps}>
              {FORWARD_STAGES.map((s, idx) => {
                const skipped = skippedStages.includes(s);
                // Passed but never actually done (e.g. Quotation with no quotation):
                // shown as still to do, with a note, instead of a false ✓.
                const missing = idx < currentIdx && !isStageStepDone(s, idx, currentIdx, project);
                const state = skipped ? 'skipped' : missing ? 'todo' : idx < currentIdx ? 'done' : idx === currentIdx ? (isOverdue ? 'late' : 'current') : 'todo';
                return (
                  <li key={s} className={`${sp.step} ${sp[`step_${state}`]}`} title={skipped ? 'Marked as not required for this project' : missing ? 'No quotation has been created for this project yet' : undefined}>
                    <span className={sp.stepDot}>
                      {state === 'done' ? <Check size={12} /> : state === 'late' ? <AlertTriangle size={12} /> : state === 'skipped' ? '–' : idx + 1}
                    </span>
                    <span className={sp.stepLabel}>{STAGE_LABEL[s]}</span>
                    {skipped && <span className={sp.stepNote}>not required</span>}
                    {missing && <span className={sp.stepNote}>not created yet</span>}
                  </li>
                );
              })}
            </ol>
          )}

          {/* Marking a stage not required — e.g. a virtual demo means no site
              visit. Saved on the spot. */}
          {canEdit && !isClosed && (
            <div className={sp.skipRow}>
              <span className={sp.skipLabel}>Not required:</span>
              {FORWARD_STAGES.filter((s) => s !== project.stage).map((s) => (
                <label key={s} className={`${sp.skipChip} ${skippedStages.includes(s) ? sp.skipChipOn : ''}`}>
                  <input
                    type="checkbox"
                    checked={skippedStages.includes(s)}
                    disabled={savingSkipped}
                    onChange={(e) => void toggleSkippedStage(s, e.target.checked)}
                  />
                  {STAGE_LABEL[s]}
                </label>
              ))}
            </div>
          )}
        </section>

        {/* ---- Key facts ---- */}
        <div className={sp.factGrid}>
          <div className={sp.factCard}>
            <span className={sp.factLabel}><Receipt size={14} aria-hidden="true" /> Quotation amount</span>
            <strong className={sp.factValue}>{latestQuotation ? `₹${latestQuotation.total.toLocaleString('en-IN')}` : '—'}</strong>
            <span className={sp.factSub}>{latestQuotation ? latestQuotation.quotation_number : 'No quotation yet'}</span>
          </div>
          <div className={sp.factCard}>
            <span className={sp.factLabel}><Hourglass size={14} aria-hidden="true" /> Expected closure</span>
            <strong className={sp.factValue}>{formatDate(project.expected_closing_date)}</strong>
          </div>
          <div className={`${sp.factCard} ${isOverdue ? sp.factDanger : ''}`}>
            <span className={sp.factLabel}><Clock size={14} aria-hidden="true" /> Next follow-up</span>
            <strong className={sp.factValue}>{formatDate(project.next_follow_up_date)}</strong>
            {isOverdue && <span className={sp.factSub}>Overdue</span>}
          </div>
          <div className={sp.factCard}>
            <span className={sp.factLabel}><Users size={14} aria-hidden="true" /> Sales team</span>
            <strong className={sp.factValueSm} title={salesTeam.join(', ')}>{salesTeam.length ? salesTeam.join(', ') : '—'}</strong>
          </div>
          <div className={sp.factCard}>
            <span className={sp.factLabel}><Wrench size={14} aria-hidden="true" /> Technical team</span>
            <strong className={sp.factValueSm} title={technicalTeam.join(', ')}>{technicalTeam.length ? technicalTeam.join(', ') : 'Unassigned'}</strong>
          </div>
          <div className={sp.factCard}>
            <span className={sp.factLabel}><MessageSquare size={14} aria-hidden="true" /> Last activity</span>
            <strong className={sp.factValueSm} title={lastActivity?.label}>{lastActivity ? lastActivity.label : '—'}</strong>
            {lastActivity && <span className={sp.factSub}>{formatDateTime(lastActivity.at)}</span>}
          </div>
        </div>

        {/* Quick actions */}
        <h2 className={calcStyles.h2}>Quick Actions</h2>
        <div className={historyStyles.quickActionGrid}>
          <Link href={`/site-visits?projectId=${project.id}`} className={historyStyles.quickActionBtn}>
            <span className={historyStyles.quickActionIcon}><MapPin size={20} /></span> New Site Visit
          </Link>
          <Link href={`/quotation?projectId=${project.id}`} className={historyStyles.quickActionBtn}>
            <span className={historyStyles.quickActionIcon}><Receipt size={20} /></span> New Quotation
          </Link>
          <Link href={`/demo-schedule?projectId=${project.id}`} className={historyStyles.quickActionBtn}>
            <span className={historyStyles.quickActionIcon}><Monitor size={20} /></span> Schedule Demo
          </Link>
          {/* Below ~480px this second group collapses behind "More actions". */}
          <div className={`${historyStyles.quickActionOverflow} ${showMoreActions ? historyStyles.quickActionOverflowOpen : ''}`}>
            <button type="button" className={historyStyles.quickActionBtn} onClick={() => setTab('responses')}>
              <span className={historyStyles.quickActionIcon}><MessageSquare size={20} /></span> Customer Response
            </button>
            <button type="button" className={historyStyles.quickActionBtn} onClick={() => setTab('negotiations')}>
              <span className={historyStyles.quickActionIcon}><Handshake size={20} /></span> Negotiation
            </button>
            <Link
              href={latestDemo ? `/backoffice?demoId=${latestDemo.id}` : '#'}
              className={historyStyles.quickActionBtn}
              aria-disabled={!latestDemo}
              onClick={(e) => { if (!latestDemo) { e.preventDefault(); toast.error('Schedule a demo first — a Delivery Challan is generated from an approved demo request.'); } }}
            >
              <span className={historyStyles.quickActionIcon}><Package size={20} /></span> Generate DC
            </Link>
            <button type="button" className={historyStyles.quickActionBtn} onClick={() => setTab('po')}>
              <span className={historyStyles.quickActionIcon}><FileText size={20} /></span> Upload PO
            </button>
            <button type="button" className={historyStyles.quickActionBtn} onClick={() => setTab('installation')}>
              <span className={historyStyles.quickActionIcon}><Wrench size={20} /></span> Installation
            </button>
            <button type="button" className={historyStyles.quickActionBtn} onClick={() => setTab('activity')}>
              <span className={historyStyles.quickActionIcon}><Clock size={20} /></span> Add Follow-up
            </button>
            <button type="button" className={historyStyles.quickActionBtn} onClick={() => setTab('notes')}>
              <span className={historyStyles.quickActionIcon}><StickyNote size={20} /></span> Add Notes
            </button>
            <button type="button" className={historyStyles.quickActionBtn} onClick={() => setTab('documents')}>
              <span className={historyStyles.quickActionIcon}><Paperclip size={20} /></span> Upload Documents
            </button>
            {/* Assign Team only relabels the sales person; whoever gets the
                real ownership-moving action below is not offered it as well. */}
            {canEdit && !isPrivileged && !isTechnical && (
              <button type="button" className={historyStyles.quickActionBtn} onClick={handleAssignTeam}>
                <span className={historyStyles.quickActionIcon}><Users size={20} /></span> Assign Team
              </button>
            )}
            {/* canAssignSalesPerson is the server's answer; hidden while a handover is pending. */}
            {canAssignSalesPerson && !pendingHandover && (
              <button type="button" className={historyStyles.quickActionBtn} onClick={openSalesOwnerPicker}>
                <span className={historyStyles.quickActionIcon}><UserPlus size={20} /></span> {salesOwnerActionLabel}
              </button>
            )}
            {canEdit && !isClosed && !pendingHandover && (
              <button type="button" className={historyStyles.quickActionBtn} onClick={() => setShowHandover(true)}>
                <span className={historyStyles.quickActionIcon}><ArrowRightLeft size={20} /></span> Handover Project
              </button>
            )}
            {canEdit && !isClosed && (
              <button type="button" className={`${historyStyles.quickActionBtn} ${historyStyles.quickActionDanger}`} onClick={handleCloseProject}>
                <span className={historyStyles.quickActionIcon}><Lock size={20} /></span> Close Project
              </button>
            )}
          </div>
          <button type="button" className={historyStyles.quickActionMoreBtn} onClick={() => setShowMoreActions((v) => !v)} aria-expanded={showMoreActions}>
            <span className={historyStyles.quickActionIcon}><MoreVertical size={20} /></span> {showMoreActions ? 'Fewer actions' : 'More actions'}
          </button>
        </div>

        {/* Pending handover banner — shown to the recipient */}
        {pendingHandover && pendingHandover.to_username === currentUser.username && (
          <div className={`${calcStyles.sectionPanel} ${styles.amberPanel}`}>
            <div className={styles.amberPanelTitle}>
              Handover Request
            </div>
            <div className={styles.amberPanelBody}>
              <strong>{pendingHandover.from_name || pendingHandover.from_username}</strong> wants to hand over this project to you.
              {pendingHandover.remarks && <div className={styles.amberRemarkNote}>Remarks: {pendingHandover.remarks}</div>}
            </div>

            {!showDeclineForm ? (
              <div className={styles.actionsRow8}>
                <CommonButton variant="success"
                  disabled={respondingHandover}
                  onClick={() => respondToHandover(true, '')}
                >
                  Accept
                </CommonButton>
                <CommonButton variant="destructive"
                  disabled={respondingHandover}
                  onClick={() => setShowDeclineForm(true)}
                >
                  Decline
                </CommonButton>
              </div>
            ) : (
              <div className={styles.declineFormPanel}>
                <div className={styles.declineFormTitle}>Reason for declining</div>
                <textarea
                  className={`${calcStyles.formControl} ${calcStyles.mb10}`}
                  rows={3}
                  value={declineReason}
                  onChange={(e) => setDeclineReason(e.target.value)}
                  placeholder="Please provide a reason for declining this handover..."
                />
                <div className={styles.actionsRow8}>
                  <CommonButton variant="destructive"
                    disabled={respondingHandover || !declineReason.trim()}
                    onClick={() => {
                      respondToHandover(false, declineReason.trim());
                      setShowDeclineForm(false);
                      setDeclineReason('');
                    }}
                  >
                    {respondingHandover ? 'Submitting...' : 'Submit Decline'}
                  </CommonButton>
                  <CommonButton variant="secondary"
                    onClick={() => { setShowDeclineForm(false); setDeclineReason(''); }}
                  >
                    Cancel
                  </CommonButton>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Pending handover info — shown to the sender */}
        {pendingHandover && pendingHandover.from_username === currentUser.username && (
          <div className={`${calcStyles.sectionPanel} ${styles.bluePanel}`}>
            <div className={styles.bluePanelBody}>
              Handover request sent to <strong>{pendingHandover.to_name || pendingHandover.to_username}</strong> — waiting for their response.
            </div>
            <CommonButton variant="destructive" size="sm"
              disabled={respondingHandover}
              onClick={async () => {
                const ok = await confirm({ message: 'Cancel this handover request?', danger: true });
                if (!ok) return;
                setRespondingHandover(true);
                try {
                  const res = await fetch(`/api/projects/${projectId}/handover/cancel`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ handoverRequestId: pendingHandover.id })
                  });
                  if (!res.ok) {
                    const err = await res.json().catch(() => ({ error: 'Failed' }));
                    toast.error(err.error || 'Failed to cancel');
                    return;
                  }
                  toast.success('Handover request cancelled.');
                  loadHandoverStatus();
                } catch { toast.error('Network error'); } finally { setRespondingHandover(false); }
              }}
            >
              Cancel Request
            </CommonButton>
          </div>
        )}

        {/* Handover modal */}
        {showHandover && (
          <div className={`${calcStyles.sectionPanel} ${styles.indigoPanel}`}>
            <div className={styles.panelTitle}>Handover Project</div>
            <div className={`${calcStyles.field} ${calcStyles.mb12}`}>
              <label className={calcStyles.label}>Hand over to</label>
              <Select value={handoverToUserId} onChange={(e) => setHandoverToUserId(e.target.value)}>
                <option value="">-- Select person --</option>
                {allUsers
                  .filter((u) => u.username !== currentUser.username)
                  .map((u) => {
                    const dept = (u as any).department;
                    return <option key={u.id} value={u.id}>{u.name || u.username}{dept ? ` (${dept})` : ''}</option>;
                  })}
              </Select>
            </div>
            <div className={`${calcStyles.field} ${calcStyles.mb12}`}>
              <label className={calcStyles.label}>Remarks (optional)</label>
              <textarea className={calcStyles.formControl} rows={3} value={handoverRemarks} onChange={(e) => setHandoverRemarks(e.target.value)} placeholder="Reason for handover..." />
            </div>
            <div className={handoverLogs.length > 0 ? styles.actionsRow8Mb14 : styles.actionsRow8}>
              <CommonButton variant="primary"
                disabled={submittingHandover || !handoverToUserId}
                onClick={submitHandover}
              >
                {submittingHandover ? 'Sending...' : 'Send Request'}
              </CommonButton>
              <CommonButton variant="secondary"
                onClick={() => { setShowHandover(false); setHandoverToUserId(''); setHandoverRemarks(''); setShowHandoverHistory(false); }}
              >
                Cancel
              </CommonButton>
            </div>

            {/* Handover history toggle inside the box */}
            {handoverLogs.length > 0 && (
              <>
                <CommonButton variant="link" size="sm" aria-expanded={showHandoverHistory}
                  onClick={() => setShowHandoverHistory((v) => !v)}
                >
                  {showHandoverHistory ? 'Hide History' : `View History (${handoverLogs.length})`}
                </CommonButton>
                {showHandoverHistory && (
                  <div className={styles.historyList}>
                    {handoverLogs.map((log) => {
                      const statusColor = log.status === 'approved' ? 'var(--mx-green-600)' : log.status === 'rejected' ? 'var(--mx-brand)' : log.status === 'cancelled' ? 'var(--mx-ink-muted)' : 'var(--mx-amber-500)';
                      const statusLabel = log.status === 'approved' ? 'Accepted' : log.status === 'rejected' ? 'Declined' : log.status === 'cancelled' ? 'Cancelled' : 'Pending';
                      return (
                        <div key={log.id} className={styles.historyLogCard}>
                          <div className={styles.historyLogHeader}>
                            <span>
                              <strong>{log.from_name || log.from_username}</strong>
                              {' \u2192 '}
                              <strong>{log.to_name || log.to_username}</strong>
                            </span>
                            <span className={styles.historyStatusBadge} style={{ color: statusColor, background: `color-mix(in srgb, ${statusColor} 8.24%, transparent)` }}>
                              {statusLabel}
                            </span>
                          </div>
                          <div className={styles.historyLogDate}>
                            {new Date(log.created_at).toLocaleString('en-IN')}
                          </div>
                          {log.remarks && (
                            <div className={styles.historyLogNote}>Request remarks: {log.remarks}</div>
                          )}
                          {log.response_remarks && (
                            <div className={`${styles.historyLogResponseNote} ${log.status === 'rejected' ? styles.historyLogResponseNoteRejected : ''}`}>
                              {log.status === 'rejected' ? 'Decline reason' : 'Response'}: {log.response_remarks}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Assign Team / sales person modal — a real user picker, not free
            text, so a typo or case mismatch (e.g. "Pankaj" vs the actual
            username "pankaj") can never silently leave this label pointing
            at nobody real. Only updates the display label (sales_person) —
            actual ownership/visibility transfer stays Handover Project's job. */}
        {showAssignSalesPerson && (
          <div className={`${calcStyles.sectionPanel} ${styles.indigoPanel}`}>
            <div className={styles.panelTitle}>Assign Sales Person</div>
            <div className={`${calcStyles.field} ${calcStyles.mb12}`}>
              <label className={calcStyles.label}>Sales person</label>
              <Select value={assignSalesPersonId} onChange={(e) => setAssignSalesPersonId(e.target.value)}>
                <option value="">-- Select person --</option>
                {orgUsers.map((u) => (
                  <option key={u.id} value={u.id}>{u.name || u.username}</option>
                ))}
              </Select>
            </div>
            <div className={styles.actionsRow8}>
              <CommonButton variant="primary"
                disabled={submittingSalesPerson || !assignSalesPersonId}
                onClick={submitAssignSalesPerson}
              >
                {submittingSalesPerson ? 'Saving...' : 'Save'}
              </CommonButton>
              <CommonButton variant="secondary"
                onClick={() => { setShowAssignSalesPerson(false); setAssignSalesPersonId(''); }}
              >
                Cancel
              </CommonButton>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className={sp.tabBar} role="tablist" aria-label="Project sections">
          {TABS.map((t) => {
            const n = tabCounts[t.key];
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                className={`${sp.tab} ${tab === t.key ? sp.tabActive : ''}`}
                onClick={() => setTab(t.key)}
              >
                {t.label}
                {n ? <span className={sp.tabCount}>{n}</span> : null}
              </button>
            );
          })}
        </div>

        {tab === 'overview' && (
          <div className={`${historyStyles.detailPanel} ${historyStyles.detailPanelFlush}`}>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              {/* Editable here and not only on the create form: the field was
                  added after most of this pipeline existed, so 164 of 169
                  projects have no name and previously no way to be given one.
                  The PATCH route already accepted it. */}
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Project Name</label>
                {canEdit ? (
                  <input
                    className={calcStyles.formControl}
                    placeholder="e.g. MeetIQ - Adani"
                    value={overviewValue('projectName')}
                    onChange={(e) => setOverviewField('projectName', e.target.value)}
                    onKeyDown={overviewKeyDown}
                  />
                ) : <div className={calcStyles.small}>{project.project_name || '-'}</div>}
              </div>
              {/* Required before Won (lib/salesStageRules.ts) — this is the
                  one new field from that request: a plain-language summary
                  so the technical team taking the project over at Won does
                  not have to reconstruct what it even is from Approx. Price
                  and a quotation total. Also shown read-only, unconditionally,
                  above the tabs — see the always-visible panel below. */}
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Project Brief</label>
                {canEdit ? (
                  <textarea
                    className={calcStyles.formControl}
                    rows={3}
                    placeholder="What is this project, in plain language? What is being delivered, and anything the technical team should know before starting."
                    value={overviewValue('projectBrief')}
                    onChange={(e) => setOverviewField('projectBrief', e.target.value)}
                  />
                ) : <div className={calcStyles.small}>{project.project_brief || '-'}</div>}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Client Representative Name</label>
                {canEdit ? (
                  <input className={calcStyles.formControl} value={overviewValue('clientName')} onChange={(e) => setOverviewField('clientName', e.target.value)} onKeyDown={overviewKeyDown} />
                ) : <div className={calcStyles.small}>{project.client_name || '-'}</div>}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Company</label>
                {canEdit ? (
                  <input className={calcStyles.formControl} value={overviewValue('company')} onChange={(e) => setOverviewField('company', e.target.value)} onKeyDown={overviewKeyDown} />
                ) : <div className={calcStyles.small}>{project.company || '-'}</div>}
              </div>
            </div>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Phone</label>
                {canEdit ? (
                  <input className={calcStyles.formControl} value={overviewValue('phone')} onChange={(e) => setOverviewField('phone', e.target.value)} onKeyDown={overviewKeyDown} />
                ) : <div className={calcStyles.small}>{project.phone || '-'}</div>}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Email</label>
                {canEdit ? (
                  <input className={calcStyles.formControl} value={overviewValue('email')} onChange={(e) => setOverviewField('email', e.target.value)} onKeyDown={overviewKeyDown} />
                ) : <div className={calcStyles.small}>{project.email || '-'}</div>}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Address</label>
                {canEdit ? (
                  <input className={calcStyles.formControl} value={overviewValue('address')} onChange={(e) => setOverviewField('address', e.target.value)} onKeyDown={overviewKeyDown} />
                ) : <div className={calcStyles.small}>{project.address || '-'}</div>}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Source *</label>
                {canEdit ? (
                  <ProjectSourceField required value={overviewValue('source')} onChange={(v) => setOverviewField('source', v)} />
                ) : <div className={calcStyles.small}>{project.source || '-'}</div>}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Opportunity Type *</label>
                {canEdit ? (
                  <OpportunityTypeField
                    required
                    disabled={!projectLeads}
                    value={overviewValue('opportunityType') as OpportunityType | ''}
                    onChange={(type) => {
                      setOverviewField('opportunityType', type);
                      // A lead already saved (or picked) is never moved by a type change;
                      // only a blank one is pre-filled from the type's default.
                      const current = overviewValue('projectLeadId');
                      const next = nextLeadOnTypeChange(current, !!current, type, projectLeads ?? []);
                      if (next !== current) setOverviewField('projectLeadId', next);
                    }}
                  />
                ) : <div className={calcStyles.small}>{project.opportunity_type ? OPPORTUNITY_TYPE_LABEL[project.opportunity_type] : '-'}</div>}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Project Lead / Mentor *</label>
                {canEdit ? (
                  <ProjectLeadField required value={overviewValue('projectLeadId')} onChange={(v) => setOverviewField('projectLeadId', v)} />
                ) : <div className={calcStyles.small}>{project.project_lead_name || '-'}</div>}
              </div>
            </div>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Alternate Contact Name (optional)</label>
                {canEdit ? (
                  <input className={calcStyles.formControl} value={overviewValue('contactPerson')} onChange={(e) => setOverviewField('contactPerson', e.target.value)} onKeyDown={overviewKeyDown} />
                ) : <div className={calcStyles.small}>{project.contact_person || '-'}</div>}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Alternate Contact Phone (optional)</label>
                {canEdit ? (
                  <input className={calcStyles.formControl} value={overviewValue('altContactPhone')} onChange={(e) => setOverviewField('altContactPhone', e.target.value)} onKeyDown={overviewKeyDown} />
                ) : <div className={calcStyles.small}>{project.alt_contact_phone || '-'}</div>}
              </div>
            </div>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Priority</label>
                {canEdit ? (
                  <Select value={overviewValue('priority')} onChange={(e) => setOverviewField('priority', e.target.value)}>
                    {(Object.keys(PRIORITY_LABEL) as ProjectPriority[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
                  </Select>
                ) : <div className={calcStyles.small}>{PRIORITY_LABEL[project.priority]}</div>}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Status</label>
                {canEdit ? (
                  <Select
                    value={overviewValue('status')}
                    onChange={(e) => {
                      // Lost needs a reason (the server's Lost gate rejects
                      // it otherwise), so picking Lost here opens the same
                      // "Close as Lost" dialog that asks for one, instead of
                      // a save that silently fails.
                      if (e.target.value === 'won' && project.status !== 'won') {
                        openCloseWon();
                        return;
                      }
                      if (e.target.value === 'lost' && project.status !== 'lost') {
                        setCloseChoice('lost');
                        setLostReason('');
                        setCloseLostOpen(true);
                        return;
                      }
                      // Hold also needs a reason — same dialog.
                      if (e.target.value === 'on_hold' && project.status !== 'on_hold') {
                        setCloseChoice('on_hold');
                        setHoldReason('');
                        setCloseLostOpen(true);
                        return;
                      }
                      setOverviewField('status', e.target.value);
                    }}
                  >
                    {(Object.keys(STATUS_LABEL) as ProjectStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                  </Select>
                ) : <div className={calcStyles.small}>{STATUS_LABEL[project.status]}</div>}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Department</label>
                {canEdit ? (
                  <>
                    <ProjectDepartmentField
                      departments={departmentDraft ?? project.departments ?? []}
                      amounts={departmentAmountDraft ?? project.department_amounts ?? {}}
                      disabled={savingDepartments}
                      products={productDraft ?? project.department_products ?? {}}
                      onProductsChange={setProductDraft}
                      onChange={(departments, amounts) => {
                        setDepartmentDraft(departments);
                        setDepartmentAmountDraft(amounts);
                      }}
                    />
                    {departmentDirty && (
                      <div className={`${calcStyles.row} ${calcStyles.mt4}`}>
                        <CommonButton variant="primary"
                          disabled={savingDepartments}
                          onClick={() => void saveDepartments(departmentDraft ?? project.departments ?? [], departmentAmountDraft ?? project.department_amounts ?? {}, productDraft ?? project.department_products ?? {})}
                        >
                          {savingDepartments ? 'Saving…' : 'Save Department'}
                        </CommonButton>
                        <CommonButton variant="secondary"
                          disabled={savingDepartments}
                          onClick={() => { setDepartmentDraft(null); setDepartmentAmountDraft(null); setProductDraft(null); }}
                        >
                          Cancel
                        </CommonButton>
                      </div>
                    )}
                  </>
                ) : (
                  <div className={calcStyles.small}>
                    {formatProjectDepartments(project.departments)}
                    {(project.departments ?? []).map((d) => {
                      const labels = pickedProductLabels(project.department_products?.[d]);
                      return labels.length ? <div key={d}><b>{PROJECT_DEPARTMENT_LABEL[d]}:</b> {labels.join(', ')}</div> : null;
                    })}
                  </div>
                )}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Current stage</label>
                {canEdit ? (
                  <Select
                    value={overviewValue('stage')}
                    onChange={(e) => {
                      // Completed = Won: open the same checklist instead of a
                      // save that fails with a list of missing fields.
                      if (e.target.value === 'completed' && project.stage !== 'completed') {
                        openCloseWon();
                        return;
                      }
                      setOverviewField('stage', e.target.value);
                    }}
                  >
                    {stageSelectOptions.map((s) => <option key={s} value={s}>{STAGE_LABEL[s as ProjectStage]}</option>)}
                  </Select>
                ) : <div className={calcStyles.small}>{STAGE_LABEL[project.stage]}</div>}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Cold call responded</label>
                {canEdit ? (
                  <Select value={overviewValue('coldCallResponded')} onChange={(e) => setOverviewField('coldCallResponded', e.target.value)}>
                    <option value="">Not yet called</option>
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                  </Select>
                ) : <div className={calcStyles.small}>{project.cold_call_responded === 'yes' ? 'Yes' : project.cold_call_responded === 'no' ? 'No' : 'Not yet called'}</div>}
              </div>
            </div>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Expected closing date (deadline)</label>
                <div className={calcStyles.small}>{formatDate(project.expected_closing_date)}</div>
                {canEdit && (
                  <CommonButton variant="secondary" size="sm" className={calcStyles.mt4} onClick={() => setShowExtendDeadline(true)}>
                    Extend Deadline
                  </CommonButton>
                )}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Next follow-up date</label>
                {canEdit ? (
                  <input type="date" className={calcStyles.formControl} min={todayDateInputValue()} value={overviewValue('nextFollowUpDate')} onChange={(e) => setOverviewField('nextFollowUpDate', e.target.value)} />
                ) : <div className={calcStyles.small}>{formatDate(project.next_follow_up_date)}</div>}
              </div>
              <div className={calcStyles.field}>
                {/* A project can have more than one technical person at once,
                    all equal — see lib/projectTechnicalRequest.ts. Each is
                    independently requested/approved and independently
                    removable; nothing here is "the" lead any more. */}
                <label className={calcStyles.label}>Assigned Technical People</label>
                {project.assigned_technical_people.length === 0 && !(project.external_technical_team ?? []).length && <div className={calcStyles.small}>Unassigned</div>}
                {(project.external_technical_team ?? []).map((ext, i) => (
                  <div key={`ext-${i}`} className={styles.techAssignedRow}>
                    <Building2 size={13} aria-hidden="true" />
                    <span>
                      <strong>{ext.name}</strong> · {ext.company} <em className={calcStyles.small}>(External)</em>
                      <span className={calcStyles.small} style={{ display: 'block' }}>{ext.phone}{ext.email ? ` · ${ext.email}` : ''}</span>
                    </span>
                    {canEdit && <CommonButton variant="link" size="sm" onClick={() => void removeExternal(i)}>Remove</CommonButton>}
                  </div>
                ))}
                {project.assigned_technical_people.map((person) => (
                  <div key={person.id} className={styles.techAssignedRow}>
                    <CheckCircle2 size={13} aria-hidden="true" />
                    <span>{person.name}</span>
                    {canEdit && (
                      <CommonButton variant="link" size="sm" onClick={() => handleRemoveTechnicalPerson(person.id, person.name)}>Remove</CommonButton>
                    )}
                  </div>
                ))}
                {technicalRequests.map((req) => (
                  <div key={req.id} className={styles.techPending}>
                    <Hourglass size={13} aria-hidden="true" />
                    <span>Awaiting approval: <strong>{req.requested_name}</strong></span>
                    {req.can_withdraw && (
                      <CommonButton variant="link" size="sm" onClick={() => withdrawTechnicalRequest(req.id, req.requested_name)}>Withdraw</CommonButton>
                    )}
                  </div>
                ))}
                {/* Picking someone raises a request for them / their manager to
                    approve — nothing is assigned from here directly. */}
                {canEdit && (
                  <Select
                    className={calcStyles.mt4}
                    value=""
                    aria-label="Request a technical person"
                    onChange={(e) => handleTechnicalPersonSelect(e.target.value)}
                  >
                    <option value="">{project.assigned_technical_people.length || technicalRequests.length ? 'Request someone else…' : 'Request a technical person…'}</option>
                    {technicalRoster
                      .filter((person) => !project.assigned_technical_people.some((p) => p.id === person.id) && !technicalRequests.some((r) => r.requested_user_id === person.id))
                      .map((person) => (
                        <option key={person.id} value={person.id}>{person.name}{person.department ? ` — ${person.department}` : ''}</option>
                      ))}
                    <option value="__external__">+ External team (outside company)…</option>
                  </Select>
                )}
                {canEdit && externalDraft && (
                  <div className={calcStyles.mt4} style={{ display: 'grid', gap: 6, padding: 10, border: '1px solid var(--mx-border)', borderRadius: 10 }}>
                    <strong className={calcStyles.small}>External technical team</strong>
                    <input className={calcStyles.formControl} aria-label="External contact name" placeholder="Contact name *" maxLength={120} value={externalDraft.name} onChange={(e) => setExternalDraft({ ...externalDraft, name: e.target.value })} />
                    <input className={calcStyles.formControl} aria-label="External company" placeholder="Company *" maxLength={160} value={externalDraft.company} onChange={(e) => setExternalDraft({ ...externalDraft, company: e.target.value })} />
                    <input className={calcStyles.formControl} aria-label="External contact number" type="tel" inputMode="tel" placeholder="Contact number *" maxLength={25} value={externalDraft.phone} onChange={(e) => setExternalDraft({ ...externalDraft, phone: e.target.value })} />
                    <input className={calcStyles.formControl} aria-label="External email" type="email" placeholder="Email" maxLength={160} value={externalDraft.email} onChange={(e) => setExternalDraft({ ...externalDraft, email: e.target.value })} />
                    {externalError && <div className={calcStyles.small} style={{ color: 'var(--mx-danger)' }}>{externalError}</div>}
                    <div style={{ display: 'flex', gap: 8 }}>
                      <CommonButton variant="primary" size="sm" onClick={() => void saveExternal()} loading={savingExternal} loadingLabel="Saving…">Add external team</CommonButton>
                      <CommonButton variant="secondary" size="sm" onClick={() => setExternalDraft(null)} disabled={savingExternal}>Cancel</CommonButton>
                    </div>
                  </div>
                )}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Closing Probability % (your estimate)</label>
                {canEdit ? (
                  // type="text" + inputMode, not type="number": a number input
                  // reports an empty value for anything partially typed, which
                  // is what made a decimal point impossible to enter.
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="0-100"
                    aria-label="Closing probability percent"
                    className={calcStyles.formControl}
                    value={overviewValue('closingProbabilityPercent')}
                    onChange={(e) => setOverviewField('closingProbabilityPercent', e.target.value)}
                    onKeyDown={overviewKeyDown}
                  />
                ) : project.closing_probability_percent === '' ? (
                  <div className={calcStyles.small}>-</div>
                ) : (
                  <span className={historyStyles.closingBadge} style={closingProbabilityStyle(project.closing_probability_percent) || undefined}>
                    {project.closing_probability_percent}%
                  </span>
                )}
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Approx. Project Price (₹)</label>
                {canEdit ? (
                  <input
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="e.g. 1250000"
                    aria-label="Approximate project price in rupees"
                    className={calcStyles.formControl}
                    value={overviewValue('approxPrice')}
                    onChange={(e) => setOverviewField('approxPrice', e.target.value)}
                    onKeyDown={overviewKeyDown}
                  />
                ) : (
                  <div className={calcStyles.small}>{project.approx_price === '' ? '-' : `₹${project.approx_price.toLocaleString('en-IN')}`}</div>
                )}
              </div>
            </div>
            {/* Commit's own stage gate — see the OverviewField comment above.
                Filling these in here is what makes "Current stage" actually
                savable as Commit; without them the save is refused with
                nowhere on screen to act on it. Hidden until the deal is
                heading for Commit — see showCommitGateFields. */}
            {showCommitGateFields && (
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Expected PO Date</label>
                {canEdit ? (
                  <input type="date" className={calcStyles.formControl} value={overviewValue('expectedPoDate')} onChange={(e) => setOverviewField('expectedPoDate', e.target.value)} />
                ) : <div className={calcStyles.small}>{formatDate(project.expected_po_date)}</div>}
                <span className={calcStyles.small}>Required before this deal can move to Commit.</span>
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Customer contact who confirmed</label>
                {canEdit ? (
                  <input className={calcStyles.formControl} placeholder="Name / designation of who verbally confirmed" value={overviewValue('confirmedByContact')} onChange={(e) => setOverviewField('confirmedByContact', e.target.value)} onKeyDown={overviewKeyDown} />
                ) : <div className={calcStyles.small}>{project.confirmed_by_contact || '-'}</div>}
                <span className={calcStyles.small}>Required before this deal can move to Commit.</span>
              </div>
            </div>
            )}
            {/* One Save for the whole card. It appears only once something has
                actually been changed, and says how much is waiting, so an edit
                can never be left sitting unsaved without the page saying so. */}
            {canEdit && changedOverviewFields.length > 0 && (
              <div className={styles.saveDetailsWrap}>
                <span className={calcStyles.small}>
                  {changedOverviewFields.length === 1 ? '1 unsaved change' : `${changedOverviewFields.length} unsaved changes`}
                </span>
                <CommonButton variant="primary" disabled={savingDetails} onClick={handleSaveDetails}>
                  {savingDetails ? 'Saving…' : 'Save changes'}
                </CommonButton>
                <CommonButton variant="secondary" disabled={savingDetails} onClick={() => setOverviewDraft({})}>
                  Discard
                </CommonButton>
              </div>
            )}
            {showPaymentCard && (
            <div className={`${historyStyles.miniCard} ${calcStyles.mt12}`}>
              <div className={`${historyStyles.miniCardTitle} ${styles.rowBetween}`}>
                Payment
                {(() => { const s = getPoPaymentStatus({ amount: totalPoAmount, advance_received: totalAdvance }); return <StatusBadge tone={s.tone} label={s.label} />; })()}
              </div>
              <div className={historyStyles.miniCardRow}>PO total: ₹{totalPoAmount.toLocaleString('en-IN')}</div>
              <div className={historyStyles.miniCardRow}>Advance received: ₹{totalAdvance.toLocaleString('en-IN')}</div>
              <div className={historyStyles.miniCardRow}>Balance due: ₹{Math.max(0, totalPoAmount - totalAdvance).toLocaleString('en-IN')}</div>
            </div>
            )}
          </div>
        )}

        {tab === 'timeline' && (
          <div className={`${historyStyles.detailPanel} ${historyStyles.detailPanelFlush}`}>
            <div className={`${calcStyles.small} ${calcStyles.mb10}`}>Lead Created → Site Visit → Quotation → Demo → Customer Response → Negotiation → Purchase Order</div>
            <div className={historyStyles.stepper}>
              {FORWARD_STAGES.map((s, idx) => {
                const done = isStageStepDone(s, idx, currentIdx, project);
                const cls = done ? historyStyles.stepDone : idx === currentIdx ? (isOverdue ? historyStyles.stepDelayed : historyStyles.stepCurrent) : '';
                return <span key={s} className={`${historyStyles.step} ${cls}`}>{done ? '✓ ' : ''}{STAGE_LABEL[s]}</span>;
              })}
            </div>
          </div>
        )}

        {tab === 'dailyTasks' && <ProjectDailyActivityLog projectId={project.id} />}

        {tab === 'quotations' && (
          <div className={historyStyles.miniCard}>
            <div className={historyStyles.miniCardTitle}>Quotations ({quotations.length})<Link href={`/quotation?projectId=${project.id}`}>+ Add</Link></div>
            {quotations.length === 0 ? <div className={historyStyles.miniCardEmpty}>No quotations yet.</div> : quotations.map((q) => (
              <ProjectQuotationRow key={q.id} quotation={q} />
            ))}
            <div className={`${historyStyles.miniCardTitle} ${calcStyles.mt14}`}>Follow-ups ({followUps.length})</div>
            {followUps.length === 0 ? <div className={historyStyles.miniCardEmpty}>No follow-ups logged yet.</div> : followUps.slice(0, 8).map((f, idx) => (
              <div key={idx} className={historyStyles.miniCardRow}>{formatDateTime(f.at)} — {f.by} ({f.quotationNumber}): {f.note || '(no note)'}</div>
            ))}
          </div>
        )}

        {tab === 'siteVisits' && (
          <div className={historyStyles.miniCard}>
            <div className={historyStyles.miniCardTitle}>Site Visits ({siteVisits.length})<Link href={`/site-visits?projectId=${project.id}`}>+ Add</Link></div>
            {siteVisits.length === 0 ? <div className={historyStyles.miniCardEmpty}>No site visits logged yet.</div> : siteVisits.map((v) => (
              <div key={v.id} className={historyStyles.miniCardRow}>{formatDate(v.visit_date)} — {v.location || 'No location'} {v.stage ? `· ${VISIT_STAGE_LABEL[v.stage]}` : ''}</div>
            ))}
          </div>
        )}

        {tab === 'demo' && (
          <div className={historyStyles.miniCard}>
            <div className={historyStyles.miniCardTitle}>Demos ({demos.length})<Link href={`/demo-schedule?projectId=${project.id}`}>+ Add</Link></div>
            {demos.length === 0 ? <div className={historyStyles.miniCardEmpty}>No demos requested yet.</div> : demos.map((d) => (
              <div key={d.id} className={historyStyles.miniCardRow}>
                {formatDateTime(d.scheduled_at)} — {d.status}{d.outcome ? ` · ${d.outcome.replace(/_/g, ' ')}` : ''} {d.product_domains.length ? `(${d.product_domains.map((k) => DOMAIN_DISPLAY_NAME[k]).join(', ')})` : ''}
              </div>
            ))}
          </div>
        )}

        {tab === 'responses' && (
          <div className={historyStyles.miniCard}>
            <div className={historyStyles.miniCardTitle}>Customer Response ({responses.length})</div>
            {responses.length === 0 ? <div className={historyStyles.miniCardEmpty}>No response logged yet.</div> : responses.map((r) => (
              <div key={r.id} className={historyStyles.miniCardRow}>
                <div>{formatDate(r.created_at)} — {r.response_type === 'other' ? `Other: ${r.response_other}` : r.response_type ? r.response_type.replace(/_/g, ' ') : 'No decision yet'}</div>
                {r.remarks && <div className={calcStyles.small}>Remark: {r.remarks}</div>}
              </div>
            ))}
            <form onSubmit={handleAddResponse} className={calcStyles.mt10}>
              <Select className={calcStyles.mb6} value={respForm.responseType} onChange={(e) => setRespForm((f) => ({ ...f, responseType: e.target.value as CustomerResponseRecord['response_type'] }))}>
                <option value="">-- Response type --</option>
                <option value="interested">Interested</option>
                <option value="not_interested">Not interested</option>
                <option value="need_revision">Need revision</option>
                <option value="need_new_quotation">Need new quotation</option>
                <option value="budget_issue">Budget issue</option>
                <option value="competitor">Competitor</option>
                <option value="other">Other</option>
              </Select>
              {respForm.responseType === 'other' && (
                <input className={`${calcStyles.formControl} ${calcStyles.mb6}`} required maxLength={500} placeholder="Describe the customer response" value={respForm.responseOther} onChange={(e) => setRespForm((f) => ({ ...f, responseOther: e.target.value }))} />
              )}
              <textarea className={`${calcStyles.formControl} ${calcStyles.mb6}`} rows={2} placeholder="Feedback" value={respForm.feedback} onChange={(e) => setRespForm((f) => ({ ...f, feedback: e.target.value }))} />
              <textarea className={`${calcStyles.formControl} ${calcStyles.mb6}`} rows={2} placeholder="Remarks (optional)" value={respForm.remarks} onChange={(e) => setRespForm((f) => ({ ...f, remarks: e.target.value }))} />
              <CommonButton variant="primary" type="submit" disabled={busySection === 'response'}>{busySection === 'response' ? 'Saving…' : 'Log response'}</CommonButton>
            </form>
          </div>
        )}

        {tab === 'negotiations' && (
          <div className={historyStyles.miniCard}>
            <div className={historyStyles.miniCardTitle}>Negotiation history ({negotiations.length})</div>
            {negotiations.length === 0 ? <div className={historyStyles.miniCardEmpty}>No negotiation entries yet.</div> : negotiations.map((n) => (
              <div key={n.id} className={`${historyStyles.miniCardRow} ${styles.rowBetween}`}>
                <span>
                  {formatDate(n.discussion_date)} — {n.person}: {n.discussion || n.offer_given || '-'}
                  {n.remarks && <div className={calcStyles.small}>Remark: {n.remarks}</div>}
                </span>
                {isPrivileged && <CommonButton variant="destructive" size="sm" onClick={() => handleDeleteNegotiation(n.id)}>Delete</CommonButton>}
              </div>
            ))}
            <form onSubmit={handleAddNegotiation} className={calcStyles.mt10}>
              <div className={`${calcStyles.row} ${calcStyles.columns} ${calcStyles.mb6}`}>
                <input type="date" className={calcStyles.formControl} value={negForm.discussionDate} onChange={(e) => setNegForm((f) => ({ ...f, discussionDate: e.target.value }))} />
                <input className={calcStyles.formControl} placeholder="Person" value={negForm.person} onChange={(e) => setNegForm((f) => ({ ...f, person: e.target.value }))} />
              </div>
              <textarea className={`${calcStyles.formControl} ${calcStyles.mb6}`} rows={2} placeholder="Discussion" value={negForm.discussion} onChange={(e) => setNegForm((f) => ({ ...f, discussion: e.target.value }))} />
              <div className={`${calcStyles.row} ${calcStyles.columns} ${calcStyles.mb6}`}>
                <input className={calcStyles.formControl} placeholder="Offer given" value={negForm.offerGiven} onChange={(e) => setNegForm((f) => ({ ...f, offerGiven: e.target.value }))} />
                <input className={calcStyles.formControl} placeholder="Discount" value={negForm.discount} onChange={(e) => setNegForm((f) => ({ ...f, discount: e.target.value }))} />
              </div>
              <div className={`${calcStyles.row} ${calcStyles.columns} ${calcStyles.mb6}`}>
                <input type="number" className={calcStyles.formControl} placeholder="Revised price" value={negForm.revisedPrice} onChange={(e) => setNegForm((f) => ({ ...f, revisedPrice: e.target.value }))} />
                <input type="date" className={calcStyles.formControl} min={todayDateInputValue()} placeholder="Expected closure" value={negForm.expectedClosure} onChange={(e) => setNegForm((f) => ({ ...f, expectedClosure: e.target.value }))} />
              </div>
              <textarea className={`${calcStyles.formControl} ${calcStyles.mb6}`} rows={2} placeholder="Remarks (optional)" value={negForm.remarks} onChange={(e) => setNegForm((f) => ({ ...f, remarks: e.target.value }))} />
              <CommonButton variant="primary" type="submit" disabled={busySection === 'negotiation'}>{busySection === 'negotiation' ? 'Saving…' : 'Log discussion'}</CommonButton>
            </form>
          </div>
        )}

        {tab === 'dc' && (
          <div className={historyStyles.miniCard}>
            <div className={historyStyles.miniCardTitle}>Delivery Challans ({deliveryChallans.length})<Link href="/backoffice">+ View in Back Office</Link></div>
            {deliveryChallans.length === 0 ? <div className={historyStyles.miniCardEmpty}>No Delivery Challans yet.</div> : deliveryChallans.map((dc) => (
              <div key={dc.id} className={historyStyles.miniCardRow}>{dc.dc_number} — {DC_STATUS_LABEL[dc.status]} · Issued {formatDate(dc.issued_date)}</div>
            ))}
          </div>
        )}

        {tab === 'marketing' && (
          <div className={historyStyles.miniCard}>
            <div className={historyStyles.miniCardTitle}>Marketing Requests ({marketingRequests.length})<Link href="/marketing-requests">+ View in Marketing</Link></div>
            {marketingRequests.length === 0 ? <div className={historyStyles.miniCardEmpty}>No Marketing Requests for this project yet.</div> : marketingRequests.map((mr) => (
              <div key={mr.id} className={historyStyles.miniCardRow}>{mr.title} — {MARKETING_STATUS_LABEL[mr.status]}{mr.assigned_to ? ` · Assigned to ${mr.assigned_to}` : ''}</div>
            ))}
          </div>
        )}

        {tab === 'po' && (
          <div className={historyStyles.miniCard}>
            <div className={historyStyles.miniCardTitle}>Purchase Orders ({purchaseOrders.length})</div>
            {purchaseOrders.length === 0 ? <div className={historyStyles.miniCardEmpty}>No PO received yet.</div> : purchaseOrders.map((po) => {
              const paymentStatus = getPoPaymentStatus(po);
              return (
                <div key={po.id} className={`${historyStyles.miniCardRow} ${styles.rowBetween}`}>
                  <span>
                    {po.po_number} — ₹{po.amount.toLocaleString('en-IN')} ({formatDate(po.po_date)})
                    {po.advance_received > 0 && <div className={calcStyles.small}>Advance received: ₹{po.advance_received.toLocaleString('en-IN')}</div>}
                    {po.payment_terms && <div className={calcStyles.small}>Terms: {po.payment_terms}</div>}
                    {po.remarks && <div className={calcStyles.small}>Remark: {po.remarks}</div>}
                  </span>
                  <span className={styles.rowBetween}>
                    <StatusBadge tone={paymentStatus.tone} label={paymentStatus.label} />
                    {isPrivileged && <CommonButton variant="destructive" size="sm" onClick={() => handleDeletePo(po.id)}>Delete</CommonButton>}
                  </span>
                </div>
              );
            })}
            <form onSubmit={handleAddPo} className={calcStyles.mt10}>
              <div className={`${calcStyles.row} ${calcStyles.columns} ${calcStyles.mb6}`}>
                <input className={calcStyles.formControl} placeholder="PO number" value={poForm.poNumber} onChange={(e) => setPoForm((f) => ({ ...f, poNumber: e.target.value }))} />
                <input type="date" className={calcStyles.formControl} value={poForm.poDate} onChange={(e) => setPoForm((f) => ({ ...f, poDate: e.target.value }))} />
              </div>
              <div className={`${calcStyles.row} ${calcStyles.columns} ${calcStyles.mb6}`}>
                <input type="number" className={calcStyles.formControl} placeholder="Amount" value={poForm.amount} onChange={(e) => setPoForm((f) => ({ ...f, amount: e.target.value }))} />
                <input type="number" className={calcStyles.formControl} placeholder="Advance received" value={poForm.advanceReceived} onChange={(e) => setPoForm((f) => ({ ...f, advanceReceived: e.target.value }))} />
              </div>
              <input className={`${calcStyles.formControl} ${calcStyles.mb6}`} placeholder="Payment terms" value={poForm.paymentTerms} onChange={(e) => setPoForm((f) => ({ ...f, paymentTerms: e.target.value }))} />
              <textarea className={`${calcStyles.formControl} ${calcStyles.mb6}`} rows={2} placeholder="Remarks (optional)" value={poForm.remarks} onChange={(e) => setPoForm((f) => ({ ...f, remarks: e.target.value }))} />
              <CommonButton variant="primary" type="submit" disabled={busySection === 'po'}>{busySection === 'po' ? 'Saving…' : 'Log PO'}</CommonButton>
            </form>
          </div>
        )}

        {tab === 'installation' && (
          <div className={historyStyles.miniCard}>
            <div className={historyStyles.miniCardTitle}>Installation ({installations.length})</div>
            {installations.length === 0 ? <div className={historyStyles.miniCardEmpty}>Not scheduled yet.</div> : installations.map((inst) => (
              <div key={inst.id} className={historyStyles.miniCardRow}>
                <div>{formatDate(inst.installation_date)} — {inst.assigned_engineer || 'Unassigned'}</div>
                {inst.remarks && <div className={calcStyles.small}>Remark: {inst.remarks}</div>}
                <Select className={calcStyles.mt4} value={inst.status} onChange={(e) => handleInstallationStatus(inst.id, e.target.value as InstallationRecord['status'])}>
                  <option value="scheduled">Scheduled</option>
                  <option value="in_progress">In Progress</option>
                  <option value="completed">Completed</option>
                </Select>
              </div>
            ))}
            <form onSubmit={handleAddInstallation} className={calcStyles.mt10}>
              <div className={`${calcStyles.row} ${calcStyles.columns} ${calcStyles.mb6}`}>
                <input type="date" className={calcStyles.formControl} value={instForm.installationDate} onChange={(e) => setInstForm((f) => ({ ...f, installationDate: e.target.value }))} />
                <input className={calcStyles.formControl} placeholder="Assigned engineer" value={instForm.assignedEngineer} onChange={(e) => setInstForm((f) => ({ ...f, assignedEngineer: e.target.value }))} />
              </div>
              <textarea className={`${calcStyles.formControl} ${calcStyles.mb6}`} rows={2} placeholder="Remarks (optional)" value={instForm.remarks} onChange={(e) => setInstForm((f) => ({ ...f, remarks: e.target.value }))} />
              <CommonButton variant="primary" type="submit" disabled={busySection === 'installation'}>{busySection === 'installation' ? 'Saving…' : 'Schedule installation'}</CommonButton>
            </form>
          </div>
        )}

        {tab === 'documents' && (
          <div className={historyStyles.miniCard}>
            <div className={historyStyles.miniCardTitle}>Attachments ({project.attachments.length})</div>
            {project.attachments.length === 0 ? <div className={historyStyles.miniCardEmpty}>No attachments yet.</div> : project.attachments.map((url) => (
              <div key={url} className={historyStyles.miniCardRow}><a href={url} target="_blank" rel="noreferrer">{url.split('/').pop()}</a></div>
            ))}
            <input type="file" multiple disabled={uploadingAttachment} onChange={(e) => handleUploadAttachment(e.target.files)} className={calcStyles.mt10} />
            {uploadingAttachment && <div className={calcStyles.small}>Uploading…</div>}
          </div>
        )}

        {tab === 'activity' && (
          <div className={`${historyStyles.detailPanel} ${historyStyles.detailPanelFlush}`}>
            <form onSubmit={handleAddRemark} className={`${historyStyles.followUpForm} ${calcStyles.mb14}`}>
              <input type="text" placeholder="Add a remark to this project's timeline…" value={remarkText} onChange={(e) => setRemarkText(e.target.value)} />
              <CommonButton variant="primary" size="sm" type="submit" disabled={savingRemark}>{savingRemark ? 'Saving…' : 'Add remark'}</CommonButton>
            </form>
            <div className={historyStyles.timeline}>
              {project.timeline.slice().reverse().map((t) => (
                <div key={t.id} className={historyStyles.timelineEntry}>
                  <div className={historyStyles.timelineMeta}>{formatDateTime(t.at)} · {t.by} · {STAGE_LABEL[t.stage as ProjectStage] || 'Created'}</div>
                  <div>{t.label}</div>
                  {t.remarks && <div className={calcStyles.small}>{t.remarks}</div>}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'notes' && (
          <div className={historyStyles.miniCard}>
            <div className={historyStyles.miniCardTitle}>Notes ({project.notes.length})</div>
            {project.notes.length === 0 ? <div className={historyStyles.miniCardEmpty}>No notes yet.</div> : project.notes.slice().reverse().map((n) => (
              <div key={n.id} className={historyStyles.miniCardRow}>{formatDateTime(n.at)} — {n.by}: {n.text}</div>
            ))}
            <form onSubmit={handleAddNote} className={calcStyles.mt10}>
              <textarea className={`${calcStyles.formControl} ${calcStyles.mb6}`} rows={2} placeholder="Add a note…" value={noteText} onChange={(e) => setNoteText(e.target.value)} />
              <CommonButton variant="primary" type="submit" disabled={savingNote}>{savingNote ? 'Saving…' : 'Add note'}</CommonButton>
            </form>
          </div>
        )}

        {tab === 'deadline' && (
          deadlineExtensions.length === 0 ? (
            <div className={historyStyles.miniCardEmpty}>No deadline extensions yet. Extensions to this project&apos;s expected closing date will appear here.</div>
          ) : (
            <div className={historyStyles.tableWrap}>
              <table className={historyStyles.table}>
                <thead>
                  <tr><th>Previous Deadline</th><th>New Deadline</th><th>Reason</th><th>Remark</th><th>Status</th><th>Requested By</th><th>Date</th><th></th></tr>
                </thead>
                <tbody>
                  {deadlineExtensions.map((ext) => {
                    const canDecide = ext.status === 'pending_manager' ? deadlineTier === 'manager' || deadlineTier === 'admin' : ext.status === 'pending_admin' ? deadlineTier === 'admin' : false;
                    return (
                      <tr key={ext.id}>
                        <td>{formatDate(ext.previousDeadline)}</td>
                        <td>{formatDate(ext.newDeadline)}</td>
                        <td>{EXTENSION_REASON_LABEL[ext.reason]}</td>
                        <td>
                          {ext.remark}
                          {ext.decisionRemark && <div className={calcStyles.small}>Decision note: {ext.decisionRemark}</div>}
                        </td>
                        <td><StatusBadge tone={EXTENSION_STATUS_TONE[ext.status]} label={EXTENSION_STATUS_LABEL[ext.status]} /></td>
                        <td>{ext.requestedByName || '-'}</td>
                        <td>{formatDate(ext.createdAt.slice(0, 10))}</td>
                        <td>
                          {canDecide && (
                            <RowActions
                              label="Extension request actions"
                              actions={[
                                { key: 'approve', pinned: true, label: 'Approve', icon: <Check />, onClick: () => { setDecidingExtension({ id: ext.id, decision: 'approve' }); setDecisionRemark(''); } },
                                { key: 'reject', pinned: true, label: 'Reject', icon: <X />, destructive: true, onClick: () => { setDecidingExtension({ id: ext.id, decision: 'reject' }); setDecisionRemark(''); } }
                              ]}
                            />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}

        {decidingExtension && (
          <div className={`${calcStyles.sectionPanel} ${calcStyles.mt10}`}>
            <div className={calcStyles.label}>{decidingExtension.decision === 'approve' ? 'Approve' : 'Reject'} Deadline Extension</div>
            <textarea
              className={`${calcStyles.formControl} ${calcStyles.mb6}`}
              rows={2}
              placeholder={decidingExtension.decision === 'approve' ? 'Remark (optional)' : 'Remark (required)'}
              value={decisionRemark}
              onChange={(e) => setDecisionRemark(e.target.value)}
            />
            <CommonButton variant="primary" disabled={deciding} onClick={handleDecideExtension}>{deciding ? 'Saving…' : 'Confirm'}</CommonButton>{' '}
            <CommonButton variant="secondary" disabled={deciding} onClick={() => setDecidingExtension(null)}>Cancel</CommonButton>
          </div>
        )}

        {techPick && (() => {
          const person = technicalRoster.find((p) => p.id === techPick.personId);
          const name = person?.name || 'this person';
          return (
            <Modal
              title={`Request ${name}`}
              ariaLabel="Request a technical person"
              onClose={() => setTechPick(null)}
              dismissible={!submittingTechPick}
              footer={
                <>
                  <ModalCancelButton disabled={submittingTechPick} onClick={() => setTechPick(null)}>Cancel</ModalCancelButton>
                  <ModalOkButton disabled={submittingTechPick} onClick={submitTechnicalPick}>{submittingTechPick ? 'Sending…' : 'Send Request'}</ModalOkButton>
                </>
              }
            >
              <p className={styles.techPickIntro}>
                {name}{person?.department ? ` (${person.department})` : ''} or their department manager has to approve before {name} is assigned. No TMS project or assignment email goes out until then.
              </p>
              <div className={`${calcStyles.field} ${calcStyles.mb12}`}>
                <label className={calcStyles.label} htmlFor="tech-needed-by">Needed on site by (optional)</label>
                <input id="tech-needed-by" type="date" className={calcStyles.formControl} min={todayDateInputValue()} value={techPick.neededBy} onChange={(e) => setTechPick((p) => (p ? { ...p, neededBy: e.target.value } : p))} />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="tech-note">Note for the technical team (optional)</label>
                <textarea id="tech-note" className={calcStyles.formControl} rows={3} value={techPick.note} placeholder="What's needed — installation, demo, survey — and where." onChange={(e) => setTechPick((p) => (p ? { ...p, note: e.target.value } : p))} />
              </div>
            </Modal>
          );
        })()}

        {/* Close Project: pick the outcome — Active, On Hold, Won or Lost —
            and, for Lost, why. Won hands over to the Won checklist dialog
            below; the rest save straight from here. */}
        {closeLostOpen && (() => {
          const current = project.status;
          const okLabel =
            closeChoice === 'won' ? 'Continue to Won checklist'
              : closeChoice === 'lost' ? 'Close as Lost'
                : closeChoice === 'other' ? 'Send for approval'
                : closeChoice === 'on_hold' ? 'Put on Hold'
                  : closeChoice === 'active' ? 'Mark Active'
                    : 'Save';
          const ready = !!closeChoice && closeChoice !== current && (closeChoice !== 'lost' || !!lostReason.trim()) && (closeChoice !== 'on_hold' || !!holdReason.trim()) && (closeChoice !== 'other' || !!otherReason.trim());
          return (
            <Modal
              title="Close Project"
              ariaLabel="Close project"
              onClose={() => setCloseLostOpen(false)}
              dismissible={!savingClose}
              footer={
                <>
                  <ModalCancelButton disabled={savingClose} onClick={() => setCloseLostOpen(false)}>Cancel</ModalCancelButton>
                  <ModalOkButton disabled={!ready || savingClose} onClick={handleConfirmClose}>{savingClose ? 'Saving…' : okLabel}</ModalOkButton>
                </>
              }
            >
              <ChoiceCards<ProjectStatus | 'other'>
                step={1}
                title="Project status"
                subtitle={`Currently ${STATUS_LABEL[current]}. The Status field on the Overview changes with it.`}
                value={closeChoice}
                onChange={(v) => {
                  setCloseChoice(v);
                  if (v !== 'lost') setLostReason('');
                }}
                options={[
                  { value: 'active', label: 'Active', hint: current === 'active' ? 'Current status' : 'Deal is being worked on', icon: PlayCircle },
                  { value: 'on_hold', label: 'Hold', hint: current === 'on_hold' ? 'Current status' : 'Paused for now', icon: PauseCircle },
                  { value: 'won', label: 'Won', hint: 'Order received — opens the Won checklist', icon: Trophy },
                  { value: 'lost', label: 'Lost', hint: 'Deal will not go ahead', icon: XCircle },
                  { value: 'other', label: 'Other', hint: 'Needs manager approval', icon: HelpCircle }
                ]}
              />
              {closeChoice === 'on_hold' && closeChoice !== current && (
                <div className={calcStyles.field} style={{ marginTop: 14 }}>
                  <label className={calcStyles.label} htmlFor="project-hold-reason">Why is it on hold? *</label>
                  <Textarea
                    id="project-hold-reason"
                    rows={3}
                    maxLength={500}
                    value={holdReason}
                    placeholder="e.g. Client budget approval pending till next quarter"
                    onChange={(e) => setHoldReason(e.target.value)}
                  />
                  <div className={calcStyles.small}>Recorded on the project timeline.</div>
                </div>
              )}
              {closeChoice === 'lost' && (
                <div className={calcStyles.field} style={{ marginTop: 14 }}>
                  <label className={calcStyles.label} htmlFor="project-lost-reason">Why was it lost? *</label>
                  <Textarea
                    id="project-lost-reason"
                    rows={3}
                    maxLength={255}
                    value={lostReason}
                    placeholder="e.g. Client chose a cheaper vendor"
                    onChange={(e) => setLostReason(e.target.value)}
                  />
                  <div className={calcStyles.small}>Recorded on the project and used in pipeline reporting.</div>
                </div>
              )}
              {closeChoice === 'other' && (
                <div className={calcStyles.field} style={{ marginTop: 14 }}>
                  <label className={calcStyles.label} htmlFor="project-other-reason">Reason for closing *</label>
                  <Textarea
                    id="project-other-reason"
                    rows={3}
                    maxLength={500}
                    value={otherReason}
                    placeholder="e.g. Client merged with another company; requirement no longer exists"
                    onChange={(e) => setOtherReason(e.target.value)}
                  />
                  <div className={calcStyles.small}>Goes to your manager. Once approved the project closes and does not affect your health score.</div>
                </div>
              )}
              {closeChoice && closeChoice === current && (
                <p className={calcStyles.small}>The project is already {STATUS_LABEL[current]}.</p>
              )}
            </Modal>
          );
        })()}

        {/* "Close as Won" checklist. Every row here is already enforced
            server-side (lib/salesStageRules.ts's STATUS_GATES, plus the
            quotation-existence check in the PATCH route) — this dialog's job
            is only to show that checklist BEFORE the attempt instead of
            after it fails, and to let the three text fields plus a missing
            PO be completed right here. */}
        {closeWonOpen && (
          <Modal
            title="Close project as Won"
            ariaLabel="Close project as Won"
            onClose={() => setCloseWonOpen(false)}
            size="wide"
            footer={
              <>
                <ModalCancelButton onClick={() => setCloseWonOpen(false)}>Cancel</ModalCancelButton>
                <ModalOkButton disabled={!wonReady || savingWon} onClick={handleConfirmCloseWon}>
                  {savingWon ? 'Closing…' : 'Close as Won'}
                </ModalOkButton>
              </>
            }
          >
            <p className={calcStyles.small}>
              This finalises the project as Won and hands it to the technical team. Everything below is required first.
            </p>

            <div className={styles.wonChecklistRow}>
              <div className={wonHasProjectName ? styles.wonChecklistOk : styles.wonChecklistMissing}>
                <div className={styles.wonChecklistHead}>
                  {wonHasProjectName ? <CheckCircle2 size={16} /> : <XCircle size={16} />} Project Name
                </div>
              </div>
              <div className={styles.wonChecklistBody}>
                <input
                  className={calcStyles.formControl}
                  placeholder="e.g. MeetIQ - Adani"
                  value={wonDraft.projectName}
                  onChange={(e) => setWonDraft((d) => ({ ...d, projectName: e.target.value }))}
                />
              </div>
            </div>

            <div className={styles.wonChecklistRow}>
              <div className={wonHasCompany ? styles.wonChecklistOk : styles.wonChecklistMissing}>
                <div className={styles.wonChecklistHead}>
                  {wonHasCompany ? <CheckCircle2 size={16} /> : <XCircle size={16} />} Company Name
                </div>
              </div>
              <div className={styles.wonChecklistBody}>
                <input
                  className={calcStyles.formControl}
                  value={wonDraft.company}
                  onChange={(e) => setWonDraft((d) => ({ ...d, company: e.target.value }))}
                />
              </div>
            </div>

            <div className={styles.wonChecklistRow}>
              <div className={wonHasBrief ? styles.wonChecklistOk : styles.wonChecklistMissing}>
                <div className={styles.wonChecklistHead}>
                  {wonHasBrief ? <CheckCircle2 size={16} /> : <XCircle size={16} />} Project Brief
                </div>
                <div className={styles.wonChecklistHint}>What is this project, in plain language — for the technical team taking it over.</div>
              </div>
              <div className={styles.wonChecklistBody}>
                <textarea
                  className={calcStyles.formControl}
                  rows={3}
                  placeholder="What is being delivered, and anything the technical team should know before starting."
                  value={wonDraft.projectBrief}
                  onChange={(e) => setWonDraft((d) => ({ ...d, projectBrief: e.target.value }))}
                />
              </div>
            </div>

            <div className={styles.wonChecklistRow}>
              <div className={wonHasQuotation ? styles.wonChecklistOk : styles.wonChecklistMissing}>
                <div className={styles.wonChecklistHead}>
                  {wonHasQuotation ? <CheckCircle2 size={16} /> : <XCircle size={16} />} Quotation
                </div>
                {!wonHasQuotation && (
                  <div className={styles.wonChecklistHint}>
                    No quotation exists on this project yet.{' '}
                    <CommonButton variant="link" size="sm" onClick={() => { setCloseWonOpen(false); setTab('quotations'); }}>
                      Create one
                    </CommonButton>
                  </div>
                )}
              </div>
            </div>

            <div className={styles.wonChecklistRow}>
              <div className={wonHasPo ? styles.wonChecklistOk : styles.wonChecklistMissing}>
                <div className={styles.wonChecklistHead}>
                  {wonHasPo ? <CheckCircle2 size={16} /> : <XCircle size={16} />} Purchase Order
                </div>
              </div>
              {wonHasLinkedPo ? (
                <div className={styles.wonChecklistHint}>Already on record — see the Purchase Orders tab.</div>
              ) : (
                <div className={styles.wonChecklistBody}>
                  <input
                    className={calcStyles.formControl}
                    placeholder="PO Number"
                    value={wonDraft.poNumber}
                    onChange={(e) => setWonDraft((d) => ({ ...d, poNumber: e.target.value }))}
                  />
                  <input
                    className={calcStyles.formControl}
                    type="number"
                    placeholder="PO Value"
                    value={wonDraft.poValue}
                    onChange={(e) => setWonDraft((d) => ({ ...d, poValue: e.target.value }))}
                    style={{ marginTop: 8 }}
                  />
                  <input
                    className={calcStyles.formControl}
                    type="date"
                    value={wonDraft.poDate}
                    onChange={(e) => setWonDraft((d) => ({ ...d, poDate: e.target.value }))}
                    style={{ marginTop: 8 }}
                  />
                </div>
              )}
            </div>
          </Modal>
        )}

        {showSalesOwner && (
          <Modal
            title={salesOwnerActionLabel}
            ariaLabel={salesOwnerActionLabel}
            onClose={() => setShowSalesOwner(false)}
            dismissible={!savingSalesOwner}
            footer={
              <>
                <ModalCancelButton disabled={savingSalesOwner} onClick={() => setShowSalesOwner(false)}>Cancel</ModalCancelButton>
                <ModalOkButton disabled={savingSalesOwner || !salesOwnerId} onClick={submitSalesOwner}>{savingSalesOwner ? 'Saving…' : 'Save'}</ModalOkButton>
              </>
            }
          >
            <p className={styles.salesOwnerIntro}>
              The sales person you pick owns this project: it moves into their pipeline and they are notified by email.
              {' The change is recorded on the project timeline.'}
              {/* Matches who lib/projectSalesOwner.ts actually notifies — the
                  outgoing owner, and never the person making the change. */}
              {project.created_by && project.created_by !== currentUser.username ? ` ${project.sales_person_name || project.sales_person || project.created_by} is told that it has moved.` : ''}
              {project.created_by === currentUser.username && !isPrivileged ? ' Editing the project details moves to them too.' : ''}
            </p>
            <div className={calcStyles.field}>
              <label className={calcStyles.label} htmlFor="sales-owner">Sales person</label>
              <Select id="sales-owner" value={salesOwnerId} disabled={!salesUsers || savingSalesOwner} onChange={(e) => setSalesOwnerId(e.target.value)}>
                <option value="">{!salesUsers ? 'Loading…' : salesUsers.length === 0 ? 'No active sales people' : '-- Select person --'}</option>
                {(salesUsers || []).map((u) => (
                  // The current owner can't be picked again — the server rejects it.
                  <option key={u.id} value={u.id} disabled={u.username === project.created_by}>
                    {u.name || u.username}{u.department ? ` (${u.department})` : ''}{u.username === project.created_by ? ' — current' : ''}
                  </option>
                ))}
              </Select>
            </div>
          </Modal>
        )}

        {showExtendDeadline && (
          <ProjectDeadlineExtendModal
            projectId={projectId}
            currentDeadline={project.expected_closing_date}
            onClose={() => setShowExtendDeadline(false)}
            onExtended={load}
          />
        )}
    </AppShell>
  );
}
