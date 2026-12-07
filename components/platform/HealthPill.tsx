import type { HealthStatus } from '@/lib/platform/healthRules';
import styles from './platform.module.css';

const LABEL: Record<HealthStatus, string> = { ok: 'OK', warn: 'Check', error: 'Problem' };

/** Green / amber / red status pill for /platform/health. */
export default function HealthPill({ status }: { status: HealthStatus }) {
  return <span className={`${styles.pill} ${styles[`pill_${status}`]}`}>{LABEL[status]}</span>;
}
