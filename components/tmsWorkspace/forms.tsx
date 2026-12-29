'use client';

import { useState } from 'react';
import Modal, { ModalCancelButton, ModalOkButton } from '@/components/ui/Modal';
import Dropdown from '@/components/ui/Dropdown';
import {
  PRIORITIES,
  PRIORITY_LABEL,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABEL,
  TASK_STATUSES,
  TASK_STATUS_LABEL,
  addDays,
  parseTags,
  todayIso,
  type Employee,
  type Priority,
  type Project,
  type ProjectStatus,
  type Task,
  type TaskStatus
} from './data';
import { workspaceActions, type ProjectInput, type TaskInput } from './store';
import s from './workspace.module.css';

type Errors = Record<string, string>;

function FieldError({ msg }: { msg?: string }) {
  return msg ? <span className={s.fieldError}>{msg}</span> : null;
}

/** Create a project, or edit one. */
export function ProjectFormModal({
  project,
  employees,
  actor,
  onClose,
  onSaved
}: {
  project?: Project | null;
  employees: Employee[];
  actor: string;
  onClose: () => void;
  onSaved: (project: Project | null, message: string) => void;
}) {
  const today = todayIso();
  const [name, setName] = useState(project?.name ?? '');
  const [client, setClient] = useState(project?.client ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [ownerId, setOwnerId] = useState(project?.ownerId ?? employees[0]?.id ?? '');
  const [memberIds, setMemberIds] = useState<string[]>(project?.memberIds ?? []);
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? 'planning');
  const [priority, setPriority] = useState<Priority>(project?.priority ?? 'medium');
  const [startDate, setStartDate] = useState(project?.startDate ?? today);
  const [endDate, setEndDate] = useState(project?.endDate ?? addDays(today, 30));
  const [tags, setTags] = useState((project?.tags ?? []).join(', '));
  const [errors, setErrors] = useState<Errors>({});

  function save() {
    const e: Errors = {};
    if (name.trim().length < 3) e.name = 'Give the project a name (at least 3 characters).';
    if (!ownerId) e.owner = 'Choose the project owner.';
    if (!startDate) e.start = 'Choose a start date.';
    if (!endDate) e.end = 'Choose an end date.';
    if (startDate && endDate && endDate < startDate) e.end = 'The end date is before the start date.';
    setErrors(e);
    if (Object.keys(e).length) return;
    const input: ProjectInput = {
      name: name.trim(),
      client: client.trim(),
      description: description.trim(),
      ownerId,
      memberIds,
      status,
      priority,
      startDate,
      endDate,
      tags: parseTags(tags)
    };
    if (project) {
      workspaceActions.updateProject(project.id, input, actor);
      onSaved(project, 'Project updated');
    } else {
      onSaved(workspaceActions.createProject(input, actor), 'Project created');
    }
  }

  return (
    <Modal
      title={project ? 'Edit project' : 'New project'}
      ariaLabel={project ? 'Edit project' : 'New project'}
      onClose={onClose}
      size="wide"
      footer={
        <>
          <ModalCancelButton onClick={onClose}>Cancel</ModalCancelButton>
          <ModalOkButton onClick={save}>{project ? 'Save changes' : 'Create project'}</ModalOkButton>
        </>
      }
    >
      <div className={s.form}>
        <div className={s.formGrid}>
          <label className={`${s.field} ${s.full}`} data-invalid={Boolean(errors.name)}>
            Project name *
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="e.g. Warehouse AMR Fleet Rollout" autoFocus />
            <FieldError msg={errors.name} />
          </label>
          <label className={s.field}>
            Client
            <input value={client} onChange={(e) => setClient(e.target.value)} maxLength={120} placeholder="Client or internal team" />
          </label>
          <div className={s.field}>
            Owner *
            <Dropdown<string>
              value={ownerId}
              onChange={(v) => setOwnerId(v)}
              options={employees.map((x) => ({ value: x.id, label: x.name, description: x.title }))}
              searchable
              fullWidth
              ariaLabel="Owner"
            />
            <FieldError msg={errors.owner} />
          </div>
          <label className={s.field}>
            Status
            <select value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus)}>
              {PROJECT_STATUSES.map((v) => <option key={v} value={v}>{PROJECT_STATUS_LABEL[v]}</option>)}
            </select>
          </label>
          <label className={s.field}>
            Priority
            <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              {PRIORITIES.map((v) => <option key={v} value={v}>{PRIORITY_LABEL[v]}</option>)}
            </select>
          </label>
          <label className={s.field} data-invalid={Boolean(errors.start)}>
            Start date *
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            <FieldError msg={errors.start} />
          </label>
          <label className={s.field} data-invalid={Boolean(errors.end)}>
            End date *
            <input type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />
            <FieldError msg={errors.end} />
          </label>
          <div className={`${s.field} ${s.full}`}>
            Team members
            <Dropdown
              multiselect
              searchable
              value={memberIds}
              onChange={setMemberIds}
              options={employees.map((x) => ({ value: x.id, label: x.name, description: `${x.title} · ${x.department}` }))}
              placeholder="Choose team members"
              fullWidth
              ariaLabel="Team members"
            />
            <span className={s.hint}>The owner is always on the team.</span>
          </div>
          <label className={`${s.field} ${s.full}`}>
            Description
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={3000} rows={3} placeholder="Scope, goals and anything the team should know" />
          </label>
          <label className={`${s.field} ${s.full}`}>
            Tags
            <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Comma separated, e.g. Robotics, Warehouse" />
          </label>
        </div>
      </div>
    </Modal>
  );
}

/** Create a task in a project, or edit one. */
export function TaskFormModal({
  projectId,
  task,
  employees,
  actor,
  defaults,
  onClose,
  onSaved
}: {
  projectId: string;
  task?: Task | null;
  employees: Employee[];
  actor: string;
  defaults?: Partial<Pick<Task, 'status' | 'startDate' | 'dueDate'>>;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const today = todayIso();
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [assigneeId, setAssigneeId] = useState(task?.assigneeId ?? '');
  const [startDate, setStartDate] = useState(task?.startDate ?? defaults?.startDate ?? today);
  const [dueDate, setDueDate] = useState(task?.dueDate ?? defaults?.dueDate ?? addDays(today, 7));
  const [priority, setPriority] = useState<Priority>(task?.priority ?? 'medium');
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? defaults?.status ?? 'open');
  const [tags, setTags] = useState((task?.tags ?? []).join(', '));
  const [errors, setErrors] = useState<Errors>({});

  function save() {
    const e: Errors = {};
    if (title.trim().length < 2) e.title = 'Give the task a title.';
    if (!startDate) e.start = 'Choose a start date.';
    if (!dueDate) e.due = 'Choose a due date.';
    if (startDate && dueDate && dueDate < startDate) e.due = 'The due date is before the start date.';
    setErrors(e);
    if (Object.keys(e).length) return;
    const input: TaskInput = { title: title.trim(), description: description.trim(), assigneeId: assigneeId || null, startDate, dueDate, priority, status, tags: parseTags(tags) };
    if (task) {
      workspaceActions.updateTask(task.id, input, actor);
      onSaved('Task updated');
    } else {
      workspaceActions.createTask(projectId, input, actor);
      onSaved('Task created');
    }
  }

  return (
    <Modal
      title={task ? `Edit ${task.key}` : 'New task'}
      ariaLabel={task ? 'Edit task' : 'New task'}
      onClose={onClose}
      size="wide"
      footer={
        <>
          <ModalCancelButton onClick={onClose}>Cancel</ModalCancelButton>
          <ModalOkButton onClick={save}>{task ? 'Save changes' : 'Create task'}</ModalOkButton>
        </>
      }
    >
      <div className={s.form}>
        <div className={s.formGrid}>
          <label className={`${s.field} ${s.full}`} data-invalid={Boolean(errors.title)}>
            Title *
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="What needs to be done" autoFocus />
            <FieldError msg={errors.title} />
          </label>
          <label className={`${s.field} ${s.full}`}>
            Description
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} rows={3} />
          </label>
          <div className={s.field}>
            Assignee
            <Dropdown<string>
              value={assigneeId}
              onChange={(v) => setAssigneeId(v)}
              options={employees.map((x) => ({ value: x.id, label: x.name, description: x.title }))}
              placeholder="Unassigned"
              clearable
              searchable
              fullWidth
              ariaLabel="Assignee"
            />
          </div>
          <label className={s.field}>
            Status
            <select value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)}>
              {TASK_STATUSES.map((v) => <option key={v} value={v}>{TASK_STATUS_LABEL[v]}</option>)}
            </select>
          </label>
          <label className={s.field} data-invalid={Boolean(errors.start)}>
            Start date *
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            <FieldError msg={errors.start} />
          </label>
          <label className={s.field} data-invalid={Boolean(errors.due)}>
            Due date *
            <input type="date" value={dueDate} min={startDate} onChange={(e) => setDueDate(e.target.value)} />
            <FieldError msg={errors.due} />
          </label>
          <label className={s.field}>
            Priority
            <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              {PRIORITIES.map((v) => <option key={v} value={v}>{PRIORITY_LABEL[v]}</option>)}
            </select>
          </label>
          <label className={s.field}>
            Tags
            <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Comma separated" />
          </label>
        </div>
      </div>
    </Modal>
  );
}
