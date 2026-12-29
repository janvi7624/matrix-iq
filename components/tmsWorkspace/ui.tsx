'use client';

import { AlertCircle, ChevronsUp, ChevronUp, Equal, Flame } from 'lucide-react';
import Dropdown from '@/components/ui/Dropdown';
import SearchInput from '@/components/ui/SearchInput';
import CommonButton from '@/components/ui/CommonButton';
import {
  PRIORITIES,
  PRIORITY_LABEL,
  PROJECT_STATUS_LABEL,
  TASK_STATUSES,
  TASK_STATUS_LABEL,
  initials,
  type Employee,
  type Priority,
  type ProjectStatus,
  type TaskFilters,
  type TaskStatus
} from './data';
import s from './workspace.module.css';

export const STATUS_COLOR: Record<TaskStatus, string> = { open: '#868e96', in_progress: '#257de0', in_review: '#7048e8', completed: '#16a34a', on_hold: '#f59e0b' };

export function TaskStatusPill({ status }: { status: TaskStatus }) {
  return (
    <span className={`${s.pill} ${s[`st-${status}`]}`}>
      <i className={s.dot} aria-hidden /> {TASK_STATUS_LABEL[status]}
    </span>
  );
}

export function ProjectStatusPill({ status }: { status: ProjectStatus }) {
  return <span className={`${s.pill} ${s[`ps-${status}`]}`}>{PROJECT_STATUS_LABEL[status]}</span>;
}

const PRIORITY_ICON = { low: Equal, medium: ChevronUp, high: ChevronsUp, critical: Flame } as const;

export function PriorityLabel({ priority }: { priority: Priority }) {
  const Icon = PRIORITY_ICON[priority];
  return (
    <span className={`${s.pr} ${s[`pr-${priority}`]}`}>
      <Icon size={13} aria-hidden /> {PRIORITY_LABEL[priority]}
    </span>
  );
}

export function Overdue({ label = 'Overdue' }: { label?: string }) {
  return (
    <span className={s.overdue}>
      <AlertCircle size={12} aria-hidden /> {label}
    </span>
  );
}

const AVATAR_COLORS = ['#257de0', '#0f9d76', '#d9480f', '#7048e8', '#c2255c', '#1098ad', '#e67700', '#5c7cfa', '#2b8a3e', '#862e9c'];

function colorFor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export function Avatar({ name, size = 26 }: { name: string; size?: number }) {
  return (
    <span className={s.avatar} style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.38)), background: colorFor(name) }} title={name} aria-hidden>
      {initials(name) || '?'}
    </span>
  );
}

export function AvatarStack({ people, max = 4 }: { people: Employee[]; max?: number }) {
  const shown = people.slice(0, max);
  return (
    <span className={s.avatarStack} aria-label={people.map((p) => p.name).join(', ')}>
      {shown.map((p) => (
        <Avatar key={p.id} name={p.name} />
      ))}
      {people.length > max ? <span className={s.more}>+{people.length - max}</span> : null}
    </span>
  );
}

export function Person({ employee, empty = 'Unassigned' }: { employee: Employee | undefined | null; empty?: string }) {
  if (!employee) return <span className={s.muted}>{empty}</span>;
  return (
    <span className={s.person}>
      <Avatar name={employee.name} size={24} />
      <span className={s.personName}>{employee.name}</span>
    </span>
  );
}

export function Progress({ value, color }: { value: number; color?: string }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <span className={s.progress}>
      <span className={s.progressTrack} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-label="Progress">
        <span className={s.progressFill} style={{ width: `${v}%`, background: color }} />
      </span>
      <span className={s.progressValue}>{v}%</span>
    </span>
  );
}

export function Tags({ tags }: { tags: string[] }) {
  if (!tags.length) return null;
  return (
    <span className={s.tags}>
      {tags.map((t) => (
        <span key={t} className={s.tag}>{t}</span>
      ))}
    </span>
  );
}

/** Search + status / priority / assignee / tag filters, shared by the Tasks, Board and List tabs. */
export function TaskFilterBar({
  filters,
  onChange,
  employees,
  tags,
  hideStatus = false,
  children
}: {
  filters: TaskFilters;
  onChange: (next: TaskFilters) => void;
  employees: Employee[];
  tags: string[];
  hideStatus?: boolean;
  children?: React.ReactNode;
}) {
  const active = Boolean(filters.q || filters.status || filters.priority || filters.assigneeId || filters.tag);
  return (
    <div className={s.toolbar}>
      <div style={{ minWidth: 220, flex: '1 1 220px', maxWidth: 340 }}>
        <SearchInput value={filters.q} onChange={(q) => onChange({ ...filters, q })} placeholder="Search tasks" size="sm" />
      </div>
      {!hideStatus ? (
        <Dropdown<TaskStatus>
          value={filters.status}
          onChange={(status) => onChange({ ...filters, status })}
          options={TASK_STATUSES.map((v) => ({ value: v, label: TASK_STATUS_LABEL[v] }))}
          placeholder="All statuses"
          clearable
          size="sm"
          ariaLabel="Status"
        />
      ) : null}
      <Dropdown<Priority>
        value={filters.priority}
        onChange={(priority) => onChange({ ...filters, priority })}
        options={[...PRIORITIES].reverse().map((v) => ({ value: v, label: PRIORITY_LABEL[v] }))}
        placeholder="All priorities"
        clearable
        size="sm"
        ariaLabel="Priority"
      />
      <Dropdown<string>
        value={filters.assigneeId}
        onChange={(assigneeId) => onChange({ ...filters, assigneeId })}
        options={[{ value: 'none', label: 'Unassigned' }, ...employees.map((e) => ({ value: e.id, label: e.name, description: e.title }))]}
        placeholder="All assignees"
        clearable
        searchable
        size="sm"
        ariaLabel="Assignee"
      />
      {tags.length ? (
        <Dropdown<string>
          value={filters.tag}
          onChange={(tag) => onChange({ ...filters, tag })}
          options={tags.map((t) => ({ value: t, label: t }))}
          placeholder="All tags"
          clearable
          size="sm"
          ariaLabel="Tag"
        />
      ) : null}
      {active ? (
        <CommonButton size="sm" variant="ghost" onClick={() => onChange({ q: '', status: '', priority: '', assigneeId: '', tag: '' })}>
          Clear
        </CommonButton>
      ) : null}
      <span className={s.grow} />
      {children}
    </div>
  );
}
