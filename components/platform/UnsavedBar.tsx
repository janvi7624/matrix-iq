'use client';

import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import CommonButton from '@/components/ui/CommonButton';
import styles from './unsavedBar.module.css';

// Unsaved changes, always in reach: floats at the bottom of the window
// wherever the page is scrolled. Rendered into <body> so no scrolling or
// clipping parent can hold it back. Only render it after a user's change —
// it needs the browser's document.
export default function UnsavedBar({ title, detail, busy, onDiscard, onSave }: { title: string; detail: ReactNode; busy: boolean; onDiscard: () => void; onSave: () => void }) {
  return createPortal(
    <div className={styles.dock}>
      <div className={styles.bar} role="region" aria-label="Unsaved changes">
        <span className={styles.dot} aria-hidden="true" />
        <div className={styles.text} role="status">
          <strong>{title}</strong>
          <span>{detail}</span>
        </div>
        <div className={styles.actions}>
          <CommonButton type="button" variant="secondary" size="md" disabled={busy} onClick={onDiscard}>Discard</CommonButton>
          <CommonButton type="button" variant="success" size="md" disabled={busy} onClick={onSave}>Review and save</CommonButton>
        </div>
      </div>
    </div>,
    document.body
  );
}
