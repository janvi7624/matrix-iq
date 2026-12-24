'use client';

import styles from './platform.module.css';

export default function PrintButton({ label = 'Print / save as PDF' }: { label?: string }) {
  return <button type="button" className={`${styles.secondary} ${styles.noPrint}`} onClick={() => window.print()}>{label}</button>;
}
