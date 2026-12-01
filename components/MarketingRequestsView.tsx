'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from '@/components/ui/AppLink';
import { useSearchParams } from 'next/navigation';
import { Megaphone, CheckCircle2, AlertTriangle, Send, UserCheck, ShieldAlert, Clock, FileText, Paperclip, ChevronDown, ChevronUp, Trash2, Lock, ArrowRight, MessageSquare, Wrench, Sparkles, Check, X, ExternalLink, Layers, Handshake, Plus } from 'lucide-react';
import {
  MARKETING_PRODUCT_CATEGORIES,
  MarketingProductCategory,
  MarketingRequestPriority,
  MarketingRequestRecord,
  MarketingRequestStatus,
  MarketingRequestType,
  UserRole
} from '@/lib/types';
import {
  MARKETING_PRIORITY_META,
  MARKETING_REQUEST_TYPE_LABEL,
  MARKETING_INTERNAL_STATUS_LABEL,
  MARKETING_STATUS_LABEL,
  getProductCategoryStyle,
  isMarketingRequestOverdue,
  isTechnicalMarketingCategory
} from '@/lib/marketingRequestHelpers';
import { MarketingReminderBand, marketingReminderBand, daysOverdue } from '@/lib/marketingRequestReminder';
import { TechnicalRosterEntry } from '@/lib/technicalRoster';
import { MarketingRosterEntry } from '@/lib/marketingRoster';
import AppShell from './AppShell';
import MarketingRequestWizard, { MarketingRequestForm } from './MarketingRequestWizard';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import { usePrompt } from './ui/PromptDialog';
import { Skeleton, SkeletonPage, SkeletonTable } from './ui/Skeleton';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import historyStyles from './quotationHistory.module.css';
import calcStyles from './calculator.module.css';
import styles from './marketingRequests.module.css';
import Button from './ui/Button';
import CommonButton from './ui/CommonButton';
import StatTile from './ui/StatTile';
import CommonChip from './ui/CommonChip';
import FilterBar from './ui/FilterBar';
import SegmentedToggle from './ui/SegmentedToggle';
import PageBackButton from './ui/PageBackButton';
import TablePager, { usePagination } from './ui/TablePager';
import Modal from './ui/Modal';
import SharedStatusBadge, { StatusTone } from './ui/StatusBadge';
import SharedPriorityBadge, { PriorityTone } from './ui/PriorityBadge';
import { fetchCached } from '@/lib/fetchCached';
import { RefreshButton } from './ui/ListControls';
import SearchInput from './ui/SearchInput';
import Dropdown, { inSelection } from './ui/Dropdown';
import Select from './ui/Select';

interface MarketingRequestsViewProps {
  currentUser: { id?: string; username: string; role: UserRole; isPrivileged: boolean };
  isReviewer: boolean;
  /** Ordinary Marketing department member (e.g. Divya/Shivam) — may self-claim an unassigned request and hand it off to a teammate, without the approval authority isReviewer carries. */
  isMarketingTeamMember?: boolean;
}

const STATUS_TONE: Record<MarketingRequestStatus, StatusTone> = {
  submitted: 'pending',
  approved: 'confirmed',
  marketing_in_progress: 'done',
  pending_technical_review: 'pending',
  technical_approved: 'confirmed',
  tech_changes_requested: 'rejected',
  marketing_final_review: 'done',
  completed: 'confirmed',
  timeline_set: 'done',
  in_progress: 'done',
  waiting_info: 'pending',
  ready_for_review: 'done',
  rejected: 'rejected',
  cancelled: 'cancelled'
};

const PRIORITY_TONE: Record<MarketingRequestPriority, PriorityTone> = {
  low: 'cool',
  medium: 'info',
  high: 'warm',
  urgent: 'hot'
};

function formatDate(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return iso;
  }
}

function formatDateTime(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

/**
 * Marks a request that came in through the Partner Portal.
 *
 * Renders nothing for an internal request, so it can sit unconditionally
 * wherever the requester is shown. Keyed on partner_id — the column stamped
 * at creation — rather than on the creator's account, so the mark survives
 * the partner user being renamed, moved or deactivated.
 */
function PartnerOriginBadge({ request }: { request: MarketingRequestRecord }) {
  if (!request.partner_id) return null;
  const company = request.partner_company || 'Partner';
  return (
    <span className={styles.partnerOriginBadge} title={`Raised by ${company} through the Partner Portal`}>
      <Handshake size={12} /> From partner · {company}
      {request.partner_code ? ` (${request.partner_code})` : ''}
    </span>
  );
}

function PriorityBadge({ priority }: { priority: MarketingRequestPriority }) {
  const meta = MARKETING_PRIORITY_META[priority] || { label: priority };
  return <SharedPriorityBadge tone={PRIORITY_TONE[priority] || 'info'} label={meta.label} />;
}

// Reuses the same restrained 4-step badge component/palette as priority
// (cool -> info -> warm -> hot) instead of inventing new reminder colors.
const REMINDER_LABEL: Record<MarketingReminderBand, string> = {
  upcoming: 'Upcoming',
  due_soon: 'Due Soon',
  due_today: 'Due Today',
  overdue: 'Overdue',
  none: ''
};
const REMINDER_TONE: Record<MarketingReminderBand, PriorityTone> = {
  upcoming: 'cool',
  due_soon: 'info',
  due_today: 'warm',
  overdue: 'hot',
  none: 'cool'
};

function ReminderBadge({ record }: { record: Pick<MarketingRequestRecord, 'timeline' | 'needed_by_date' | 'status'> }) {
  const band = marketingReminderBand(record);
  if (band === 'none') return null;
  return <SharedPriorityBadge tone={REMINDER_TONE[band]} label={REMINDER_LABEL[band]} />;
}

/**
 * Six stages for everyone; the precise internal status for the people doing
 * the work.
 *
 * A requester reading "Marketing Final Review" learns about our handoffs, not
 * about their request. Marketing's own members genuinely need to know which
 * handoff it is sitting in, so they keep the full vocabulary — and the title
 * attribute carries it for everyone else, so nothing is actually hidden.
 */
function StatusBadge({ status, detailed }: { status: MarketingRequestStatus; detailed?: boolean }) {
  const precise = MARKETING_INTERNAL_STATUS_LABEL[status] || status;
  return (
    <span title={precise}>
      <SharedStatusBadge
        tone={STATUS_TONE[status] || 'pending'}
        label={detailed ? precise : MARKETING_STATUS_LABEL[status] || status}
      />
    </span>
  );
}

function ProductCategoryBadge({ category }: { category: MarketingProductCategory }) {
  const style = getProductCategoryStyle(category);
  return (
    <span
      className={styles.categoryBadge}
      style={{
        background: style.bg,
        color: style.text,
        borderColor: style.border
      }}
    >
      <Layers size={11} /> {category || 'Other'}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Visual Workflow Stepper
// ---------------------------------------------------------------------------

function WorkflowStepper({ record: r }: { record: MarketingRequestRecord }) {
  const isSubmittedDone = r.status !== 'submitted';
  const isMarketingDone = ['pending_technical_review', 'technical_approved', 'tech_changes_requested', 'marketing_final_review', 'completed'].includes(r.status);
  const isTechnicalDone = ['technical_approved', 'tech_changes_requested', 'marketing_final_review', 'completed'].includes(r.status);
  const isChangesRequested = r.status === 'tech_changes_requested';
  const isCompleted = r.status === 'completed';

  const steps = [
    {
      label: 'Requester Submitted',
      sub: r.created_by,
      active: r.status === 'submitted',
      done: isSubmittedDone
    },
    {
      label: 'Marketing Prep',
      sub: r.assigned_to || 'Marketing Team',
      active: r.status === 'marketing_in_progress' || r.status === 'submitted',
      done: isMarketingDone
    },
    {
      label: 'Technical Review',
      sub: r.technical_member_name || r.technical_member_username || (isTechnicalMarketingCategory(r.product_category) ? 'Tech Member' : 'Not required'),
      active: r.status === 'pending_technical_review',
      done: isTechnicalDone,
      warning: isChangesRequested
    },
    {
      label: isChangesRequested ? 'Changes Required' : 'Technical Approved',
      sub: isChangesRequested ? 'Needs Marketing Edits' : 'Validated',
      active: r.status === 'tech_changes_requested' || r.status === 'technical_approved',
      done: isTechnicalDone && !isChangesRequested,
      warning: isChangesRequested
    },
    {
      label: 'Final Delivery to Requester',
      sub: `Deliver to ${r.created_by}`,
      active: r.status === 'marketing_final_review' || (r.status === 'technical_approved' && !isCompleted),
      done: isCompleted
    },
    {
      label: 'Completed',
      sub: isCompleted ? 'Delivered' : 'Pending Delivery',
      active: isCompleted,
      done: isCompleted
    }
  ];

  return (
    <div className={styles.stepperCard}>
      <div className={styles.stepperTitle}>
        Workflow Progression (Requester ➔ Marketing ➔ Technical ➔ Marketing ➔ Requester)
      </div>
      <div className={styles.stepperRow}>
        {steps.map((s, idx) => {
          let colorClass = '';

          if (s.done) {
            colorClass = styles.stepBadgeDone;
          } else if (s.warning) {
            colorClass = styles.stepBadgeWarning;
          } else if (s.active) {
            colorClass = styles.stepBadgeActive;
          }

          return (
            <div key={s.label} className={styles.stepWrap}>
              <div
                className={`${styles.stepBadge} ${colorClass} ${s.active ? styles.stepBadgeBold : ''}`}
              >
                {s.done ? <Check size={13} /> : s.warning ? <AlertTriangle size={13} /> : s.active ? <Clock size={13} /> : <span className={styles.stepIndexNum}>{idx + 1}</span>}
                <div>
                  <div>{s.label}</div>
                  <div className={styles.stepSub}>{s.sub}</div>
                </div>
              </div>
              {idx < steps.length - 1 && <ArrowRight size={13} className={styles.stepArrowIcon} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Row Component & Workspace
// ---------------------------------------------------------------------------

interface RowProps {
  record: MarketingRequestRecord;
  currentUser: { id?: string; username: string; role: UserRole; isPrivileged: boolean };
  isReviewer: boolean;
  isMarketingTeamMember?: boolean;
  technicalRoster: TechnicalRosterEntry[];
  marketingRoster: MarketingRosterEntry[];
  users: { id: string; username: string; name: string }[];
  onSendToTechnical: (id: string, payload: { technicalMemberId: string; marketingPreparedContent: string; marketingAttachments: string[]; marketingRemarks: string; technicalInstructions: string }) => Promise<void>;
  onTechnicalReview: (id: string, action: 'approve' | 'request_changes', remarks: string) => Promise<void>;
  onFinalSubmission: (id: string, payload: { finalSubmissionNotes: string; finalSubmissionFiles: string[]; marketingPreparedContent: string }) => Promise<void>;
  onStatusAction: (id: string, action: string, extra?: Record<string, unknown>) => Promise<void>;
  onAssign: (id: string, patch: { assigneeId?: string; technicalMemberId?: string }) => Promise<void>;
  onExchange: (id: string, targetId: string) => Promise<void>;
  onAcceptAssignment: (id: string) => Promise<void>;
  onDeclineAssignment: (id: string, reason: string) => Promise<void>;
  onComment: (id: string, text: string) => Promise<void>;
  onDelete: (record: MarketingRequestRecord) => Promise<void>;
}

function MarketingRequestRow({
  record: r,
  currentUser,
  isReviewer,
  isMarketingTeamMember = false,
  technicalRoster,
  marketingRoster,
  users,
  onSendToTechnical,
  onTechnicalReview,
  onFinalSubmission,
  onStatusAction,
  onAssign,
  onExchange,
  onAcceptAssignment,
  onDeclineAssignment,
  onComment,
  onDelete
}: RowProps) {
  const toast = useToast();
  const promptText = usePrompt();
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [commentText, setCommentText] = useState('');

  // Marketing Workspace form state
  const [marketingContent, setMarketingContent] = useState(r.marketing_prepared_content || '');
  const [marketingRemarks, setMarketingRemarks] = useState(r.marketing_remarks || '');
  const [technicalInstructions, setTechnicalInstructions] = useState(r.technical_instructions || '');
  const [marketingFiles, setMarketingFiles] = useState<string[]>(r.marketing_attachments || []);
  const [selectedTechMemberId, setSelectedTechMemberId] = useState(r.technical_member_id || '');
  const [uploadingMarketingFiles, setUploadingMarketingFiles] = useState(false);
  const mktFileInputRef = useRef<HTMLInputElement>(null);

  // Technical Review form state
  const [showTechChangesDialog, setShowTechChangesDialog] = useState(false);
  const [techRemarksInput, setTechRemarksInput] = useState('');

  // Final Submission form state
  const [finalNotes, setFinalNotes] = useState(r.final_submission_notes || '');
  const [finalFiles, setFinalFiles] = useState<string[]>(r.final_submission_files || []);
  const [uploadingFinalFiles, setUploadingFinalFiles] = useState(false);
  const finalFileInputRef = useRef<HTMLInputElement>(null);

  // Category-specific and workload-balanced technical roster
  const [categoryTechRoster, setCategoryTechRoster] = useState<TechnicalRosterEntry[]>([]);
  const [loadingCategoryTech, setLoadingCategoryTech] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    let active = true;
    setLoadingCategoryTech(true);
    const query = r.product_category ? `?category=${encodeURIComponent(r.product_category)}` : '';
    fetch(`/api/technical-roster${query}`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data: TechnicalRosterEntry[]) => {
        if (active) setCategoryTechRoster(data);
      })
      .catch(() => {
        if (active) setCategoryTechRoster(technicalRoster);
      })
      .finally(() => {
        if (active) setLoadingCategoryTech(false);
      });

    return () => {
      active = false;
    };
  }, [expanded, r.product_category, technicalRoster]);

  const effectiveTechList = categoryTechRoster.length > 0 ? categoryTechRoster : technicalRoster;
  const categoryMatchedList = effectiveTechList.filter((t) => t.categoryMatched);
  const otherTechList = effectiveTechList.filter((t) => !t.categoryMatched);

  const isOwner = Boolean(currentUser.username) && r.created_by.toLowerCase() === currentUser.username.toLowerCase();
  const isAssignedMarketing = Boolean(
    (r.assigned_to && currentUser.username && r.assigned_to.toLowerCase() === currentUser.username.toLowerCase()) ||
    (r.assigned_to_id && currentUser.id && r.assigned_to_id === currentUser.id)
  );
  const isUnassignedMarketing = !r.assigned_to && !r.assigned_to_id;
  const isSuperadmin = currentUser.role === 'superadmin' || currentUser.role === 'admin';
  // Any Marketing department member may pick up an unassigned request, not
  // just the reviewer/manager — this is what makes a new request usable by
  // whichever of the team (e.g. Divya/Shivam) gets to it first, instead of
  // sitting locked until a manager manually assigns it.
  const canClaimUnassigned = isReviewer || isMarketingTeamMember;
  const canAccessMarketingWorkspace = isAssignedMarketing || (isUnassignedMarketing && canClaimUnassigned) || isSuperadmin;
  const isMarketingAssignedToOther = !isAssignedMarketing && !isUnassignedMarketing && !isSuperadmin;

  // The other Marketing teammate to hand this off to — self-service, no
  // manager needed. Only offered when there's exactly one other roster
  // member to hand off to; with 3+, use the manager's assignee dropdown below.
  const otherTeammate = isAssignedMarketing
    ? marketingRoster.find((m) => m.id !== (r.assigned_to_id || currentUser.id) && m.username !== currentUser.username)
    : undefined;
  const canExchange = isAssignedMarketing && marketingRoster.length === 2 && Boolean(otherTeammate);

  // A Festival banner / other 'Other'-category request has no product spec
  // to verify, so it skips Technical Review entirely — see
  // lib/marketingRequestHelpers.ts and send-to-technical/route.ts.
  const needsTechnicalReview = isTechnicalMarketingCategory(r.product_category);

  const isAssignedTechnical = r.technical_member_username === currentUser.username || (currentUser.role === 'engineer' && r.status === 'pending_technical_review');
  const overdue = isMarketingRequestOverdue(r);
  // Role Management's isPrivileged flag, resolved server-side — NOT
  // re-derived from role name, since an admin can toggle a role's
  // privileged status independently of what the role is called.
  const canDelete = currentUser.isPrivileged;

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  async function handleMarketingFileUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setUploadingMarketingFiles(true);
    try {
      const body = new FormData();
      body.append('folder', 'marketing-requests/prepared');
      Array.from(fileList).forEach((f) => body.append('files', f));
      const response = await fetch('/api/uploads', { method: 'POST', body });
      if (!response.ok) throw new Error(String(response.status));
      const data: { urls: string[] } = await response.json();
      setMarketingFiles((prev) => [...prev, ...data.urls]);
    } catch {
      toast.error('Could not upload one or more files.');
    } finally {
      setUploadingMarketingFiles(false);
    }
  }

  async function handleFinalFileUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setUploadingFinalFiles(true);
    try {
      const body = new FormData();
      body.append('folder', 'marketing-requests/final');
      Array.from(fileList).forEach((f) => body.append('files', f));
      const response = await fetch('/api/uploads', { method: 'POST', body });
      if (!response.ok) throw new Error(String(response.status));
      const data: { urls: string[] } = await response.json();
      setFinalFiles((prev) => [...prev, ...data.urls]);
    } catch {
      toast.error('Could not upload one or more files.');
    } finally {
      setUploadingFinalFiles(false);
    }
  }

  function handleExchangeClick() {
    if (!otherTeammate) return;
    run(() => onExchange(r.id, otherTeammate.id));
  }

  function handleSendToTechnical() {
    const techId = r.technical_member_id || (r.technical_member_username ? technicalRoster.find((t) => t.username === r.technical_member_username)?.id : '') || '';
    if (needsTechnicalReview && !techId) {
      toast.error('Technical Team member has not been assigned yet by the Marketing Manager.');
      return;
    }
    run(() =>
      onSendToTechnical(r.id, {
        technicalMemberId: techId,
        marketingPreparedContent: marketingContent,
        marketingAttachments: marketingFiles,
        marketingRemarks: marketingRemarks,
        technicalInstructions: technicalInstructions
      })
    );
  }

  function handleAcceptAssignment() {
    run(() => onAcceptAssignment(r.id));
  }

  async function handleDeclineAssignment() {
    const reason = await promptText({ title: 'Reason for declining this assignment:' });
    if (!reason || !reason.trim()) return;
    run(() => onDeclineAssignment(r.id, reason.trim()));
  }

  function handleApproveTechnical() {
    run(() => onTechnicalReview(r.id, 'approve', techRemarksInput));
  }

  function handleRequestChangesTechnical() {
    if (!techRemarksInput.trim()) {
      toast.error('Please provide technical remarks detailing the changes needed.');
      return;
    }
    run(async () => {
      await onTechnicalReview(r.id, 'request_changes', techRemarksInput);
      setShowTechChangesDialog(false);
    });
  }

  function handleDeliverToRequester() {
    run(() =>
      onFinalSubmission(r.id, {
        finalSubmissionNotes: finalNotes,
        finalSubmissionFiles: finalFiles,
        marketingPreparedContent: marketingContent
      })
    );
  }

  return (
    <>
      <tr onClick={() => setExpanded((v) => !v)} className={styles.clickableRow}>
        <td className={styles.titleCell}>
          <div className={calcStyles.inlineFlexGap6}>
            <span>{r.title}</span>
          </div>
          {r.description && (
            <div className={styles.descriptionPreview}>
              {r.description}
            </div>
          )}
        </td>
        <td>
          <ProductCategoryBadge category={r.product_category} />
        </td>
        <td>
          <PriorityBadge priority={r.priority} />
        </td>
        <td>
          <div className={styles.statusCell}>
            <StatusBadge status={r.status} detailed={isReviewer || isMarketingTeamMember} />
            {overdue && (
              <span className={`${historyStyles.reminderBadge} ${styles.overdueInline}`}>
                <AlertTriangle size={12} /> Overdue
              </span>
            )}
          </div>
        </td>
        <td>
          <div className={styles.teamCell}>
            <span className={styles.teamLine}>
              <span className={styles.teamRole}>By</span>
              <span className={styles.creatorName}>{r.creator_name || r.created_by}</span>
              <PartnerOriginBadge request={r} />
            </span>
            <span className={styles.teamLine}>
              <span className={styles.teamRole}>Mkt</span>
              {r.assigned_to ? (
                <span className={styles.assignedToText}>{r.assigned_to_name || r.assigned_to}</span>
              ) : (
                <span className={styles.unassignedLabel}>Unassigned</span>
              )}
            </span>
            <span className={styles.teamLine}>
              <span className={styles.teamRole}>Tech</span>
              {r.technical_member_name || r.technical_member_username ? (
                <span className={styles.technicalMemberText}>{r.technical_member_name || r.technical_member_username}</span>
              ) : (
                <span className={styles.noTechAssigned}>—</span>
              )}
            </span>
          </div>
        </td>
        <td className={styles.deadlineCell}>
          {formatDate(r.needed_by_date || r.created_at)}
          <div className={calcStyles.mt4}><ReminderBadge record={r} /></div>
        </td>
        <td>
          <CommonButton
            variant="ghost"
            size="sm"
            iconOnly
            leadingIcon={expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            aria-label={expanded ? 'Hide details' : 'Show details'}
            aria-expanded={expanded}
            onClick={(e) => { e.stopPropagation(); setExpanded((v) => !v); }}
          />
        </td>
      </tr>

      {expanded && (
        <Modal
          title={
            <div className={styles.modalTitleRow}>
              <span>{r.title}</span>
              <CommonButton variant="ghost" size="sm" iconOnly leadingIcon={<ChevronUp size={16} />} onClick={() => setExpanded(false)} aria-label="Close" />
            </div>
          }
          ariaLabel={`Marketing request details: ${r.title}`}
          onClose={() => setExpanded(false)}
          size="full"
        >
          <div className={styles.detailWrap}>
            {/* Visual Workflow Stepper */}
            <WorkflowStepper record={r} />

            {/* Assignment acceptance gate — the assigned member must confirm
                availability before they can do any work on this request. */}
            {r.assignment_status === 'pending' && r.assigned_to === currentUser.username && (
              <div className={styles.acceptanceGate}>
                <div>
                  <div className={styles.gateTitle}>
                    <AlertTriangle size={18} /> This request was assigned to you
                  </div>
                  <div className={styles.gateBody}>Confirm your availability before you start working on it.</div>
                </div>
                <div className={styles.gateActions}>
                  <Button variant="primary" compact loading={busy} onClick={handleAcceptAssignment}>Accept</Button>
                  <Button variant="danger" compact loading={busy} onClick={handleDeclineAssignment}>Decline</Button>
                </div>
              </div>
            )}

            {/* 3-Way Context Summary Bar — uses the shared, already-responsive
                summaryCardGrid container (2 columns at <=640px) instead of a
                bare inline auto-fit/minmax grid with no mobile override;
                each card keeps its own distinct inline background/border. */}
            <div className={`${historyStyles.summaryCardGrid} ${styles.contextGrid}`}>
              <div className={styles.contextCardRequester}>
                <div className={styles.contextLabelSlate}>Original Requester</div>
                <div className={styles.contextValueSlate}>
                  {r.creator_name || r.created_by}
                  <PartnerOriginBadge request={r} />
                </div>
                <div className={styles.contextMetaSlate}>
                  {r.partner_id
                    ? `Raised through the Partner Portal on ${formatDate(r.created_at)}`
                    : `Created on ${formatDate(r.created_at)}`}
                </div>
              </div>

              <div className={styles.contextCardMarketing}>
                <div className={styles.contextLabelGreen}>Marketing Member</div>
                <div className={styles.contextValueGreen}>{r.assigned_to_name || r.assigned_to || 'Unassigned'}</div>
                <div className={styles.contextMetaGreen}>{r.status === 'submitted' ? 'Awaiting assignment/action' : 'Managing Request'}</div>
              </div>

              <div className={styles.contextCardTechnical}>
                <div className={styles.contextLabelTeal}>Technical Reviewer</div>
                <div className={styles.contextValueTeal}>{r.technical_member_name || r.technical_member_username || 'Not assigned yet'}</div>
                <div className={styles.contextMetaTeal}>{r.technical_review_decision ? `Decision: ${r.technical_review_decision}` : 'Technical validation'}</div>
              </div>

              {marketingReminderBand(r) !== 'none' && (
                <div className={styles.contextCardReminder}>
                  <div className={styles.contextLabelOrange}>Reminder Status</div>
                  <div className={calcStyles.mt4}><ReminderBadge record={r} /></div>
                  {marketingReminderBand(r) === 'overdue' && (
                    <div className={styles.contextMetaOrange}>Overdue by {daysOverdue(r)} day{daysOverdue(r) === 1 ? '' : 's'}</div>
                  )}
                </div>
              )}
            </div>

            {/* SECTION 1: Original Request Details */}
            <div className={`${calcStyles.sectionPanel} ${calcStyles.mb14}`}>
              <div className={styles.rowHeaderBetween}>
                <div className={calcStyles.inlineFlexGap8}>
                  <Megaphone size={16} className={styles.iconBlue} />
                  <span className={styles.sectionTitle14}>Original Requirement</span>
                </div>
                <ProductCategoryBadge category={r.product_category} />
              </div>

              <div className={styles.originalReqBody}>
                {r.description}
              </div>

              {r.additional_info && (
                <div className={styles.additionalInfoBox}>
                  <strong>Additional Information:</strong> {r.additional_info}
                </div>
              )}

              {r.project_id && (
                <div className={styles.linkedProjectLine}>
                  <strong>Linked Sales Project:</strong> <Link href={`/projects/${r.project_id}`}>{r.project_id}</Link>
                </div>
              )}

              {r.attachments && r.attachments.length > 0 && (
                <div className={calcStyles.mt8}>
                  <div className={styles.attachmentsLabel}>Requester Attachments:</div>
                  <div className={historyStyles.imageStrip}>
                    {r.attachments.map((url) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <a key={url} href={url} target="_blank" rel="noreferrer" title="Click to open file">
                        <img src={url} alt="Requester Attachment" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* SECTION 2: Technical Review Banner / Feedback (if changes requested or approved) */}
            {r.status === 'tech_changes_requested' && (
              <div className={`${styles.warningBanner} ${calcStyles.mb14}`}>
                <div className={styles.warningBannerTitle}>
                  <AlertTriangle size={18} /> Technical Feedback: Changes Requested
                </div>
                <div className={styles.warningBannerBody}>
                  {r.technical_remarks || 'Please review and update the content per technical requirements.'}
                </div>
                <div className={styles.warningBannerFooter}>
                  Feedback provided by <strong>{r.technical_reviewed_by || r.technical_member_username}</strong> on {formatDateTime(r.technical_reviewed_at)}. Marketing member will apply changes and deliver the final result.
                </div>
              </div>
            )}

            {r.status === 'technical_approved' && (
              <div className={`${styles.successBanner} ${calcStyles.mb14}`}>
                <div className={styles.successBannerTitle}>
                  <CheckCircle2 size={18} /> Technical Review Approved!
                </div>
                <div className={styles.successBannerBody}>
                  {r.technical_remarks ? `Technical notes: "${r.technical_remarks}"` : 'The technical specification and materials have been approved.'}
                </div>
                <div className={styles.successBannerFooter}>
                  Approved by <strong>{r.technical_reviewed_by || r.technical_member_username}</strong> on {formatDateTime(r.technical_reviewed_at)}. Marketing member can now complete final delivery to {r.created_by}.
                </div>
              </div>
            )}

            {/* SECTION 3: Marketing Workspace (Step 2 & 3: Prepare content, remarks, & send to Technical) */}
            {(r.status === 'submitted' || r.status === 'marketing_in_progress' || r.status === 'tech_changes_requested') && (
              <>
                {canAccessMarketingWorkspace && (
                  <div className={`${calcStyles.sectionPanel} ${calcStyles.mb14} ${styles.workspaceAccent}`}>
                    <div className={styles.workspaceHeaderRow}>
                      <div className={calcStyles.inlineFlexGap8}>
                        <Wrench size={16} className={styles.iconBlue} />
                        <span className={styles.sectionTitle14}>Marketing Workspace — Prepare &amp; Coordinate</span>
                      </div>
                      {r.status === 'submitted' && isUnassignedMarketing && (
                        <Button
                          variant="secondary"
                          compact
                          loading={busy}
                          onClick={() => run(() => onStatusAction(r.id, 'claim'))}
                        >
                          Claim &amp; Start Working
                        </Button>
                      )}
                      {canExchange && (
                        <Button variant="ghost" compact loading={busy} onClick={handleExchangeClick}>
                          ⇄ Hand off to {otherTeammate?.name || otherTeammate?.username}
                        </Button>
                      )}
                    </div>

                    <div className={calcStyles.field}>
                      <label className={calcStyles.label}>Prepared Marketing Content / Draft</label>
                      <textarea
                        className={calcStyles.formControl}
                        rows={4}
                        placeholder="Write or paste the prepared copy, brochure draft text, headlines, product specs, or creative summary here..."
                        value={marketingContent}
                        onChange={(e) => setMarketingContent(e.target.value)}
                      />
                    </div>

                    <div className={`${calcStyles.row} ${calcStyles.columns}`}>
                      <div className={calcStyles.field}>
                        <label className={calcStyles.label}>Marketing Remarks</label>
                        <input
                          className={calcStyles.formControl}
                          placeholder="e.g. Focused on retail clients; customized highlights"
                          value={marketingRemarks}
                          onChange={(e) => setMarketingRemarks(e.target.value)}
                        />
                      </div>
                      <div className={calcStyles.field}>
                        <label className={calcStyles.label}>Technical Instructions for Reviewer</label>
                        <input
                          className={calcStyles.formControl}
                          placeholder="e.g. Please verify AI camera specs and PoE requirements"
                          value={technicalInstructions}
                          onChange={(e) => setTechnicalInstructions(e.target.value)}
                        />
                      </div>
                    </div>

                    {/* Marketing Attachments */}
                    <div className={styles.workspaceFieldSpacer}>
                      <label className={calcStyles.label}>Marketing Prepared Attachments / Collateral</label>
                      <input
                        ref={mktFileInputRef}
                        type="file"
                        accept="image/*,.pdf,.doc,.docx,.xls,.xlsx"
                        multiple
                        className={calcStyles.hidden}
                        onChange={(e) => handleMarketingFileUpload(e.target.files)}
                      />
                      <div className={calcStyles.inlineFlexGap8}>
                        <CommonButton
                          variant="secondary"
                          size="sm"
                          leadingIcon={uploadingMarketingFiles ? undefined : <Plus />}
                          disabled={uploadingMarketingFiles}
                          onClick={() => mktFileInputRef.current?.click()}
                        >
                          {uploadingMarketingFiles ? 'Uploading…' : 'Attach Prepared File / Design'}
                        </CommonButton>
                      </div>

                      {marketingFiles.length > 0 && (
                        <div className={`${historyStyles.imageStrip} ${calcStyles.mt8}`}>
                          {marketingFiles.map((url) => (
                            // eslint-disable-next-line @next/next/no-img-element
                            <div key={url} className={styles.attachmentThumbWrap}>
                              <img
                                src={url}
                                alt="Marketing Attachment"
                                title="Click to remove"
                                onClick={() => setMarketingFiles((prev) => prev.filter((u) => u !== url))}
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Marketing Workspace Action Bar */}
                    <div className={styles.workspaceActionBar}>
                      <div>
                        {!needsTechnicalReview ? (
                          <div className={styles.techVerifierAssigned}>
                            <CheckCircle2 size={16} /> No technical review needed — non-technical category
                          </div>
                        ) : r.technical_member_name || r.technical_member_username ? (
                          <div className={styles.techVerifierAssigned}>
                            <CheckCircle2 size={16} /> Technical Verifier: <strong>{r.technical_member_name || r.technical_member_username}</strong>
                          </div>
                        ) : (
                          <div className={styles.techVerifierPending}>
                            <Clock size={15} /> Awaiting Manager to assign Technical Verifier below
                          </div>
                        )}
                      </div>
                      <Button
                        variant="primary"
                        icon={<Send size={14} />}
                        loading={busy}
                        loadingLabel="Sending…"
                        disabled={needsTechnicalReview && !r.technical_member_id && !r.technical_member_username}
                        onClick={handleSendToTechnical}
                      >
                        {needsTechnicalReview ? 'Send for Technical Verification' : 'Submit for Final Delivery'}
                      </Button>
                    </div>
                  </div>
                )}

                {isMarketingAssignedToOther && (
                  <div className={`${styles.lockedPanel} ${calcStyles.mb14}`}>
                    <div className={styles.lockedPanelTitle}>
                      <Lock size={16} className={styles.lockIconColor} /> Assigned to Marketing Member: {r.assigned_to_name || r.assigned_to}
                    </div>
                    <div className={styles.lockedPanelBody}>
                      This workspace is currently being handled by <strong>{r.assigned_to_name || r.assigned_to}</strong>, who will coordinate directly with the Technical Team.
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Display Marketing Prepared Content (Read Only when in later stages) */}
            {r.status !== 'submitted' && r.status !== 'marketing_in_progress' && r.marketing_prepared_content && (
              <div className={`${calcStyles.sectionPanel} ${calcStyles.mb14}`}>
                <div className={styles.readOnlyContentTitle}>
                  Prepared Content by Marketing ({r.assigned_to_name || r.assigned_to || 'Marketing'})
                </div>
                <div className={styles.readOnlyContentBody}>
                  {r.marketing_prepared_content}
                </div>
                {r.marketing_remarks && (
                  <div className={styles.readOnlyRemark}>
                    <strong>Marketing Remarks:</strong> {r.marketing_remarks}
                  </div>
                )}
                {r.technical_instructions && (
                  <div className={styles.readOnlyInstructions}>
                    <strong>Instructions for Technical:</strong> {r.technical_instructions}
                  </div>
                )}
                {r.marketing_attachments && r.marketing_attachments.length > 0 && (
                  <div className={calcStyles.mt8}>
                    <div className={styles.attachmentsLabel}>Marketing Collateral / Attachments:</div>
                    <div className={historyStyles.imageStrip}>
                      {r.marketing_attachments.map((url) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <a key={url} href={url} target="_blank" rel="noreferrer">
                          <img src={url} alt="Marketing Material" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SECTION 4: Technical Team Member Action Box (Step 4 & 5) */}
            {r.status === 'pending_technical_review' && (
              <div className={`${styles.techReviewBox} ${calcStyles.mb14}`}>
                <div className={styles.rowHeaderBetween}>
                  <div className={styles.techReviewHeaderLeft}>
                    <UserCheck size={18} /> Step 4 — Technical Team Review
                  </div>
                  <div className={styles.techReviewAssignedTo}>
                    Assigned To: {r.technical_member_name || r.technical_member_username}
                  </div>
                </div>

                <p className={styles.techReviewIntro}>
                  Review the product specification and marketing draft. You can either approve the request or send remarks back if changes are needed.
                </p>

                {(isAssignedTechnical || currentUser.role === 'engineer' || isReviewer) && !showTechChangesDialog && (
                  <div className={historyStyles.actionGroupButtons}>
                    <Button
                      variant="success"
                      icon={<Check size={14} />}
                      loading={busy}
                      loadingLabel="Approving…"
                      onClick={handleApproveTechnical}
                    >
                      Approve Request
                    </Button>
                    <Button
                      variant="danger"
                      icon={<AlertTriangle size={14} />}
                      onClick={() => setShowTechChangesDialog(true)}
                    >
                      Request Changes
                    </Button>
                  </div>
                )}

                {showTechChangesDialog && (
                  <div className={styles.changesDialogBox}>
                    <label className={`${calcStyles.label} ${styles.changesDialogLabel}`}>
                      Technical Remarks / Changes Needed *
                    </label>
                    <textarea
                      className={calcStyles.formControl}
                      rows={3}
                      placeholder="e.g. Please correct the product specification in the second paragraph and update the attached product data sheet."
                      value={techRemarksInput}
                      onChange={(e) => setTechRemarksInput(e.target.value)}
                      autoFocus
                    />
                    <div className={`${historyStyles.actionGroupButtons} ${calcStyles.mt10}`}>
                      <Button
                        variant="danger"
                        icon={<Send size={14} />}
                        loading={busy}
                        loadingLabel="Sending feedback…"
                        disabled={!techRemarksInput.trim()}
                        onClick={handleRequestChangesTechnical}
                      >
                        Submit Change Request to Marketing
                      </Button>
                      <Button variant="ghost" onClick={() => setShowTechChangesDialog(false)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SECTION 5: Final Submission to Original Requester (Step 6 & 7) */}
            {(r.status === 'technical_approved' || r.status === 'marketing_final_review' || r.status === 'tech_changes_requested') && (
              <>
                {canAccessMarketingWorkspace && (
                  <div className={`${styles.finalSubmissionBox} ${calcStyles.mb14}`}>
                    <div className={styles.finalSubmissionHeader}>
                      <Sparkles size={18} /> Step 7 — Final Submission to Original Requester ({r.creator_name || r.created_by})
                    </div>
                    <p className={styles.finalSubmissionIntro}>
                      Deliver the finalized marketing collateral directly to <strong>{r.creator_name || r.created_by}</strong> to complete this request.
                    </p>

                    <div className={calcStyles.field}>
                      <label className={calcStyles.label}>Final Delivery Notes / Message to Requester</label>
                      <textarea
                        className={calcStyles.formControl}
                        rows={2}
                        placeholder="e.g. Here is your final approved brochure and high-resolution print files. Let us know if you need further adjustments."
                        value={finalNotes}
                        onChange={(e) => setFinalNotes(e.target.value)}
                      />
                    </div>

                    <div className={calcStyles.mb12}>
                      <label className={calcStyles.label}>Final Deliverable Files / Assets</label>
                      <input
                        ref={finalFileInputRef}
                        type="file"
                        accept="image/*,.pdf,.zip,.doc,.docx"
                        multiple
                        className={calcStyles.hidden}
                        onChange={(e) => handleFinalFileUpload(e.target.files)}
                      />
                      <CommonButton
                        variant="secondary"
                        size="sm"
                        leadingIcon={uploadingFinalFiles ? undefined : <Plus />}
                        disabled={uploadingFinalFiles}
                        onClick={() => finalFileInputRef.current?.click()}
                      >
                        {uploadingFinalFiles ? 'Uploading…' : 'Add Final Deliverable File(s)'}
                      </CommonButton>

                      {finalFiles.length > 0 && (
                        <div className={`${historyStyles.imageStrip} ${calcStyles.mt8}`}>
                          {finalFiles.map((url) => (
                            // eslint-disable-next-line @next/next/no-img-element
                            <div key={url} className={styles.attachmentThumbWrap}>
                              <img
                                src={url}
                                alt="Final File"
                                title="Click to remove"
                                onClick={() => setFinalFiles((prev) => prev.filter((u) => u !== url))}
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <Button
                      variant="success"
                      icon={<CheckCircle2 size={15} />}
                      loading={busy}
                      loadingLabel="Delivering…"
                      onClick={handleDeliverToRequester}
                    >
                      Complete &amp; Deliver to {r.creator_name || r.created_by}
                    </Button>
                  </div>
                )}

                {isMarketingAssignedToOther && (
                  <div className={`${styles.finalAwaitingBox} ${calcStyles.mb14}`}>
                    <div className={styles.finalAwaitingTitle}>
                      <Sparkles size={16} /> Awaiting Final Delivery by {r.assigned_to_name || r.assigned_to}
                    </div>
                    <div className={styles.finalAwaitingBody}>
                      Assigned marketing member <strong>{r.assigned_to_name || r.assigned_to}</strong> will deliver the final collateral directly to {r.creator_name || r.created_by}.
                    </div>
                  </div>
                )}
              </>
            )}

            {/* SECTION 6: Completed Deliverables Display (For Requester & all) */}
            {r.status === 'completed' && (
              <div className={`${styles.completedBox} ${calcStyles.mb14}`}>
                <div className={styles.successBannerTitle}>
                  <CheckCircle2 size={18} /> Request Completed &amp; Delivered to {r.creator_name || r.created_by}
                </div>
                {r.final_submission_notes && (
                  <div className={styles.completedDeliveryMsg}>
                    <strong>Delivery Message:</strong> {r.final_submission_notes}
                  </div>
                )}
                {r.final_submission_files && r.final_submission_files.length > 0 && (
                  <div className={calcStyles.mt10}>
                    <div className={styles.completedDeliverablesLabel}>Final Deliverables:</div>
                    <div className={historyStyles.imageStrip}>
                      {r.final_submission_files.map((url) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <a key={url} href={url} target="_blank" rel="noreferrer" title="Open deliverable">
                          <img src={url} alt="Deliverable" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Assignment Controls for Marketing Manager / Reviewer */}
            {isReviewer && (
              <div className={`${calcStyles.sectionPanel} ${calcStyles.mt14} ${calcStyles.mb14} ${styles.managerPanelAccent}`}>
                <div className={styles.managerPanelTitle}>
                  <UserCheck size={16} className={styles.iconBlue} /> Manager Team Assignments
                </div>
                <div className={`${calcStyles.row} ${calcStyles.columns} ${calcStyles.mb0}`}>
                  <div className={calcStyles.field}>
                    <label className={calcStyles.label}>Marketing Assignee</label>
                    <Select
                      disabled={busy}
                      value={r.assigned_to_id || marketingRoster.find((u) => u.username === r.assigned_to)?.id || users.find((u) => u.username === r.assigned_to)?.id || ''}
                      onChange={(e) => run(() => onAssign(r.id, { assigneeId: e.target.value }))}
                    >
                      <option value="">— Unassigned in Marketing —</option>
                      {marketingRoster.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name || u.username} ({u.username})
                        </option>
                      ))}
                    </Select>
                  </div>

                  {needsTechnicalReview && (
                    <div className={calcStyles.field}>
                      <label className={calcStyles.label}>
                        Technical Member for Verification ({r.product_category ? `${r.product_category} Specialist` : 'Technical'})
                      </label>
                      <Select
                        disabled={busy}
                        value={r.technical_member_id || technicalRoster.find((t) => t.username === r.technical_member_username)?.id || ''}
                        onChange={(e) => run(() => onAssign(r.id, { technicalMemberId: e.target.value }))}
                      >
                        <option value="">— Select Technical Verifier —</option>
                        {categoryMatchedList.length > 0 && (
                          <optgroup label={`🌟 ${r.product_category} Specialists (Recommended)`}>
                            {categoryMatchedList.map((t) => {
                              const tasks = t.pendingTasksCount ?? 0;
                              const taskLabel = tasks === 0 ? '0 pending tasks' : `${tasks} pending task${tasks === 1 ? '' : 's'}`;
                              const recLabel = t.isRecommended ? ' ★ Lowest Workload' : '';
                              return (
                                <option key={t.id} value={t.id}>
                                  {t.name} ({t.department || 'Technical'}) • {taskLabel}{recLabel}
                                </option>
                              );
                            })}
                          </optgroup>
                        )}
                        {otherTechList.length > 0 && (
                          <optgroup label={categoryMatchedList.length > 0 ? 'Other Technical Team Members' : 'All Technical Members'}>
                            {otherTechList.map((t) => {
                              const tasks = t.pendingTasksCount ?? 0;
                              const taskLabel = tasks === 0 ? '0 pending tasks' : `${tasks} pending task${tasks === 1 ? '' : 's'}`;
                              return (
                                <option key={t.id} value={t.id}>
                                  {t.name} ({t.department || 'Technical'}) • {taskLabel}
                                </option>
                              );
                            })}
                          </optgroup>
                        )}
                        {categoryMatchedList.length === 0 && otherTechList.length === 0 && (
                          technicalRoster.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name} ({t.department || 'Technical'})
                            </option>
                          ))
                        )}
                      </Select>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* SECTION 7: Comments & Collaboration Timeline */}
            <div className={styles.commentsSection}>
              <div className={styles.commentsHeader}>
                <MessageSquare size={15} /> Discussion &amp; Remarks Timeline ({r.comments?.length || 0})
              </div>
              {(!r.comments || r.comments.length === 0) && (
                <div className={`${calcStyles.small} ${styles.noCommentsNote}`}>
                  No comments yet. Anyone involved can leave a message.
                </div>
              )}
              {r.comments && r.comments.length > 0 && (
                <div className={historyStyles.timeline}>
                  {r.comments.map((c) => (
                    <div key={c.id} className={historyStyles.timelineEntry}>
                      <div className={historyStyles.timelineMeta}>
                        <strong>{c.by}</strong> · {formatDateTime(c.at)}
                      </div>
                      <div className={styles.commentBody}>{c.text}</div>
                    </div>
                  ))}
                </div>
              )}
              <div className={styles.commentInputRow}>
                <input
                  className={`${calcStyles.formControl} ${styles.commentInputFlex}`}
                  placeholder="Add a remark or question…"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && commentText.trim()) {
                      onComment(r.id, commentText);
                      setCommentText('');
                    }
                  }}
                />
                <Button
                  variant="secondary"
                  compact
                  disabled={!commentText.trim()}
                  onClick={() => {
                    onComment(r.id, commentText);
                    setCommentText('');
                  }}
                >
                  Post Comment
                </Button>
              </div>
            </div>

            {canDelete && (
              <div className={styles.deleteSection}>
                <Button variant="danger" icon={<Trash2 size={14} />} onClick={() => onDelete(r)}>
                  Delete Request
                </Button>
              </div>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Main Marketing Requests View Component
// ---------------------------------------------------------------------------

type FilterTab = 'all' | 'marketing_queue' | 'technical_review' | 'ready_delivery' | 'completed' | 'my_requests';

function MarketingRequestsViewContent({ currentUser, isReviewer, isMarketingTeamMember = false }: MarketingRequestsViewProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const searchParams = useSearchParams();
  const startFilter = searchParams.get('filter');

  const [mode, setMode] = useState<'new' | 'list'>('list');
  const [tab, setTab] = useState<FilterTab>(startFilter === 'submitted' ? 'marketing_queue' : 'all');
  const [requests, setRequests] = useState<MarketingRequestRecord[]>([]);
  const [technicalRoster, setTechnicalRoster] = useState<TechnicalRosterEntry[]>([]);
  const [marketingRoster, setMarketingRoster] = useState<MarketingRosterEntry[]>([]);
  const [users, setUsers] = useState<{ id: string; username: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  // Stat values only skeleton on the very first load — a refresh keeps the counts.
  const statsLoading = loading && requests.length === 0;
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string[]>([]);
  const [priorityFilter, setPriorityFilter] = useState<string[]>([]);
  // Deep-linked from the Dashboard/sidebar's "due today or overdue" count (?filter=due).
  const [dueOnly, setDueOnly] = useState(startFilter === 'due');
  const [partnerOnly, setPartnerOnly] = useState(false);

  async function loadRequests() {
    setLoading(true);
    setLoadFailed(false);
    try {
      const response = await fetch('/api/marketing-requests');
      if (!response.ok) throw new Error(String(response.status));
      const data: MarketingRequestRecord[] = await response.json();
      setRequests(data);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadRequests();
    fetchCached('/api/technical-roster').then(setTechnicalRoster).catch(() => setTechnicalRoster([]));
    fetch('/api/marketing-roster').then((r) => (r.ok ? r.json() : [])).then(setMarketingRoster).catch(() => setMarketingRoster([]));
    fetchCached('/api/users/lite').then(setUsers).catch(() => setUsers([]));
  }, []);

  const counts = useMemo(() => {
    return {
      all: requests.length,
      marketingQueue: requests.filter((r) => r.status === 'submitted' || r.status === 'marketing_in_progress' || r.status === 'tech_changes_requested').length,
      technicalReview: requests.filter((r) => r.status === 'pending_technical_review').length,
      readyDelivery: requests.filter((r) => r.status === 'technical_approved' || r.status === 'marketing_final_review').length,
      completed: requests.filter((r) => r.status === 'completed').length,
      myRequests: requests.filter((r) => r.created_by === currentUser.username).length
    };
  }, [requests, currentUser.username]);

  const visible = useMemo(() => {
    let rows = requests;

    // Tab filter
    if (tab === 'marketing_queue') {
      rows = rows.filter((r) => r.status === 'submitted' || r.status === 'marketing_in_progress' || r.status === 'tech_changes_requested');
    } else if (tab === 'technical_review') {
      rows = rows.filter((r) => r.status === 'pending_technical_review');
    } else if (tab === 'ready_delivery') {
      rows = rows.filter((r) => r.status === 'technical_approved' || r.status === 'marketing_final_review');
    } else if (tab === 'completed') {
      rows = rows.filter((r) => r.status === 'completed');
    } else if (tab === 'my_requests') {
      rows = rows.filter((r) => r.created_by === currentUser.username);
    }

    // Category filter
    if (categoryFilter.length) {
      rows = rows.filter((r) => inSelection(r.product_category, categoryFilter));
    }

    // Priority filter
    if (priorityFilter.length) {
      rows = rows.filter((r) => inSelection(r.priority, priorityFilter));
    }

    // Partner-raised only. Keyed on partner_id, the column set at creation —
    // not on the creator's account, which can be moved or deactivated.
    if (partnerOnly) {
      rows = rows.filter((r) => Boolean(r.partner_id));
    }

    // Due today or overdue only
    if (dueOnly) {
      rows = rows.filter((r) => {
        const band = marketingReminderBand(r);
        return band === 'due_today' || band === 'overdue';
      });
    }

    // Search query
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          `${r.title} ${r.description} ${r.created_by} ${r.creator_name || ''} ${r.assigned_to || ''} ${r.technical_member_name || ''} ${r.product_category || ''} ${r.partner_company || ''} ${r.partner_code || ''}`
            .toLowerCase()
            .includes(needle)
      );
    }

    return [...rows].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  }, [requests, tab, categoryFilter, priorityFilter, dueOnly, partnerOnly, q, currentUser.username]);

  const pager = usePagination(visible, 25);

  // Attention tiles — counted across every request, not just the open tab.
  const attention = useMemo(
    () => ({
      due: requests.filter((r) => {
        const band = marketingReminderBand(r);
        return band === 'due_today' || band === 'overdue';
      }).length,
      urgent: requests.filter((r) => r.status !== 'completed' && (r.priority === 'urgent' || r.priority === 'high')).length,
      partner: requests.filter((r) => Boolean(r.partner_id)).length
    }),
    [requests]
  );

  function replaceRecord(updated: MarketingRequestRecord) {
    setRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
  }

  async function handleSubmitRequest(form: MarketingRequestForm): Promise<MarketingRequestRecord | null> {
    setCreating(true);
    try {
      const response = await fetch('/api/marketing-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error(body?.error || 'Could not submit request.');
        return null;
      }
      const created: MarketingRequestRecord = await response.json();
      setRequests((prev) => [created, ...prev]);
      toast.success('Marketing request submitted!');
      return created;
    } catch {
      toast.error('Could not reach the server.');
      return null;
    } finally {
      setCreating(false);
    }
  }

  async function postAction(url: string, body: unknown, successMessage?: string) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!response.ok) {
      const errBody = await response.json().catch(() => null);
      toast.error(errBody?.error || 'That action could not be completed.');
      return;
    }
    const updated: MarketingRequestRecord = await response.json();
    replaceRecord(updated);
    if (successMessage) toast.success(successMessage);
  }

  async function handleSendToTechnical(
    id: string,
    payload: { technicalMemberId: string; marketingPreparedContent: string; marketingAttachments: string[]; marketingRemarks: string; technicalInstructions: string }
  ) {
    await postAction(`/api/marketing-requests/${id}/send-to-technical`, payload, 'Request sent to Technical Team member.');
  }

  async function handleTechnicalReview(id: string, action: 'approve' | 'request_changes', remarks: string) {
    await postAction(
      `/api/marketing-requests/${id}/technical-review`,
      { action, remarks },
      action === 'approve' ? 'Technical review approved!' : 'Changes requested and sent to Marketing.'
    );
  }

  async function handleFinalSubmission(
    id: string,
    payload: { finalSubmissionNotes: string; finalSubmissionFiles: string[]; marketingPreparedContent: string }
  ) {
    await postAction(`/api/marketing-requests/${id}/final-submission`, payload, 'Delivered to requester and marked completed!');
  }

  async function handleStatusAction(id: string, action: string, extra?: Record<string, unknown>) {
    await postAction(`/api/marketing-requests/${id}/status`, { action, ...extra }, 'Status updated.');
  }

  async function handleAssign(id: string, patch: { assigneeId?: string; technicalMemberId?: string }) {
    await postAction(`/api/marketing-requests/${id}/assign`, patch, 'Assignments updated.');
  }

  async function handleExchange(id: string, targetId: string) {
    await postAction(`/api/marketing-requests/${id}/exchange`, { targetId }, 'Handed off to your teammate.');
  }

  async function handleAcceptAssignment(id: string) {
    await postAction(`/api/marketing-requests/${id}/accept-assignment`, {}, 'Assignment accepted.');
  }

  async function handleDeclineAssignment(id: string, reason: string) {
    await postAction(`/api/marketing-requests/${id}/decline-assignment`, { reason }, 'Assignment declined.');
  }

  async function handleComment(id: string, text: string) {
    await postAction(`/api/marketing-requests/${id}/comments`, { text });
  }

  async function handleDelete(record: MarketingRequestRecord) {
    if (!(await confirm({ message: `Delete "${record.title}"? This cannot be undone.`, danger: true }))) return;
    const response = await fetch(`/api/marketing-requests/${record.id}`, { method: 'DELETE' });
    if (!response.ok) {
      toast.error('Could not delete request.');
      return;
    }
    setRequests((prev) => prev.filter((r) => r.id !== record.id));
    toast.success('Request deleted.');
  }

  return (
    <AppShell
      fillPage={mode === 'list'}
      title="Marketing Request Workflow"
      subtitle="Collaborative marketing collateral pipeline: Requester ➔ Marketing ➔ Technical Review ➔ Final Delivery."
    >
      {mode === 'new' && (
        <>
          <div className={styles.newTopBar}>
            <PageBackButton onBack={() => { setMode('list'); loadRequests(); }} label="Back to workflow board" />
          </div>
          <MarketingRequestWizard
            creating={creating}
            onSubmit={handleSubmitRequest}
            onViewAllRequests={() => setMode('list')}
          />
        </>
      )}

      {mode === 'list' && (
        <>
          {/* Workflow stage tabs — each with its live count. */}
          <div className={styles.tabRow}>
            <SegmentedToggle<FilterTab>
              value={tab}
              onChange={setTab}
              options={[
                { value: 'all', label: `All (${counts.all})` },
                { value: 'marketing_queue', label: `Awaiting Marketing (${counts.marketingQueue})` },
                { value: 'technical_review', label: `Pending Technical (${counts.technicalReview})` },
                { value: 'ready_delivery', label: `Ready for Delivery (${counts.readyDelivery})` },
                { value: 'completed', label: `Completed (${counts.completed})` },
                { value: 'my_requests', label: `My Requests (${counts.myRequests})` }
              ]}
            />
          </div>

          {/* What needs attention right now, across every stage. */}
          <div className={styles.statRow}>
            <StatTile value={statsLoading ? <Skeleton width={48} height={22} /> : counts.all - counts.completed} label="Open requests" tone="brand" />
            <StatTile
              value={statsLoading ? <Skeleton width={48} height={22} /> : attention.due}
              label="Due today or overdue"
              tone={attention.due ? 'danger' : 'default'}
              onClick={() => setDueOnly((v) => !v)}
              active={dueOnly}
            />
            <StatTile value={statsLoading ? <Skeleton width={48} height={22} /> : attention.urgent} label="Urgent / high priority" tone={attention.urgent ? 'warning' : 'default'} />
            <StatTile
              value={statsLoading ? <Skeleton width={48} height={22} /> : attention.partner}
              label="Raised by partners"
              tone="info"
              onClick={() => setPartnerOnly((v) => !v)}
              active={partnerOnly}
            />
          </div>

          <FilterBar>
            <SearchInput
              placeholder="Search title, category, requester, partner, marketing, technical..."
              value={q}
              onChange={(v) => setQ(v)}
            />
            <Dropdown
              multiple
              value={categoryFilter}
              onChange={setCategoryFilter}
              placeholder="All categories"
              label="Category"
              options={MARKETING_PRODUCT_CATEGORIES.map((cat) => ({ value: cat, label: cat }))}
            />
            <Dropdown
              multiple
              value={priorityFilter}
              onChange={setPriorityFilter}
              placeholder="All priorities"
              label="Priority"
              options={[
                { value: 'urgent', label: 'Urgent' },
                { value: 'high', label: 'High' },
                { value: 'medium', label: 'Medium' },
                { value: 'low', label: 'Low' }
              ]}
            />
            <CommonChip selected={dueOnly} onClick={() => setDueOnly((v) => !v)} leadingIcon={<AlertTriangle size={13} />}>
              Due / overdue
            </CommonChip>
            <CommonChip selected={partnerOnly} onClick={() => setPartnerOnly((v) => !v)} leadingIcon={<Handshake size={13} />}>
              Partners
            </CommonChip>
            {(categoryFilter.length > 0 || priorityFilter.length > 0 || dueOnly || partnerOnly || q) && (
              <CommonButton
                variant="ghost"
                size="md"
                onClick={() => {
                  setCategoryFilter([]);
                  setPriorityFilter([]);
                  setDueOnly(false);
                  setPartnerOnly(false);
                  setQ('');
                }}
              >
                Clear
              </CommonButton>
            )}
            <RefreshButton onRefresh={loadRequests} loading={loading} label="Refresh requests" pushRight />
            <CommonButton variant="primary" size="md" leadingIcon={<Plus />} onClick={() => setMode('new')}>
              New Marketing Request
            </CommonButton>
          </FilterBar>

          {loading && requests.length === 0 ? (
            <SkeletonTable columns={7} rows={8} />
          ) : loadFailed ? (
            <ErrorState
              message="Could not load marketing requests. Please check your connection."
              onRetry={loadRequests}
            />
          ) : (
            <>
              <div className={historyStyles.tableWrap}>
                <table className={`${historyStyles.table} ${styles.board}`}>
                  <colgroup>
                    <col className={styles.colTitle} />
                    <col className={styles.colCategory} />
                    <col className={styles.colPriority} />
                    <col className={styles.colStatus} />
                    <col className={styles.colTeam} />
                    <col className={styles.colDeadline} />
                    <col className={styles.colChevron} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Request</th>
                      <th>Category</th>
                      <th>Priority</th>
                      <th>Workflow status</th>
                      <th>Team</th>
                      <th>Deadline</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {pager.rows.map((r) => (
                      <MarketingRequestRow
                        key={r.id}
                        record={r}
                        currentUser={currentUser}
                        isReviewer={isReviewer}
                        isMarketingTeamMember={isMarketingTeamMember}
                        technicalRoster={technicalRoster}
                        marketingRoster={marketingRoster}
                        users={users}
                        onSendToTechnical={handleSendToTechnical}
                        onTechnicalReview={handleTechnicalReview}
                        onFinalSubmission={handleFinalSubmission}
                        onStatusAction={handleStatusAction}
                        onAssign={handleAssign}
                        onExchange={handleExchange}
                        onAcceptAssignment={handleAcceptAssignment}
                        onDeclineAssignment={handleDeclineAssignment}
                        onComment={handleComment}
                        onDelete={handleDelete}
                      />
                    ))}
                    {visible.length === 0 && (
                      <tr>
                        <td colSpan={7}>
                          <EmptyState
                            icon={Megaphone}
                            title={requests.length === 0 ? 'No marketing requests yet' : 'No requests match your current filter'}
                            message={
                              requests.length === 0
                                ? 'Submit a marketing collateral request to get started.'
                                : 'Try changing your search term, filters or tab.'
                            }
                            action={
                              requests.length === 0 ? (
                                <CommonButton variant="primary" size="md" leadingIcon={<Plus />} onClick={() => setMode('new')}>
                                  New Marketing Request
                                </CommonButton>
                              ) : undefined
                            }
                          />
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <TablePager {...pager.props} noun="requests" />
            </>
          )}
        </>
      )}
    </AppShell>
  );
}

export default function MarketingRequestsView(props: MarketingRequestsViewProps) {
  return (
    <Suspense
      fallback={
        <AppShell title="Marketing Requests" subtitle="Loading marketing workflow...">
          <SkeletonPage stats={6} columns={9} />
        </AppShell>
      }
    >
      <MarketingRequestsViewContent {...props} />
    </Suspense>
  );
}
