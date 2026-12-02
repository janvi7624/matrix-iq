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
import md from './marketingRequestModal.module.css';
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

/** "DIGITIAL MARKETING FOR SOUTH INDIA" → "Digitial Marketing For South India". Only touches all-caps titles. */
function tidyTitle(title: string): string {
  const t = (title || '').trim();
  const letters = t.replace(/[^a-zA-Z]/g, '');
  if (letters.length < 4 || letters !== letters.toUpperCase()) return t;
  return t.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase());
}

function initialsOf(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg)(\?.*)?$/i;

/** Images as thumbnails, everything else (PDF, DOCX, ZIP…) as a file card — a broken <img> helps nobody. */
function AttachmentTile({ url, onRemove }: { url: string; onRemove?: () => void }) {
  const name = decodeURIComponent(url.split('/').pop() || 'file');
  const body = IMAGE_EXT.test(url) ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={name} className={md.thumbImg} />
  ) : (
    <span className={md.thumbFile}>
      <FileText size={22} aria-hidden="true" />
      <span className={md.thumbExt}>{(name.split('.').pop() || 'file').slice(0, 4).toUpperCase()}</span>
    </span>
  );
  if (onRemove) {
    return (
      <button type="button" className={md.thumb} onClick={onRemove} title={`${name} — click to remove`}>
        {body}
        <span className={md.thumbRemove} aria-hidden="true"><X size={12} /></span>
      </button>
    );
  }
  return (
    <a className={md.thumb} href={url} target="_blank" rel="noreferrer" title={name}>
      {body}
    </a>
  );
}

/** One plain sentence: where the request is and who has to act next. */
function nextStepText(r: MarketingRequestRecord): { tone: 'info' | 'warn' | 'ok'; text: string } {
  const requester = r.creator_name || r.created_by;
  const marketer = r.assigned_to_name || r.assigned_to;
  const tech = r.technical_member_name || r.technical_member_username;
  switch (r.status) {
    case 'submitted':
      return { tone: 'info', text: marketer ? `${marketer} from Marketing will pick this up next.` : 'Waiting for someone in Marketing to pick this up.' };
    case 'marketing_in_progress':
      return { tone: 'info', text: `${marketer || 'Marketing'} is preparing the content.` };
    case 'pending_technical_review':
      return { tone: 'info', text: `${tech || 'The technical team'} is checking the content — once approved it goes to ${requester} automatically.` };
    case 'tech_changes_requested':
      return { tone: 'warn', text: `Technical asked for changes — ${marketer || 'Marketing'} will update the content.` };
    case 'technical_approved':
    case 'marketing_final_review':
      return { tone: 'info', text: `Approved — ${marketer || 'Marketing'} will deliver the final files to ${requester}.` };
    case 'completed':
      return { tone: 'ok', text: `Done — delivered to ${requester}.` };
    default:
      return { tone: 'info', text: MARKETING_STATUS_LABEL[r.status] || '' };
  }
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

  // Four steps: Submitted → Marketing → Technical → Completed. Technical
  // review and its approval are one step (a changes request shows it in
  // amber), and delivery is part of Completed rather than a step of its own.
  const needsTech = isTechnicalMarketingCategory(r.product_category);
  const steps = [
    {
      label: 'Submitted',
      sub: r.creator_name || r.created_by,
      active: r.status === 'submitted',
      done: isSubmittedDone
    },
    {
      label: 'Marketing',
      sub: r.assigned_to_name || r.assigned_to || 'Marketing team',
      active: r.status === 'marketing_in_progress' || isChangesRequested,
      done: isMarketingDone && !isChangesRequested
    },
    {
      label: isChangesRequested ? 'Technical — changes asked' : 'Technical',
      sub: needsTech ? r.technical_member_name || r.technical_member_username || 'Department manager' : 'Not needed',
      active: r.status === 'pending_technical_review',
      done: isTechnicalDone && !isChangesRequested,
      warning: isChangesRequested
    },
    {
      label: 'Completed',
      sub: isCompleted ? `Delivered to ${r.creator_name || r.created_by}` : 'Not delivered yet',
      active: r.status === 'technical_approved' || r.status === 'marketing_final_review',
      done: isCompleted
    }
  ];

  return (
    <div className={styles.stepperCard}>
      <div className={styles.stepperTitle}>
        Progress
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
  /** People in the department(s) the viewer manages — for handing a technical review to their team. */
  myTeam: { id: string; username: string; name: string; department: string }[];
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
  myTeam,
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
  const confirmAssign = useConfirm();
  // The assigned technical reviewer, when they manage a team, can pass the
  // review on to one of their own people (the server enforces the same rule).
  const canHandOffTech =
    !!r.technical_member_username &&
    r.technical_member_username === currentUser.username &&
    myTeam.length > 0 &&
    !['completed', 'cancelled', 'rejected'].includes(r.status);

  async function handOffTech(id: string) {
    const person = myTeam.find((m) => m.id === id);
    if (!person) return;
    const ok = await confirmAssign({
      message: `Hand the technical review of "${r.title}" to ${person.name}? They will get a notification and it will leave your queue.`,
      confirmLabel: 'Hand over'
    });
    if (!ok) return;
    run(() => onAssign(r.id, { technicalMemberId: id }));
  }

  const teamPicker = (placeholder: string) => (
    <Dropdown
      size="sm"
      searchable
      clearable={false}
      className={md.teamPicker}
      value=""
      disabled={busy}
      placeholder={placeholder}
      ariaLabel={`Hand the technical review of ${r.title} to someone in your team`}
      options={myTeam.map((m) => ({ value: m.id, label: m.name, description: m.department }))}
      onChange={(v) => { if (v) void handOffTech(v); }}
    />
  );

  /** Asks first, then assigns. Empty value (= unassign) in the pop-up asks too. */
  async function assignWithConfirm(kind: 'marketing' | 'technical', id: string) {
    const roster: { id: string; name?: string; username?: string }[] = kind === 'marketing' ? marketingRoster : technicalRoster;
    const person = roster.find((u) => u.id === id);
    const who = person ? person.name || person.username : '';
    const current = kind === 'marketing' ? r.assigned_to_name || r.assigned_to : r.technical_member_name || r.technical_member_username;
    const role = kind === 'marketing' ? 'marketing member' : 'technical reviewer';
    const message = id
      ? current
        ? `Change the ${role} for "${r.title}" from ${current} to ${who}?`
        : `Assign ${who} as the ${role} for "${r.title}"?`
      : `Remove ${current || 'the current person'} as the ${role} for "${r.title}"?`;
    const ok = await confirmAssign({ message, confirmLabel: id ? 'Assign' : 'Remove', danger: !id });
    if (!ok) return;
    run(() => onAssign(r.id, kind === 'marketing' ? { assigneeId: id } : { technicalMemberId: id }));
  }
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
  const [finalFiles, setFinalFiles] = useState<string[]>(() =>
    // Pre-filled with Marketing's own uploads so the same files go out on
    // final delivery without being uploaded twice; still editable.
    r.final_submission_files?.length ? r.final_submission_files : r.marketing_attachments?.length ? r.marketing_attachments : ([] as string[])
  );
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

  async function handleApproveTechnical() {
    const ok = await confirmAssign({
      title: 'Approve and complete?',
      message: `This delivers Marketing's content and ${r.marketing_attachments?.length || 0} file(s) to ${r.creator_name || r.created_by} and marks "${r.title}" completed.`,
      confirmLabel: 'Approve & complete'
    });
    if (!ok) return;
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
          {/* Who is on it: requester, marketing, technical — one clean row each.
              Managers can assign straight from here; clicks inside don't open
              the request (the wrapper stops them bubbling to the row). */}
          <div className={md.team} onClick={(e) => e.stopPropagation()}>
            <span className={md.teamRow}>
              <span className={md.teamLabel}>Requested by</span>
              <span className={md.teamValue}>
                <span className={md.teamAvatar} aria-hidden="true">{initialsOf(r.creator_name || r.created_by)}</span>
                <span className={md.teamName} title={r.creator_name || r.created_by}>{r.creator_name || r.created_by}</span>
                <PartnerOriginBadge request={r} />
              </span>
            </span>

            <span className={md.teamRow}>
              <span className={md.teamLabel}>Marketing</span>
              {r.assigned_to ? (
                <span className={md.teamValue}>
                  <span className={`${md.teamAvatar} ${md.teamAvatarMkt}`} aria-hidden="true">{initialsOf(r.assigned_to_name || r.assigned_to)}</span>
                  <span className={md.teamName} title={r.assigned_to_name || r.assigned_to}>{r.assigned_to_name || r.assigned_to}</span>
                </span>
              ) : isReviewer ? (
                <Dropdown
                  size="sm"
                  searchable
                  clearable={false}
                  className={md.teamPicker}
                  value=""
                  disabled={busy}
                  placeholder="Assign someone"
                  ariaLabel={`Assign a marketing member to ${r.title}`}
                  options={marketingRoster.map((u) => ({ value: u.id, label: u.name || u.username }))}
                  onChange={(v) => { if (v) void assignWithConfirm('marketing', v); }}
                />
              ) : (
                <span className={md.teamEmpty}>Not assigned yet</span>
              )}
            </span>

            <span className={md.teamRow}>
              <span className={md.teamLabel}>Technical</span>
              {(r.technical_member_name || r.technical_member_username) && canHandOffTech ? (
                // It's you, and you manage a team: hand it to one of them.
                teamPicker('You · hand to team')
              ) : r.technical_member_name || r.technical_member_username ? (
                <span className={md.teamValue}>
                  <span className={`${md.teamAvatar} ${md.teamAvatarTech}`} aria-hidden="true">{initialsOf(r.technical_member_name || r.technical_member_username)}</span>
                  <span className={md.teamName} title={r.technical_member_name || r.technical_member_username}>{r.technical_member_name || r.technical_member_username}</span>
                </span>
              ) : !needsTechnicalReview ? (
                <span className={md.teamMuted}>Not needed</span>
              ) : isReviewer && r.status !== 'completed' ? (
                <Dropdown
                  size="sm"
                  searchable
                  clearable={false}
                  className={md.teamPicker}
                  value=""
                  disabled={busy}
                  placeholder="Assign reviewer"
                  ariaLabel={`Assign a technical reviewer to ${r.title}`}
                  options={(categoryMatchedList.length || otherTechList.length ? [...categoryMatchedList, ...otherTechList] : technicalRoster).map((t) => ({
                    value: t.id,
                    label: `${t.name}${t.isRecommended ? ' ★' : ''}`,
                    description: [
                      t.categoryMatched ? `${r.product_category} specialist` : t.department || 'Technical',
                      `${t.pendingTasksCount ?? 0} pending`
                    ].join(' · ')
                  }))}
                  onChange={(v) => { if (v) void assignWithConfirm('technical', v); }}
                />
              ) : (
                <span className={md.teamEmpty}>Not assigned yet</span>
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
            <div className={md.header}>
              <span className={md.headerIcon}><Megaphone size={20} aria-hidden="true" /></span>
              <div className={md.headerText}>
                <span className={md.headerTitle} title={r.title}>{tidyTitle(r.title)}</span>
                <span className={md.headerMeta}>
                  <StatusBadge status={r.status} />
                  <ProductCategoryBadge category={r.product_category} />
                  {r.needed_by_date && <span className={md.metaChip}><Clock size={12} aria-hidden="true" /> Needed by {formatDate(r.needed_by_date)}</span>}
                  <ReminderBadge record={r} />
                </span>
              </div>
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

            {(() => {
              const next = nextStepText(r);
              return (
                <div className={`${md.next} ${md[`next_${next.tone}`]}`}>
                  {next.tone === 'ok' ? <CheckCircle2 size={18} aria-hidden="true" /> : next.tone === 'warn' ? <AlertTriangle size={18} aria-hidden="true" /> : <ArrowRight size={18} aria-hidden="true" />}
                  <span><strong>What happens next:</strong> {next.text}</span>
                  {marketingReminderBand(r) === 'overdue' && <span className={md.overdue}>Overdue by {daysOverdue(r)} day{daysOverdue(r) === 1 ? '' : 's'}</span>}
                </div>
              );
            })()}

            <div className={md.people}>
              {[
                { role: 'Requested by', name: r.creator_name || r.created_by, meta: r.partner_id ? `Partner Portal · ${formatDate(r.created_at)}` : formatDate(r.created_at), extra: <PartnerOriginBadge request={r} /> },
                { role: 'Marketing', name: r.assigned_to_name || r.assigned_to || '', meta: r.status === 'submitted' ? 'Not picked up yet' : 'Preparing content' },
                { role: 'Technical check', name: r.technical_member_name || r.technical_member_username || '', meta: !isTechnicalMarketingCategory(r.product_category) ? 'Not needed for this category' : r.technical_review_decision ? `Decision: ${r.technical_review_decision}` : 'Reviews before delivery' }
              ].map((p) => (
                <div key={p.role} className={md.person}>
                  <span className={`${md.avatar} ${p.name ? '' : md.avatarEmpty}`} aria-hidden="true">{p.name ? initialsOf(p.name) : '?'}</span>
                  <span className={md.personText}>
                    <span className={md.personRole}>{p.role}</span>
                    <span className={md.personName}>{p.name || 'Not assigned yet'} {p.extra}</span>
                    <span className={md.personMeta}>{p.meta}</span>
                  </span>
                </div>
              ))}
            </div>

            {/* SECTION 1: Original Request Details */}
            <div className={`${calcStyles.sectionPanel} ${calcStyles.mb14}`}>
              <div className={styles.rowHeaderBetween}>
                <div className={calcStyles.inlineFlexGap8}>
                  <Megaphone size={16} className={styles.iconBlue} />
                  <span className={styles.sectionTitle14}>What&apos;s needed</span>
                </div>
                <ProductCategoryBadge category={r.product_category} />
              </div>

              <div className={styles.originalReqBody}>
                {r.description}
              </div>

              {r.additional_info && (
                <div className={styles.additionalInfoBox}>
                  <strong>More details:</strong> {r.additional_info}
                </div>
              )}

              {r.project_id && (
                <div className={styles.linkedProjectLine}>
                  <strong>Linked Sales Project:</strong> <Link href={`/projects/${r.project_id}`}>{r.project_id}</Link>
                </div>
              )}

              {r.attachments && r.attachments.length > 0 && (
                <div className={calcStyles.mt8}>
                  <div className={styles.attachmentsLabel}>Attached files</div>
                  <div className={md.thumbs}>
                    {r.attachments.map((url) => <AttachmentTile key={url} url={url} />)}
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
                        <span className={styles.sectionTitle14}>Marketing work — prepare the content</span>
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
                      <label className={calcStyles.label}>Content / draft</label>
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
                        <label className={calcStyles.label}>Notes</label>
                        <input
                          className={calcStyles.formControl}
                          placeholder="e.g. Focused on retail clients; customized highlights"
                          value={marketingRemarks}
                          onChange={(e) => setMarketingRemarks(e.target.value)}
                        />
                      </div>
                      <div className={calcStyles.field}>
                        <label className={calcStyles.label}>What should the technical reviewer check?</label>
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
                      <label className={calcStyles.label}>Files / designs</label>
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
                          {uploadingMarketingFiles ? 'Uploading…' : 'Attach file'}
                        </CommonButton>
                      </div>

                      {marketingFiles.length > 0 && (
                        <div className={`${md.thumbs} ${calcStyles.mt8}`}>
                          {marketingFiles.map((url) => (
                            <AttachmentTile key={url} url={url} onRemove={() => setMarketingFiles((prev) => prev.filter((u) => u !== url))} />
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
                            <Clock size={15} /> Will go to the {r.product_category} department manager for technical check
                          </div>
                        )}
                      </div>
                      <Button
                        variant="primary"
                        icon={<Send size={14} />}
                        loading={busy}
                        loadingLabel="Sending…"
                        onClick={handleSendToTechnical}
                      >
                        {needsTechnicalReview ? 'Send to technical for approval' : `Complete & deliver to ${r.creator_name || r.created_by}`}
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
            {r.status !== 'submitted' && r.status !== 'marketing_in_progress' && r.status !== 'pending_technical_review' && (r.marketing_prepared_content || r.marketing_attachments?.length > 0) && (
              <div className={`${calcStyles.sectionPanel} ${calcStyles.mb14}`}>
                <div className={styles.readOnlyContentTitle}>
                  Prepared Content by Marketing ({r.assigned_to_name || r.assigned_to || 'Marketing'})
                </div>
                {r.marketing_prepared_content && (
                  <div className={styles.readOnlyContentBody}>
                    {r.marketing_prepared_content}
                  </div>
                )}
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
                    <div className={styles.attachmentsLabel}>Marketing files</div>
                    <div className={md.thumbs}>
                      {r.marketing_attachments.map((url) => <AttachmentTile key={url} url={url} />)}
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
                    <UserCheck size={18} /> Technical check
                  </div>
                  <div className={styles.techReviewAssignedTo}>
                    Assigned To: {r.technical_member_name || r.technical_member_username}
                  </div>
                </div>

                <p className={styles.techReviewIntro}>
                  Check what Marketing submitted below. <strong>Approve</strong> delivers it to {r.creator_name || r.created_by} and completes the request; <strong>Request changes</strong> sends it back to Marketing.
                </p>

                <div className={md.submitted}>
                  <div className={md.submittedHead}>
                    <FileText size={15} aria-hidden="true" /> Submitted by {r.assigned_to_name || r.assigned_to || 'Marketing'}
                  </div>
                  {r.marketing_prepared_content ? (
                    <div className={md.submittedBody}>{r.marketing_prepared_content}</div>
                  ) : (
                    <div className={md.submittedEmpty}>No written content — see the files below.</div>
                  )}
                  {r.technical_instructions && (
                    <div className={md.submittedNote}><strong>Please check:</strong> {r.technical_instructions}</div>
                  )}
                  {r.marketing_remarks && (
                    <div className={md.submittedNote}><strong>Marketing notes:</strong> {r.marketing_remarks}</div>
                  )}
                  {r.marketing_attachments?.length > 0 ? (
                    <div className={md.thumbs}>
                      {r.marketing_attachments.map((url) => <AttachmentTile key={url} url={url} />)}
                    </div>
                  ) : (
                    <div className={md.submittedEmpty}>No files attached.</div>
                  )}
                </div>

                {canHandOffTech && (
                  <div className={md.handOff}>
                    <span className={md.handOffText}>
                      <strong>Not doing this yourself?</strong> Hand the technical check to someone in your team.
                    </span>
                    {teamPicker('Choose a team member')}
                  </div>
                )}

                {(isAssignedTechnical || currentUser.role === 'engineer' || isReviewer) && !showTechChangesDialog && (
                  <div className={historyStyles.actionGroupButtons}>
                    <Button
                      variant="success"
                      icon={<Check size={14} />}
                      loading={busy}
                      loadingLabel="Approving…"
                      onClick={handleApproveTechnical}
                    >
                      Approve &amp; complete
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
                    <div className={styles.completedDeliverablesLabel}>Final files</div>
                    <div className={md.thumbs}>
                      {r.final_submission_files.map((url) => <AttachmentTile key={url} url={url} />)}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Assignment Controls for Marketing Manager / Reviewer */}
            {isReviewer && (
              <div className={`${calcStyles.sectionPanel} ${calcStyles.mt14} ${calcStyles.mb14} ${styles.managerPanelAccent}`}>
                <div className={styles.managerPanelTitle}>
                  <UserCheck size={16} className={styles.iconBlue} /> Who&apos;s working on this
                </div>
                <div className={`${calcStyles.row} ${calcStyles.columns} ${calcStyles.mb0}`}>
                  <div className={calcStyles.field}>
                    <label className={calcStyles.label}>Marketing</label>
                    <Dropdown
                      searchable
                      fullWidth
                      disabled={busy}
                      placeholder="Not assigned — choose someone"
                      ariaLabel="Marketing member"
                      value={r.assigned_to_id || marketingRoster.find((u) => u.username === r.assigned_to)?.id || users.find((u) => u.username === r.assigned_to)?.id || ''}
                      options={marketingRoster.map((u) => ({ value: u.id, label: u.name || u.username, description: `@${u.username}` }))}
                      // Clearing (×) means "unassign" — assignWithConfirm asks first.
                      onChange={(v) => void assignWithConfirm('marketing', v || '')}
                    />
                  </div>

                  {needsTechnicalReview && (
                    <div className={calcStyles.field}>
                      <label className={calcStyles.label}>Technical reviewer{r.product_category ? ` · ${r.product_category}` : ''}</label>
                      <Dropdown
                        searchable
                        fullWidth
                        disabled={busy}
                        placeholder="Not assigned — choose a reviewer"
                        ariaLabel="Technical reviewer"
                        value={r.technical_member_id || technicalRoster.find((t) => t.username === r.technical_member_username)?.id || ''}
                        options={(categoryMatchedList.length || otherTechList.length ? [...categoryMatchedList, ...otherTechList] : technicalRoster).map((t) => {
                          const tasks = t.pendingTasksCount ?? 0;
                          return {
                            value: t.id,
                            label: `${t.name}${t.isRecommended ? ' ★' : ''}`,
                            description: [
                              t.categoryMatched ? `${r.product_category} specialist` : t.department || 'Technical',
                              `${tasks} pending task${tasks === 1 ? '' : 's'}`,
                              t.isRecommended ? 'lowest workload' : ''
                            ].filter(Boolean).join(' · ')
                          };
                        })}
                        onChange={(v) => void assignWithConfirm('technical', v || '')}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* SECTION 7: Comments & Collaboration Timeline */}
            <div className={styles.commentsSection}>
              <div className={styles.commentsHeader}>
                <MessageSquare size={15} /> Comments ({r.comments?.length || 0})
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
  const [myTeam, setMyTeam] = useState<{ id: string; username: string; name: string; department: string }[]>([]);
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
    fetchCached<{ id: string; username: string; name: string; department: string }[]>('/api/marketing-requests/my-team').then(setMyTeam).catch(() => setMyTeam([]));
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
                    myTeam={myTeam}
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
