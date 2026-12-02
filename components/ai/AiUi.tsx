'use client';

import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import styles from './aiUi.module.css';

// Small building blocks shared by every AI screen, so Settings, Scoring
// Rules, Run Log and Knowledge read as one product in the app's current look.

export { styles as aiStyles };

export function AiSection({
  icon: Icon,
  title,
  description,
  aside,
  padded,
  children
}: {
  icon?: LucideIcon;
  title: string;
  description?: ReactNode;
  aside?: ReactNode;
  padded?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={styles.section}>
      <header className={styles.sectionHead}>
        {Icon && (
          <span className={styles.sectionIcon}>
            <Icon size={18} />
          </span>
        )}
        <div>
          <h3 className={styles.sectionTitle}>{title}</h3>
          {description && <p className={styles.sectionDesc}>{description}</p>}
        </div>
        {aside && <div className={styles.sectionAside}>{aside}</div>}
      </header>
      <div className={padded ? styles.sectionBodyPad : styles.sectionBody}>{children}</div>
    </section>
  );
}

export function AiRow({ label, help, children, autoWidth }: { label: ReactNode; help?: ReactNode; children: ReactNode; autoWidth?: boolean }) {
  return (
    <div className={styles.row}>
      <div className={styles.rowText}>
        <div className={styles.rowLabel}>{label}</div>
        {help && <div className={styles.rowHelp}>{help}</div>}
      </div>
      <div className={autoWidth ? styles.rowControlAuto : styles.rowControl}>{children}</div>
    </div>
  );
}

export function AiSwitch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`${styles.switch} ${checked ? styles.switchOn : ''}`}
      onClick={() => onChange(!checked)}
    />
  );
}

export function AiNotice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'error' | 'ok'; children: ReactNode }) {
  const cls = { info: styles.noticeInfo, warn: styles.noticeWarn, error: styles.noticeError, ok: styles.noticeOk }[tone];
  return <div className={`${styles.notice} ${cls}`}>{children}</div>;
}

export function AiPill({ tone, children }: { tone: 'on' | 'off' | 'warn' | 'bad'; children: ReactNode }) {
  const cls = { on: styles.pillOn, off: styles.pillOff, warn: styles.pillWarn, bad: styles.pillBad }[tone];
  return (
    <span className={`${styles.pill} ${cls}`}>
      <span className={styles.dot} />
      {children}
    </span>
  );
}
