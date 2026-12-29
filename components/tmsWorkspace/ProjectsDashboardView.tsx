'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CheckCircle2, FolderKanban, Info, LayoutGrid, List, ListChecks, Pencil, Plus, RotateCcw, Rocket, Trash2 } from 'lucide-react';
import AppShell from '@/components/AppShell';
import StatCard from '@/components/ui/StatCard';
import CommonButton from '@/components/ui/CommonButton';
import Dropdown from '@/components/ui/Dropdown';
import SearchInput from '@/components/ui/SearchInput';
import SegmentedToggle from '@/components/ui/SegmentedToggle';
import EmptyState from '@/components/ui/EmptyState';
import { SkeletonList } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import {
  PRIORITIES,
  PRIORITY_LABEL,
  PRIORITY_RANK,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABEL,
  TASK_STATUSES,
  TASK_STATUS_LABEL,
  formatDay,
  isProjectOverdue,
  isTaskOverdue,
  projectProgress,
  relativeTime,
  type Priority,
  type Project,
  type ProjectStatus,
  type Task
} from './data';
import { useWorkspace, workspaceActions } from './store';
import { ProjectFormModal } from './forms';
import { Avatar, AvatarStack, Overdue, PriorityLabel, Progress, ProjectStatusPill, STATUS_COLOR } from './ui';
import s from './workspace.module.css';

type View = 'list' | 'cards';
type Sort = 'updated' | 'name' | 'end_asc' | 'progress_desc' | 'progress_asc' | 'priority';

const SORT_LABEL: Record<Sort, string> = {
  updated: 'Recently updated',
  name: 'Name (A–Z)',
  end_asc: 'End date (soonest)',
  progress_desc: 'Progress (high → low)',
  progress_asc: 'Progress (low → high)',
  priority: 'Priority (critical first)'
};

const VIEW_KEY = 'matrixiq.tms.projectsDemo.view';

export const workspaceHref = (id: string) => `/tms/workspace/${encodeURIComponent(id)}`;

export default function ProjectsDashboardView({ currentUser }: { currentUser: { name: string } }) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const state = useWorkspace();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<ProjectStatus | ''>('');
  const [priority, setPriority] = useState<Priority | ''>('');
  const [ownerId, setOwnerId] = useState('');
  const [only, setOnly] = useState<'' | 'overdue'>('');
  const [sort, setSort] = useState<Sort>('updated');
  const [view, setViewState] = useState<View>(() => (typeof window !== 'undefined' && window.localStorage.getItem(VIEW_KEY) === 'cards' ? 'cards' : 'list'));
  const [editing, setEditing] = useState<Project | 'new' | null>(null);
  const actor = currentUser.name;

  const setView = (v: View) => {
    setViewState(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      // view preference only
    }
  };

  const tasksBy = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const t of state?.tasks ?? []) m.set(t.projectId, [...(m.get(t.projectId) ?? []), t]);
    return m;
  }, [state]);

  const rows = useMemo(() => {
    if (!state) return [];
    const needle = q.trim().toLowerCase();
    const progressOf = (p: Project) => projectProgress(tasksBy.get(p.id) ?? []);
    const list = state.projects.filter(
      (p) =>
        (!status || p.status === status) &&
        (!priority || p.priority === priority) &&
        (!ownerId || p.ownerId === ownerId) &&
        (only !== 'overdue' || isProjectOverdue(p)) &&
        (!needle || [p.name, p.code, p.client, p.description, ...p.tags].some((x) => x.toLowerCase().includes(needle)))
    );
    const sorters: Record<Sort, (a: Project, b: Project) => number> = {
      updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
      name: (a, b) => a.name.localeCompare(b.name),
      end_asc: (a, b) => a.endDate.localeCompare(b.endDate),
      progress_desc: (a, b) => progressOf(b) - progressOf(a),
      progress_asc: (a, b) => progressOf(a) - progressOf(b),
      priority: (a, b) => PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]
    };
    return list.sort(sorters[sort]);
  }, [state, q, status, priority, ownerId, only, sort, tasksBy]);

  if (!state) {
    return (
      <AppShell title="Projects" subtitle="Project workspaces, tasks and timelines">
        <SkeletonList rows={6} />
      </AppShell>
    );
  }

  const { projects, tasks, employees, activities } = state;
  const emp = (id: string | null) => employees.find((e) => e.id === id);
  const active = projects.filter((p) => p.status === 'active').length;
  const completed = projects.filter((p) => p.status === 'completed').length;
  const overdue = projects.filter((p) => isProjectOverdue(p)).length;
  const doneTasks = tasks.filter((t) => t.status === 'completed').length;
  const overdueTasks = tasks.filter((t) => isTaskOverdue(t)).length;
  const taskRate = tasks.length ? Math.round((doneTasks / tasks.length) * 100) : 0;
  const byStatus = TASK_STATUSES.map((st) => ({ st, n: tasks.filter((t) => t.status === st).length }));
  const filtersOn = Boolean(q || status || priority || ownerId || only);
  const progressRows = projects
    .filter((p) => p.status !== 'cancelled')
    .map((p) => ({ p, progress: projectProgress(tasksBy.get(p.id) ?? []) }))
    .sort((a, b) => a.p.endDate.localeCompare(b.p.endDate))
    .slice(0, 6);
  const recentProjects = [...projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5);
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? 'a deleted project';

  async function remove(p: Project) {
    const n = tasksBy.get(p.id)?.length ?? 0;
    if (!(await confirm({ title: 'Delete project', message: `Delete “${p.name}” and its ${n} task${n === 1 ? '' : 's'}? This can't be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    workspaceActions.deleteProject(p.id);
    toast.success('Project deleted');
  }

  async function reset() {
    if (!(await confirm({ title: 'Reset demo data', message: 'Throw away every change made here and reload the sample projects?', confirmLabel: 'Reset', danger: true }))) return;
    workspaceActions.resetDemo();
    toast.success('Sample data restored');
  }

  const actions = (p: Project) => (
    <span className={s.rowActions} onClick={(e) => e.stopPropagation()}>
      <button type="button" className={s.iconBtn} aria-label={`Edit ${p.name}`} title="Edit" onClick={() => setEditing(p)}>
        <Pencil size={14} />
      </button>
      <button type="button" className={`${s.iconBtn} ${s.iconBtnDanger}`} aria-label={`Delete ${p.name}`} title="Delete" onClick={() => remove(p)}>
        <Trash2 size={14} />
      </button>
    </span>
  );

  return (
    <AppShell
      title="Projects"
      subtitle="Project workspaces, tasks and timelines"
    >
      <div className={s.stack}>
        <div className={s.noticeRow}>
          <div className={s.demoNote} role="note">
            <Info size={16} className={s.demoIcon} aria-hidden />
            <span className={s.demoText}>
              <strong>Demo workspace.</strong> Projects and tasks here are sample data saved only in this browser — nothing is sent to the server.
            </span>
            <button type="button" className={s.demoReset} onClick={reset}>
              <RotateCcw size={13} aria-hidden /> Reset sample data
            </button>
          </div>
          <CommonButton variant="primary" leadingIcon={<Plus size={16} />} onClick={() => setEditing('new')}>
            New project
          </CommonButton>
        </div>

        <div className={s.stats}>
          <StatCard label="Total projects" value={projects.length} icon={<FolderKanban size={18} />} tone="brand" selected={!filtersOn} onClick={() => { setStatus(''); setOnly(''); }} />
          <StatCard label="Active" value={active} icon={<Rocket size={18} />} tone="info" selected={status === 'active'} onClick={() => { setOnly(''); setStatus(status === 'active' ? '' : 'active'); }} />
          <StatCard label="Completed" value={completed} icon={<CheckCircle2 size={18} />} tone="success" selected={status === 'completed'} onClick={() => { setOnly(''); setStatus(status === 'completed' ? '' : 'completed'); }} />
          <StatCard label="Overdue" value={overdue} icon={<AlertTriangle size={18} />} tone="danger" selected={only === 'overdue'} onClick={() => { setStatus(''); setOnly(only === 'overdue' ? '' : 'overdue'); }} />
          <StatCard label="Tasks completed" value={`${doneTasks}/${tasks.length}`} sub={`${taskRate}% done · ${overdueTasks} overdue`} icon={<ListChecks size={18} />} tone="accent" />
        </div>

        <div className={s.grid2}>
          <section className={s.card}>
            <div className={s.cardHead}>
              <div>
                <h2 className={s.cardTitle}>Project progress</h2>
                <p className={s.cardSub}>Worked out from completed tasks · by end date</p>
              </div>
            </div>
            <ul className={s.miniList}>
              {progressRows.map(({ p, progress }) => (
                <li key={p.id} onClick={() => router.push(workspaceHref(p.id))}>
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span className={s.rowTitle}>{p.name}</span>
                    <div className={s.muted}>
                      Due {formatDay(p.endDate)} {isProjectOverdue(p) ? <Overdue /> : null}
                    </div>
                  </span>
                  <span style={{ width: 160 }}>
                    <Progress value={progress} color={p.color} />
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <section className={s.card}>
            <div className={s.cardHead}>
              <div>
                <h2 className={s.cardTitle}>Tasks by status</h2>
                <p className={s.cardSub}>All {tasks.length} tasks across projects</p>
              </div>
            </div>
            <div className={s.stackBar} role="img" aria-label={byStatus.map((b) => `${TASK_STATUS_LABEL[b.st]} ${b.n}`).join(', ')}>
              {byStatus.filter((b) => b.n).map((b) => (
                <span key={b.st} style={{ width: `${(b.n / Math.max(1, tasks.length)) * 100}%`, background: STATUS_COLOR[b.st] }} title={`${TASK_STATUS_LABEL[b.st]}: ${b.n}`} />
              ))}
            </div>
            <div className={s.legend}>
              {byStatus.map((b) => (
                <span key={b.st}>
                  <i style={{ background: STATUS_COLOR[b.st] }} /> {TASK_STATUS_LABEL[b.st]} <strong>{b.n}</strong>
                </span>
              ))}
            </div>
            <h3 className={s.cardTitle} style={{ margin: '18px 0 8px' }}>Recently updated</h3>
            <ul className={s.miniList}>
              {recentProjects.map((p) => (
                <li key={p.id} onClick={() => router.push(workspaceHref(p.id))}>
                  <span style={{ minWidth: 0 }}>
                    <span className={s.rowTitle}>{p.name}</span>
                    <div className={s.muted}>{relativeTime(p.updatedAt)}</div>
                  </span>
                  <ProjectStatusPill status={p.status} />
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className={s.split}>
          <section className={s.stack} style={{ gap: 12 }}>
            <div className={s.toolbar}>
              <div style={{ minWidth: 220, flex: '1 1 220px', maxWidth: 340 }}>
                <SearchInput value={q} onChange={setQ} placeholder="Search projects, clients, tags" size="sm" />
              </div>
              <Dropdown<ProjectStatus>
                value={status}
                onChange={setStatus}
                options={PROJECT_STATUSES.map((v) => ({ value: v, label: PROJECT_STATUS_LABEL[v], count: projects.filter((p) => p.status === v).length }))}
                placeholder="All statuses"
                clearable
                size="sm"
                ariaLabel="Project status"
              />
              <Dropdown<Priority>
                value={priority}
                onChange={setPriority}
                options={[...PRIORITIES].reverse().map((v) => ({ value: v, label: PRIORITY_LABEL[v] }))}
                placeholder="All priorities"
                clearable
                size="sm"
                ariaLabel="Priority"
              />
              <Dropdown<string>
                value={ownerId}
                onChange={setOwnerId}
                options={employees.filter((e) => projects.some((p) => p.ownerId === e.id)).map((e) => ({ value: e.id, label: e.name }))}
                placeholder="All owners"
                clearable
                size="sm"
                ariaLabel="Owner"
              />
              <Dropdown<Sort> value={sort} onChange={(v) => setSort(v || 'updated')} options={(Object.keys(SORT_LABEL) as Sort[]).map((v) => ({ value: v, label: SORT_LABEL[v] }))} size="sm" ariaLabel="Sort" />
              <span className={s.grow} />
              <SegmentedToggle<View>
                value={view}
                onChange={setView}
                options={[
                  { value: 'list', label: <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><List size={14} /> List</span> },
                  { value: 'cards', label: <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><LayoutGrid size={14} /> Cards</span> }
                ]}
              />
            </div>

            {!rows.length ? (
              <section className={s.card}>
                <EmptyState
                  icon={FolderKanban}
                  title={projects.length ? 'No project matches these filters' : 'No projects yet'}
                  message={projects.length ? 'Change or clear the filters to see more.' : 'Create your first project to start planning tasks.'}
                  action={
                    projects.length ? (
                      <CommonButton size="sm" variant="outlined" onClick={() => { setQ(''); setStatus(''); setPriority(''); setOwnerId(''); setOnly(''); }}>Clear filters</CommonButton>
                    ) : (
                      <CommonButton size="sm" variant="primary" onClick={() => setEditing('new')}>New project</CommonButton>
                    )
                  }
                />
              </section>
            ) : view === 'list' ? (
              <section className={`${s.card} ${s.cardFlush}`}>
                <div className={s.tableWrap}>
                  <table className={s.table}>
                    <thead>
                      <tr>
                        <th>Project</th>
                        <th>Status</th>
                        <th>Owner</th>
                        <th>Progress</th>
                        <th>Tasks</th>
                        <th>End date</th>
                        <th>Priority</th>
                        <th aria-label="Actions" />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((p) => {
                        const pt = tasksBy.get(p.id) ?? [];
                        return (
                          <tr key={p.id} onClick={() => router.push(workspaceHref(p.id))}>
                            <td>
                              <div className={s.nameCell}>
                                <span className={s.colorBar} style={{ background: p.color, height: 34 }} />
                                <div style={{ minWidth: 0 }}>
                                  <div className={s.rowTitle}>{p.name}</div>
                                  <div className={s.rowKey}>{p.code}{p.client ? ` · ${p.client}` : ''}</div>
                                </div>
                              </div>
                            </td>
                            <td><ProjectStatusPill status={p.status} /></td>
                            <td><span className={s.person}><Avatar name={emp(p.ownerId)?.name ?? '?'} size={24} /><span className={s.personName}>{emp(p.ownerId)?.name ?? '—'}</span></span></td>
                            <td style={{ minWidth: 150 }}><Progress value={projectProgress(pt)} color={p.color} /></td>
                            <td className={s.small}>{pt.filter((t) => t.status === 'completed').length}/{pt.length}</td>
                            <td className={s.small} style={{ whiteSpace: 'nowrap' }}>
                              {formatDay(p.endDate)}
                              {isProjectOverdue(p) ? <div><Overdue /></div> : null}
                            </td>
                            <td><PriorityLabel priority={p.priority} /></td>
                            <td>{actions(p)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : (
              <div className={s.cards}>
                {rows.map((p) => {
                  const pt = tasksBy.get(p.id) ?? [];
                  const team = p.memberIds.map((id) => emp(id)).filter((x): x is NonNullable<typeof x> => Boolean(x));
                  return (
                    <div
                      key={p.id}
                      role="link"
                      tabIndex={0}
                      className={s.projectCard}
                      style={{ ['--accent' as string]: p.color }}
                      onClick={() => router.push(workspaceHref(p.id))}
                      onKeyDown={(e) => e.key === 'Enter' && router.push(workspaceHref(p.id))}
                    >
                      <div className={s.cardTop}>
                        <div style={{ minWidth: 0 }}>
                          <div className={s.rowKey}>{p.code}</div>
                          <h3 className={s.cardName}>{p.name}</h3>
                          {p.client ? <div className={s.muted}>{p.client}</div> : null}
                        </div>
                        {actions(p)}
                      </div>
                      <div className={s.cardMeta}>
                        <ProjectStatusPill status={p.status} />
                        <PriorityLabel priority={p.priority} />
                      </div>
                      <Progress value={projectProgress(pt)} color={p.color} />
                      <div className={s.cardMeta}>
                        <span>{pt.filter((t) => t.status === 'completed').length} of {pt.length} tasks done</span>
                        <span>{isProjectOverdue(p) ? <Overdue label={`Overdue · ${formatDay(p.endDate)}`} /> : `Due ${formatDay(p.endDate)}`}</span>
                      </div>
                      <div className={s.cardFoot}>
                        <AvatarStack people={team} />
                        <span className={s.muted}>Updated {relativeTime(p.updatedAt)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className={s.card}>
            <div className={s.cardHead}>
              <h2 className={s.cardTitle}>Recent activity</h2>
            </div>
            {activities.length ? (
              <ul className={s.feed}>
                {activities.slice(0, 12).map((a) => (
                  <li key={a.id}>
                    <Avatar name={a.actor} size={28} />
                    <div>
                      <div className={s.feedText}>
                        <strong>{a.actor}</strong> {a.text}
                      </div>
                      <div className={s.feedMeta}>
                        <button type="button" className={s.linkBtn} onClick={() => router.push(workspaceHref(a.projectId))} disabled={!projects.some((p) => p.id === a.projectId)}>
                          {projectName(a.projectId)}
                        </button>{' '}
                        · {relativeTime(a.at)}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={s.muted}>No activity yet.</p>
            )}
          </section>
        </div>
      </div>

      {editing ? (
        <ProjectFormModal
          project={editing === 'new' ? null : editing}
          employees={employees}
          actor={actor}
          onClose={() => setEditing(null)}
          onSaved={(p, message) => {
            const wasNew = editing === 'new';
            setEditing(null);
            toast.success(message);
            if (wasNew && p) router.push(workspaceHref(p.id));
          }}
        />
      ) : null}
    </AppShell>
  );
}
