'use client';

import { useEffect, useMemo, useState } from 'react';
import Modal from './ui/Modal';
import SearchInput from './ui/SearchInput';
import { SkeletonList } from './ui/Skeleton';
import { TMS_TASK_STATUS_LABEL, TMS_PRIORITY_LABEL, formatTmsDueDate } from '@/lib/tmsLabels';
import calcStyles from './calculator.module.css';
import styles from './dailyReport.module.css';

export interface TmsLinkableTask {
  id: string;
  name: string;
  description: string;
  projectName: string;
  status: string;
  priority: string;
  dueDate: string;
  progressPercent: number;
}

// "Select Existing TMS Task" — the employee's own open work, searchable by
// task name, project, and status (per the integration brief). Fetched fresh
// every time it opens rather than cached: a task someone else just
// reassigned away, or one completed since the last report, should not be
// offered.
export default function TmsTaskPicker({
  employeeId,
  alreadyLinkedTaskIds,
  onClose,
  onSelect
}: {
  employeeId?: string;
  /** Task ids already linked to a row elsewhere in THIS report — offered
   *  but disabled, so the same task can't end up linked to two rows on the
   *  same day (see DailyReportForm.tsx's own comment on why that's worth
   *  preventing even though it isn't a duplicate TMS task). */
  alreadyLinkedTaskIds: string[];
  onClose: () => void;
  onSelect: (task: TmsLinkableTask) => void;
}) {
  const [tasks, setTasks] = useState<TmsLinkableTask[] | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams();
        if (employeeId) params.set('employeeId', employeeId);
        const response = await fetch(`/api/daily-reports/tms-tasks?${params.toString()}`);
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          if (!cancelled) setError(body?.error || 'Could not load your technical tasks.');
          return;
        }
        const body: { tasks: TmsLinkableTask[] } = await response.json();
        if (!cancelled) setTasks(body.tasks);
      } catch {
        if (!cancelled) setError('Could not reach the server.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [employeeId]);

  const filtered = useMemo(() => {
    if (!tasks) return [];
    const q = search.trim().toLowerCase();
    if (!q) return tasks;
    return tasks.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.projectName.toLowerCase().includes(q) ||
        (TMS_TASK_STATUS_LABEL[t.status as keyof typeof TMS_TASK_STATUS_LABEL] ?? t.status).toLowerCase().includes(q)
    );
  }, [tasks, search]);

  // Open work first — that's what a day's report is normally about.
  // Recently completed tasks are still offered (see the API route: picking
  // them avoids re-typing finished work as a duplicate task), but in their
  // own section underneath instead of mixed in at the top.
  const open = filtered.filter((t) => t.status !== 'completed');
  const done = filtered.filter((t) => t.status === 'completed');

  return (
    <Modal title="Select a technical task" ariaLabel="Select an existing technical task to link" onClose={onClose} size="wide">
      <div className={styles.tmsPickerSearch}>
        <SearchInput
          placeholder="Search by task name, project or status…"
          value={search}
          onChange={(v) => setSearch(v)}
          autoFocus
        />
      </div>

      {tasks === null && !error && <SkeletonList rows={5} avatar={false} />}
      {error && <div className={styles.errorText}>{error}</div>}
      {tasks !== null && !error && filtered.length === 0 && (
        <div className={calcStyles.small}>
          {tasks.length === 0
            ? 'No open technical tasks are assigned to you right now.'
            : 'Nothing matches that search.'}
        </div>
      )}

      {filtered.length > 0 && (
        <div className={styles.tmsPickerList}>
          {open.length > 0 && done.length > 0 && (
            <div className={`${styles.tmsPickerGroup} ${styles.tmsPickerGroupOpen}`}>
              Open tasks <b>{open.length}</b>
            </div>
          )}
          {open.map(renderRow)}
          {done.length > 0 && (
            <div className={`${styles.tmsPickerGroup} ${styles.tmsPickerGroupDone}`}>
              Completed recently <b>{done.length}</b> <span>· last 7 days, in case you finished it before writing today&rsquo;s report</span>
            </div>
          )}
          {done.map(renderRow)}
        </div>
      )}
    </Modal>
  );

  function renderRow(task: TmsLinkableTask) {
            const alreadyLinked = alreadyLinkedTaskIds.includes(task.id);
            return (
              <button
                key={task.id}
                type="button"
                className={`${styles.tmsPickerRow} ${task.status === 'completed' ? styles.tmsPickerRowDone : styles.tmsPickerRowOpen}`}
                disabled={alreadyLinked}
                onClick={() => onSelect(task)}
              >
                <div className={styles.tmsPickerRowMain}>
                  <span className={styles.tmsPickerRowName}>{task.name}</span>
                  <span className={styles.tmsPickerRowProject}>{task.projectName}</span>
                </div>
                <div className={styles.tmsPickerRowMeta}>
                  {alreadyLinked ? (
                    <span>Already in today&rsquo;s report</span>
                  ) : (
                    <>
                      <span className={styles.tmsPickerStatus}>{TMS_TASK_STATUS_LABEL[task.status as keyof typeof TMS_TASK_STATUS_LABEL] ?? task.status}</span>
                      <span>{TMS_PRIORITY_LABEL[task.priority as keyof typeof TMS_PRIORITY_LABEL] ?? task.priority}</span>
                      <span>Due {formatTmsDueDate(task.dueDate)}</span>
                    </>
                  )}
                </div>
              </button>
            );
  }
}
