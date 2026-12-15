import { describe, expect, it } from 'vitest';
import { needsFollowUp } from '../../lib/followUp';

const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();

describe('needsFollowUp on decided deals', () => {
  it('flags an old sent quotation on an open project', () => {
    expect(needsFollowUp({ created_at: old, status: 'sent' })).toBe(true);
  });
  it('skips a quotation whose project is Won or Lost', () => {
    expect(needsFollowUp({ created_at: old, status: 'sent', project_closed: true })).toBe(false);
  });
  it('skips approved and rejected quotations', () => {
    expect(needsFollowUp({ created_at: old, status: 'approved' })).toBe(false);
    expect(needsFollowUp({ created_at: old, status: 'rejected' })).toBe(false);
  });
});
