import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeDraft, draftKey, encodeDraft, listDrafts, readDraft, removeDraft, writeDraft } from '@/lib/formDraft';
import { nextRowId, quotationDraftHref, quotationDraftSlot } from '@/lib/quotationDraft';
import { restoreDailyReportPayload } from '@/lib/dailyReportDraft';

const DAY = 24 * 60 * 60_000;

function fakeStorage(full = false) {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { if (full) throw new Error('QuotaExceededError'); map.set(k, v); },
    removeItem: (k: string) => void map.delete(k)
  };
}

describe('auto-saved drafts', () => {
  beforeEach(() => void vi.stubGlobal('window', { localStorage: fakeStorage() }));
  afterEach(() => vi.unstubAllGlobals());

  it('brings back what was saved, Sets included', () => {
    const key = draftKey('u1', 'quotation', 'new');
    writeDraft(key, { name: 'Asha', ticks: new Set([1, 3]) }, 14, 1000);
    expect(readDraft(key, 2000)).toEqual({ at: 1000, data: { name: 'Asha', ticks: new Set([1, 3]) } });
    expect(decodeDraft(encodeDraft({ a: [new Set(['x'])] }))).toEqual({ a: [new Set(['x'])] });
  });

  it('keeps people on one computer apart, newest draft first', () => {
    writeDraft(draftKey('u1', 'quotation', 'new'), { n: 1 }, 14, 1000);
    writeDraft(draftKey('u1', 'quotation', 'project:P1'), { n: 2 }, 14, 2000);
    writeDraft(draftKey('u2', 'quotation', 'new'), { n: 3 }, 14, 3000);
    expect(listDrafts('u1', 'quotation', 4000).map((d) => d.slot)).toEqual(['project:P1', 'new']);
    removeDraft(draftKey('u1', 'quotation', 'new'));
    expect(listDrafts('u1', 'quotation', 4000)).toHaveLength(1);
  });

  it('expires, and does not look newer when nothing changed', () => {
    const key = draftKey('u1', 'f', 's');
    expect(writeDraft(key, { a: 1 }, 14, 1000)).toBe(1000);
    expect(writeDraft(key, { a: 1 }, 14, 5000)).toBe(1000);
    expect(writeDraft(key, { a: 2 }, 14, 5000)).toBe(5000);
    expect(readDraft(key, 5000 + 14 * DAY)).toBeNull();
  });

  it('says so when the browser refuses to save', () => {
    vi.stubGlobal('window', { localStorage: fakeStorage(true) });
    expect(writeDraft(draftKey('u1', 'f', 's'), { a: 1 }, 14)).toBeNull();
  });
});

describe('quotation draft addresses', () => {
  it.each([['tab=new', 'new'], ['projectId=P1', 'project:P1'], ['reviseId=Q1&projectId=P1', 'revise:Q1']])('%s → %s, and back', (query, slot) => {
    expect(quotationDraftSlot(new URLSearchParams(query))).toBe(slot);
    expect(quotationDraftSlot(new URLSearchParams(quotationDraftHref(slot).split('?')[1]))).toBe(slot);
  });

  it('never reuses a row id, including negative carried-over ones', () => {
    expect(nextRowId([{ id: -3 }], [{ id: 4 }])).toBe(5);
    expect(nextRowId([])).toBe(1);
  });
});

describe('restoring a daily report', () => {
  const template = { autoMeasures: ['Leads'], channels: ['AV', 'AI'] };
  const adj = (count: number) => ({ auto_adjustments: [{ measure: 'Leads', channel: 'AV', projectId: 'P', projectName: 'P', count }] });

  it('keeps typed cells and refreshes the auto ones with this copy’s own additions', () => {
    const out = restoreDailyReportPayload(
      { header: adj(2), entries: [], matrix: { Leads: { AV: 3, AI: 0 }, Meetings: { AV: 7 } } },
      { header: adj(1), entries: [], matrix: { Leads: { AV: 6, AI: 4 }, Meetings: { AV: 0 } } },
      template
    );
    expect(out.matrix).toEqual({ Leads: { AV: 7, AI: 4 }, Meetings: { AV: 7 } });
  });

  it('refreshes GEM quotation rows, adds new ones and keeps typed rows', () => {
    const out = restoreDailyReportPayload(
      { header: {}, matrix: {}, entries: [{ text: 'mine' }, { proposal_quotation_id: 'Q1', value: 1 }] },
      { header: {}, matrix: {}, entries: [{ proposal_quotation_id: 'Q1', value: 9 }, { proposal_quotation_id: 'Q2', value: 5 }] },
      {}
    );
    expect(out.entries).toEqual([{ text: 'mine' }, { proposal_quotation_id: 'Q1', value: 9 }, { proposal_quotation_id: 'Q2', value: 5 }]);
  });
});
