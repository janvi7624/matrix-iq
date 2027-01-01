'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import Link from '@/components/ui/AppLink';
import { useRouter, useSearchParams } from 'next/navigation';
import { CalendarClock, Megaphone, CheckCircle2, AlertTriangle, Send, UserCheck, ShieldAlert, Clock, FileText, Paperclip, ChevronRight, Trash2, Lock, ArrowRight, MessageSquare, Wrench, Sparkles, Check, X, ExternalLink, Layers, Handshake, Plus, SquarePen } from 'lucide-react';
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
  requestTypesLabel,
  canDeleteMarketingRequest,
  requestTypesOf,
  MARKETING_REQUEST_TYPES,
  MARKETING_REQUEST_TYPE_LABEL,
  MARKETING_INTERNAL_STATUS_LABEL,
  MARKETING_STATUS_LABEL,
  getProductCategoryStyle,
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
import Input from './ui/Input';
import Textarea from './ui/Textarea';
import { Field } from './ui/Field';
import Button from './ui/Button';
import CommonButton from './ui/CommonButton';
import StatTile from './ui/StatTile';
import CommonChip from './ui/CommonChip';
import FilterBar from './ui/FilterBar';
import SegmentedToggle from './ui/SegmentedToggle';
import PageBackButton from './ui/PageBackButton';
import BackTitle from './ui/BackTitle';
import TablePager, { usePagination } from './ui/TablePager';
import SharedStatusBadge, { StatusTone } from './ui/StatusBadge';
import SharedPriorityBadge, { PriorityTone } from './ui/PriorityBadge';
import { fetchCached } from '@/lib/fetchCached';
import { RefreshButton } from './ui/ListControls';
import SearchInput from './ui/SearchInput';
import Dropdown, { inSelection } from './ui/Dropdown';
import Select from './ui/Select';
import ProjectDailyActivityLog from './ProjectDailyActivityLog';

interface MarketingRequestsViewProps {
  currentUser: { id?: string; username: string; role: UserRole; isPrivileged: boolean };
  isReviewer: boolean;
  /** Ordinary Marketing department member (e.g. Divya/Shivam) — may self-claim an unassigned request and hand it off to a teammate, without the approval authority isReviewer carries. */
  isMarketingTeamMember?: boolean;
  /** Set on /marketing-requests/[id]: render that one request as a full page. */
  detailId?: string;
}

const STATUS_TONE: Record<MarketingRequestStatus, StatusTone> = {
  draft: 'not_started',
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
/** Drive / cloud share links Marketing pastes instead of uploading. */
const SHARE_LINK = /^https?:\/\/([a-z0-9-]+\.)*(drive\.google\.com|docs\.google\.com|dropbox\.com|onedrive\.live\.com|1drv\.ms|sharepoint\.com|canva\.com|figma\.com|wetransfer\.com|we\.tl)\//i;

/** Images as thumbnails, everything else (PDF, DOCX, ZIP…) as a file card — a broken <img> helps nobody. */
function AttachmentTile({ url, onRemove }: { url: string; onRemove?: () => void }) {
  const isShareLink = SHARE_LINK.test(url);
  const name = isShareLink ? url : decodeURIComponent(url.split('/').pop() || 'file');
  const body = isShareLink ? (
    <span className={md.thumbFile}>
      <ExternalLink size={20} aria-hidden="true" />
      <span className={md.thumbExt}>LINK</span>
    </span>
  ) : IMAGE_EXT.test(url) ? (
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

function WorkflowStepper({ record: r, back }: { record: MarketingRequestRecord; back?: React.ReactNode }) {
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
      <BackTitle back={back}>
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
      </BackTitle>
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
  onDeadline: (id: string, payload: DeadlinePayload) => Promise<void>;
  onRequestChanges: (id: string, payload: { changes: string; newDeadline?: string }) => Promise<void>;
  onEdit: (id: string, payload: EditRequestPayload) => Promise<boolean>;
  /** Render the request's full detail (the /marketing-requests/[id] page) instead of a table row. */
  asPage?: boolean;
  /** That page's Back button, shown in the progress card. */
  back?: React.ReactNode;
}

interface DeadlinePayload {
  action: 'set' | 'propose' | 'accept' | 'decline';
  date?: string;
  reason?: string;
}

function istTodayKey(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

/**
 * Deadline box in the request pop-up.
 *  - The requester changes the deadline (and answers a proposal).
 *  - The assigned marketing person / manager proposes a new date with a reason.
 *  - Everyone else just sees the deadline and any pending proposal.
 * The server (api/marketing-requests/[id]/deadline) enforces the same rules.
 */
function DeadlinePanel({ record: r, isRequester, canPropose, busy, onSubmit }: {
  record: MarketingRequestRecord;
  isRequester: boolean;
  canPropose: boolean;
  busy: boolean;
  onSubmit: (payload: DeadlinePayload) => Promise<void>;
}) {
  const [mode, setMode] = useState<'' | 'edit' | 'propose'>('');
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const closed = ['completed', 'rejected', 'cancelled'].includes(r.status);
  const proposal = r.deadline_proposal;
  const today = istTodayKey();

  function open(next: 'edit' | 'propose') {
    setMode(next);
    setDate(next === 'edit' ? r.needed_by_date || '' : proposal?.date || '');
    setReason('');
  }

  async function save() {
    await onSubmit({ action: mode === 'edit' ? 'set' : 'propose', date, reason: reason.trim() });
    setMode('');
  }

  const invalid = !date || date < today || (mode === 'propose' && (!reason.trim() || date === r.needed_by_date));

  return (
    <section className={`${calcStyles.sectionPanel} ${md.deadline}`} onClick={(e) => e.stopPropagation()}>
      <div className={md.deadlineHead}>
        <span className={md.deadlineIcon} aria-hidden="true"><CalendarClock size={18} /></span>
        <div className={md.deadlineText}>
          <span className={md.deadlineLabel}>Deadline</span>
          <span className={md.deadlineValue}>{r.needed_by_date ? formatDate(r.needed_by_date) : 'No deadline set'}</span>
        </div>
        {!closed && !mode && (
          <div className={md.deadlineActions}>
            {isRequester && <CommonButton variant="outlined" size="sm" onClick={() => open('edit')} disabled={busy}>Change deadline</CommonButton>}
            {canPropose && !isRequester && <CommonButton variant="outlined" size="sm" onClick={() => open('propose')} disabled={busy}>{proposal ? 'Update proposal' : 'Propose new date'}</CommonButton>}
          </div>
        )}
      </div>

      {proposal && !mode && (
        <div className={md.proposal}>
          <div className={md.proposalText}>
            <strong>{proposal.byName || proposal.by}</strong> proposes <strong>{formatDate(proposal.date)}</strong>
            <span className={md.proposalReason}>Reason: {proposal.reason}</span>
          </div>
          {isRequester && !closed ? (
            <div className={md.deadlineActions}>
              <CommonButton variant="primary" size="sm" onClick={() => onSubmit({ action: 'accept' })} disabled={busy}>Accept {formatDate(proposal.date)}</CommonButton>
              <CommonButton variant="secondary" size="sm" onClick={() => onSubmit({ action: 'decline' })} disabled={busy}>Keep my date</CommonButton>
            </div>
          ) : (
            <span className={md.proposalWaiting}>Waiting for the requester</span>
          )}
        </div>
      )}

      {mode && (
        <div className={md.deadlineForm}>
          <Field label={mode === 'edit' ? 'New deadline' : 'We can deliver by'}>
            <Input type="date" value={date} min={today} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label={mode === 'edit' ? 'Reason (optional)' : 'Reason for the new date'}>
            <Textarea rows={2} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} placeholder={mode === 'edit' ? 'Why the deadline is changing' : 'e.g. waiting for product photos from the site'} />
          </Field>
          <div className={md.deadlineActions}>
            <CommonButton variant="secondary" size="sm" onClick={() => setMode('')} disabled={busy}>Cancel</CommonButton>
            <CommonButton variant="primary" size="sm" onClick={save} disabled={busy || invalid}>
              {mode === 'edit' ? 'Save deadline' : 'Send proposal'}
            </CommonButton>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * Shown to the requester on a delivered request: "this needs changes".
 * Sends it back to Marketing with what to change (and, optionally, a new
 * deadline) — see api/marketing-requests/[id]/request-changes.
 */
interface EditRequestPayload {
  title: string;
  description: string;
  additionalInfo: string;
  requestTypes: MarketingRequestType[];
  priority: MarketingRequestPriority;
  attachments: string[];
}

/**
 * The requester's own edit of what they asked for — open until delivery
 * (api/marketing-requests/[id]/edit). Category and deadline aren't here: the
 * category decides the technical reviewer, and the deadline has its own panel.
 */
function EditRequestForm({ record: r, busy, onCancel, onSave }: {
  record: MarketingRequestRecord;
  busy: boolean;
  onCancel: () => void;
  onSave: (payload: EditRequestPayload) => Promise<void>;
}) {
  const toast = useToast();
  const [title, setTitle] = useState(r.title);
  const [description, setDescription] = useState(r.description || '');
  const [additionalInfo, setAdditionalInfo] = useState(r.additional_info || '');
  const [types, setTypes] = useState<MarketingRequestType[]>(requestTypesOf(r));
  const [priority, setPriority] = useState<MarketingRequestPriority>(r.priority);
  const [files, setFiles] = useState<string[]>(r.attachments || []);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload(list: FileList | null) {
    if (!list || !list.length) return;
    setUploading(true);
    try {
      const body = new FormData();
      body.append('folder', 'marketing-requests');
      Array.from(list).forEach((f) => body.append('files', f));
      const res = await fetch('/api/uploads', { method: 'POST', body });
      if (!res.ok) throw new Error(String(res.status));
      const data: { urls: string[] } = await res.json();
      setFiles((prev) => [...prev, ...data.urls]);
    } catch {
      toast.error('Could not upload one or more files. Try a smaller file.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const invalid = !title.trim() || !description.trim() || !types.length;

  return (
    <div className={md.editForm} onClick={(e) => e.stopPropagation()}>
      <Field label="Title *">
        <Input value={title} maxLength={255} disabled={busy} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="What's needed *">
        <Textarea rows={4} value={description} disabled={busy} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label="More details">
        <Textarea rows={2} value={additionalInfo} disabled={busy} onChange={(e) => setAdditionalInfo(e.target.value)} />
      </Field>
      <Field label="Kind of collateral * (select all that apply)">
        <div className={md.editChips}>
          {MARKETING_REQUEST_TYPES.map((t) => {
            const on = types.includes(t);
            return (
              <button
                key={t}
                type="button"
                aria-pressed={on}
                disabled={busy}
                className={`${md.editChip} ${on ? md.editChipOn : ''}`}
                onClick={() => setTypes((prev) => (on ? prev.filter((k) => k !== t) : [...prev, t]))}
              >
                {on && <Check size={13} aria-hidden="true" />}{MARKETING_REQUEST_TYPE_LABEL[t]}
              </button>
            );
          })}
        </div>
      </Field>
      <Field label="Priority">
        <Select value={priority} disabled={busy} onChange={(e) => setPriority(e.target.value as MarketingRequestPriority)}>
          {(['urgent', 'high', 'medium', 'low'] as const).map((p) => <option key={p} value={p}>{MARKETING_PRIORITY_META[p].label} — {MARKETING_PRIORITY_META[p].hint}</option>)}
        </Select>
      </Field>
      <Field label="Reference files">
        <div>
          <input ref={fileRef} type="file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx" className={calcStyles.hidden} onChange={(e) => upload(e.target.files)} />
          <CommonButton size="sm" variant="secondary" leadingIcon={<Plus size={14} />} loading={uploading} loadingLabel="Uploading…" disabled={busy} onClick={() => fileRef.current?.click()}>Add files</CommonButton>
          {files.length > 0 && (
            <div className={md.editFiles}>
              {files.map((url) => (
                <div key={url} className={md.editFile}>
                  <AttachmentTile url={url} />
                  <button type="button" className={md.editFileRemove} aria-label="Remove this file" disabled={busy} onClick={() => setFiles((prev) => prev.filter((u) => u !== url))}><X size={12} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      </Field>
      <div className={md.deadlineActions}>
        <CommonButton variant="secondary" size="sm" disabled={busy} onClick={onCancel}>Cancel</CommonButton>
        <CommonButton
          variant="primary"
          size="sm"
          disabled={busy || uploading || invalid}
          onClick={() => onSave({ title: title.trim(), description: description.trim(), additionalInfo: additionalInfo.trim(), requestTypes: types, priority, attachments: files })}
        >
          Save changes
        </CommonButton>
      </div>
    </div>
  );
}

function RequestChangesBox({ busy, onSubmit }: { busy: boolean; onSubmit: (payload: { changes: string; newDeadline?: string }) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [changes, setChanges] = useState('');
  const [newDeadline, setNewDeadline] = useState('');
  const today = istTodayKey();

  if (!open) {
    return (
      <div className={md.changesPrompt}>
        <span>Not quite right?</span>
        <CommonButton variant="outlined" size="sm" onClick={() => setOpen(true)} disabled={busy}>Request changes</CommonButton>
      </div>
    );
  }

  return (
    <div className={md.changesForm} onClick={(e) => e.stopPropagation()}>
      <Field label="What needs to change?">
        <Textarea rows={3} value={changes} maxLength={4000} onChange={(e) => setChanges(e.target.value)} placeholder="e.g. Use the new logo, change the headline to …, make the banner 1080×1080" />
      </Field>
      <Field label="New deadline (optional)">
        <Input type="date" value={newDeadline} min={today} onChange={(e) => setNewDeadline(e.target.value)} />
      </Field>
      <div className={md.deadlineActions}>
        <CommonButton variant="secondary" size="sm" onClick={() => setOpen(false)} disabled={busy}>Cancel</CommonButton>
        <CommonButton
          variant="primary"
          size="sm"
          disabled={busy || !changes.trim() || (!!newDeadline && newDeadline < today)}
          onClick={async () => {
            await onSubmit({ changes: changes.trim(), newDeadline: newDeadline || undefined });
            setOpen(false);
            setChanges('');
            setNewDeadline('');
          }}
        >
          Send back to Marketing
        </CommonButton>
      </div>
    </div>
  );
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
  onDelete,
  onDeadline,
  onRequestChanges,
  onEdit,
  asPage = false,
  back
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
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const canEditRequest = !!r.created_by && r.created_by === currentUser.username && !['completed', 'rejected', 'cancelled'].includes(r.status);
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
  // How Marketing hands in the work: an uploaded file, a Drive/share link, or
  // written text. At least one is required before it can be sent on.
  const [submitMode, setSubmitMode] = useState<'upload' | 'drive' | 'text'>(() =>
    (r.marketing_attachments || []).some((u) => SHARE_LINK.test(u))
      ? 'drive'
      : (r.marketing_attachments || []).length
        ? 'upload'
        : r.marketing_prepared_content
          ? 'text'
          : 'upload'
  );
  const [driveUrlInput, setDriveUrlInput] = useState('');
  const uploadedFiles = marketingFiles.filter((u) => !SHARE_LINK.test(u));
  const driveLinks = marketingFiles.filter((u) => SHARE_LINK.test(u));
  const hasSubmission = marketingFiles.length > 0 || marketingContent.trim().length > 0;

  function addDriveLink() {
    const url = driveUrlInput.trim();
    if (!url) return;
    if (!SHARE_LINK.test(url)) {
      toast.error('Paste a full share link (Google Drive, Docs, Dropbox, OneDrive, Canva, Figma…) starting with https://');
      return;
    }
    setMarketingFiles((prev) => (prev.includes(url) ? prev : [...prev, url]));
    setDriveUrlInput('');
  }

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
    if (!asPage) return;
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
  }, [asPage, r.product_category, technicalRoster]);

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
  // Role Management's isPrivileged flag, resolved server-side — NOT
  // re-derived from role name, since an admin can toggle a role's
  // privileged status independently of what the role is called.
  const canDelete = canDeleteMarketingRequest(currentUser, r);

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
    if (!hasSubmission) {
      toast.error('Add your work first — upload a file, paste a Drive link, or write the text.');
      return;
    }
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

  const detailBody = (
          <div className={styles.detailWrap}>
            {/* Visual Workflow Stepper */}
            <WorkflowStepper record={r} back={back} />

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

            <div className={calcStyles.sectionPanel}>
              <dl className={historyStyles.quickFacts}>
                <div><dt>Status</dt><dd><StatusBadge status={r.status} detailed={isReviewer || isMarketingTeamMember} /></dd></div>
                <div><dt>Category</dt><dd><ProductCategoryBadge category={r.product_category} /></dd></div>
                <div><dt>Collateral</dt><dd>{requestTypesLabel(r)}</dd></div>
                <div><dt>Priority</dt><dd><PriorityBadge priority={r.priority} /></dd></div>
                <div><dt>Raised On</dt><dd>{formatDate(r.created_at)}</dd></div>
                <div><dt>Requested By</dt><dd>{r.creator_name || r.created_by || '-'} <PartnerOriginBadge request={r} /></dd></div>
                <div><dt>Marketing</dt><dd>{r.assigned_to_name || r.assigned_to || 'Not assigned yet'}</dd></div>
                <div>
                  <dt>Technical Check</dt>
                  <dd>{!isTechnicalMarketingCategory(r.product_category) ? 'Not needed' : r.technical_member_name || r.technical_member_username || 'Not assigned yet'}</dd>
                </div>
                <div><dt>Deadline</dt><dd className={md.factDeadline}>{r.needed_by_date ? formatDate(r.needed_by_date) : '-'} <ReminderBadge record={r} /></dd></div>
              </dl>
            </div>

            <DeadlinePanel
              record={r}
              isRequester={!!r.created_by && r.created_by === currentUser.username}
              canPropose={isAssignedMarketing || isReviewer}
              busy={busy}
              onSubmit={(payload) => run(() => onDeadline(r.id, payload))}
            />

            {/* SECTION 1: Original Request Details */}
            <div className={calcStyles.sectionPanel}>
              <div className={styles.rowHeaderBetween}>
                <div className={calcStyles.inlineFlexGap8}>
                  <Megaphone size={16} className={styles.iconBlue} />
                  <span className={styles.sectionTitle14}>{editing ? 'Edit your request' : 'What\u2019s needed'}</span>
                </div>
                <div className={calcStyles.inlineFlexGap8}>
                  <ProductCategoryBadge category={r.product_category} />
                  {canEditRequest && !editing && (
                    <CommonButton size="sm" variant="secondary" leadingIcon={<SquarePen size={14} />} disabled={busy} onClick={(e) => { e.stopPropagation(); setEditing(true); }}>
                      Edit request
                    </CommonButton>
                  )}
                </div>
              </div>

              {editing ? (
                <EditRequestForm
                  record={r}
                  busy={busy}
                  onCancel={() => setEditing(false)}
                  onSave={(payload) => run(async () => { if (await onEdit(r.id, payload)) setEditing(false); })}
                />
              ) : (
              <>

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
              </>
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
                  <div className={`${calcStyles.sectionPanel} ${styles.workspaceAccent}`}>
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
                      <label className={calcStyles.label}>Submit your work * <span className={styles.submitHint}>— any one is enough</span></label>
                      <div className={styles.submitModes} role="tablist" aria-label="How are you submitting the work?">
                        {([
                          { key: 'upload', label: 'Upload', count: uploadedFiles.length },
                          { key: 'drive', label: 'Drive URL', count: driveLinks.length },
                          { key: 'text', label: 'Text', count: marketingContent.trim() ? 1 : 0 }
                        ] as const).map((m) => (
                          <button
                            key={m.key}
                            type="button"
                            role="tab"
                            aria-selected={submitMode === m.key}
                            className={`${styles.submitMode} ${submitMode === m.key ? styles.submitModeActive : ''}`}
                            onClick={() => setSubmitMode(m.key)}
                          >
                            {m.label}
                            {m.count > 0 && <Check size={13} aria-label="added" />}
                          </button>
                        ))}
                      </div>

                      {submitMode === 'upload' && (
                        <div className={styles.submitPanel}>
                          <input
                            ref={mktFileInputRef}
                            type="file"
                            accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.mp4,.mov"
                            multiple
                            className={calcStyles.hidden}
                            onChange={(e) => handleMarketingFileUpload(e.target.files)}
                          />
                          <CommonButton
                            variant="secondary"
                            size="sm"
                            leadingIcon={uploadingMarketingFiles ? undefined : <Plus />}
                            disabled={uploadingMarketingFiles}
                            onClick={() => mktFileInputRef.current?.click()}
                          >
                            {uploadingMarketingFiles ? 'Uploading…' : 'Upload file'}
                          </CommonButton>
                          {uploadedFiles.length > 0 && (
                            <div className={`${md.thumbs} ${calcStyles.mt8}`}>
                              {uploadedFiles.map((url) => (
                                <AttachmentTile key={url} url={url} onRemove={() => setMarketingFiles((prev) => prev.filter((u) => u !== url))} />
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {submitMode === 'drive' && (
                        <div className={styles.submitPanel}>
                          <div className={styles.driveRow}>
                            <input
                              className={calcStyles.formControl}
                              type="url"
                              placeholder="https://drive.google.com/…"
                              value={driveUrlInput}
                              onChange={(e) => setDriveUrlInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  addDriveLink();
                                }
                              }}
                            />
                            <CommonButton variant="secondary" size="sm" leadingIcon={<Plus />} disabled={!driveUrlInput.trim()} onClick={addDriveLink}>
                              Add link
                            </CommonButton>
                          </div>
                          <div className={styles.submitHint}>Make sure the link is shared so the requester can open it.</div>
                          {driveLinks.length > 0 && (
                            <ul className={styles.driveList}>
                              {driveLinks.map((url) => (
                                <li key={url}>
                                  <a href={url} target="_blank" rel="noreferrer"><ExternalLink size={13} aria-hidden="true" /> {url}</a>
                                  <button type="button" aria-label="Remove link" onClick={() => setMarketingFiles((prev) => prev.filter((u) => u !== url))}>
                                    <X size={13} />
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}

                      {submitMode === 'text' && (
                        <div className={styles.submitPanel}>
                          <textarea
                            className={calcStyles.formControl}
                            rows={4}
                            placeholder="Write or paste the prepared copy, brochure draft text, headlines, product specs, or creative summary here..."
                            value={marketingContent}
                            onChange={(e) => setMarketingContent(e.target.value)}
                          />
                        </div>
                      )}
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
                        disabled={!hasSubmission}
                        title={hasSubmission ? undefined : 'Upload a file, add a Drive link, or write the text first'}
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
              <div className={calcStyles.sectionPanel}>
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
                {r.created_by === currentUser.username && (
                  <RequestChangesBox busy={busy} onSubmit={(payload) => run(() => onRequestChanges(r.id, payload))} />
                )}
              </div>
            )}

            {/* Assignment Controls for Marketing Manager / Reviewer */}
            {isReviewer && (
              <div className={calcStyles.sectionPanel}>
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

            {!r.partner_id && r.status !== 'draft' && (
              <div style={{ marginTop: 16 }}>
                <div style={{ fontWeight: 600, marginBottom: 8 }}>Daily Report Log</div>
                <ProjectDailyActivityLog
                  endpoint={`/api/marketing-requests/${r.id}/daily-activity`}
                  emptyText="No daily report entries are linked to this request yet. When a Marketing team member picks this request on their daily report, the entry appears here."
                />
              </div>
            )}

            {canDelete && (
              <div className={styles.deleteSection}>
                <Button variant="danger" icon={<Trash2 size={14} />} onClick={() => onDelete(r)}>
                  Delete Request
                </Button>
              </div>
            )}
          </div>
  );

  // On /marketing-requests/[id] the row component renders the full request.
  if (asPage) return detailBody;

  const openPage = () => router.push(`/marketing-requests/${r.id}`);

  return (
    <>
      <tr onClick={openPage} className={styles.clickableRow}>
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
          {/* The one place "Overdue" shows — it used to repeat in the status column too. */}
          <div className={styles.deadlineStack}>
            <span className={styles.deadlineDate}>{formatDate(r.needed_by_date || r.created_at)}</span>
            <ReminderBadge record={r} />
          </div>
        </td>
        <td>
          <CommonButton
            variant="ghost"
            size="sm"
            iconOnly
            leadingIcon={<ChevronRight size={16} />}
            aria-label={`Open ${r.title}`}
            onClick={(e) => { e.stopPropagation(); openPage(); }}
          />
        </td>
      </tr>

    </>
  );
}

// ---------------------------------------------------------------------------
// Main Marketing Requests View Component
// ---------------------------------------------------------------------------

type FilterTab = 'all' | 'marketing_queue' | 'technical_review' | 'ready_delivery' | 'completed' | 'my_requests';

/** Reopens a saved draft as the wizard's form. */
function draftToForm(r: MarketingRequestRecord): MarketingRequestForm {
  return {
    title: r.title || '',
    productCategory: r.product_category || '',
    requestTypes: requestTypesOf(r),
    description: r.description || '',
    additionalInfo: r.additional_info || '',
    priority: r.priority || 'medium',
    neededByDate: r.needed_by_date || '',
    projectId: r.project_id || '',
    attachments: r.attachments || []
  };
}

function MarketingRequestsViewContent({ currentUser, isReviewer, isMarketingTeamMember = false, detailId }: MarketingRequestsViewProps) {
  const toast = useToast();
  const router = useRouter();
  const confirm = useConfirm();
  const searchParams = useSearchParams();
  const startFilter = searchParams.get('filter');

  const [mode, setMode] = useState<'new' | 'list'>('list');
  // The saved draft being continued in the wizard, or null for a fresh request.
  const [draftEditing, setDraftEditing] = useState<MarketingRequestRecord | null>(null);
  const [submittingDraftId, setSubmittingDraftId] = useState<string | null>(null);
  const [tab, setTab] = usePersistentFilter<FilterTab>('marketingRequests.list.tab', startFilter === 'submitted' ? 'marketing_queue' : 'all');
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
  const [q, setQ] = usePersistentFilter('marketingRequests.list.search', '');
  const [categoryFilter, setCategoryFilter] = usePersistentFilter<string[]>('marketingRequests.list.category', []);
  const [priorityFilter, setPriorityFilter] = usePersistentFilter<string[]>('marketingRequests.list.priority', []);
  // Deep-linked from the Dashboard/sidebar's "due today or overdue" count (?filter=due).
  const [dueOnly, setDueOnly] = usePersistentFilter('marketingRequests.list.dueOnly', startFilter === 'due');
  const [partnerOnly, setPartnerOnly] = usePersistentFilter('marketingRequests.list.partnerOnly', false);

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

  // Saved drafts are kept off the workflow board entirely — no tab, count,
  // tile or filter sees them — and listed on their own above it.
  const liveRequests = useMemo(() => requests.filter((r) => r.status !== 'draft'), [requests]);
  const drafts = useMemo(() => requests.filter((r) => r.status === 'draft'), [requests]);

  const counts = useMemo(() => {
    return {
      all: liveRequests.length,
      marketingQueue: liveRequests.filter((r) => r.status === 'submitted' || r.status === 'marketing_in_progress' || r.status === 'tech_changes_requested').length,
      technicalReview: liveRequests.filter((r) => r.status === 'pending_technical_review').length,
      readyDelivery: liveRequests.filter((r) => r.status === 'technical_approved' || r.status === 'marketing_final_review').length,
      completed: liveRequests.filter((r) => r.status === 'completed').length,
      myRequests: liveRequests.filter((r) => r.created_by === currentUser.username).length
    };
  }, [liveRequests, currentUser.username]);

  const visible = useMemo(() => {
    let rows = liveRequests;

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
  }, [liveRequests, tab, categoryFilter, priorityFilter, dueOnly, partnerOnly, q, currentUser.username]);

  const pager = usePagination(visible, 25);

  // Attention tiles — counted across every request, not just the open tab.
  const attention = useMemo(
    () => ({
      due: liveRequests.filter((r) => {
        const band = marketingReminderBand(r);
        return band === 'due_today' || band === 'overdue';
      }).length,
      urgent: liveRequests.filter((r) => r.status !== 'completed' && (r.priority === 'urgent' || r.priority === 'high')).length,
      partner: liveRequests.filter((r) => Boolean(r.partner_id)).length
    }),
    [liveRequests]
  );

  function replaceRecord(updated: MarketingRequestRecord) {
    setRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
  }

  // Create (POST) or, when continuing a draft, save/submit it ([id]/draft).
  async function sendRequest(form: MarketingRequestForm, draftId: string | null, extra: { draft: boolean; notify?: boolean }) {
    return fetch(draftId ? `/api/marketing-requests/${draftId}/draft` : '/api/marketing-requests', {
      method: draftId ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, ...extra })
    });
  }

  function upsertRecord(record: MarketingRequestRecord) {
    setRequests((prev) => (prev.some((r) => r.id === record.id) ? prev.map((r) => (r.id === record.id ? record : r)) : [record, ...prev]));
  }

  async function handleSubmitRequest(form: MarketingRequestForm, opts?: { notify: boolean }): Promise<MarketingRequestRecord | null> {
    setCreating(true);
    try {
      const notify = opts?.notify ?? true;
      const response = await sendRequest(form, draftEditing?.id ?? null, { draft: false, notify });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error(body?.error || 'Could not submit request.');
        return null;
      }
      const created: MarketingRequestRecord = await response.json();
      upsertRecord(created);
      setDraftEditing(null);
      toast.success(notify ? 'Marketing request submitted!' : 'Marketing request submitted — nobody was notified.');
      return created;
    } catch {
      toast.error('Could not reach the server.');
      return null;
    } finally {
      setCreating(false);
    }
  }

  // Saves (or re-saves) a draft: nobody is notified or assigned.
  async function handleSaveDraft(form: MarketingRequestForm): Promise<boolean> {
    try {
      const response = await sendRequest(form, draftEditing?.id ?? null, { draft: true });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error(body?.error || 'Could not save the draft.');
        return false;
      }
      upsertRecord(await response.json());
      toast.success('Draft saved — nobody has been notified.');
      setDraftEditing(null);
      setMode('list');
      return true;
    } catch {
      toast.error('Could not reach the server.');
      return false;
    }
  }

  // One-click Submit from the drafts list: the server runs the full
  // validation, so an incomplete draft is refused and reopened instead.
  async function handleSubmitDraft(record: MarketingRequestRecord) {
    setSubmittingDraftId(record.id);
    try {
      const response = await sendRequest(draftToForm(record), record.id, { draft: false, notify: true });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error(`${body?.error || 'Could not submit the draft.'} — finish it first.`);
        openDraft(record);
        return;
      }
      upsertRecord(await response.json());
      toast.success('Draft submitted to Marketing.');
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setSubmittingDraftId(null);
    }
  }

  function openDraft(record: MarketingRequestRecord) {
    setDraftEditing(record);
    setMode('new');
    if (detailId) router.push('/marketing-requests');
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

  async function handleDeadline(id: string, payload: DeadlinePayload) {
    const message = { set: 'Deadline updated.', propose: 'New deadline proposed to the requester.', accept: 'New deadline accepted.', decline: 'You kept your deadline.' }[payload.action];
    await postAction(`/api/marketing-requests/${id}/deadline`, payload, message);
  }

  async function handleEdit(id: string, payload: EditRequestPayload): Promise<boolean> {
    const response = await fetch(`/api/marketing-requests/${id}/edit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const errBody = await response.json().catch(() => null);
      toast.error(errBody?.error || 'Could not save your changes.');
      return false;
    }
    replaceRecord(await response.json());
    toast.success('Request updated. Marketing has been notified.');
    return true;
  }

  async function handleRequestChanges(id: string, payload: { changes: string; newDeadline?: string }) {
    await postAction(`/api/marketing-requests/${id}/request-changes`, payload, 'Sent back to Marketing with your changes.');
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

  if (detailId) {
    const record = requests.find((x) => x.id === detailId);
    const back = () => router.push('/marketing-requests');
    return (
      <AppShell
        title={record ? tidyTitle(record.title) : 'Marketing Request'}
        subtitle={record ? `Marketing request · raised by ${record.creator_name || record.created_by || '-'} on ${formatDate(record.created_at)}` : 'Marketing request'}
      >
        <div className={styles.detailPage}>
          {(!record || record.status === 'draft') && (
            <div className={styles.newTopBar}>
              <PageBackButton onBack={back} label="Back to Marketing Requests" />
            </div>
          )}
          {loading && !record ? (
            <SkeletonPage stats={4} columns={4} />
          ) : !record ? (
            <EmptyState
              icon={Megaphone}
              title="Request not found"
              message="It may have been deleted, or you don't have access to it."
              action={<CommonButton variant="primary" size="md" onClick={back}>Back to Marketing Requests</CommonButton>}
            />
          ) : record.status === 'draft' ? (
            <EmptyState
              icon={Megaphone}
              title="This request is a draft"
              message="It hasn't been sent to Marketing yet, and nobody has been notified. Continue it from the Marketing Requests page."
              action={<CommonButton variant="primary" size="md" onClick={back}>Back to Marketing Requests</CommonButton>}
            />
          ) : (
            <MarketingRequestRow
              asPage
              back={<PageBackButton onBack={back} label="Back to Marketing Requests" />}
              record={record}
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
              onDelete={async (rec) => { await handleDelete(rec); if (!requests.some((x) => x.id === rec.id && x.id !== detailId)) back(); }}
              onDeadline={handleDeadline}
              onRequestChanges={handleRequestChanges}
              onEdit={handleEdit}
            />
          )}
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      fillPage={mode === 'list'}
      title="Marketing Request Workflow"
      subtitle="Request marketing collateral and track it from brief to final delivery."
    >
      {mode === 'new' && (
        <>
          <MarketingRequestWizard
            back={<PageBackButton onBack={() => { setMode('list'); setDraftEditing(null); loadRequests(); }} label="Back to workflow board" />}
            key={draftEditing?.id || 'new'}
            creating={creating}
            onSubmit={handleSubmitRequest}
            onSaveDraft={handleSaveDraft}
            initialForm={draftEditing ? draftToForm(draftEditing) : undefined}
            editingDraft={!!draftEditing}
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

          {/* Saved drafts — the viewer's own (every one, for an admin). Not on
              the board, in any count, or seen by Marketing until submitted. */}
          {drafts.length > 0 && (
            <section className={styles.draftsPanel} aria-label="Saved drafts">
              <div className={styles.draftsTitle}>
                {drafts.length} saved draft{drafts.length === 1 ? '' : 's'}
                <span className={styles.draftsHint}> — not sent to Marketing, nobody has been notified</span>
              </div>
              <ul className={styles.draftsList}>
                {drafts.map((d) => (
                  <li key={d.id} className={styles.draftItem}>
                    <StatusBadge status="draft" />
                    <span className={styles.draftTitle}>{d.title || 'Untitled draft'}</span>
                    {d.product_category && <span className={styles.draftsHint}>{d.product_category}</span>}
                    {d.created_by !== currentUser.username && <span className={styles.draftsHint}>by {d.creator_name || d.created_by}</span>}
                    <span className={styles.draftActions}>
                      {d.created_by === currentUser.username && (
                        <>
                          <CommonButton size="sm" variant="primary" leadingIcon={<Send />} loading={submittingDraftId === d.id} loadingLabel="Submitting…" onClick={() => handleSubmitDraft(d)}>Submit</CommonButton>
                          <CommonButton size="sm" variant="secondary" leadingIcon={<SquarePen />} onClick={() => openDraft(d)}>Continue</CommonButton>
                        </>
                      )}
                      <CommonButton size="sm" variant="ghost" leadingIcon={<Trash2 />} onClick={() => handleDelete(d)} aria-label={`Delete draft ${d.title || ''}`}>Delete</CommonButton>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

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
            <CommonButton variant="primary" size="md" leadingIcon={<Plus />} onClick={() => { setDraftEditing(null); setMode('new'); }}>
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
              <div className={historyStyles.tableWrap} style={{ ["--mx-table-min-h" as string]: "600px" }}>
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
                        onDeadline={handleDeadline}
                        onRequestChanges={handleRequestChanges}
              onEdit={handleEdit}
                      />
                    ))}
                    {visible.length === 0 && (
                      <tr>
                        <td colSpan={7}>
                          <EmptyState
                            icon={Megaphone}
                            title={liveRequests.length === 0 ? 'No marketing requests yet' : 'No requests match your current filter'}
                            message={
                              liveRequests.length === 0
                                ? 'Submit a marketing collateral request to get started.'
                                : 'Try changing your search term, filters or tab.'
                            }
                            action={
                              liveRequests.length === 0 ? (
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
