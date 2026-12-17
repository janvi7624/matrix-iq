import { describe, expect, it } from 'vitest';
import { APPROVED_OTHER_PREFIX, isApprovedOtherClose, lostReasonLabel } from '../../lib/salesStageRules';

describe('Close Project → Other (manager approved)', () => {
  it('is recognised, so health scoring can leave it out', () => {
    expect(isApprovedOtherClose(`${APPROVED_OTHER_PREFIX}Client merged`)).toBe(true);
    expect(isApprovedOtherClose('other: client merged')).toBe(false);
    expect(isApprovedOtherClose('ghosted')).toBe(false);
  });
  it('reads as approved Other with its reason', () => {
    expect(lostReasonLabel(`${APPROVED_OTHER_PREFIX}Client merged`)).toBe('Other (manager approved) — Client merged');
  });
});
