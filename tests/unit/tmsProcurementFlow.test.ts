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
