'use client';

import { useState } from 'react';
import { CalendarDays, CheckSquare, MessageSquare, Plus } from 'lucide-react';
import { TASK_STATUSES, TASK_STATUS_LABEL, formatShortDay, isTaskOverdue, type Employee, type Task, type TaskStatus } from './data';
import { workspaceActions } from './store';
import { Avatar, PriorityLabel, STATUS_COLOR, Tags } from './ui';
import s from './workspace.module.css';

/** Kanban: one column per status; drag a card to move it (HTML5 drag and drop, no extra library). */
export default function BoardTab({
  tasks,
  employees,
  actor,
  canQuickAdd,
  onOpen,
  onQuickAdd
}: {
  tasks: Task[];
  employees: Employee[];
  actor: string;
  canQuickAdd: boolean;
  onOpen: (t: Task) => void;
  onQuickAdd: (status: TaskStatus, title: string) => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<{ status: TaskStatus; beforeId: string | null } | null>(null);
  const [adding, setAdding] = useState<TaskStatus | null>(null);
  const [title, setTitle] = useState('');
  const emp = (id: string | null) => employees.find((e) => e.id === id);

  function drop(status: TaskStatus, beforeId: string | null) {
    if (dragId && beforeId !== dragId) workspaceActions.moveTask(dragId, status, beforeId, actor);
    setDragId(null);
    setOver(null);
  }

  function submitQuick(status: TaskStatus) {
    const t = title.trim();
    if (t) onQuickAdd(status, t);
    setTitle('');
    setAdding(null);
  }

  return (
    <div className={s.board}>
      {TASK_STATUSES.map((status) => {
        const column = tasks.filter((t) => t.status === status).sort((a, b) => a.order - b.order);
        return (
          <section
            key={status}
            className={`${s.column} ${over?.status === status && dragId ? s.columnOver : ''}`}
            aria-label={`${TASK_STATUS_LABEL[status]} column`}
            onDragOver={(e) => {
              if (!dragId) return;
              e.preventDefault();
              if (over?.status !== status || over.beforeId !== null) {
                // Over the column but not over a card: drop at the end.
                if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.columnBody) setOver({ status, beforeId: null });
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              drop(status, over?.status === status ? over.beforeId : null);
            }}
          >
            <header className={s.columnHead}>
              <span className={s.columnTitle}>
                <i className={s.dot} style={{ background: STATUS_COLOR[status] }} aria-hidden /> {TASK_STATUS_LABEL[status]}
              </span>
              <span className={s.columnCount}>{column.length}</span>
            </header>
            <div className={s.columnBody} data-column-body="1">
              {column.map((t) => {
                const a = emp(t.assigneeId);
                const doneSubs = t.subtasks.filter((x) => x.done).length;
                return (
                  <article
                    key={t.id}
                    draggable
                    tabIndex={0}
                    className={`${s.taskCard} ${dragId === t.id ? s.dragging : ''} ${over?.beforeId === t.id && dragId !== t.id ? s.dropBefore : ''}`}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', t.id);
                      setDragId(t.id);
                    }}
                    onDragEnd={() => {
                      setDragId(null);
                      setOver(null);
                    }}
                    onDragOver={(e) => {
                      if (!dragId) return;
                      e.preventDefault();
                      e.stopPropagation();
                      if (over?.beforeId !== t.id) setOver({ status, beforeId: t.id });
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      drop(status, t.id);
                    }}
                    onClick={() => onOpen(t)}
                    onKeyDown={(e) => e.key === 'Enter' && onOpen(t)}
                    aria-label={`${t.key} ${t.title}`}
                  >
                    <div className={s.taskCardFoot}>
                      <span className={s.rowKey}>{t.key}</span>
                      <PriorityLabel priority={t.priority} />
                    </div>
                    <div className={`${s.taskCardTitle} ${t.status === 'completed' ? s.done : ''}`}>{t.title}</div>
                    <Tags tags={t.tags.slice(0, 3)} />
                    <div className={s.taskCardFoot}>
                      <span style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>
                        <span style={{ display: 'inline-flex', gap: 3, alignItems: 'center', color: isTaskOverdue(t) ? 'var(--mx-danger, #dc2626)' : undefined, fontWeight: isTaskOverdue(t) ? 600 : undefined }}>
                          <CalendarDays size={12} aria-hidden /> {formatShortDay(t.dueDate)}
                        </span>
                        {t.subtasks.length ? (
                          <span style={{ display: 'inline-flex', gap: 3, alignItems: 'center' }}>
                            <CheckSquare size={12} aria-hidden /> {doneSubs}/{t.subtasks.length}
                          </span>
                        ) : null}
                        {t.comments.length ? (
                          <span style={{ display: 'inline-flex', gap: 3, alignItems: 'center' }}>
                            <MessageSquare size={12} aria-hidden /> {t.comments.length}
                          </span>
                        ) : null}
                      </span>
                      {a ? <Avatar name={a.name} size={22} /> : <span className={s.muted}>Unassigned</span>}
                    </div>
                  </article>
                );
              })}
              {!column.length && !dragId ? <p className={s.muted} style={{ textAlign: 'center', padding: '12px 0' }}>No tasks</p> : null}
            </div>
            {canQuickAdd ? (
              adding === status ? (
                <form
                  className={s.quickAdd}
                  onSubmit={(e) => {
                    e.preventDefault();
                    submitQuick(status);
                  }}
                >
                  <input
                    autoFocus
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    onBlur={() => submitQuick(status)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setTitle('');
                        setAdding(null);
                      }
                    }}
                    placeholder="Task title, then Enter"
                    maxLength={200}
                    aria-label={`New task in ${TASK_STATUS_LABEL[status]}`}
                  />
                </form>
              ) : (
                <button type="button" className={s.addInColumn} onClick={() => setAdding(status)}>
                  <Plus size={12} aria-hidden /> Add task
                </button>
              )
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
