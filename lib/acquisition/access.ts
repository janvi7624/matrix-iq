import type { UserRole } from '../types';

// AI Client Acquisition — who may do what (design Rev 3.6 §24.3 control 2).
//
// Pure and client-safe. Server routes call these; the UI uses the same
// functions only to hide buttons, never as the control.
//
// Deliberately narrow for the MVP: the internal sales leadership roles. A
// wider rollout is an admin decision (Module Manager shows the tile; these
// checks still decide what the API allows).

export type AcquisitionAction = 'view' | 'edit' | 'run_ai' | 'review' | 'approve' | 'convert';

const USE_ROLES: readonly UserRole[] = ['superadmin', 'admin', 'manager', 'user', 'marketing'];
const APPROVE_ROLES: readonly UserRole[] = ['superadmin', 'admin', 'manager'];

export const ACQUISITION_NAV_ROLES: UserRole[] = [...USE_ROLES];

export function canAcquisition(role: string | null | undefined, action: AcquisitionAction): boolean {
  if (!role) return false;
  if (action === 'approve') return APPROVE_ROLES.includes(role as UserRole);
  return USE_ROLES.includes(role as UserRole);
}

export function acquisitionPermissions(role: string | null | undefined): Record<AcquisitionAction, boolean> {
  return {
    view: canAcquisition(role, 'view'),
    edit: canAcquisition(role, 'edit'),
    run_ai: canAcquisition(role, 'run_ai'),
    review: canAcquisition(role, 'review'),
    approve: canAcquisition(role, 'approve'),
    convert: canAcquisition(role, 'convert')
  };
}
