import { CUSTOMIZATION_STATUS_LABEL, type CustomizationStatus } from '@/lib/platform/customizationRules';
import styles from './platform.module.css';

const TONE: Partial<Record<CustomizationStatus, string>> = {
  REQUESTED: styles.badge_trial,
  PROPOSAL_SENT: styles.badge_trial,
  CLIENT_APPROVAL: styles.badge_trial,
  APPROVED: styles.badge_active,
  IN_DEVELOPMENT: styles.badge_active,
  TESTING: styles.badge_active,
  DEPLOYED: styles.badge_active,
  COMPLETED: styles.badge_active,
  REJECTED: styles.badge_cancelled,
  CANCELLED: styles.badge_cancelled
};

export function CustomizationStatusBadge({ status }: { status: CustomizationStatus }) {
  return <span className={`${styles.badge} ${TONE[status] ?? ''}`}>{CUSTOMIZATION_STATUS_LABEL[status]}</span>;
}
