import { describe, expect, it } from 'vitest';
import { CUSTOMIZATION_STATUSES, platformNextStatuses, type CustomizationEvent, type CustomizationStatus } from '../../lib/platform/customizationRules';
import {
  clientFilterOf,
  CLIENT_GUIDE,
  CUSTOMIZATION_STAGES,
  formatDay,
  historyTitle,
  isMessage,
  oneTimeTotals,
  PLATFORM_GROUPS,
  PLATFORM_GUIDE,
  platformMoves,
  stageIndex,
  stoppedReason
} from '../../lib/platform/customizationGuide';

describe('stages', () => {
  it('every status is in one stage, except the two that stop a request', () => {
    for (const s of CUSTOMIZATION_STATUSES) {
      const stopped = s === 'REJECTED' || s === 'CANCELLED';
      expect(CUSTOMIZATION_STAGES.filter((stage) => stage.statuses.includes(s)), s).toHaveLength(stopped ? 0 : 1);
      expect(stageIndex(s) === -1, s).toBe(stopped);
    }
  });
});

describe('what each side is told', () => {
  it('the organization is asked to act exactly when it has a decision to make', () => {
    expect(CUSTOMIZATION_STATUSES.filter((s) => CLIENT_GUIDE[s].tone === 'action')).toEqual(['PROPOSAL_SENT', 'CLIENT_APPROVAL']);
    expect(clientFilterOf('PROPOSAL_SENT')).toBe('action');
    expect(clientFilterOf('TESTING')).toBe('progress');
    expect(clientFilterOf('CANCELLED')).toBe('closed');
  });

  it('the Platform waits exactly when the client has the decision', () => {
    expect(CUSTOMIZATION_STATUSES.filter((s) => PLATFORM_GUIDE[s].tone === 'info')).toEqual(['PROPOSAL_SENT', 'CLIENT_APPROVAL']);
  });

  it('the list tabs leave no status out', () => {
    const split = PLATFORM_GROUPS.filter((g) => g.key !== 'open' && g.key !== 'all').flatMap((g) => g.statuses);
    expect([...split].sort()).toEqual([...CUSTOMIZATION_STATUSES].sort());
    expect(PLATFORM_GROUPS.find((g) => g.key === 'all')!.statuses).toHaveLength(CUSTOMIZATION_STATUSES.length);
  });
});

describe('platformMoves', () => {
  it('offers exactly the allowed moves, each with a name and at most one main one', () => {
    for (const from of CUSTOMIZATION_STATUSES) {
      const moves = platformMoves(from);
      expect(moves.map((m) => m.to), from).toEqual(platformNextStatuses(from));
      expect(moves.every((m) => m.label && m.hint), from).toBe(true);
      expect(moves.filter((m) => m.kind === 'main').length, from).toBeLessThanOrEqual(1);
      expect(moves.filter((m) => m.kind === 'stop').map((m) => m.to).every((to) => to === 'REJECTED' || to === 'CANCELLED'), from).toBe(true);
    }
  });

  it('has no main step while the client decides', () => {
    for (const s of ['PROPOSAL_SENT', 'CLIENT_APPROVAL'] as CustomizationStatus[]) expect(platformMoves(s).some((m) => m.kind === 'main')).toBe(false);
  });
});

describe('messages, history and totals', () => {
  it('separates what people wrote from the steps', () => {
    expect((['status', 'comment', 'attachment', 'proposal', 'decision', 'pricing', 'invoice', 'release'] as CustomizationEvent['kind'][]).filter((kind) => isMessage({ kind }))).toEqual(['comment', 'attachment']);
  });

  it('names a step in words the reader knows', () => {
    expect(historyTitle({ kind: 'status', fromStatus: null, toStatus: 'REQUESTED' }, 'client')).toBe('Request created');
    expect(historyTitle({ kind: 'status', fromStatus: 'ESTIMATION', toStatus: 'PROPOSAL_SENT' }, 'client')).toBe('Now: Needs your approval');
    expect(historyTitle({ kind: 'status', fromStatus: 'ESTIMATION', toStatus: 'PROPOSAL_SENT' }, 'platform')).toBe('Now: Waiting for approval');
  });

  it('gives the latest reason a request stopped, and none while it is running', () => {
    const events = [{ toStatus: 'REJECTED' as const, body: 'Too expensive' }, { toStatus: 'UNDER_REVIEW' as const, body: '' }, { toStatus: 'REJECTED' as const, body: 'Not needed now' }];
    expect(stoppedReason('REJECTED', events)).toBe('Not needed now');
    expect(stoppedReason('UNDER_REVIEW', events)).toBe('');
    expect(stoppedReason('REJECTED', [{ toStatus: 'REJECTED', body: 'Proposal declined. Over budget' }])).toBe('Over budget');
  });

  it('adds GST to the fee after discount', () => {
    expect(oneTimeTotals({ oneTimeFee: 35000, discount: 5000, gstRate: 18 })).toEqual({ net: 30000, gst: 5400, total: 35400 });
    expect(oneTimeTotals({ oneTimeFee: null, discount: 0, gstRate: 18 })).toEqual({ net: 0, gst: 0, total: 0 });
    expect(oneTimeTotals({ oneTimeFee: 999.99, discount: 0, gstRate: 18 })).toEqual({ net: 999.99, gst: 180, total: 1179.99 });
  });

  it('writes dates in full', () => {
    expect(formatDay('2027-01-31')).toBe('31 Jan 2027');
    expect(formatDay(null)).toBe('');
  });
});
