'use client';

import { useEffect, useState } from 'react';
import Link from '@/components/ui/AppLink';
import { CalendarClock, FolderOpen, Send } from 'lucide-react';
import TaskAttachments from './TaskAttachments';
import { AuditLogEntry, TmsPriority, TmsTaskRecord, TmsTaskStatus, TmsTaskUpdateRecord, UserRole } from '@/lib/types';
import { EngineerTaskAction, TMS_PRIORITY_LABEL, TMS_PRIORITY_TONE, TMS_TASK_ACTION_LABEL, TMS_TASK_STATUS_LABEL, TMS_TASK_STATUS_TONE } from '@/lib/tmsLabels';
import { ENGINEER_ACTIONS_BY_STATUS } from '@/lib/aiTmsStatusMapping';
import { TMS_MANAGER_TIER_ROLES } from '@/lib/tmsConstants';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import PageBackButton from './ui/PageBackButton';
import DecisionModal from './ui/DecisionModal';
import historyStyles from './quotationHistory.module.css';
import calcStyles from './calculator.module.css';
import StatusBadge from './ui/StatusBadge';
import PriorityBadge from './ui/PriorityBadge';
import { useToast } from './ui/ToastProvider';
import Select from './ui/Select';
import Textarea from './ui/Textarea';
import TmsTaskDeadlineExtendModal from './TmsTaskDeadlineExtendModal';
import { TmsTaskDeadlineExtensionRecord } from '@/lib/types';
import styles from './tmsDetail.module.css';
import td from './tmsTaskDetail.module.css';
import { SkeletonDetail } from './ui/Skeleton';

interface TaskDetailResponse {
  task: TmsTaskRecord;
  activity: AuditLogEntry[];
  extensions?: TmsTaskDeadlineExtensionRecord[];
}

interface LinkedDailyReportEntry {
  // 'project' marks a legacy entry filed against the whole project before
  // AV/R&D/Robotics moved to the task picker — see the API route's comment.
  // It is shown on every task of that project, so it must be labelled.
  scope?: 'task' | 'project';
  projectName?: string;
  reportId: string;
  reportDate: string;
  employeeName: string;
  notes: string;
  status: string;
  progressPercent: string;
}

// Client-side mirror of lib/tmsTaskStore.ts's VALID_TRANSITIONS — for
// button visibility only, shared with components/TmsLinkedTaskPanel.tsx's
// identical need (see lib/aiTmsStatusMapping.ts). The real enforcement is
// server-side in app/api/tms/tasks/[id]/update/route.ts; a stale/wrong
// entry here would at worst show a button that the server then rejects.
const ENGINEER_ACTIONS = ENGINEER_ACTIONS_BY_STATUS;

interface TmsTaskDetailViewProps {
  taskId: string;
  currentUser: { username: string; role: UserRole };
}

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

export default function TmsTaskDetailView({ taskId, currentUser }: TmsTaskDetailViewProps) {
  const toast = useToast();
  const [data, setData] = useState<TaskDetailResponse | null>(null);
  const [status, setStatus] = useState('Loading...');
  const [saving, setSaving] = useState(false);
  const [comment, setComment] = useState('');
  const [postingComment, setPostingComment] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [taskUpdates, setTaskUpdates] = useState<TmsTaskUpdateRecord[]>([]);
  const [linkedReports, setLinkedReports] = useState<LinkedDailyReportEntry[]>([]);
  const [actingAction, setActingAction] = useState<EngineerTaskAction | null>(null);
  const [actionRemark, setActionRemark] = useState('');
  const [actionProgress, setActionProgress] = useState('');
  const [acting, setActing] = useState(false);
  const [showExtendDeadline, setShowExtendDeadline] = useState(false);
  const [decidingExtension, setDecidingExtension] = useState<{ id: string; decision: 'approve' | 'reject' } | null>(null);
  const [decisionRemark, setDecisionRemark] = useState('');
  const [deciding, setDeciding] = useState(false);

  // Approve or reject a pending request. The tier rule is NOT duplicated
  // here — which pending status this viewer may act on is decided by
  // decideTaskExtension on the server, so a stale check in the UI can at
  // worst show a button the server then refuses.
  async function decideExtensionRequest() {
    if (!decidingExtension) return;
    if (decidingExtension.decision === 'reject' && !decisionRemark.trim()) {
      toast.error('A remark is required to reject a request.');
      return;
    }
    setDeciding(true);
    try {
      const response = await fetch(`/api/tms/task-deadline-extensions/${decidingExtension.id}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: decidingExtension.decision, decisionRemark: decisionRemark.trim() })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({} as { error?: string }));
        toast.error(body.error || 'Could not save the decision.');
        return;
      }
      toast.success(decidingExtension.decision === 'approve' ? 'Extension approved — due date updated.' : 'Extension rejected.');
      setDecidingExtension(null);
      setDecisionRemark('');
      await load();
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setDeciding(false);
    }
  }

  const isManagerTier = TMS_MANAGER_TIER_ROLES.has(currentUser.role);

  async function loadUpdates() {
    try {
      const response = await fetch(`/api/tms/tasks/${taskId}/update`);
      if (!response.ok) return;
      const body: { updates: TmsTaskUpdateRecord[] } = await response.json();
      setTaskUpdates(body.updates);
    } catch {
      // non-critical — the page still works without the update history
    }
  }

  async function load() {
    setStatus('Loading...');
    try {
      const response = await fetch(`/api/tms/tasks/${taskId}`);
      if (response.status === 404) {
        setStatus('This task could not be found — it may have been deleted, or you may not have access to it.');
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      const body: TaskDetailResponse = await response.json();
      setData(body);
      setStatus('');
    } catch {
      setStatus('Could not load this task.');
    }
  }

  async function loadLinkedReports() {
    try {
      const response = await fetch(`/api/tms/tasks/${taskId}/daily-reports`);
      if (!response.ok) return;
      const body: { entries: LinkedDailyReportEntry[] } = await response.json();
      setLinkedReports(body.entries);
    } catch {
      // non-critical — the page still works without this panel
    }
  }

  useEffect(() => {
    load();
    loadUpdates();
    loadLinkedReports();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);

  async function changeStatus(next: TmsTaskStatus) {
    setSaving(true);
    try {
      const response = await fetch(`/api/tms/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({} as { error?: string }));
        throw new Error(body.error || `Could not update the task status (${response.status}).`);
      }
      await load();
      toast.success(`Task marked ${TMS_TASK_STATUS_LABEL[next]}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update the task status.');
    } finally {
      setSaving(false);
    }
  }

  function startAction(action: EngineerTaskAction) {
    setActingAction(action);
    setActionRemark('');
    setActionProgress(action === 'progress' ? String(data?.task.progress_percent || 0) : '');
  }

  async function submitAction() {
    if (!actingAction) return;
    if (actingAction === 'blocked' && !actionRemark.trim()) {
      toast.error('A remark is required to mark this task blocked.');
      return;
    }
    setActing(true);
    try {
      const response = await fetch(`/api/tms/tasks/${taskId}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: actingAction,
          remark: actionRemark.trim(),
          progressPercent: actionProgress !== '' ? Number(actionProgress) : undefined
        })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || String(response.status));
      }
      setActingAction(null);
      setActionRemark('');
      setActionProgress('');
      await Promise.all([load(), loadUpdates()]);
      toast.success('Task updated.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update the task.');
    } finally {
      setActing(false);
    }
  }

  async function postComment() {
    if (!data || !comment.trim()) return;
    setPostingComment(true);
    try {
      const stamp = `[${new Date().toLocaleString('en-IN')} — ${currentUser.username}] ${comment.trim()}`;
      const nextRemarks = data.task.remarks ? `${data.task.remarks}\n${stamp}` : stamp;
      const response = await fetch(`/api/tms/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ remarks: nextRemarks })
      });
      if (!response.ok) throw new Error(String(response.status));
      setComment('');
      await load();
      toast.success('Comment added.');
    } catch {
      toast.error('Could not add the comment.');
    } finally {
      setPostingComment(false);
    }
  }

  async function handleUpload(files: FileList | null) {
    if (!files || !files.length) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('folder', 'tms-tasks');
      Array.from(files).forEach((f) => formData.append('files', f));
      const uploadRes = await fetch('/api/uploads', { method: 'POST', body: formData });
      if (!uploadRes.ok) throw new Error(String(uploadRes.status));
      const { urls } = await uploadRes.json();
      const patchRes = await fetch(`/api/tms/tasks/${taskId}`, {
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

  if (!data) {
    return (
      <AppShell title="Task" subtitle="">
        <div className={styles.headerRow}>
          <PageBackButton fallbackRoute="/tms/tasks" />
        </div>
        {!status || status === 'Loading...' ? (
          <SkeletonDetail panels={2} pairs={6} withTopRow={false} />
        ) : (
          <div className={historyStyles.status}>{status}</div>
        )}
      </AppShell>
    );
  }

  const { task, activity } = data;
  // Defaulted rather than required on the type: an older cached response, or
  // any other caller of this view, simply shows no history panel.
  const extensions = data.extensions ?? [];

  const finished = task.status === 'completed' || task.status === 'cancelled';
  const today = new Date().toISOString().slice(0, 10);
  const dueTag = !finished && task.due_date ? (task.due_date < today ? 'Overdue' : task.due_date === today ? 'Due today' : '') : '';
  const progress = Math.max(0, Math.min(100, Number(task.progress_percent) || 0));
  const engineerActions = ENGINEER_ACTIONS[task.status] || [];

  return (
    <AppShell title={task.name} subtitle={`Task on ${task.project_name}`}>
      <div className={td.topBar}>
        <PageBackButton fallbackRoute="/tms/tasks" />
        <StatusBadge tone={TMS_TASK_STATUS_TONE[task.status]} label={TMS_TASK_STATUS_LABEL[task.status]} />
        <PriorityBadge tone={TMS_PRIORITY_TONE[task.priority]} label={TMS_PRIORITY_LABEL[task.priority]} />
        {dueTag && <span className={dueTag === 'Overdue' ? td.tagDanger : td.tagWarn}>{dueTag}</span>}
        <span className={td.grow} />
        <CommonButton variant="secondary" leadingIcon={<FolderOpen />} href={`/tms/projects/${task.project_id}`}>View Project</CommonButton>
      </div>

      {/* ---- Summary: facts + progress ---- */}
      <section className={td.summary}>
        <dl className={td.facts}>
          <div className={td.fact}>
            <dt>Project</dt>
            <dd><Link href={`/tms/projects/${task.project_id}`} className={td.link}>{task.project_name}</Link></dd>
          </div>
          <div className={td.fact}>
            <dt>Assigned to</dt>
            <dd>{task.assignee_name || <span className={td.unassigned}>Unassigned</span>}</dd>
          </div>
          <div className={td.fact}>
            <dt>Assigned by</dt>
            <dd>{task.created_by || '—'}</dd>
          </div>
          <div className={td.fact}>
            <dt>Department</dt>
            <dd>{task.department_name || '—'}</dd>
          </div>
          <div className={td.fact}>
            <dt>Start date</dt>
            <dd>{formatDate(task.start_date)}</dd>
          </div>
          <div className={td.fact}>
            <dt>Due date</dt>
            <dd className={td.dueLine}>
              <span className={dueTag === 'Overdue' ? td.danger : undefined}>{formatDate(task.due_date)}</span>
              {/* Anyone who can see the task may ask for more time; granting is
                  a separate decision routed by the requester's tier, and the
                  due date does not move until approved
                  (lib/tmsTaskDeadlineExtensionStore.ts). Finished work is
                  excluded so its on-time record can't be rewritten. */}
              {!finished && (
                <CommonButton
                  variant={dueTag === 'Overdue' ? 'primary' : 'outlined'}
                  size="sm"
                  leadingIcon={<CalendarClock />}
                  onClick={() => setShowExtendDeadline(true)}
                  title={task.due_date ? 'Request a later due date' : 'Set a due date'}
                >
                  {task.due_date ? 'Extend due date' : 'Set due date'}
                </CommonButton>
              )}
            </dd>
          </div>
        </dl>
        <div className={td.progressBox}>
          <div className={td.progressHead}>
            <span>Progress</span>
            <strong>{progress}%</strong>
          </div>
          <div className={td.progressTrack} role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
            <span className={td.progressFill} style={{ width: `${progress}%` }} />
          </div>
        </div>
      </section>

      {showExtendDeadline && (
        <TmsTaskDeadlineExtendModal
          taskId={task.id}
          taskName={task.name}
          currentDeadline={task.due_date}
          onClose={() => setShowExtendDeadline(false)}
          onExtended={load}
        />
      )}

      <div className={td.layout}>
        {/* ================= Main column ================= */}
        <div className={td.main}>
          {/* ---- Update ---- */}
          <section className={`${td.panel} ${td.updatePanel}`}>
            <h3 className={td.panelTitle}>{isManagerTier ? 'Update status' : 'Update task'}</h3>
            {isManagerTier ? (
              <div className={td.actions}>
                {task.status === 'to_do' && (
                  <CommonButton variant="primary" disabled={saving} onClick={() => changeStatus('in_progress')}>Start Task</CommonButton>
                )}
                {task.status === 'ready_for_review' && (
                  <CommonButton variant="success" disabled={saving} onClick={() => changeStatus('completed')}>Approve &amp; Complete</CommonButton>
                )}
                {!finished && task.status !== 'ready_for_review' && (
                  <CommonButton variant="primary" disabled={saving} onClick={() => changeStatus('completed')}>Mark Complete</CommonButton>
                )}
                {task.status !== 'on_hold' && !finished && (
                  <CommonButton variant="secondary" disabled={saving} onClick={() => changeStatus('on_hold')}>Put On Hold</CommonButton>
                )}
                {task.status === 'on_hold' && (
                  <CommonButton variant="secondary" disabled={saving} onClick={() => changeStatus('in_progress')}>Resume</CommonButton>
                )}
                <span className={td.grow} />
                <label className={td.statusSelect}>
                  <span>Set status</span>
                  <Select auto value={task.status} disabled={saving} onChange={(e) => changeStatus(e.target.value as TmsTaskStatus)}>
                    {(Object.keys(TMS_TASK_STATUS_LABEL) as TmsTaskStatus[]).map((s) => (
                      <option key={s} value={s}>{TMS_TASK_STATUS_LABEL[s]}</option>
                    ))}
                  </Select>
                </label>
              </div>
            ) : (
              <>
                <div className={td.actions}>
                  {engineerActions.map((action) => (
                    <CommonButton
                      key={action}
                      variant={actingAction === action ? 'primary' : 'secondary'}
                      disabled={acting}
                      onClick={() => startAction(action)}
                    >
                      {TMS_TASK_ACTION_LABEL[action]}
                    </CommonButton>
                  ))}
                  {engineerActions.length === 0 && (
                    <span className={td.muted}>
                      {task.status === 'ready_for_review'
                        ? 'Submitted for review — your manager marks it Completed once they approve it.'
                        : task.status === 'on_hold'
                          ? 'On hold — your manager will resume it when it’s ready to continue.'
                          : task.status === 'completed'
                            ? 'This task is complete.'
                            : task.status === 'cancelled'
                              ? 'This task was cancelled.'
                              : `No action available while this task is "${TMS_TASK_STATUS_LABEL[task.status]}".`}
                    </span>
                  )}
                </div>
                {actingAction && (
                  <div className={td.actionForm}>
                    {actingAction === 'progress' && (
                      <label className={td.inlineField}>
                        <span>Progress %</span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          className={calcStyles.formControl}
                          value={actionProgress}
                          onChange={(e) => setActionProgress(e.target.value)}
                          placeholder="0–100"
                        />
                      </label>
                    )}
                    <Textarea
                      rows={2}
                      placeholder={actingAction === 'blocked' ? 'Why is this task blocked? (required)' : 'Optional note'}
                      value={actionRemark}
                      onChange={(e) => setActionRemark(e.target.value)}
                    />
                    <div className={td.actions}>
                      <span className={td.grow} />
                      <CommonButton variant="secondary" disabled={acting} onClick={() => setActingAction(null)}>Cancel</CommonButton>
                      <CommonButton variant="primary" loading={acting} loadingLabel="Saving…" onClick={submitAction}>
                        {`Confirm: ${TMS_TASK_ACTION_LABEL[actingAction]}`}
                      </CommonButton>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>

          {/* ---- Description ---- */}
          <section className={td.panel}>
            <h3 className={td.panelTitle}>Description</h3>
            <p className={task.description ? td.description : td.muted}>{task.description || 'No description provided.'}</p>
          </section>

          {/* ---- Progress updates ---- */}
          <section className={td.panel}>
            <h3 className={td.panelTitle}>Progress updates <span className={td.count}>{taskUpdates.length}</span></h3>
            {taskUpdates.length === 0 ? (
              <p className={td.muted}>No progress updates yet.</p>
            ) : (
              <ol className={td.timeline}>
                {taskUpdates.map((u) => (
                  <li key={u.id} className={td.tlItem}>
                    <span className={td.tlDot} aria-hidden="true" />
                    <div className={td.tlBody}>
                      <div className={td.tlHead}>
                        {/* Older updates saved Completed as 0% — Completed is always 100%. */}
                        <span className={td.pct}>{u.statusAtUpdate === 'completed' ? 100 : u.progressPercent}%</span>
                        <span className={td.tlStatus}>{TMS_TASK_STATUS_LABEL[u.statusAtUpdate]}</span>
                      </div>
                      {u.remark && <p className={td.tlText}>{u.remark}</p>}
                      <span className={td.tlMeta}>{u.updatedByName || u.updatedByUsername} · {formatDateTime(u.createdAt)}</span>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {linkedReports.length > 0 && (
            <section className={td.panel}>
              <h3 className={td.panelTitle}>Linked daily reports <span className={td.count}>{linkedReports.length}</span></h3>
              <ul className={td.list}>
                {/* One report can hold several entries for the same task, so
                    reportId alone is not unique here — index keeps keys stable
                    for a list that is only ever replaced wholesale. */}
                {linkedReports.map((entry, i) => (
                  <li key={`${entry.reportId}-${i}`} className={td.listRow}>
                    <div className={td.listMain}>
                      <span className={td.listTitle}>
                        {entry.employeeName}
                        <span className={td.tlStatus}>{entry.status || 'reported'}</span>
                        {entry.progressPercent && <span className={td.pct}>{entry.progressPercent}</span>}
                        {entry.scope === 'project' && (
                          <span className={td.tagWarn} title={`Filed against the project${entry.projectName ? ` "${entry.projectName}"` : ''}, not this specific task`}>
                            project-level
                          </span>
                        )}
                      </span>
                      {entry.notes && <span className={td.tlText}>{entry.notes}</span>}
                    </div>
                    <Link href={`/daily-reports?tab=team&date=${entry.reportDate}&report=${entry.reportId}`} className={td.link}>
                      {formatDate(entry.reportDate)}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <TaskAttachments attachments={task.attachments} uploading={uploading} onUpload={handleUpload} />
        </div>

        {/* ================= Side column ================= */}
        <aside className={td.side}>
          {/* Due-date history, and where pending requests get decided. Only
              shown once something exists. */}
          {extensions.length > 0 && (
            <section className={td.panel}>
              <h3 className={td.panelTitle}>Due date changes <span className={td.count}>{extensions.length}</span></h3>
              <ul className={td.list}>
                {extensions.map((ext) => {
                  const pending = ext.status === 'pending_manager' || ext.status === 'pending_admin';
                  const tone = ext.status === 'approved' ? td.tagOk : ext.status === 'rejected' ? td.tagDanger : td.tagWarn;
                  return (
                    <li key={ext.id} className={td.extItem}>
                      <div className={td.extHead}>
                        <strong>
                          {ext.previousDeadline ? `${formatDate(ext.previousDeadline)} → ${formatDate(ext.newDeadline)}` : `Set to ${formatDate(ext.newDeadline)}`}
                        </strong>
                        <span className={tone}>
                          {ext.status === 'approved'
                            ? 'Approved'
                            : ext.status === 'rejected'
                              ? 'Rejected'
                              : ext.status === 'pending_admin'
                                ? 'Awaiting Admin'
                                : 'Awaiting Manager'}
                        </span>
                      </div>
                      <span className={td.tlMeta}>
                        {ext.reason === 'client_end' ? 'From client end' : 'From user end'} · {ext.extendedByName || ext.extendedByUsername} · {formatDateTime(ext.createdAt)}
                      </span>
                      {ext.remark && <p className={td.tlText}>{ext.remark}</p>}
                      {ext.decisionRemark && (
                        <p className={td.tlText}>
                          Decision{ext.approvedByName ? ` by ${ext.approvedByName}` : ''}: {ext.decisionRemark}
                        </p>
                      )}
                      {/* Manager tier only as a UI affordance; the server owns the rule. */}
                      {pending && isManagerTier && (
                        <div className={td.actions}>
                          <CommonButton variant="success" size="sm" disabled={deciding} onClick={() => { setDecidingExtension({ id: ext.id, decision: 'approve' }); setDecisionRemark(''); }}>
                            Approve
                          </CommonButton>
                          <CommonButton variant="destructive" size="sm" disabled={deciding} onClick={() => { setDecidingExtension({ id: ext.id, decision: 'reject' }); setDecisionRemark(''); }}>
                            Reject
                          </CommonButton>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              {decidingExtension && (() => {
                const ext = extensions.find((e) => e.id === decidingExtension.id);
                return (
                  <DecisionModal
                    decision={decidingExtension.decision}
                    title={`${decidingExtension.decision === 'approve' ? 'Approve' : 'Reject'} due date change`}
                    summary={ext ? [
                      { label: 'Task', value: task.name },
                      { label: 'Due date', value: ext.previousDeadline ? `${formatDate(ext.previousDeadline)} → ${formatDate(ext.newDeadline)}` : formatDate(ext.newDeadline) },
                      { label: 'Reason', value: ext.reason === 'client_end' ? 'From Client End' : 'From User End' },
                      { label: 'Requested by', value: ext.extendedByName || ext.extendedByUsername },
                      ...(ext.remark ? [{ label: 'Their note', value: ext.remark }] : [])
                    ] : []}
                    remark={decisionRemark}
                    onRemarkChange={setDecisionRemark}
                    busy={deciding}
                    onConfirm={decideExtensionRequest}
                    onClose={() => setDecidingExtension(null)}
                  />
                );
              })()}
            </section>
          )}

          {/* ---- Activity + comment ---- */}
          <section className={td.panel}>
            <h3 className={td.panelTitle}>Activity <span className={td.count}>{activity.length}</span></h3>
            <div className={td.commentBox}>
              <Textarea
                rows={2}
                placeholder="Add a comment for your manager or teammates…"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
              <div className={td.actions}>
                <span className={td.grow} />
                <CommonButton variant="primary" size="sm" leadingIcon={<Send />} loading={postingComment} loadingLabel="Posting…" disabled={!comment.trim()} onClick={postComment}>
                  Comment
                </CommonButton>
              </div>
            </div>
            {activity.length === 0 ? (
              <p className={td.muted}>No activity yet.</p>
            ) : (
              <ol className={`${td.timeline} ${td.activityScroll}`}>
                {activity.map((a) => (
                  <li key={a.id} className={td.tlItem}>
                    <span className={td.tlDot} aria-hidden="true" />
                    <div className={td.tlBody}>
                      <p className={td.tlText}>{a.action}</p>
                      <span className={td.tlMeta}>{a.by} · {formatDateTime(a.at)}</span>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </aside>
      </div>
    </AppShell>
  );
}
