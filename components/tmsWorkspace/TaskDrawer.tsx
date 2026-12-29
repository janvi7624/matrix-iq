'use client';

import { useState } from 'react';
import { Pencil, Trash2, X } from 'lucide-react';
import Drawer from '@/components/ui/Drawer';
import CommonButton from '@/components/ui/CommonButton';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import {
  PRIORITIES,
  PRIORITY_LABEL,
  TASK_STATUSES,
  TASK_STATUS_LABEL,
  formatDay,
  isTaskOverdue,
  relativeTime,
  type Employee,
  type Priority,
  type Task,
  type TaskStatus
} from './data';
import { workspaceActions } from './store';
import { Avatar, Overdue, Progress, Tags, TaskStatusPill } from './ui';
import s from './workspace.module.css';

/** One task: quick changes, description, subtasks and comments. */
export default function TaskDrawer({
  task,
  employees,
  projectName,
  actor,
  onClose,
  onEdit,
  onDeleted
}: {
  task: Task;
  employees: Employee[];
  projectName: string;
  actor: string;
  onClose: () => void;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const confirm = useConfirm();
  const [subtask, setSubtask] = useState('');
  const [comment, setComment] = useState('');
  const doneSubs = task.subtasks.filter((x) => x.done).length;

  async function remove() {
    if (!(await confirm({ title: 'Delete task', message: `Delete “${task.title}”? Its subtasks and comments go with it.`, confirmLabel: 'Delete', danger: true }))) return;
    workspaceActions.deleteTask(task.id, actor);
    onDeleted();
  }

  function addSubtask() {
    const title = subtask.trim();
    if (!title) return;
    workspaceActions.addSubtask(task.id, title);
    setSubtask('');
  }

  function addComment() {
    const body = comment.trim();
    if (!body) return;
    workspaceActions.addComment(task.id, body, actor);
    setComment('');
  }

  return (
    <Drawer
      title={
        <span>
          <span className={s.rowKey}>{task.key}</span>
          <br />
          {task.title}
        </span>
      }
      ariaLabel={`Task ${task.title}`}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <CommonButton size="sm" variant="destructive" leadingIcon={<Trash2 size={14} />} onClick={remove}>Delete</CommonButton>
          <span style={{ flex: 1 }} />
          <CommonButton size="sm" variant="outlined" leadingIcon={<Pencil size={14} />} onClick={onEdit}>Edit task</CommonButton>
        </>
      }
    >
      <div>
        <section className={s.drawerSection}>
          <div className={s.toolbar}>
            <TaskStatusPill status={task.status} />
            {isTaskOverdue(task) ? <Overdue /> : null}
            <span className={s.muted}>in {projectName}</span>
          </div>
          <div className={s.quickGrid}>
            <label>
              Status
              <select value={task.status} onChange={(e) => workspaceActions.updateTask(task.id, { status: e.target.value as TaskStatus }, actor)}>
                {TASK_STATUSES.map((v) => <option key={v} value={v}>{TASK_STATUS_LABEL[v]}</option>)}
              </select>
            </label>
            <label>
              Priority
              <select value={task.priority} onChange={(e) => workspaceActions.updateTask(task.id, { priority: e.target.value as Priority }, actor)}>
                {PRIORITIES.map((v) => <option key={v} value={v}>{PRIORITY_LABEL[v]}</option>)}
              </select>
            </label>
            <label>
              Assignee
              <select value={task.assigneeId ?? ''} onChange={(e) => workspaceActions.updateTask(task.id, { assigneeId: e.target.value || null }, actor)}>
                <option value="">Unassigned</option>
                {employees.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
            <label>
              Due date
              <input
                type="date"
                value={task.dueDate}
                min={task.startDate}
                onChange={(e) => e.target.value && e.target.value >= task.startDate && workspaceActions.updateTask(task.id, { dueDate: e.target.value }, actor)}
              />
            </label>
          </div>
          <dl className={s.kv}>
            <dt>Start</dt>
            <dd>{formatDay(task.startDate)}</dd>
            <dt>Due</dt>
            <dd>{formatDay(task.dueDate)}</dd>
            <dt>Tags</dt>
            <dd>{task.tags.length ? <Tags tags={task.tags} /> : <span className={s.muted}>None</span>}</dd>
            <dt>Updated</dt>
            <dd>{relativeTime(task.updatedAt)}</dd>
          </dl>
        </section>

        <section className={s.drawerSection}>
          <div className={s.sectionLabel}>Description</div>
          {task.description ? <p className={s.prose}>{task.description}</p> : <p className={s.muted}>No description. Use Edit task to add one.</p>}
        </section>

        <section className={s.drawerSection}>
          <div className={s.sectionLabel}>
            <span>Subtasks {task.subtasks.length ? `(${doneSubs}/${task.subtasks.length})` : ''}</span>
          </div>
          {task.subtasks.length ? <Progress value={(doneSubs / task.subtasks.length) * 100} color="#16a34a" /> : null}
          {task.subtasks.map((x) => (
            <div key={x.id} className={s.subtask}>
              <label>
                <input type="checkbox" className={s.listCheck} checked={x.done} onChange={() => workspaceActions.toggleSubtask(task.id, x.id)} />
                <span className={x.done ? s.done : undefined}>{x.title}</span>
              </label>
              <button type="button" className={`${s.iconBtn} ${s.iconBtnDanger}`} aria-label={`Remove subtask ${x.title}`} onClick={() => workspaceActions.deleteSubtask(task.id, x.id)}>
                <X size={14} />
              </button>
            </div>
          ))}
          <form
            className={s.inlineAdd}
            onSubmit={(e) => {
              e.preventDefault();
              addSubtask();
            }}
          >
            <input value={subtask} onChange={(e) => setSubtask(e.target.value)} placeholder="Add a subtask" maxLength={200} aria-label="New subtask" />
            <CommonButton size="sm" variant="outlined" type="submit" disabled={!subtask.trim()}>Add</CommonButton>
          </form>
        </section>

        <section className={s.drawerSection}>
          <div className={s.sectionLabel}>Comments ({task.comments.length})</div>
          {task.comments.map((c) => (
            <div key={c.id} className={s.comment}>
              <Avatar name={c.author} size={28} />
              <div>
                <div className={s.commentHead}>
                  <strong>{c.author}</strong>
                  <span className={s.muted}>{relativeTime(c.at)}</span>
                  {c.author === actor ? (
                    <button type="button" className={`${s.linkBtn} ${s.dangerLink}`} onClick={() => workspaceActions.deleteComment(task.id, c.id)}>Delete</button>
                  ) : null}
                </div>
                <p className={s.prose}>{c.body}</p>
              </div>
            </div>
          ))}
          <form
            className={s.inlineAdd}
            style={{ alignItems: 'flex-end' }}
            onSubmit={(e) => {
              e.preventDefault();
              addComment();
            }}
          >
            <textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Write a comment" maxLength={2000} aria-label="New comment" />
            <CommonButton size="sm" variant="primary" type="submit" disabled={!comment.trim()}>Comment</CommonButton>
          </form>
        </section>
      </div>
    </Drawer>
  );
}
