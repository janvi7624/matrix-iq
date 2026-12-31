import styles from './stageTimeline.module.css';

export interface StageTimelineStep {
  label: string;
  at: string | null;
  by?: string | null;
  note?: string | null;
}

function formatStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function daysBetween(a: string, b: string): number | null {
  const ms = new Date(b).getTime() - new Date(a).getTime();
  return Number.isFinite(ms) && ms >= 0 ? Math.floor(ms / 86_400_000) : null;
}

/**
 * The dated stages of a request, oldest first: done stages show who and when
 * (with the days taken since the previous stage); the next undone stage is
 * marked "Pending", later ones are greyed out.
 */
export default function StageTimeline({ steps, title }: { steps: StageTimelineStep[]; title?: string }) {
  if (!steps.length) return null;
  const firstPending = steps.findIndex((s) => !s.at);
  // Days since the previous dated stage, worked out up front.
  const gaps = steps.map((s, i) => {
    if (!s.at) return null;
    const prev = steps.slice(0, i).reverse().find((p) => p.at);
    return prev?.at ? daysBetween(prev.at, s.at) : null;
  });
  return (
    <div className={styles.wrap}>
      {title && <div className={styles.title}>{title}</div>}
      <ol className={styles.list}>
        {steps.map((s, i) => {
          const done = !!s.at;
          const state = done ? styles.done : i === firstPending ? styles.current : styles.later;
          const gap = gaps[i];
          return (
            <li key={s.label} className={`${styles.step} ${state}`}>
              <span className={styles.dot} aria-hidden="true" />
              <div className={styles.body}>
                <div className={styles.top}>
                  <span className={styles.label}>{s.label}</span>
                  {done ? <span className={styles.when}>{formatStamp(s.at!)}</span> : <span className={styles.when}>{i === firstPending ? 'Pending' : '—'}</span>}
                </div>
                {(done && s.by) || gap !== null ? (
                  <div className={styles.meta}>
                    {done && s.by ? <>by {s.by}</> : null}
                    {gap !== null ? <span className={styles.gap}>{gap === 0 ? 'same day' : `+${gap} day${gap === 1 ? '' : 's'}`}</span> : null}
                  </div>
                ) : null}
                {s.note && <div className={styles.note}>{s.note}</div>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
