import { describe, expect, it } from 'vitest';
import { currentStepIndex, decisionPatch, nextActions } from '../../lib/tmsProcurementFlow';

describe('procurement flow', () => {
  it('offers Approve and Reject while approval is pending', () => {
    expect(nextActions({ purchase_status: 'approval_pending', delivery_status: 'pending' }).map((a) => a.key)).toEqual(['approve', 'reject']);
  });

  it('places each status on the stepper, received last and cancelled off it', () => {
    expect(currentStepIndex({ purchase_status: 'quotation_received', delivery_status: 'pending' })).toBe(1);
    expect(currentStepIndex({ purchase_status: 'ordered', delivery_status: 'received' })).toBe(6);
    expect(currentStepIndex({ purchase_status: 'cancelled', delivery_status: 'cancelled' })).toBe(-1);
  });

  it('offers delivery steps once ordered, and nothing once received', () => {
    expect(nextActions({ purchase_status: 'ordered', delivery_status: 'pending' }).map((a) => a.key)).toEqual(['received', 'partial']);
    expect(nextActions({ purchase_status: 'ordered', delivery_status: 'received' })).toEqual([]);
  });

  it('approves without touching remarks when no remark is given', () => {
    expect(decisionPatch({ remarks: 'urgent' }, 'approve', '', 'mahesh', '2026-12-09')).toEqual({ purchaseStatus: 'approved' });
  });

  it('rejects by cancelling purchase and delivery, keeping the reason in remarks', () => {
    expect(decisionPatch({ remarks: 'urgent' }, 'reject', 'Over budget', 'mahesh', '2026-12-09')).toEqual({
      purchaseStatus: 'cancelled',
      deliveryStatus: 'cancelled',
      remarks: 'urgent\nRejected by mahesh on 2026-12-09: Over budget'
    });
  });
});

import { canDecideProcurement, payableAmount, waitingOn } from '../../lib/tmsProcurementFlow';

describe('procurement — who acts', () => {
  const people = { approverId: 'pm-1', approverName: 'Asha' };
  it('only the project manager or an admin can decide', () => {
    expect(canDecideProcurement({ id: 'pm-1', role: 'manager' }, people)).toBe(true);
    expect(canDecideProcurement({ id: 'x', role: 'manager' }, people)).toBe(false);
    expect(canDecideProcurement({ id: 'x', role: 'admin' }, people)).toBe(true);
    expect(canDecideProcurement({ id: '', role: 'user' }, { approverId: '', approverName: '' })).toBe(false);
  });
  it('names the approver while approval is pending', () => {
    const w = waitingOn({ purchase_status: 'approval_pending', delivery_status: 'pending' }, people);
    expect(w?.isApproval).toBe(true);
    expect(w?.who).toContain('Asha');
    expect(waitingOn({ purchase_status: 'ordered', delivery_status: 'received' }, people)).toBeNull();
  });
  it('pays the final cost, else quoted, else estimate', () => {
    expect(payableAmount({ final_cost: 0, quoted_cost: 500, estimated_cost: 400, quantity: 1 })).toEqual({ amount: 500, basis: 'quoted' });
    expect(payableAmount({ final_cost: 0, quoted_cost: 0, estimated_cost: 0, quantity: 1 }).basis).toBe('none');
  });
});
