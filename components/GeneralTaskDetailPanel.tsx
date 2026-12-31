'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { AuditLogEntry, GeneralTaskDeadlineChangeRecord, GeneralTaskPriority, GeneralTaskRecord, GeneralTaskUpdateRecord } from '@/lib/types';
import { GENERAL_TASK_PRIORITY_LABEL, GENERAL_TASK_PRIORITY_TONE, GENERAL_TASK_SOURCE_LABEL, GENERAL_TASK_STATUS_LABEL, GENERAL_TASK_STATUS_TONE } from '@/lib/generalTaskLabels';
import historyStyles from './quotationHistory.module.css';
import calcStyles from './calculator.module.css';
import gt from './generalTaskDetail.module.css';
import StatusBadge from './ui/StatusBadge';
import PriorityBadge from './ui/PriorityBadge';
import ActivityTimeline from './ui/ActivityTimeline';
import Textarea from './ui/Textarea';
import CommonButton from './ui/CommonButton';
import { useToast } from './ui/ToastProvider';
import { SkeletonDetail } from './ui/Skeleton';
import Select from '@/components/ui/Select';

interface DetailResponse {
  task: GeneralTaskRecord;
  updates: GeneralTaskUpdateRecord[];
  deadlineChanges: GeneralTaskDeadlineChangeRecord[];
  activity: AuditLogEntry[];
  permissions: { isAssignee: boolean; canAct: boolean; canSubmit: boolean; canReopen: boolean; canDecline: boolean; canReview: boolean; canManage: boolean };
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

type PendingAction = 'submit' | 'decline' | 'review-approve' | 'review-rework' | 'review-reject' | 'reassign' | 'extend-deadline' | 'edit' | 'delete' | null;

export interface GeneralTaskDetailPanelProps {
  taskId: string;
  // Shown before the title, by the full-page wrapper only.
  back?: ReactNode;
  // Fired once per successful load with (title, a short subtitle) — lets a
  // full-page wrapper (MyTaskDetailView) put the real task title into its
  // own AppShell header without a second fetch.
  onTitleChange?: (title: string, subtitle: string) => void;
  // Fired after any successful mutation (start/submit/review/reassign/
  // deadline change) — lets a caller showing this panel inside a drawer
  // (Task Planner) refresh its own task list to stay in sync.
  onChanged?: () => void;
  // Fired after a successful delete, instead of onChanged (the task no
  // longer exists, so "refresh and keep showing it" doesn't apply) — lets a
  // drawer-based caller (Task Planner) close itself. The full-page wrapper
  // (MyTaskDetailView) has none to pass, so this component falls back to
  // navigating to /my-tasks itself in that case.
  onDeleted?: () => void;
}

// The full GeneralTask detail + workflow-action UI — extracted from what
// used to be MyTaskDetailView's body so the exact same review/reassign/
// deadline-change logic renders identically whether it's reached via the
// full-page /my-tasks/[id] route or Task Planner's slide-over Drawer. Do
// not duplicate this logic anywhere else.
export default function GeneralTaskDetailPanel({ taskId, back, onTitleChange, onChanged, onDeleted }: GeneralTaskDetailPanelProps) {
  const router = useRouter();
  const toast = useToast();
  const [data, setData] = useState<DetailResponse | null>(null);
  const [status, setStatus] = useState('Loading...');
  const [acting, setActing] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [workSummary, setWorkSummary] = useState('');
  const [remark, setRemark] = useState('');
  const [newAssigneeId, setNewAssigneeId] = useState('');
  const [assignableEmployees, setAssignableEmployees] = useState<{ id: string; name: string }[]>([]);
  const [newDeadline, setNewDeadline] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editPriority, setEditPriority] = useState<GeneralTaskPriority>('medium');
  const [editCategory, setEditCategory] = useState('');
  const [editRemarks, setEditRemarks] = useState('');

  async function load() {
    setStatus('Loading...');
    try {
      const response = await fetch(`/api/general-tasks/${taskId}`);
      if (response.status === 404) {
        setStatus('This task could not be found — it may have been deleted, or you may not have access to it.');
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      const body: DetailResponse = await response.json();
      setData(body);
      setStatus('');
      onTitleChange?.(body.task.title, `${GENERAL_TASK_SOURCE_LABEL[body.task.source_module]} task · ${body.task.department_name}`);
    } catch {
      setStatus('Could not load this task.');
    }
  }

  useEffect(() => {
    load();
  }, [taskId]);

  useEffect(() => {
    if (pendingAction === 'reassign' && data) {
      fetch(`/api/departments/${data.task.department_id}/active-employees`)
        .then((r) => (r.ok ? r.json() : []))
        .then((rows: { id: string; name: string }[]) => setAssignableEmployees(rows))
        .catch(() => setAssignableEmployees([]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAction]);

  function startAction(action: PendingAction) {
    setPendingAction(action);
    setWorkSummary('');
    setRemark('');
    setNewAssigneeId('');
    setNewDeadline(data?.task.deadline || '');
    if (action === 'edit' && data) {
      setEditTitle(data.task.title);
      setEditDescription(data.task.description);
      setEditPriority(data.task.priority);
      setEditCategory(data.task.category);
      setEditRemarks(data.task.remarks);
    }
  }

  async function afterMutate() {
    await load();
    onChanged?.();
  }

  async function submitStart() {
    setActing(true);
    try {
      const response = await fetch(`/api/general-tasks/${taskId}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' })
      });
      if (!response.ok) throw new Error(String(response.status));
      await afterMutate();
      toast.success('Task started.');
    } catch {
      toast.error('Could not start this task.');
    } finally {
      setActing(false);
    }
  }

  async function submitReopen() {
    setActing(true);
    try {
      const response = await fetch(`/api/general-tasks/${taskId}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reopen' })
      });
      if (!response.ok) throw new Error(String(response.status));
      await afterMutate();
      toast.success('Task resumed.');
    } catch {
      toast.error('Could not resume this task.');
    } finally {
      setActing(false);
    }
  }

  async function confirmSubmit() {
    if (!workSummary.trim()) return toast.error('A work summary is required.');
    setActing(true);
    try {
      const response = await fetch(`/api/general-tasks/${taskId}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'submit', workSummary: workSummary.trim(), remarks: remark.trim() })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || String(response.status));
      }
      setPendingAction(null);
      await afterMutate();
      toast.success('Task submitted.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not submit this task.');
    } finally {
      setActing(false);
    }
  }

  async function confirmDecline() {
    if (!remark.trim()) return toast.error('A reason is required to deny this task.');
    setActing(true);
    try {
      const response = await fetch(`/api/general-tasks/${taskId}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'decline', remarks: remark.trim() })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || String(response.status));
      }
      setPendingAction(null);
      await afterMutate();
      toast.success('Task denied. The task creator has been notified.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not deny this task.');
    } finally {
      setActing(false);
    }
  }

  async function confirmReview(action: 'approve' | 'rework' | 'reject') {
    if (action !== 'approve' && !remark.trim()) return toast.error('A remark is required.');
    setActing(true);
    try {
      const response = await fetch(`/api/general-tasks/${taskId}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, remark: remark.trim() })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || String(response.status));
      }
      setPendingAction(null);
      await afterMutate();
      toast.success('Review recorded.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not record this review.');
    } finally {
      setActing(false);
    }
  }

  async function confirmReassign() {
    if (!newAssigneeId) return toast.error('Select an employee.');
    if (!remark.trim()) return toast.error('A reason is required.');
    setActing(true);
    try {
      const response = await fetch(`/api/general-tasks/${taskId}/reassign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newAssigneeId, reason: remark.trim() })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || String(response.status));
      }
      setPendingAction(null);
      await afterMutate();
      toast.success('Task assigned.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not assign this task.');
    } finally {
      setActing(false);
    }
  }

  async function confirmExtendDeadline() {
    if (!newDeadline) return toast.error('Select a new deadline.');
    if (!remark.trim()) return toast.error('A remark is required.');
    setActing(true);
    try {
      const response = await fetch(`/api/general-tasks/${taskId}/extend-deadline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newDeadline, remark: remark.trim() })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || String(response.status));
      }
      setPendingAction(null);
      await afterMutate();
      toast.success('Deadline changed.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not change the deadline.');
    } finally {
      setActing(false);
    }
  }

  async function confirmEdit() {
    if (!editTitle.trim()) return toast.error('A title is required.');
    setActing(true);
    try {
      const response = await fetch(`/api/general-tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editTitle.trim(),
          description: editDescription.trim(),
          priority: editPriority,
          category: editCategory.trim(),
          remarks: editRemarks.trim()
        })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || String(response.status));
      }
      setPendingAction(null);
      await afterMutate();
      toast.success('Task details updated.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update this task.');
    } finally {
      setActing(false);
    }
  }

  async function confirmDelete() {
    setActing(true);
    try {
      const response = await fetch(`/api/general-tasks/${taskId}`, { method: 'DELETE' });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || String(response.status));
      }
      toast.success('Task deleted.');
      if (onDeleted) onDeleted();
      else router.push('/my-tasks');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not delete this task.');
      setActing(false);
    }
  }

  if (!data) {
    if (!status || status === 'Loading...') return <>{back && <div className={gt.titleRow}>{back}</div>}<SkeletonDetail panels={3} pairs={6} withTopRow={false} /></>;
    return <>{back && <div className={gt.titleRow}>{back}</div>}<div className={historyStyles.status}>{status}</div></>;
  }

  const { task, updates, deadlineChanges, activity, permissions } = data;

  const OPEN_STATUSES = ['pending', 'in_progress', 'under_review', 'rework_required'];
  const todayStr = new Date().toISOString().slice(0, 10);
  const isOpenTask = OPEN_STATUSES.includes(task.status);
  const dueTag = isOpenTask && task.deadline ? (task.deadline < todayStr ? 'Overdue' : task.deadline === todayStr ? 'Due today' : '') : '';
  const canManageOpen = permissions.canManage && task.status !== 'approved' && task.status !== 'completed' && task.status !== 'cancelled' && task.status !== 'rejected';
  const noActions = !permissions.canAct && !permissions.canSubmit && !permissions.canReopen && !permissions.canDecline && !permissions.canReview && !permissions.canManage;
  const cancelAction = (
    <CommonButton variant="secondary" disabled={acting} onClick={() => setPendingAction(null)}>Cancel</CommonButton>
  );

  return (
    <div className={gt.wrap}>
      {/* ---- Title + labels ---- */}
      <div className={gt.titleRow}>
        {back}
        <h2 className={gt.title}>{task.title}</h2>
        <StatusBadge tone={GENERAL_TASK_STATUS_TONE[task.status]} label={GENERAL_TASK_STATUS_LABEL[task.status]} />
        <PriorityBadge tone={GENERAL_TASK_PRIORITY_TONE[task.priority]} label={GENERAL_TASK_PRIORITY_LABEL[task.priority]} />
        {dueTag && <span className={dueTag === 'Overdue' ? gt.tagDanger : gt.tagWarn}>{dueTag}</span>}
      </div>

      {/* ---- Facts ---- */}
      <section className={gt.summary}>
        <dl className={gt.facts}>
          <div className={gt.fact}><dt>Assigned to</dt><dd>{task.assignee_name || <span className={gt.unassigned}>Unassigned</span>}</dd></div>
          <div className={gt.fact}><dt>Assigned by</dt><dd>{task.created_by || '—'}</dd></div>
          <div className={gt.fact}><dt>Reviewer</dt><dd>{task.reviewer_name || '—'}</dd></div>
          <div className={gt.fact}><dt>Deadline</dt><dd className={dueTag === 'Overdue' ? gt.danger : undefined}>{formatDate(task.deadline)}</dd></div>
          <div className={gt.fact}><dt>Department</dt><dd>{task.department_name || '—'}</dd></div>
          <div className={gt.fact}><dt>Category</dt><dd>{task.category || '—'}</dd></div>
          {task.project_name && <div className={gt.fact}><dt>Project</dt><dd>{task.project_name}</dd></div>}
          {task.tms_project_name && <div className={gt.fact}><dt>TMS project</dt><dd>{task.tms_project_name}</dd></div>}
          {task.source_module && <div className={gt.fact}><dt>From</dt><dd>{GENERAL_TASK_SOURCE_LABEL[task.source_module]}</dd></div>}
        </dl>
        {task.labels.length > 0 && (
          <div className={gt.labels}>
            {task.labels.map((l) => <span key={l} className={gt.label}>{l}</span>)}
          </div>
        )}
      </section>

      <div className={gt.layout}>
        {/* ================= Main ================= */}
        <div className={gt.main}>
          {/* ---- Actions ---- */}
          <section className={`${gt.panel} ${gt.actionPanel}`}>
            <h3 className={gt.panelTitle}>Actions</h3>
            <div className={gt.actions}>
              {permissions.canAct && <CommonButton variant="primary" disabled={acting} onClick={submitStart}>Start Task</CommonButton>}
              {permissions.canSubmit && <CommonButton variant="primary" disabled={acting} onClick={() => startAction('submit')}>Submit</CommonButton>}
              {permissions.canReopen && <CommonButton variant="primary" disabled={acting} onClick={submitReopen}>Resume</CommonButton>}
              {permissions.canReview && (
                <>
                  <CommonButton variant="success" disabled={acting} onClick={() => startAction('review-approve')}>Approve</CommonButton>
                  <CommonButton variant="secondary" disabled={acting} onClick={() => startAction('review-rework')}>Rework Required</CommonButton>
                  <CommonButton variant="secondary" disabled={acting} onClick={() => startAction('review-reject')}>Reject</CommonButton>
                </>
              )}
              {permissions.canDecline && <CommonButton variant="secondary" disabled={acting} onClick={() => startAction('decline')}>Deny Task</CommonButton>}
              {canManageOpen && (
                <>
                  <CommonButton variant="secondary" disabled={acting} onClick={() => startAction('reassign')}>{task.assignee_id ? 'Reassign' : 'Assign'}</CommonButton>
                  <CommonButton variant="secondary" disabled={acting} onClick={() => startAction('extend-deadline')}>Extend Deadline</CommonButton>
                </>
              )}
              {/* Editing details or deleting a mistaken task isn't a workflow
                  transition, so these stay available regardless of status. */}
              {permissions.canManage && (
                <>
                  <span className={gt.grow} />
                  <CommonButton variant="ghost" disabled={acting} onClick={() => startAction('edit')}>Edit Details</CommonButton>
                  <CommonButton variant="ghost" disabled={acting} className={gt.dangerBtn} onClick={() => startAction('delete')}>Delete</CommonButton>
                </>
              )}
              {noActions && <span className={gt.muted}>No action available for you on this task right now.</span>}
            </div>

            {pendingAction === 'submit' && (
              <div className={gt.actionForm}>
                <Textarea rows={2} placeholder="Work summary (required)" value={workSummary} onChange={(e) => setWorkSummary(e.target.value)} />
                <Textarea rows={2} placeholder="Remarks (optional)" value={remark} onChange={(e) => setRemark(e.target.value)} />
                <div className={gt.formButtons}>
                  {cancelAction}
                  <CommonButton variant="primary" disabled={acting} onClick={confirmSubmit}>{acting ? 'Saving…' : 'Confirm Submit'}</CommonButton>
                </div>
              </div>
            )}

            {pendingAction === 'decline' && (
              <div className={gt.actionForm}>
                <Textarea rows={2} placeholder="Why are you denying this task? (required)" value={remark} onChange={(e) => setRemark(e.target.value)} />
                <span className={gt.muted}>This goes back to whoever created the task, with your reason, so they can reassign it.</span>
                <div className={gt.formButtons}>
                  {cancelAction}
                  <CommonButton variant="primary" disabled={acting} onClick={confirmDecline}>{acting ? 'Saving…' : 'Confirm Deny'}</CommonButton>
                </div>
              </div>
            )}

            {(pendingAction === 'review-approve' || pendingAction === 'review-rework' || pendingAction === 'review-reject') && (
              <div className={gt.actionForm}>
                <Textarea
                  rows={2}
                  placeholder={pendingAction === 'review-approve' ? 'Remark (optional)' : 'Remark (required)'}
                  value={remark}
                  onChange={(e) => setRemark(e.target.value)}
                />
                <div className={gt.formButtons}>
                  {cancelAction}
                  <CommonButton
                    variant={pendingAction === 'review-approve' ? 'success' : pendingAction === 'review-reject' ? 'destructive' : 'primary'}
                    disabled={acting}
                    onClick={() => confirmReview(pendingAction === 'review-approve' ? 'approve' : pendingAction === 'review-rework' ? 'rework' : 'reject')}
                  >
                    {acting ? 'Saving…' : pendingAction === 'review-approve' ? 'Confirm Approve' : pendingAction === 'review-rework' ? 'Send for Rework' : 'Confirm Reject'}
                  </CommonButton>
                </div>
              </div>
            )}

            {pendingAction === 'reassign' && (
              <div className={gt.actionForm}>
                <Select value={newAssigneeId} onChange={(e) => setNewAssigneeId(e.target.value)}>
                  <option value="">Select employee</option>
                  {assignableEmployees.filter((e) => e.id !== task.assignee_id).map((e) => (
                    <option key={e.id} value={e.id}>{e.name}</option>
                  ))}
                </Select>
                <Textarea rows={2} placeholder="Reason (required)" value={remark} onChange={(e) => setRemark(e.target.value)} />
                <div className={gt.formButtons}>
                  {cancelAction}
                  <CommonButton variant="primary" disabled={acting} onClick={confirmReassign}>{acting ? 'Saving…' : 'Confirm'}</CommonButton>
                </div>
              </div>
            )}

            {pendingAction === 'extend-deadline' && (
              <div className={gt.actionForm}>
                <label className={gt.inlineField}>
                  <span>New deadline</span>
                  <input type="date" className={calcStyles.formControl} min={task.deadline} value={newDeadline} onChange={(e) => setNewDeadline(e.target.value)} />
                </label>
                <Textarea rows={2} placeholder="Reason (required)" value={remark} onChange={(e) => setRemark(e.target.value)} />
                <div className={gt.formButtons}>
                  {cancelAction}
                  <CommonButton variant="primary" disabled={acting} onClick={confirmExtendDeadline}>{acting ? 'Saving…' : 'Confirm'}</CommonButton>
                </div>
              </div>
            )}

            {pendingAction === 'edit' && (
              <div className={gt.actionForm}>
                <input className={calcStyles.formControl} placeholder="Title (required)" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
                <Textarea rows={3} placeholder="Description" value={editDescription} onChange={(e) => setEditDescription(e.target.value)} />
                <div className={gt.twoCol}>
                  <Select value={editPriority} onChange={(e) => setEditPriority(e.target.value as GeneralTaskPriority)}>
                    {(['low', 'medium', 'high', 'critical'] as GeneralTaskPriority[]).map((p) => (
                      <option key={p} value={p}>{GENERAL_TASK_PRIORITY_LABEL[p]}</option>
                    ))}
                  </Select>
                  <input className={calcStyles.formControl} placeholder="Category" value={editCategory} onChange={(e) => setEditCategory(e.target.value)} />
                </div>
                <Textarea rows={2} placeholder="Remarks" value={editRemarks} onChange={(e) => setEditRemarks(e.target.value)} />
                <div className={gt.formButtons}>
                  {cancelAction}
                  <CommonButton variant="primary" disabled={acting} onClick={confirmEdit}>{acting ? 'Saving…' : 'Save Changes'}</CommonButton>
                </div>
              </div>
            )}

            {pendingAction === 'delete' && (
              <div className={`${gt.actionForm} ${gt.actionFormDanger}`}>
                <span className={gt.text}>
                  Delete &ldquo;{task.title}&rdquo;? This removes it from everyone&rsquo;s task list — assignee and reviewer included. This can&rsquo;t be undone from here.
                </span>
                <div className={gt.formButtons}>
                  {cancelAction}
                  <CommonButton variant="destructive" disabled={acting} onClick={confirmDelete}>{acting ? 'Deleting…' : 'Confirm Delete'}</CommonButton>
                </div>
              </div>
            )}
          </section>

          {/* ---- Description ---- */}
          <section className={gt.panel}>
            <h3 className={gt.panelTitle}>Description</h3>
            <p className={task.description ? gt.text : gt.muted}>{task.description || 'No description provided.'}</p>
            {task.remarks && (
              <>
                <h3 className={gt.panelTitle}>Remarks</h3>
                <p className={gt.text}>{task.remarks}</p>
              </>
            )}
          </section>

          {/* ---- Progress & submissions ---- */}
          <section className={gt.panel}>
            <h3 className={gt.panelTitle}>Progress &amp; submissions <span className={gt.count}>{updates.length}</span></h3>
            {updates.length === 0 ? (
              <p className={gt.muted}>No updates yet.</p>
            ) : (
              <ol className={gt.timeline}>
                {updates.map((u) => (
                  <li key={u.id} className={gt.tlItem}>
                    <span className={gt.tlDot} aria-hidden="true" />
                    <div className={gt.tlBody}>
                      <span className={gt.tlStatus}>{GENERAL_TASK_STATUS_LABEL[u.statusAtUpdate]}</span>
                      {u.workSummary && <p className={gt.text}>{u.workSummary}</p>}
                      {u.remarks && <p className={gt.tlNote}>{u.remarks}</p>}
                      <span className={gt.tlMeta}>{u.updatedByName || u.updatedByUsername} · {formatDateTime(u.createdAt)}</span>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        {/* ================= Side ================= */}
        <aside className={gt.side}>
          {deadlineChanges.length > 0 && (
            <section className={gt.panel}>
              <h3 className={gt.panelTitle}>Deadline history <span className={gt.count}>{deadlineChanges.length}</span></h3>
              <ul className={gt.list}>
                {deadlineChanges.map((d) => (
                  <li key={d.id} className={gt.listItem}>
                    <span className={gt.change}>{formatDate(d.previousDeadline)} <span aria-hidden="true">→</span> <strong>{formatDate(d.newDeadline)}</strong></span>
                    {d.remark && <p className={gt.tlNote}>{d.remark}</p>}
                    <span className={gt.tlMeta}>{d.changedByName} · {formatDateTime(d.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className={gt.panel}>
            <h3 className={gt.panelTitle}>Activity <span className={gt.count}>{activity.length}</span></h3>
            <div className={gt.activityScroll}>
              <ActivityTimeline entries={activity.map((a) => ({ id: a.id, label: a.action, by: a.by, at: a.at }))} empty="No activity recorded yet." />
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
