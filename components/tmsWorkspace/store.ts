'use client';

import { useSyncExternalStore } from 'react';
import {
  PROJECT_COLORS,
  TASK_STATUS_LABEL,
  buildSeedState,
  uid,
  type Activity,
  type Project,
  type Task,
  type TaskStatus,
  type WorkspaceState
} from './data';

// The TMS → Projects demo store: one JSON document in localStorage, read
// through useSyncExternalStore so every screen re-renders on a change (also
// from another tab, via the storage event). No API, no database.

const STORAGE_KEY = 'matrixiq.tms.projectsDemo.v1';
const CHANGE_EVENT = 'matrixiq:tms-projects-demo';

let cache: WorkspaceState | null = null;

function read(): WorkspaceState {
  if (cache) return cache;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as WorkspaceState) : null;
    if (parsed && parsed.version === 1 && Array.isArray(parsed.projects) && Array.isArray(parsed.tasks)) {
      cache = parsed;
      return cache;
    }
  } catch {
    // Unreadable or blocked storage: start again from the sample data.
  }
  cache = buildSeedState();
  persist(cache);
  return cache;
}

function persist(state: WorkspaceState) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage full or disabled: the change still lives for this session.
  }
}

function write(next: WorkspaceState) {
  cache = next;
  persist(next);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY) return;
    cache = null;
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** The whole workspace; null while rendering on the server (localStorage is browser-only). */
export function useWorkspace(): WorkspaceState | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

function update(fn: (s: WorkspaceState) => WorkspaceState) {
  write(fn(read()));
}

const now = () => new Date().toISOString();

function logged(s: WorkspaceState, entry: Omit<Activity, 'id' | 'at'>): Activity[] {
  return [{ ...entry, id: uid('act'), at: now() }, ...s.activities].slice(0, 1000);
}

export type ProjectInput = Pick<Project, 'name' | 'description' | 'client' | 'ownerId' | 'memberIds' | 'status' | 'priority' | 'startDate' | 'endDate' | 'tags'>;
export type TaskInput = Pick<Task, 'title' | 'description' | 'assigneeId' | 'startDate' | 'dueDate' | 'priority' | 'status' | 'tags'>;

export const workspaceActions = {
  createProject(input: ProjectInput, actor: string): Project {
    let created!: Project;
    update((s) => {
      const n = s.counters.project + 1;
      const at = now();
      created = {
        ...input,
        memberIds: [...new Set([input.ownerId, ...input.memberIds])],
        id: uid('prj'),
        code: `PRJ-${n}`,
        color: PROJECT_COLORS[s.projects.length % PROJECT_COLORS.length],
        createdAt: at,
        updatedAt: at
      };
      return {
        ...s,
        projects: [created, ...s.projects],
        counters: { ...s.counters, project: n },
        activities: logged(s, { projectId: created.id, taskId: null, actor, text: `created the project ${created.name}` })
      };
    });
    return created;
  },

  updateProject(id: string, patch: Partial<ProjectInput>, actor: string, note?: string) {
    update((s) => {
      const before = s.projects.find((p) => p.id === id);
      if (!before) return s;
      const after: Project = { ...before, ...patch, updatedAt: now() };
      after.memberIds = [...new Set([after.ownerId, ...after.memberIds])];
      const text = note ?? (patch.status && patch.status !== before.status ? `changed the project status to ${patch.status.replace('_', ' ')}` : 'updated the project details');
      return { ...s, projects: s.projects.map((p) => (p.id === id ? after : p)), activities: logged(s, { projectId: id, taskId: null, actor, text }) };
    });
  },

  deleteProject(id: string) {
    update((s) => ({
      ...s,
      projects: s.projects.filter((p) => p.id !== id),
      tasks: s.tasks.filter((t) => t.projectId !== id),
      activities: s.activities.filter((a) => a.projectId !== id)
    }));
  },

  createTask(projectId: string, input: TaskInput, actor: string): Task | null {
    let created: Task | null = null;
    update((s) => {
      const project = s.projects.find((p) => p.id === projectId);
      if (!project) return s;
      const n = s.counters.task + 1;
      const inProject = s.tasks.filter((t) => t.projectId === projectId);
      const at = now();
      const task: Task = {
        ...input,
        id: uid('tsk'),
        projectId,
        key: `${project.code}-T${inProject.length + 1}`,
        subtasks: [],
        comments: [],
        order: inProject.reduce((m, t) => Math.max(m, t.order), -1) + 1,
        createdAt: at,
        updatedAt: at
      };
      created = task;
      return {
        ...s,
        tasks: [...s.tasks, task],
        counters: { ...s.counters, task: n },
        activities: logged(s, { projectId, taskId: task.id, actor, text: `added the task ${task.title}` })
      };
    });
    return created;
  },

  updateTask(id: string, patch: Partial<TaskInput>, actor: string) {
    update((s) => {
      const before = s.tasks.find((t) => t.id === id);
      if (!before) return s;
      const after: Task = { ...before, ...patch, updatedAt: now() };
      const text =
        patch.status && patch.status !== before.status
          ? patch.status === 'completed'
            ? `completed ${after.title}`
            : `moved ${after.title} to ${TASK_STATUS_LABEL[patch.status]}`
          : `updated ${after.title}`;
      return { ...s, tasks: s.tasks.map((t) => (t.id === id ? after : t)), activities: logged(s, { projectId: before.projectId, taskId: id, actor, text }) };
    });
  },

  /** Kanban drop: put the task in `status`, just before `beforeId` (or last). */
  moveTask(id: string, status: TaskStatus, beforeId: string | null, actor: string) {
    update((s) => {
      const task = s.tasks.find((t) => t.id === id);
      if (!task) return s;
      const column = s.tasks
        .filter((t) => t.projectId === task.projectId && t.status === status && t.id !== id)
        .sort((a, b) => a.order - b.order);
      const at = beforeId ? Math.max(0, column.findIndex((t) => t.id === beforeId)) : column.length;
      const ordered = [...column.slice(0, at), { ...task, status }, ...column.slice(at)];
      const orderOf = new Map(ordered.map((t, i) => [t.id, i]));
      const changed = task.status !== status;
      const stamp = now();
      return {
        ...s,
        tasks: s.tasks.map((t) => (orderOf.has(t.id) ? { ...t, status: t.id === id ? status : t.status, order: orderOf.get(t.id) as number, updatedAt: t.id === id ? stamp : t.updatedAt } : t)),
        activities: changed
          ? logged(s, { projectId: task.projectId, taskId: id, actor, text: status === 'completed' ? `completed ${task.title}` : `moved ${task.title} to ${TASK_STATUS_LABEL[status]}` })
          : s.activities
      };
    });
  },

  deleteTask(id: string, actor: string) {
    update((s) => {
      const task = s.tasks.find((t) => t.id === id);
      if (!task) return s;
      return {
        ...s,
        tasks: s.tasks.filter((t) => t.id !== id),
        activities: logged(s, { projectId: task.projectId, taskId: null, actor, text: `deleted the task ${task.title}` })
      };
    });
  },

  addSubtask(taskId: string, title: string) {
    update((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, subtasks: [...t.subtasks, { id: uid('sub'), title, done: false }], updatedAt: now() } : t)) }));
  },

  toggleSubtask(taskId: string, subId: string) {
    update((s) => ({
      ...s,
      tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, subtasks: t.subtasks.map((x) => (x.id === subId ? { ...x, done: !x.done } : x)), updatedAt: now() } : t))
    }));
  },

  deleteSubtask(taskId: string, subId: string) {
    update((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, subtasks: t.subtasks.filter((x) => x.id !== subId), updatedAt: now() } : t)) }));
  },

  addComment(taskId: string, body: string, actor: string) {
    update((s) => {
      const task = s.tasks.find((t) => t.id === taskId);
      if (!task) return s;
      return {
        ...s,
        tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, comments: [...t.comments, { id: uid('cmt'), author: actor, body, at: now() }], updatedAt: now() } : t)),
        activities: logged(s, { projectId: task.projectId, taskId, actor, text: `commented on ${task.title}` })
      };
    });
  },

  deleteComment(taskId: string, commentId: string) {
    update((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, comments: t.comments.filter((c) => c.id !== commentId) } : t)) }));
  },

  /** Throws away every change and reloads the sample data. */
  resetDemo() {
    write(buildSeedState());
  }
};
