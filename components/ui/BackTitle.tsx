import type { ReactNode } from 'react';
import styles from './backTitle.module.css';

/**
 * The first line of a page's first card: the page's Back button beside its
 * heading, so Back does not take a row of its own. Without `back` (the same
 * card in a pop-up or another portal) it is just the heading.
 */
export default function BackTitle({ back, children }: { back?: ReactNode; children: ReactNode }) {
  if (!back) return <>{children}</>;
  return (
    <div className={styles.row}>
      {back}
      <div className={styles.text}>{children}</div>
    </div>
  );
}
