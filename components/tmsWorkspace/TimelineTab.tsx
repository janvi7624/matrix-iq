'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import SegmentedToggle from '@/components/ui/SegmentedToggle';
import { TASK_STATUSES, TASK_STATUS_LABEL, addDays, daysBetween, formatDay, parseDay, todayIso, type Project, type Task } from './data';
import { STATUS_COLOR } from './ui';
import s from './workspace.module.css';

type Zoom = 'day' | 'week' | 'month';
const DAY_PX: Record<Zoom, number> = { day: 34, week: 16, month: 6 };

/** Gantt-style timeline: the project span, then each task from its start to its due date. */
export default function TimelineTab({ project, tasks, onOpen }: { project: Project; tasks: Task[]; onOpen: (t: Task) => void }) {
  const [zoom, setZoom] = useState<Zoom>('week');
  const scroller = useRef<HTMLDivElement>(null);
  const today = todayIso();
  const rows = useMemo(() => [...tasks].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.dueDate.localeCompare(b.dueDate)), [tasks]);

  const starts = [project.startDate, ...tasks.map((t) => t.startDate), today];
  const ends = [project.endDate, ...tasks.map((t) => t.dueDate), today];
  const from = addDays(starts.reduce((m, d) => (d < m ? d : m)), -3);
  const to = addDays(ends.reduce((m, d) => (d > m ? d : m)), 4);
  const days = daysBetween(from, to) + 1;
  const px = DAY_PX[zoom];
  const width = days * px;
  const x = (iso: string) => daysBetween(from, iso) * px;

  // Open the chart scrolled so today is in view.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = Math.max(0, daysBetween(from, today) * px - el.clientWidth / 3);
  }, [from, today, px]);

  const ticks: { left: number; label: string; month: boolean }[] = [];
  const weekends: number[] = [];
  for (let i = 0; i < days; i++) {
    const iso = addDays(from, i);
    const d = parseDay(iso);
    const monthStart = d.getDate() === 1 || i === 0;
    if (zoom === 'day' && (d.getDay() === 0 || d.getDay() === 6)) weekends.push(i * px);
    if (zoom === 'day') ticks.push({ left: i * px, label: monthStart ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : String(d.getDate()), month: monthStart });
    else if (zoom === 'week' && (d.getDay() === 1 || monthStart)) ticks.push({ left: i * px, label: monthStart && d.getDay() !== 1 ? d.toLocaleDateString('en-IN', { month: 'short' }) : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), month: monthStart });
    else if (zoom === 'month' && monthStart) ticks.push({ left: i * px, label: d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }), month: true });
  }

  const barFor = (start: string, end: string) => ({ left: x(start), width: Math.max(px, (daysBetween(start, end) + 1) * px) });
  const done = (t: Task) => (t.status === 'completed' ? 100 : t.subtasks.length ? (t.subtasks.filter((st) => st.done).length / t.subtasks.length) * 100 : 0);
  const projectBar = barFor(project.startDate, project.endDate);

  return (
    <div className={s.stack} style={{ gap: 10 }}>
      <div className={s.toolbar}>
        <SegmentedToggle<Zoom>
          value={zoom}
          onChange={setZoom}
          options={[
            { value: 'day', label: 'Days' },
            { value: 'week', label: 'Weeks' },
            { value: 'month', label: 'Months' }
          ]}
        />
        <span className={s.muted}>
          {formatDay(project.startDate)} → {formatDay(project.endDate)} · {daysBetween(project.startDate, project.endDate) + 1} days
        </span>
        <span className={s.grow} />
        <div className={s.legend} style={{ marginTop: 0 }}>
          {TASK_STATUSES.map((st) => (
            <span key={st}>
              <i style={{ background: STATUS_COLOR[st] }} /> {TASK_STATUS_LABEL[st]}
            </span>
          ))}
        </div>
      </div>

      <div className={s.gantt}>
        <div className={s.ganttNames}>
          <div className={s.ganttHeadCell}>Task</div>
          <div className={s.ganttNameRow} style={{ fontWeight: 700, cursor: 'default' }}>
            <span>{project.name}</span>
          </div>
          {rows.map((t) => (
            <div key={t.id} className={s.ganttNameRow} onClick={() => onOpen(t)} title={t.title}>
              <i className={s.dot} style={{ background: STATUS_COLOR[t.status] }} aria-hidden />
              <span>{t.title}</span>
            </div>
          ))}
        </div>
        <div className={s.ganttScroll} ref={scroller}>
          <div className={s.ganttCanvas} style={{ width }}>
            <div className={s.ganttScale}>
              {ticks.map((tk) => (
                <span key={tk.left} className={`${s.ganttTick} ${tk.month ? s.ganttTickMonth : ''}`} style={{ left: tk.left }}>{tk.label}</span>
              ))}
            </div>
            {weekends.map((left) => (
              <span key={left} className={s.ganttWeekend} style={{ left, width: px }} />
            ))}
            {ticks.map((tk) => (
              <span key={`g${tk.left}`} className={s.ganttGrid} style={{ left: tk.left, top: 44 }} />
            ))}
            {today >= from && today <= to ? <span className={s.ganttToday} style={{ left: x(today) + px / 2 }} /> : null}
            <div className={s.ganttRow}>
              <span className={s.ganttBar} style={{ ...projectBar, background: project.color, opacity: 0.85, cursor: 'default' }} title={`${project.name}: ${formatDay(project.startDate)} → ${formatDay(project.endDate)}`}>
                <span>{project.code}</span>
              </span>
            </div>
            {rows.map((t) => {
              const bar = barFor(t.startDate, t.dueDate);
              const overdue = t.status !== 'completed' && t.dueDate < today;
              return (
                <div key={t.id} className={s.ganttRow}>
                  <button
                    type="button"
                    className={s.ganttBar}
                    style={{ ...bar, background: STATUS_COLOR[t.status], outline: overdue ? '2px solid #e03131' : undefined, outlineOffset: 1 }}
                    onClick={() => onOpen(t)}
                    title={`${t.key} ${t.title}\n${formatDay(t.startDate)} → ${formatDay(t.dueDate)} · ${TASK_STATUS_LABEL[t.status]}${overdue ? ' · overdue' : ''}`}
                  >
                    <span className={s.ganttBarFill} style={{ width: `${done(t)}%` }} />
                    <span>{bar.width > 70 ? t.title : ''}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {!rows.length ? <p className={s.muted}>No tasks to plot yet. Add tasks with start and due dates to see them here.</p> : null}
    </div>
  );
}
