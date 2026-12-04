'use client';

import { useEffect, useState } from 'react';
import AppShell from './AppShell';
import PageBackButton from '@/components/ui/PageBackButton';
import StatusBadge from './ui/StatusBadge';
import PriorityBadge from './ui/PriorityBadge';
import { SkeletonDetail } from './ui/Skeleton';
import { TmsProjectRecord, TmsTaskRecord } from '@/lib/types';
import { tmsProjectProgress } from '@/lib/tmsLabels';
import {
  TMS_PROJECT_STATUS_LABEL, TMS_PROJECT_STATUS_TONE,
  TMS_TASK_STATUS_LABEL, TMS_TASK_STATUS_TONE,
  TMS_PRIORITY_LABEL, TMS_PRIORITY_TONE
} from '@/lib/tmsLabels';
import historyStyles from './quotationHistory.module.css';
import styles from './mySoldProjects.module.css';
import rd from './tmsRecordDetail.module.css';
import StatTile from './ui/StatTile';
import Table, { TableColumn } from './ui/Table';
import EmptyState from './ui/EmptyState';
import { ListChecks, Lock } from 'lucide-react';

function initialsOf(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function formatDate(value: string): string {
  if (!value) return '—';
  try { return new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); } catch { return value; }
}

interface Payload {
  project: TmsProjectRecord;
  tasks: TmsTaskRecord[];
}

// Read-only project + full task list, for the Sales side — the detail
// counterpart to MySoldProjectsView. No edit/assign/status controls exist
// here at all (not just hidden): this component never calls a write route.
export default function MySoldProjectDetailView({ id }: { id: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/tms/my-sales-projects/${id}`);
        const body = await res.json().catch(() => null);
        if (!res.ok) { setError(body?.error || 'Could not load this project.'); return; }
        setData(body);
      } catch {
        setError('Could not reach the server.');
      }
    })();
  }, [id]);

  if (error) {
    return (
      <AppShell title="My Sold Projects" subtitle="TMS status — read-only">
        <div>
          <div className={rd.topBar}>
            <PageBackButton fallbackRoute="/tms/my-sold-projects" />
          </div>
          <div className={historyStyles.loginError}>{error}</div>
        </div>
      </AppShell>
    );
  }

  if (!data) {
    return (
      <AppShell title="My Sold Projects" subtitle="TMS status — read-only">
        <div>
          <div className={rd.topBar}>
            <PageBackButton fallbackRoute="/tms/my-sold-projects" />
          </div>
          <SkeletonDetail panels={2} pairs={6} withTopRow={false} />
        </div>
      </AppShell>
    );
  }

  const { project, tasks } = data;
  const today = new Date().toISOString().slice(0, 10);
  const progress = tmsProjectProgress(project);
  const open = (t: TmsTaskRecord) => t.status !== 'completed' && t.status !== 'cancelled';
  const done = tasks.filter((t) => t.status === 'completed').length;
  const overdue = tasks.filter((t) => open(t) && !!t.due_date && t.due_date < today).length;
  const active = tasks.filter((t) => open(t)).length;
  const projectLate = !!project.deadline && project.deadline < today && project.status !== 'completed' && project.status !== 'cancelled';
  const departments = project.department_names.length ? project.department_names.join(', ') : project.department_name || '—';

  const columns: TableColumn<TmsTaskRecord>[] = [
    { key: 'task', header: 'Task', render: (t) => <span className={styles.title} title={t.name}>{t.name}</span> },
    { key: 'assignee', header: 'Assignee', headerClassName: styles.cSales, cellClassName: styles.clip, render: (t) => t.assignee_name || <span className={styles.muted}>—</span> },
    { key: 'status', header: 'Status', headerClassName: styles.cStatus, render: (t) => <StatusBadge tone={TMS_TASK_STATUS_TONE[t.status]} label={TMS_TASK_STATUS_LABEL[t.status]} /> },
    { key: 'priority', header: 'Priority', headerClassName: styles.cPriority, render: (t) => <PriorityBadge tone={TMS_PRIORITY_TONE[t.priority]} label={TMS_PRIORITY_LABEL[t.priority]} /> },
    {
      key: 'progress',
      header: 'Progress',
      headerClassName: styles.cProgress,
      render: (t) => {
        const pct = Math.max(0, Math.min(100, Number(t.progress_percent) || 0));
        return (
          <div className={styles.progress}>
            <span className={styles.progressTrack}><span className={`${styles.progressFill} ${pct >= 100 ? styles.progressDone : ''}`} style={{ width: `${pct}%` }} /></span>
            <span className={styles.progressValue}>{pct}%</span>
          </div>
        );
      }
    },
    {
      key: 'due',
      header: 'Due',
      headerClassName: styles.cDate,
      render: (t) => {
        const late = open(t) && !!t.due_date && t.due_date < today;
        return (
          <div className={styles.twoLine}>
            <span className={late ? styles.danger : undefined}>{formatDate(t.due_date)}</span>
            {late && <span className={styles.tagDanger}>Overdue</span>}
          </div>
        );
      }
    }
  ];

  return (
    <AppShell title={project.name} subtitle="TMS status for a deal you sold — read-only">
      <div className={rd.topBar}>
        <PageBackButton fallbackRoute="/tms/my-sold-projects" />
        <StatusBadge tone={TMS_PROJECT_STATUS_TONE[project.status]} label={TMS_PROJECT_STATUS_LABEL[project.status]} />
        <PriorityBadge tone={TMS_PRIORITY_TONE[project.priority]} label={TMS_PRIORITY_LABEL[project.priority]} />
        {projectLate && <span className={rd.tagDanger}>Past deadline</span>}
        <span className={rd.grow} />
        {/* Read-only: the Technical Team's own view into their work on your
            deal. Nothing on this page writes. */}
        <span className={styles.readOnlyPill} title="To change anything here, contact the project's team.">
          <Lock size={13} aria-hidden="true" /> Read-only
        </span>
      </div>

      {/* ---- Summary ---- */}
      <section className={rd.summary}>
        <div className={rd.summaryHead}>
          <span className={rd.code}>{project.project_code}</span>
          <h2 className={rd.summaryTitle}>{project.name}</h2>
          <div className={styles.heroProgress}>
            <div className={styles.heroProgressHead}>
              <span>Progress</span>
              <strong>{progress}%</strong>
            </div>
            <span className={styles.progressTrack}><span className={`${styles.progressFill} ${progress >= 100 ? styles.progressDone : ''}`} style={{ width: `${progress}%` }} /></span>
          </div>
        </div>
        <dl className={rd.facts}>
          <div className={rd.fact}><dt>Client</dt><dd>{project.client_name || '—'}</dd></div>
          <div className={rd.fact}><dt>Department</dt><dd title={departments}>{departments}</dd></div>
          <div className={rd.fact}><dt>Sold by</dt><dd>{project.sales_person_name || project.sales_person_username || '—'}</dd></div>
          <div className={rd.fact}><dt>Start date</dt><dd>{formatDate(project.start_date)}</dd></div>
          <div className={rd.fact}><dt>Deadline</dt><dd>{formatDate(project.deadline)}{projectLate && <span className={rd.tagDanger}>Late</span>}</dd></div>
          <div className={rd.fact}><dt>Estimated close</dt><dd>{formatDate(project.estimated_close_date)}</dd></div>
          <div className={rd.fact}><dt>Actual close</dt><dd>{project.actual_close_date ? <>{formatDate(project.actual_close_date)}<span className={rd.tagOk}>Closed</span></> : '—'}</dd></div>
        </dl>
      </section>

      <div className={styles.taskStats}>
        <StatTile value={tasks.length} label="Tasks" tone="brand" />
        <StatTile value={active} label="Open" tone="info" />
        <StatTile value={done} label="Completed" tone="success" />
        <StatTile value={overdue} label="Overdue" tone={overdue ? 'danger' : 'default'} />
      </div>

      <div className={rd.layout}>
        <div className={rd.main}>
          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>Tasks <span className={rd.count}>{tasks.length}</span></h3>
            <Table
              columns={columns}
              rows={tasks}
              rowKey={(t) => t.id}
              tableClassName={styles.fitTable}
              rowClassName={(t) => (open(t) && t.due_date && t.due_date < today ? styles.rowLate : undefined)}
              empty={<EmptyState icon={ListChecks} title="No tasks yet" message="No tasks logged on this project yet." />}
            />
          </section>
        </div>

        <aside className={rd.side}>
          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>Team</h3>
            <div className={styles.person}>
              <span className={styles.avatar} aria-hidden="true">{initialsOf(project.project_manager_name)}</span>
              <span className={styles.twoLine}>
                <span className={styles.personName}>{project.project_manager_name || 'No manager yet'}</span>
                <span className={styles.sub}>Project manager</span>
              </span>
            </div>
            {project.team_member_names.length > 0 ? (
              <ul className={styles.peopleList}>
                {project.team_member_names.map((name) => (
                  <li key={name} className={styles.person}>
                    <span className={styles.avatarSoft} aria-hidden="true">{initialsOf(name)}</span>
                    <span className={styles.personName}>{name}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={rd.muted}>No engineers assigned yet.</p>
            )}
          </section>

          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>Description</h3>
            <p className={project.description ? rd.text : rd.muted}>{project.description || 'No description provided.'}</p>
          </section>
        </aside>
      </div>
    </AppShell>
  );
}
