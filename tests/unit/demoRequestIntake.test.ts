import { describe, it, expect, vi, beforeEach } from 'vitest';

// The public "Request a demo" form's qualifying answers (industry, team size,
// module interests) are stored as their own web_* columns so assignment rules
// and lead scoring can read them — they used to survive only as prose inside
// `notes`. These tests pin the two things that are easy to break later:
//
//   1. the answers reach createOrMergeLead as structured `web` input, AND
//      still appear in notes for the rep reading the lead; and
//   2. web module interests are NEVER written into `interests`, which is
//      DomainKey ('av' | 'robotics' | ...) and drives the Leads interest
//      filter. The two vocabularies are different and mixing them would
//      corrupt that filter.

vi.mock('../../lib/leadStore', () => ({ createOrMergeLead: vi.fn() }));
vi.mock('../../lib/departmentStore', () => ({ listDepartmentManagers: vi.fn() }));
vi.mock('../../lib/userStore', () => ({ findUserById: vi.fn() }));
vi.mock('../../lib/auditLogStore', () => ({ logAudit: vi.fn() }));
vi.mock('../../lib/notificationStore', () => ({ notifyUsers: vi.fn() }));
vi.mock('../../lib/email/emailService', () => ({ sendEmail: vi.fn() }));

import { createOrMergeLead } from '../../lib/leadStore';
import { listDepartmentManagers } from '../../lib/departmentStore';
import { logAudit } from '../../lib/auditLogStore';
import { ingestDemoRequest } from '../../lib/demoRequestIntake';
import { INDUSTRY_OPTIONS, INTEREST_OPTIONS, TEAM_SIZE_OPTIONS } from '../../lib/landingContent';

const createLeadMock = vi.mocked(createOrMergeLead);
const managersMock = vi.mocked(listDepartmentManagers);

const INPUT = {
  name: 'QA_TEST_Visitor',
  company: 'QA_TEST_Integrator Pvt Ltd',
  mobile: '+919900000000',
  email: 'qa_test_visitor@example.com',
  designation: 'Operations Head',
  city: 'Ahmedabad',
  industry: 'AV & automation',
  teamSize: '51–200',
  interests: ['Sales & CRM', 'Project delivery'],
  preferredDate: '2027-01-15',
  message: 'Quoting takes three days.'
};

beforeEach(() => {
  vi.clearAllMocks();
  managersMock.mockResolvedValue({ Sales: [{ id: 'u1', username: 'sales.manager', name: 'Sales Manager' }] } as never);
  createLeadMock.mockResolvedValue({ record: { id: 'lead-1', priority: 'warm' }, merged: false } as never);
});

describe('demo request intake — qualifying fields', () => {
  it('passes industry, team size and module interests as structured web input', async () => {
    await ingestDemoRequest(INPUT, '1.2.3.4');

    const [input] = createLeadMock.mock.calls[0];
    expect(input.web).toEqual({
      industry: 'AV & automation',
      teamSize: '51–200',
      interests: ['Sales & CRM', 'Project delivery']
    });
  });

  it('never puts website module interests into the DomainKey interests column', async () => {
    await ingestDemoRequest(INPUT, '1.2.3.4');

    const [input] = createLeadMock.mock.calls[0];
    // Must stay empty: 'Sales & CRM' is not a DomainKey, and the Leads
    // interest filter queries this column with a JSONB contains.
    expect(input.interests).toEqual([]);
    expect(input.subInterests).toEqual([]);
  });

  it('still records the answers in notes, for the rep reading the lead', async () => {
    await ingestDemoRequest(INPUT, '1.2.3.4');

    const [input] = createLeadMock.mock.calls[0];
    expect(input.notes).toContain('Industry: AV & automation');
    expect(input.notes).toContain('Team size: 51–200');
    expect(input.notes).toContain('Interested in: Sales & CRM, Project delivery');
  });

  it('omits an answer the visitor left blank rather than writing an empty line', async () => {
    await ingestDemoRequest({ ...INPUT, industry: '', teamSize: '', interests: [] }, '1.2.3.4');

    const [input] = createLeadMock.mock.calls[0];
    expect(input.web).toEqual({ industry: '', teamSize: '', interests: [] });
    expect(input.notes).not.toContain('Industry:');
    expect(input.notes).not.toContain('Team size:');
    expect(input.notes).not.toContain('Interested in:');
  });

  it('keeps the lead routed to Sales and audit-logged, as before', async () => {
    const result = await ingestDemoRequest(INPUT, '1.2.3.4');

    expect(result).toEqual({ leadId: 'lead-1', merged: false });
    expect(createLeadMock.mock.calls[0][1]).toBe('sales.manager');
    expect(createLeadMock.mock.calls[0][0].leadSource).toBe('website');
    expect(vi.mocked(logAudit)).toHaveBeenCalledOnce();
  });
});

describe('qualifying option lists', () => {
  it('keeps the industry list distinct from the product DomainKey vocabulary', () => {
    // A regression guard for the mistake this design exists to avoid: if
    // someone "aligns" these lists, web answers and domain filtering collide.
    const domainKeys = ['av', 'robotics', 'ai', 'si', 'visitiq'];
    for (const option of INDUSTRY_OPTIONS) expect(domainKeys).not.toContain(option);
  });

  it('offers a short, non-empty set of options for each qualifying field', () => {
    expect(INDUSTRY_OPTIONS.length).toBeGreaterThan(1);
    expect(INDUSTRY_OPTIONS.length).toBeLessThanOrEqual(6);
    expect(TEAM_SIZE_OPTIONS.length).toBeGreaterThan(1);
    expect(INTEREST_OPTIONS.length).toBeGreaterThan(1);
    for (const list of [INDUSTRY_OPTIONS, TEAM_SIZE_OPTIONS, INTEREST_OPTIONS]) {
      expect(new Set(list).size).toBe(list.length);
      for (const option of list) expect(option.trim()).toBe(option);
    }
  });
});
