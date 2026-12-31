'use client';

import { useState } from 'react';
import { Check, Clock, Minus, Undo2 } from 'lucide-react';
import type { TimelineStep } from '@/lib/types';
import styles from './stageTimeline.module.css';

const ICON = { done: Check, current: Clock, returned: Undo2, skipped: Minus } as const;

function formatStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** " · 9 days so far": days since the last dated step. Empty when under a day or unknown. */
function sinceLastStep(steps: TimelineStep[], now: number): string {
  const last = steps.reduce((max, s) => Math.max(max, s.at ? new Date(s.at).getTime() || 0 : 0), 0);
  const days = last ? Math.floor((now - last) / 86_400_000) : 0;
  return days > 0 ? ` · ${days} day${days === 1 ? '' : 's'} so far` : '';
}

/**
 * Where a request is now, in one line, then every step with its status, who
 * did it and when. `hold` = payment is on hold.
 */
export default function StageTimeline({ steps, title, hold }: { steps: TimelineStep[]; title?: string; hold?: boolean }) {
  const [openedAt] = useState(() => Date.now());
  if (!steps.length) return null;
  const active = steps.find((s) => s.state === 'current' || s.state === 'returned');
  const onHold = !!hold && active?.state === 'current';
  const tone = !active ? styles.ok : active.state === 'returned' || onHold ? styles.bad : styles.wait;
  return (
    <div className={styles.wrap}>
      {title && <div className={styles.title}>{title}</div>}
      <div className={`${styles.now} ${tone}`}>
        {active ? onHold ? 'Payment is on hold' : `${active.headline}${sinceLastStep(steps, openedAt)}` : 'All steps finished'}
      </div>
      <ol className={styles.list}>
        {steps.map((s, i) => {
          const Icon = s.state === 'later' ? null : ICON[s.state];
          const when = s.at ? formatStamp(s.at) : '';
          const who = s.state === 'done' || s.state === 'returned' ? [s.by, when || 'Date not recorded'].filter(Boolean).join(' · ') : '';
          return (
            <li key={s.label} className={`${styles.step} ${styles[s.state]}`} aria-current={s === active ? 'step' : undefined}>
              <span className={styles.dot} aria-hidden="true">{Icon ? <Icon size={14} strokeWidth={2.5} /> : i + 1}</span>
              <div className={styles.body}>
                <div className={styles.top}>
                  <span className={styles.label}>{s.label}</span>
                  <span className={styles.pill}>{onHold && s === active ? 'On hold' : s.status}</span>
                </div>
                {who && <div className={styles.meta}>{who}</div>}
                {s.note && <div className={styles.meta}>{s.note}</div>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
