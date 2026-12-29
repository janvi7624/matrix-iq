import type { UserRole } from '@/lib/types';
import styles from './calculator.module.css';

// Apart from the builder, so showing someone's role doesn't load it.
export const ROLE_LABELS: Record<UserRole, string> = { superadmin: 'Super Admin', admin: 'Admin', manager: 'Manager', engineer: 'Engineer', 'technical-manager': 'Technical Manager', 'team-lead': 'Team Lead', technician: 'Technician', backoffice: 'Back Office', user: 'Sales', marketing: 'Marketing', accounts: 'Accounts', hr: 'HR' };
export const ROLE_PILL_CLASS: Record<UserRole, string> = {
  superadmin: styles.rolePillSuperadmin,
  admin: styles.rolePillAdmin,
  manager: styles.rolePillManager,
  engineer: styles.rolePillTechnical,
  'technical-manager': styles.rolePillTechnical,
  'team-lead': styles.rolePillTechnical,
  technician: styles.rolePillTechnical,
  backoffice: styles.rolePillBackoffice,
  user: styles.rolePillUser,
  marketing: styles.rolePillMarketing,
  accounts: styles.rolePillAccounts,
  hr: styles.rolePillHr
};
