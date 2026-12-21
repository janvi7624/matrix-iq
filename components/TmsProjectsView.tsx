'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import Link from '@/components/ui/AppLink';
import { ExternalLink, HelpCircle, Layers, Plus } from 'lucide-react';
import { DepartmentRecord, TmsPriority, TmsProjectRecord, TmsProjectStatus, TmsProjectType, UserRole } from '@/lib/types';
import { TMS_DEPARTMENTS } from '@/lib/tmsConstants';
import { TMS_PRIORITY_LABEL, TMS_PRIORITY_TONE, TMS_PROJECT_CATEGORY_OPTIONS, TMS_PROJECT_STATUS_LABEL, TMS_PROJECT_STATUS_TONE, TMS_ROLE_LABEL, tmsProjectProgress, todayIso } from '@/lib/tmsLabels';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import StatTile from './ui/StatTile';
import TablePager, { usePagination } from './ui/TablePager';
import { RefreshButton } from './ui/ListControls';
import tp from './tmsProjects.module.css';
import tmsDashboardStyles from './tmsDashboard.module.css';
import Modal from './ui/Modal';
import TmsGuideModal, { useTmsGuideAutoShow } from './TmsGuideModal';
import historyStyles from './quotationHistory.module.css';
import calcStyles from './calculator.module.css';
import StatusBadge from './ui/StatusBadge';
import PriorityBadge from './ui/PriorityBadge';
import PersonPicker, { PersonPickerOption } from './ui/PersonPicker';
import { useToast } from './ui/ToastProvider';
import { SkeletonTable } from './ui/Skeleton';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { Field, FieldRow } from './ui/Field';
import Input from './ui/Input';
import Select from './ui/Select';
import Dropdown, { inSelection } from './ui/Dropdown';
import SearchInput from './ui/SearchInput';
import Textarea from './ui/Textarea';
import FilterBar from './ui/FilterBar';
import ToolbarButton from './ui/ToolbarButton';
import Table, { TableColumn } from './ui/Table';
import { useAutoRefresh } from '@/lib/useAutoRefresh';
import { fetchCached } from '@/lib/fetchCached';

interface PhaseDraft {
  name: string;
  description: string;
  expectedEndDate: string;
}

const EMPTY_FORM = {
  // Delivery phases planned up front. Optional — a project delivered in one
  // go simply leaves this empty, and phases can still be added later from
  // the project's own Phases tab.
  phases: [] as PhaseDraft[],
  name: '',
  clientName: '',
  clientContact: '',
  description: '',
  departmentId: '',
  projectType: 'department' as TmsProjectType,
  projectCategory: '',
  projectCategoryOther: '',
  departmentIds: [] as string[],
  projectManagerId: '',
  teamMemberIds: [] as string[],
  startDate: '',
  estimatedCloseDate: '',
  budget: '',
  priority: 'medium' as TmsPriority,
  remarks: ''
};

function formatDate(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('en-IN');
  } catch {
    return iso;
  }
}

function addDays(iso: string, days: number): string {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

interface TmsProjectsViewProps {
  currentUser: { username: string; role: UserRole };
}

export default function TmsProjectsView({ currentUser }: TmsProjectsViewProps) {
  void currentUser;
  // Moved here from the old TMS Dashboard (now merged into this page) — the
  // onboarding guide needs a home since this is now the first TMS page most
  // viewers land on.
  const [autoShowGuide, dismissAutoGuide] = useTmsGuideAutoShow();
  const [showGuide, setShowGuide] = useState(false);
  const toast = useToast();
  const [projects, setProjects] = useState<TmsProjectRecord[]>([]);
  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [users, setUsers] = useState<PersonPickerOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState('Loading...');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [creating, setCreating] = useState(false);

  const [fDepartment, setFDepartment] = usePersistentFilter<string[]>('tms.projects.department', []);
  const [fStatus, setFStatus] = usePersistentFilter<TmsProjectStatus[]>('tms.projects.status', []);
  const [fPriority, setFPriority] = usePersistentFilter<TmsPriority[]>('tms.projects.priority', []);
  const [fProjectType, setFProjectType] = usePersistentFilter<TmsProjectType[]>('tms.projects.projectType', []);
  const [fSearch, setFSearch] = usePersistentFilter('tms.projects.search', '');
  // A user id, matched against the project manager OR the team members —
  // see the filter itself for why both.
  const [fEmployee, setFEmployee] = usePersistentFilter<string[]>('tms.projects.employee', []);
  // Completed projects pile up and crowd out the active ones (same reasoning
  // as Sales Projects' Won/Lost hiding) — hidden by default, but still fully
  // reachable either by this toggle or by filtering Status to Completed.

  const tmsDepartments = useMemo(() => departments.filter((d) => (TMS_DEPARTMENTS as readonly string[]).includes(d.name)), [departments]);

  // The Project Manager must belong to the department(s) this project is for
  // — they own it, and a manager from elsewhere has no standing over it.
  const scopedDepartmentNames = useMemo(() => {
    const ids = form.projectType === 'combined' ? [form.departmentId, ...form.departmentIds] : [form.departmentId];
    return new Set(tmsDepartments.filter((d) => ids.includes(d.id)).map((d) => d.name));
  }, [form.departmentId, form.departmentIds, form.projectType, tmsDepartments]);

  const scopedUsers = useMemo(() => users.filter((u) => scopedDepartmentNames.has(u.department)), [users, scopedDepartmentNames]);

  // The TEAM is not scoped that way (changed on request, Dec 2026): a
  // project manager may pull in a specialist from another department for
  // part of the work. They pick the department first and then see only that
  // department's people, so borrowing somebody is a deliberate act rather
  // than a long mixed list. '' = the department(s) this project is for.
  const [teamDeptFilter, setTeamDeptFilter] = useState('');
  const teamDepartmentOptions = useMemo(
    () => Array.from(new Set(users.map((u) => u.department).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [users]
  );
  const teamUsers = useMemo(
    () =>
      users
        .filter((u) => (teamDeptFilter ? u.department === teamDeptFilter : scopedDepartmentNames.has(u.department)))
        .sort((a, b) => (a.name || a.username).localeCompare(b.name || b.username)),
    [users, teamDeptFilter, scopedDepartmentNames]
  );

  // If the department selection changes (or narrows), drop a previously
  // picked MANAGER who is no longer in the newly-scoped department(s) —
  // otherwise a leftover selection from a different department could
  // silently ride along into the submitted project. Team members are left
  // alone: a cross-department teammate is now a legitimate choice, so
  // clearing one here would undo the user's deliberate pick.
  useEffect(() => {
    const validIds = new Set(scopedUsers.map((u) => u.id));
    setForm((f) => {
      if (!f.projectManagerId || validIds.has(f.projectManagerId)) return f;
      return { ...f, projectManagerId: '' };
    });
  }, [scopedUsers]);

  async function load() {
    setStatus('Loading...');
    setLoading(true);
    setLoadFailed(false);
    try {
      // Projects are live; the department list and the assignable-user list
      // are reference data, shared with TMS Tasks and the pickers.
      const [projectsRes, departments, users] = await Promise.all([
        fetch('/api/tms/projects'),
        fetchCached<DepartmentRecord[]>('/api/departments').catch(() => null),
        fetchCached<PersonPickerOption[]>('/api/tms/assignable-users').catch(() => null)
      ]);
      if (!projectsRes.ok) throw new Error(String(projectsRes.status));
      const data: TmsProjectRecord[] = await projectsRes.json();
      setProjects(data);
      if (departments) setDepartments(departments);
      if (users) setUsers(users);
      setStatus(data.length ? `${data.length} project${data.length === 1 ? '' : 's'} found.` : '');
    } catch {
      setStatus('Could not reach the TMS API. Try refreshing.');
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Keeps the list current without reloading the page — refetches when the
  // tab regains focus, and slowly while it is visible. See
  // lib/useAutoRefresh.ts for why the cadence is deliberately slow.
  useAutoRefresh(load);
  // Skeleton only until the first list arrives — a background refresh keeps
  // the current rows on screen.
  const firstLoad = loading && projects.length === 0;

  // Everyone who actually appears on a TMS project, as its manager or as a
  // team member, so the dropdown never offers a name that can only return
  // nothing.
  //
  // Built by looking ids up in the /api/tms/assignable-users list rather than
  // by zipping each record's team_member_ids against team_member_names:
  // lib/tmsProjectStore.ts builds those names with a .filter() that drops any
  // id it could not resolve, so one deactivated member makes the two arrays
  // different lengths and every name after that point pairs with the wrong id.
  const employeeOptions = useMemo(() => {
    const onProjects = new Set<string>();
    for (const p of projects) {
      if (p.project_manager_id) onProjects.add(p.project_manager_id);
      for (const id of p.team_member_ids) onProjects.add(id);
    }
    return users.filter((u) => onProjects.has(u.id)).sort((a, b) => (a.name || a.username).localeCompare(b.name || b.username));
  }, [projects, users]);

  // Completed is hidden unless explicitly asked for — either by this filter
  // directly, or by the Status dropdown itself being set to Completed, which
  // makes hiding it again (via the other condition) a no-op.

  const filtered = useMemo(() => {
    const q = fSearch.trim().toLowerCase();
    const list = projects.filter((p) => {
      if (fDepartment.length && !(p.department_names.length ? p.department_names : [p.department_name]).some((d) => fDepartment.includes(d))) return false;
      if (!inSelection(p.status, fStatus)) return false;
      if (!inSelection(p.priority, fPriority)) return false;
      if (!inSelection(p.project_type, fProjectType)) return false;
      // "Vraj's projects" means the ones he is on, whichever way he is on
      // them — managing it and working on it both count. Matched on id, not
      // name, so two people sharing a name never collapse into one filter.
      if (fEmployee.length && !fEmployee.some((id) => p.project_manager_id === id || p.team_member_ids.includes(id))) return false;
      if (q && ![p.project_code, p.name, p.client_name].some((v) => (v || '').toLowerCase().includes(q))) return false;
      return true;
    });
    // Every project is shown: running work first, finished work after.
    // (Stable sort, so the API's own order holds within each group.)
    const finished = (p: TmsProjectRecord) => (p.status === 'completed' || p.status === 'cancelled' ? 1 : 0);
    return [...list].sort((a, b) => finished(a) - finished(b));
  }, [projects, fDepartment, fStatus, fPriority, fProjectType, fEmployee, fSearch]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error('Project name is required.');
      return;
    }
    if (!form.departmentId) {
      toast.error('Department is required.');
      return;
    }
    if (form.projectType === 'combined' && new Set([form.departmentId, ...form.departmentIds]).size < 2) {
      toast.error('Select at least 2 departments for a combined project.');
      return;
    }
    if (form.projectCategory === 'Other' && !form.projectCategoryOther.trim()) {
      toast.error('Specify the project category.');
      return;
    }
    // A row with a date but no name is half-filled, not a phase — refusing
    // beats silently dropping it, which would look like the phase saved.
    if (form.phases.some((p) => !p.name.trim() && (p.expectedEndDate || p.description.trim()))) {
      toast.error('Give every delivery phase a name, or remove the empty row.');
      return;
    }
    setCreating(true);
    try {
      const response = await fetch('/api/tms/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, budget: Number(form.budget) || 0 })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || String(response.status));
      }
      setForm(EMPTY_FORM);
      setShowForm(false);
      await load();
      toast.success('Project created.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create this project.');
    } finally {
      setCreating(false);
    }
  }

  const columns: TableColumn<TmsProjectRecord>[] = [
    { key: 'project', header: 'Project', cellClassName: historyStyles.num, render: (p) => <>{p.project_code}<div>{p.name}</div></> },
    { key: 'client', header: 'Client', render: (p) => p.client_name || '-' },
    {
      key: 'salesHandoff',
      header: 'From Sales',
      render: (p) => (p.sales_project_id ? (
        <>
          <div>{p.sales_person_name || '-'}</div>
          <CommonButton variant="link" size="sm" leadingIcon={<ExternalLink />} href={`/projects/${p.sales_project_id}`} target="_blank" rel="noopener noreferrer">
            View Sales Project
          </CommonButton>
        </>
      ) : '-')
    },
    {
      key: 'department',
      header: 'Department',
      render: (p) => (p.project_type === 'combined' && p.department_names.length ? p.department_names.join(', ') : p.department_name)
    },
    { key: 'manager', header: 'Manager', render: (p) => p.project_manager_name || '-' },
    { key: 'engineers', header: 'Engineers', render: (p) => (p.team_member_names.length ? p.team_member_names.join(', ') : '-') },
    { key: 'status', header: 'Status', render: (p) => <StatusBadge tone={TMS_PROJECT_STATUS_TONE[p.status]} label={TMS_PROJECT_STATUS_LABEL[p.status]} /> },
    { key: 'priority', header: 'Priority', render: (p) => <PriorityBadge tone={TMS_PRIORITY_TONE[p.priority]} label={TMS_PRIORITY_LABEL[p.priority]} /> },
    {
      key: 'progress',
      header: 'Progress',
      render: (p) => (
        <>
          <div className={historyStyles.progressTrack}>
            <div className={historyStyles.progressFill} style={{ width: `${tmsProjectProgress(p)}%` }} />
          </div>
          {/* Prefers the task-derived figure exactly as the detail page does.
              This column used to show the manual percentage only, so the same
              project read 20% here and 50% one click later with no explanation
              (REL-WORKFLOW-001). The manual number is still what shows for a
              project with no tasks, which is the only case it is the best
              answer available. */}
          <div className={historyStyles.progressLabel}>
            {tmsProjectProgress(p)}%
          </div>
        </>
      )
    },
    { key: 'estClose', header: 'Est. Close', render: (p) => formatDate(p.estimated_close_date) },
    { key: 'actions', header: '', render: (p) => <CommonButton variant="link" size="sm" href={`/tms/projects/${p.id}`}>View</CommonButton> }
  ];

  // Moved here from the old TMS Dashboard, now merged into this page (same
  // "stat tiles above the list" shape as the Sales Project Dashboard,
  // components/ProjectsView.tsx) — same bucket logic, computed over this
  // page's own already-loaded `projects` instead of a dashboard-wide fetch.
  // See ABSORBED_INTO_MERGED_PAGE in lib/moduleConfigStore.ts.
  const projectStats = useMemo(() => {
    const date = todayIso();
    const active = projects.filter((p) => p.status !== 'completed' && p.status !== 'cancelled');
    const completed = projects.filter((p) => p.status === 'completed');
    const nearDeadline = active.filter((p) => p.status !== 'on_hold' && p.estimated_close_date && p.estimated_close_date >= date && p.estimated_close_date <= addDays(date, 7));
    // On hold means the clock is paused — a held project past its date is not
    // 'delayed' (and isn't 'near deadline' either).
    const delayed = active.filter((p) => p.status !== 'on_hold' && p.estimated_close_date && p.estimated_close_date < date);
    // Projects that exist but cannot actually be run yet: still in planning
    // with nobody owning them, or with no end date to be measured against.
    //
    // Most of these are not hand-created — lib/tmsHandoff.ts opens a TMS
    // project automatically the moment a technical person is assigned to a
    // Sales project, with no manager and no dates by design. They are real
    // work that nobody has set up, so they are surfaced as their own queue
    // rather than hidden (which would lose them) or left mixed into Active
    // (where they currently outnumber the runnable projects).
    const needsSetup = active.filter((p) => p.status === 'planning' && (!p.project_manager_id || (!p.deadline && !p.estimated_close_date)));
    return {
      total: projects.length,
      active: active.length, activeItems: active,
      completed: completed.length, completedItems: completed,
      nearDeadline: nearDeadline.length, nearDeadlineItems: nearDeadline,
      delayed: delayed.length, delayedItems: delayed,
      needsSetup: needsSetup.length, needsSetupItems: needsSetup
    };
  }, [projects]);

  interface DrilldownItem { id: string; label: string; sublabel: string; href: string }
  const [drilldown, setDrilldown] = useState<{ title: string; items: DrilldownItem[] } | null>(null);
  function showProjects(title: string, items: TmsProjectRecord[]) {
    setDrilldown({ title, items: items.map((p) => ({ id: p.id, label: p.name || p.client_name || p.project_code, sublabel: TMS_PROJECT_STATUS_LABEL[p.status] || p.status, href: `/tms/projects/${p.id}` })) });
  }

  // Same drilldown, but the sublabel names the missing pieces instead of
  // repeating the status — "Needs: owner, end date" tells the person what to
  // do next, which "Planning" does not.
  function showNeedsSetup(items: TmsProjectRecord[]) {
    setDrilldown({
      title: 'Projects needing setup',
      items: items.map((p) => {
        const missing: string[] = [];
        if (!p.project_manager_id) missing.push('owner');
        if (!p.deadline && !p.estimated_close_date) missing.push('end date');
        if (!p.team_member_ids.length) missing.push('team');
        return {
          id: p.id,
          label: p.name || p.client_name || p.project_code,
          sublabel: missing.length ? `Needs: ${missing.join(', ')}` : 'Ready to start',
          href: `/tms/projects/${p.id}`
        };
      })
    });
  }

  const pager = usePagination(filtered, 25);

  return (
    <AppShell fillPage title="Technical Projects" subtitle="Every technical project — open one for its tasks, BOM requests, procurement and activity.">
      {(autoShowGuide || showGuide) && (
        <TmsGuideModal
          onClose={() => {
            dismissAutoGuide();
            setShowGuide(false);
          }}
        />
      )}
      {/* Top row, right side: the guide and the main action. */}
      <div className={tp.topBar}>
        <button type="button" className={tp.guideBtn} onClick={() => setShowGuide(true)}>
          <HelpCircle size={16} aria-hidden="true" />
          How TMS works
        </button>
        <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setShowForm(true)}>
          New Project
        </CommonButton>
      </div>

      <div className={tp.statRow}>
        <StatTile value={firstLoad ? '…' : projectStats.total} label="Total Projects" />
        <StatTile value={firstLoad ? '…' : projectStats.active} label="Active" tone="info" onClick={() => showProjects('Active Projects', projectStats.activeItems)} />
        <StatTile value={firstLoad ? '…' : projectStats.completed} label="Completed" tone="success" onClick={() => showProjects('Completed Projects', projectStats.completedItems)} />
        <StatTile value={firstLoad ? '…' : projectStats.needsSetup} label="Needs Setup" tone={projectStats.needsSetup ? 'warning' : 'default'} onClick={() => showNeedsSetup(projectStats.needsSetupItems)} />
        <StatTile value={firstLoad ? '…' : projectStats.nearDeadline} label="Near Deadline" tone={projectStats.nearDeadline ? 'warning' : 'default'} onClick={() => showProjects('Near Deadline', projectStats.nearDeadlineItems)} />
        <StatTile value={firstLoad ? '…' : projectStats.delayed} label="Delayed" tone={projectStats.delayed ? 'danger' : 'default'} onClick={() => showProjects('Delayed Projects', projectStats.delayedItems)} />
      </div>

      {showForm && (
        <Modal
          title="New technical project"
          ariaLabel="Create a technical project"
          size="wide"
          onClose={() => setShowForm(false)}
          dismissible={!creating}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setShowForm(false)} disabled={creating}>Cancel</CommonButton>
              <CommonButton type="submit" form="tms-project-form" variant="primary" loading={creating} loadingLabel="Creating…">Create project</CommonButton>
            </>
          }
        >
        <form id="tms-project-form" onSubmit={handleCreate}>
          <FieldRow>
            <Field label="Project name">
              <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
            </Field>
            <Field label="Department">
              <Select value={form.departmentId} onChange={(e) => setForm((f) => ({ ...f, departmentId: e.target.value }))} required>
                <option value="">Select department</option>
                {tmsDepartments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Project Type">
              <Select
                value={form.projectType}
                onChange={(e) => setForm((f) => ({ ...f, projectType: e.target.value as TmsProjectType, departmentIds: e.target.value === 'department' ? [] : f.departmentIds }))}
              >
                <option value="department">Department Project</option>
                <option value="combined">Combined Project</option>
              </Select>
            </Field>
          </FieldRow>
          <FieldRow>
            <Field label="Project Category">
              <Select
                value={form.projectCategory}
                onChange={(e) => setForm((f) => ({ ...f, projectCategory: e.target.value, projectCategoryOther: e.target.value === 'Other' ? f.projectCategoryOther : '' }))}
              >
                <option value="">Select category…</option>
                {TMS_PROJECT_CATEGORY_OPTIONS.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
                <option value="Other">Other</option>
              </Select>
            </Field>
            {form.projectCategory === 'Other' && (
              <Field label="Specify category">
                <Input
                  placeholder="e.g. Internal Tooling"
                  value={form.projectCategoryOther}
                  onChange={(e) => setForm((f) => ({ ...f, projectCategoryOther: e.target.value }))}
                />
              </Field>
            )}
          </FieldRow>
          {form.projectType === 'combined' && (
            <Field label="Other Departments Involved">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                {tmsDepartments.filter((d) => d.id !== form.departmentId).map((d) => {
                  const checked = form.departmentIds.includes(d.id);
                  return (
                    <label key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            departmentIds: e.target.checked ? [...f.departmentIds, d.id] : f.departmentIds.filter((id) => id !== d.id)
                          }))
                        }
                      />
                      {d.name}
                    </label>
                  );
                })}
              </div>
            </Field>
          )}
          <FieldRow>
            <Field label="Project Manager / Technical Manager">
              <Select value={form.projectManagerId} onChange={(e) => setForm((f) => ({ ...f, projectManagerId: e.target.value }))} disabled={!form.departmentId}>
                <option value="">{form.departmentId ? 'Unassigned' : 'Select a department first'}</option>
                {scopedUsers.map((u) => (
                  <option key={u.id} value={u.id}>{u.name || u.username}</option>
                ))}
              </Select>
            </Field>
          </FieldRow>
          <FieldRow>
            <Field label="Engineer's department">
              <Select value={teamDeptFilter} onChange={(e) => setTeamDeptFilter(e.target.value)}>
                <option value="">This project ({Array.from(scopedDepartmentNames).join(', ') || 'select a department first'})</option>
                {teamDepartmentOptions.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </Select>
            </Field>
          </FieldRow>
          <Field label={`Assign Technical Person${form.teamMemberIds.length ? ` (${form.teamMemberIds.length} selected)` : ''}`}>
            <PersonPicker
              options={teamUsers}
              selectedIds={form.teamMemberIds}
              onChange={(ids) => setForm((f) => ({ ...f, teamMemberIds: ids }))}
              multiple
              placeholder="Search engineer…"
              roleLabel={(role) => TMS_ROLE_LABEL[role] || role}
              emptyMessage={form.departmentId || teamDeptFilter ? 'No matching active Technical Team member in this department.' : 'Select a department first.'}
            />
          </Field>
          <FieldRow>
            <Field label="Client name">
              <Input value={form.clientName} onChange={(e) => setForm((f) => ({ ...f, clientName: e.target.value }))} />
            </Field>
            <Field label="Client contact details">
              <Input placeholder="Phone / email" value={form.clientContact} onChange={(e) => setForm((f) => ({ ...f, clientContact: e.target.value }))} />
            </Field>
            <Field label="Priority">
              <Select value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as TmsPriority }))}>
                {(Object.keys(TMS_PRIORITY_LABEL) as TmsPriority[]).map((p) => (
                  <option key={p} value={p}>{TMS_PRIORITY_LABEL[p]}</option>
                ))}
              </Select>
            </Field>
          </FieldRow>
          <FieldRow>
            <Field label="Start date">
              <Input type="date" value={form.startDate} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} />
            </Field>
            <Field label="Estimated close date">
              <Input type="date" value={form.estimatedCloseDate} onChange={(e) => setForm((f) => ({ ...f, estimatedCloseDate: e.target.value }))} />
            </Field>
            <Field label="Budget">
              <Input type="number" min="0" value={form.budget} onChange={(e) => setForm((f) => ({ ...f, budget: e.target.value }))} />
            </Field>
          </FieldRow>
          <Field label="Description">
            <Textarea rows={2} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
          </Field>
          <Field label="Notes / Remarks">
            <Textarea rows={2} value={form.remarks} onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))} />
          </Field>
          <div className={calcStyles.phasePlanBox}>
            <div className={calcStyles.phasePlanHead}>
              <span className={calcStyles.label}>Delivery Phases</span>
              <ToolbarButton
                disabled={creating}
                onClick={() =>
                  setForm((f) => ({ ...f, phases: [...f.phases, { name: '', description: '', expectedEndDate: '' }] }))
                }
              >
                + Add Phase
              </ToolbarButton>
            </div>
            <div className={calcStyles.small}>
              Optional — only if this project is delivered in stages. Each phase gets its own expected end date, separate from the project deadline.
            </div>
            {form.phases.map((phase, index) => (
              <div key={index} className={calcStyles.phasePlanRow}>
                <span className={calcStyles.phasePlanIndex}>{index + 1}</span>
                <Input
                  placeholder="Phase name, e.g. Site survey"
                  value={phase.name}
                  disabled={creating}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      phases: f.phases.map((p, i) => (i === index ? { ...p, name: e.target.value } : p))
                    }))
                  }
                />
                <Input
                  auto
                  type="date"
                  value={phase.expectedEndDate}
                  disabled={creating}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      phases: f.phases.map((p, i) => (i === index ? { ...p, expectedEndDate: e.target.value } : p))
                    }))
                  }
                />
                <ToolbarButton
                  disabled={creating}
                  onClick={() => setForm((f) => ({ ...f, phases: f.phases.filter((_, i) => i !== index) }))}
                >
                  Remove
                </ToolbarButton>
              </div>
            ))}
          </div>

        </form>
        </Modal>
      )}

      <FilterBar>
        <SearchInput placeholder="Search project code, name, client…" value={fSearch} onChange={(v) => setFSearch(v)} />
        <Dropdown
          multiple
          value={fDepartment}
          onChange={setFDepartment}
          placeholder="All departments"
          label="Department"
          options={TMS_DEPARTMENTS.map((d) => ({ value: d, label: d }))}
        />
        <Dropdown
          multiple
          value={fEmployee}
          onChange={setFEmployee}
          placeholder="All employees"
          label="Employee"
          ariaLabel="Filter by employee"
          // Department shown with the name because the same person can appear
          // across departments and this filter is most often used with the
          // department one ("AI department, and only Vraj").
          options={employeeOptions.map((u) => ({ value: u.id, label: u.name || u.username, description: u.department || undefined }))}
        />
        <Dropdown<TmsProjectStatus>
          multiple
          value={fStatus}
          onChange={setFStatus}
          placeholder="All statuses"
          label="Status"
          options={(Object.keys(TMS_PROJECT_STATUS_LABEL) as TmsProjectStatus[]).map((s) => ({ value: s, label: TMS_PROJECT_STATUS_LABEL[s] }))}
        />
        <Dropdown<TmsPriority>
          multiple
          value={fPriority}
          onChange={setFPriority}
          placeholder="All priorities"
          label="Priority"
          options={(Object.keys(TMS_PRIORITY_LABEL) as TmsPriority[]).map((p) => ({ value: p, label: TMS_PRIORITY_LABEL[p] }))}
        />
        <Dropdown<TmsProjectType>
          multiple
          value={fProjectType}
          onChange={setFProjectType}
          placeholder="All project types"
          label="Type"
          options={[
            { value: 'department', label: 'Department Project' },
            { value: 'combined', label: 'Combined Project' }
          ]}
        />
        <RefreshButton onRefresh={load} loading={loading} label="Refresh projects" pushRight />
      </FilterBar>

      {firstLoad ? (
        <SkeletonTable columns={11} rows={8} />
      ) : loadFailed ? (
        <ErrorState message="Could not load TMS projects — check your connection and try again." onRetry={load} />
      ) : (
        <>
        <Table
          columns={columns}
          rows={pager.rows}
          rowKey={(p) => p.id}
          empty={
            <EmptyState
              icon={Layers}
              title={projects.length === 0 ? 'No TMS projects yet' : 'No projects match your filters'}
              message={projects.length === 0 ? 'Create your first technical project to start assigning tasks and tracking work.' : 'Try clearing a filter or search term.'}
              action={<CommonButton variant="primary" size="md" leadingIcon={<Plus />} onClick={() => setShowForm(true)}>New Project</CommonButton>}
            />
          }
        />
        <TablePager {...pager.props} noun="projects" />
        </>
      )}

      {drilldown && (
        <Modal title={drilldown.title} ariaLabel={drilldown.title} onClose={() => setDrilldown(null)}>
          {drilldown.items.length === 0 ? (
            <p className={calcStyles.small}>Nothing in this bucket.</p>
          ) : (
            <ul className={tmsDashboardStyles.drilldownList}>
              {drilldown.items.map((item) => (
                <li key={item.id}>
                  <Link href={item.href} className={tmsDashboardStyles.drilldownRow} onClick={() => setDrilldown(null)}>
                    <span className={tmsDashboardStyles.drilldownLabel}>{item.label}</span>
                    <span className={tmsDashboardStyles.drilldownSublabel}>{item.sublabel}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </AppShell>
  );
}
