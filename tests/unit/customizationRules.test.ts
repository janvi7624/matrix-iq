import { describe, expect, it } from 'vitest';
import {
  clientView,
  CustomizationInputError,
  nextInvoiceable,
  parseMilestones,
  parsePlanning,
  parsePricingInput,
  parseRequestDetails,
  platformMoveNeedsNote,
  platformNextStatuses,
  pricingEditable,
  proposalProblem,
  publishingAllowed,
  type CustomizationEvent,
  type CustomizationRecord
} from '../../lib/platform/customizationRules';
import { buyerParty, gstinStateCode, isValidGstin, parseGstSettings, splitGst, GstSettingsError } from '../../lib/platform/gst';

const pricing = (o: Partial<CustomizationRecord['pricing']> = {}) => ({ oneTimeFee: 35000, discount: 0, gstRate: 18, recurringFee: 0, maintenanceFee: 0, ...o });

const record = (o: Partial<CustomizationRecord> = {}): CustomizationRecord => ({
  id: 'r1',
  number: 'CR-2026-0001',
  organizationId: 'org-a',
  organizationName: 'Org A',
  title: 'Asset Management',
  category: 'Module',
  scope: 'Track laptops',
  spec: '',
  priority: 'normal',
  status: 'ESTIMATION',
  requestedVia: 'organization',
  requestedBy: 'Ravi (ravi)',
  estimateHours: 120,
  estimatedCost: 18000,
  pricing: pricing(),
  eta: '2027-01-31',
  assignees: ['dev@nanta.tech'],
  moduleKey: null,
  proposalSentAt: null,
  approvedAt: null,
  approvedBy: null,
  deliveredAt: null,
  createdBy: 'ravi',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-02T00:00:00Z',
  ...o
});

const event = (o: Partial<CustomizationEvent>): CustomizationEvent => ({
  id: 'e', kind: 'comment', visibility: 'client', body: '', fromStatus: null, toStatus: null, attachment: null, actorType: 'platform', actor: 'dev@nanta.tech', createdAt: '2026-12-02T00:00:00Z', ...o
});

describe('customization lifecycle', () => {
  it('follows the brief’s order, with rejection, cancellation and revision paths', () => {
    expect(platformNextStatuses('REQUESTED')).toEqual(['UNDER_REVIEW', 'REJECTED', 'CANCELLED']);
    expect(platformNextStatuses('ESTIMATION')).toContain('PROPOSAL_SENT');
    expect(platformNextStatuses('PROPOSAL_SENT')).toContain('ESTIMATION');
    expect(platformNextStatuses('APPROVED')).not.toContain('DEPLOYED');
    expect(platformNextStatuses('COMPLETED')).toEqual([]);
    expect(platformNextStatuses('CANCELLED')).toEqual([]);
  });

  it('a move that stands for the client’s decision needs a note', () => {
    expect(platformMoveNeedsNote('PROPOSAL_SENT', 'APPROVED')).toBe(true);
    expect(platformMoveNeedsNote('CLIENT_APPROVAL', 'DEPLOYED')).toBe(true);
    expect(platformMoveNeedsNote('REQUESTED', 'REJECTED')).toBe(true);
    expect(platformMoveNeedsNote('APPROVED', 'IN_DEVELOPMENT')).toBe(false);
  });

  it('pricing is fixed from the moment the proposal is sent', () => {
    expect(pricingEditable('ESTIMATION')).toBe(true);
    expect(pricingEditable('PROPOSAL_SENT')).toBe(false);
    expect(pricingEditable('IN_DEVELOPMENT')).toBe(false);
  });

  it('the module is handed over from Testing onwards only', () => {
    expect(publishingAllowed('IN_DEVELOPMENT')).toBe(false);
    expect(publishingAllowed('TESTING')).toBe(true);
    expect(publishingAllowed('REJECTED')).toBe(false);
  });
});

describe('customization pricing', () => {
  it('recurring and maintenance fees default to 0 — charged only when explicitly set', () => {
    expect(parsePricingInput({ oneTimeFee: '35000' })).toEqual({ oneTimeFee: 35000, discount: 0, gstRate: 18, recurringFee: 0, maintenanceFee: 0 });
  });

  it('refuses negative money and a discount above the fee', () => {
    expect(() => parsePricingInput({ oneTimeFee: '-1' })).toThrow(CustomizationInputError);
    expect(() => parsePricingInput({ oneTimeFee: '100', discount: '101' })).toThrow(/Discount/);
  });

  it('a proposal needs a fee, and milestones that add up to it after discount', () => {
    expect(proposalProblem(pricing({ oneTimeFee: null }), [])).toMatch(/one-time fee/);
    expect(proposalProblem(pricing({ discount: 5000 }), [{ amount: 15000 }, { amount: 15000 }])).toBeNull();
    expect(proposalProblem(pricing(), [{ amount: 15000 }])).toMatch(/add up/);
  });

  it('milestones need names and positive amounts', () => {
    expect(parseMilestones([{ title: 'Kick-off', amount: '10000', dueDate: '2027-01-05' }])).toEqual([{ title: 'Kick-off', amount: 10000, dueDate: '2027-01-05' }]);
    expect(() => parseMilestones([{ title: '', amount: 1 }])).toThrow(CustomizationInputError);
    expect(() => parseMilestones([{ title: 'x', amount: 0 }])).toThrow(CustomizationInputError);
  });
});

describe('what may be invoiced', () => {
  it('nothing before the client approves', () => {
    expect(nextInvoiceable('PROPOSAL_SENT', pricing(), [], false).kind).toBe('none');
  });

  it('the whole fee once, when there are no milestones', () => {
    expect(nextInvoiceable('APPROVED', pricing({ discount: 5000 }), [], false)).toEqual({ kind: 'full', amount: 30000 });
    expect(nextInvoiceable('APPROVED', pricing(), [], true)).toMatchObject({ kind: 'none', reason: expect.stringMatching(/already/) });
  });

  it('each milestone once; a voided milestone invoice can be raised again', () => {
    const ms = [
      { id: 'm1', title: 'Start', amount: 17500, invoiceId: 'i1', invoiceLive: true },
      { id: 'm2', title: 'Delivery', amount: 17500, invoiceId: 'i2', invoiceLive: false },
      { id: 'm3', title: 'Support', amount: 1, invoiceId: null, invoiceLive: false }
    ];
    expect(nextInvoiceable('IN_DEVELOPMENT', pricing(), ms, false)).toEqual({ kind: 'milestones', ids: ['m2', 'm3'] });
  });

  it('a free customization has nothing to invoice', () => {
    expect(nextInvoiceable('APPROVED', pricing({ oneTimeFee: 0 }), [], false).kind).toBe('none');
  });
});

describe('client view', () => {
  const events = [
    event({ id: 'e1', visibility: 'internal', body: 'Margin is thin, quote high' }),
    event({ id: 'e2', visibility: 'client', body: 'We will send a proposal' }),
    event({ id: 'e3', visibility: 'client', actorType: 'organization', actor: 'Ravi (ravi)', body: 'Thanks' })
  ];

  it('never carries internal notes, cost, hours or the team', () => {
    const v = clientView(record({ status: 'PROPOSAL_SENT' }), [], events);
    const json = JSON.stringify(v);
    expect(json).not.toContain('Margin is thin');
    expect(json).not.toContain('18000');
    expect(json).not.toContain('dev@nanta.tech');
    expect(v).not.toHaveProperty('estimatedCost');
    expect(v).not.toHaveProperty('assignees');
    expect(v.events.map((e) => e.actor)).toEqual(['NANTA TECH', 'Ravi (ravi)']);
  });

  it('shows the price only once the proposal has gone out', () => {
    expect(clientView(record({ status: 'ESTIMATION' }), [], []).pricing).toBeNull();
    expect(clientView(record({ status: 'PROPOSAL_SENT', pricing: pricing({ discount: 5000 }) }), [], []).pricing).toMatchObject({ net: 30000 });
  });

  it('offers a decision exactly when one is due', () => {
    expect(clientView(record({ status: 'PROPOSAL_SENT' }), [], []).decision).toEqual(['approve', 'reject']);
    expect(clientView(record({ status: 'CLIENT_APPROVAL' }), [], []).decision).toEqual(['approve', 'reject']);
    expect(clientView(record({ status: 'IN_DEVELOPMENT' }), [], []).decision).toBeNull();
  });
});

describe('request forms', () => {
  it('details need a title; priority is checked', () => {
    expect(parseRequestDetails({ title: 'Asset Management' }).priority).toBe('normal');
    expect(() => parseRequestDetails({ title: 'x' })).toThrow(CustomizationInputError);
    expect(() => parseRequestDetails({ title: 'Asset', priority: 'asap' })).toThrow(CustomizationInputError);
  });

  it('planning de-duplicates the team and checks the date', () => {
    expect(parsePlanning({ assignees: 'a@x\nb@x, a@x', eta: '' })).toMatchObject({ assignees: ['a@x', 'b@x'], eta: null });
    expect(() => parsePlanning({ eta: '31/01/2027' })).toThrow(CustomizationInputError);
  });
});

describe('GST', () => {
  it('checks GSTIN shape and reads the state from it', () => {
    expect(isValidGstin('27AAPFU0939F1ZV')).toBe(true);
    expect(gstinStateCode('27AAPFU0939F1ZV')).toBe('27');
    expect(isValidGstin('99AAPFU0939F1ZV')).toBe(false);
    expect(isValidGstin('27AAPFU0939F1Z')).toBe(false);
  });

  it('CGST + SGST always add up to the GST printed, to the paisa', () => {
    const s = splitGst(999.99, 18, '27', '27');
    expect(s.cgst).toBe(s.sgst);
    expect(s.gst).toBe(Math.round((s.cgst + s.sgst) * 100) / 100);
    expect(s.total).toBe(Math.round((999.99 + s.gst) * 100) / 100);
  });

  it('an unknown buyer state is treated as intra-state and flagged', () => {
    expect(splitGst(100, 18, '27', '')).toMatchObject({ interState: false, placeOfSupplyAssumed: true, cgst: 9, sgst: 9 });
  });

  it('settings: the state follows the GSTIN; bad input is refused', () => {
    expect(parseGstSettings({ sellerName: 'NANTA TECH', sellerGstin: '27aapfu0939f1zv', sellerStateCode: '29' }).sellerStateCode).toBe('27');
    expect(() => parseGstSettings({ sellerName: 'NANTA TECH', sellerGstin: 'NOTAGSTIN' })).toThrow(GstSettingsError);
    expect(() => parseGstSettings({ sellerName: '', defaultRate: 18 })).toThrow(GstSettingsError);
    expect(() => parseGstSettings({ sellerName: 'N', defaultRate: 40 })).toThrow(GstSettingsError);
  });

  it('the buyer is the organization’s legal name and GSTIN', () => {
    expect(buyerParty({ name: 'Acme', legal_name: 'Acme Pvt Ltd', profile: { gstin: '29AAPFU0939F1ZV', address: 'Bengaluru' } })).toEqual({ name: 'Acme Pvt Ltd', gstin: '29AAPFU0939F1ZV', stateCode: '29', address: 'Bengaluru' });
    expect(buyerParty({ name: 'Acme', profile: null }).stateCode).toBe('');
  });
});
