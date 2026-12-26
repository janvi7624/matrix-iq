import { beforeEach, describe, expect, it, vi } from 'vitest';

// Drives the real store functions against a recorded sequelize.query, so the
// organisation filter, slot choice and erasure are checked on the SQL that
// would actually run. The database's own constraints are not exercised here.
const { calls, replies } = vi.hoisted(() => ({
  calls: [] as { sql: string; replacements: Record<string, unknown> }[],
  replies: [] as unknown[]
}));
vi.mock('../../lib/db', () => ({
  db: {},
  sequelize: {
    query: vi.fn(async (sql: string, o: { replacements: Record<string, unknown> }) => {
      calls.push({ sql, replacements: o.replacements });
      const r = replies.shift() ?? [];
      if (r instanceof Error) throw r;
      return r;
    }),
    transaction: vi.fn(async (fn: (t: unknown) => unknown) => fn({}))
  }
}));

import { normalisePhone, validateContact } from '../../lib/acquisition/contactInput';
import { planImport, validateProspect } from '../../lib/acquisition/prospectInput';
import { addContact, eraseContacts, listContacts, updateContact } from '../../lib/acquisition/store';

const NONE = { companyKeys: new Set<string>(), domains: new Set<string>() };
const PERSON = { name: 'QA_TEST_ Person', designation: 'IT Head', email: 'qa_test@example.com', phone: '+919876543210' };
const pgError = (code: string) => Object.assign(new Error(code), { parent: { code } });

beforeEach(() => {
  calls.length = 0;
  replies.length = 0;
});

describe('contact validation', () => {
  it('normalises email case, phone punctuation and spacing', () => {
    expect(validateContact({ name: '  QA_TEST_   Person ', designation: 'IT Head', email: 'QA_Test@Example.com', phone: '+91 98765-43210' })).toEqual({ ok: true, value: PERSON });
  });
  it('needs a name and at least one way to reach the person', () => {
    expect(validateContact({ email: 'qa_test@example.com' }).ok).toBe(false);
    expect(validateContact({ name: 'QA_TEST_ P' }).ok).toBe(false);
    expect(validateContact({ name: 'QA_TEST_ P', phone: '9876543210' }).ok).toBe(true);
    expect(validateContact(null).ok).toBe(false);
  });
  it('refuses malformed values, even when the other channel is good', () => {
    expect(validateContact({ ...PERSON, phone: '9.87654E+09' }).ok).toBe(false);
    expect(validateContact({ ...PERSON, email: 'a@x.com, b@x.com' }).ok).toBe(false);
    expect(validateContact({ ...PERSON, name: 'qa@example.com' }).ok).toBe(false);
    expect(validateContact({ ...PERSON, name: 'x'.repeat(121) }).ok).toBe(false);
  });
  it('rejects implausible phone numbers', () => {
    expect(normalisePhone('1234567')).toBe('');
    expect(normalisePhone('1234567890123456')).toBe('');
    expect(normalisePhone('(0261) 234-5678')).toBe('02612345678');
  });
  it('keeps company free text closed to personal data', () => {
    expect(validateProspect({ companyName: 'QA_TEST_ Co', notes: 'ask qa_test@example.com' }).errors[0]).toMatch(/under Contacts/);
  });
});

describe('CSV contact mode', () => {
  const csv = 'Company,Contact Name,Designation,Email,Mobile\nQA_TEST_ A,QA_TEST_ Person,IT Head,qa_test@example.com,+91 98765 43210\nQA_TEST_ B,,,,\nQA_TEST_ C,,,qa_test@example.com,\nQA_TEST_ A,QA_TEST_ Other,,other@example.com,';
  it('is off unless asked for', () => {
    expect(planImport(csv, NONE).fileErrors[0]).toMatch(/personal contact data/);
  });
  it('imports people, allows company-only rows, and rejects half a contact', () => {
    const plan = planImport(csv, NONE, { contacts: true });
    expect(plan.fileErrors).toEqual([]);
    expect(plan.rows.map((r) => r.status)).toEqual(['valid', 'valid', 'invalid', 'duplicate_in_file']);
    expect(plan.rows[0].contact).toEqual(PERSON);
    expect(plan.rows[1].contact).toBeUndefined();
    expect(plan.rows[3].reasons.join(' ')).toMatch(/contact is not imported/);
    expect(plan.summary.contacts).toBe(1);
  });
  it('joins first and last name', () => {
    const plan = planImport('Company,First Name,Last Name,Phone\nQA_TEST_ A,Test,Person,9876543210', NONE, { contacts: true });
    expect(plan.rows[0].contact?.name).toBe('Test Person');
  });
  it('still refuses columns it has nowhere to put', () => {
    expect(planImport('Company,LinkedIn\nQA_TEST_ A,x', NONE, { contacts: true }).fileErrors[0]).toMatch(/"linkedin"/);
  });
});

describe('contact store', () => {
  it('takes the free slot and scopes every statement to the organisation', async () => {
    replies.push([{ id: 'p1' }], [{ slot: 1 }], [{ id: 'c1' }]);
    expect(await addContact('org-a', 'u1', 'p1', PERSON, 'manual')).toEqual({ ok: true, id: 'c1' });
    expect(calls[0].sql).toMatch(/FOR UPDATE/);
    expect(calls[2].replacements).toMatchObject({ slot: 2, source: 'manual', email: PERSON.email });
    for (const c of calls) {
      expect(c.sql).toMatch(/organization_id/);
      expect(c.replacements.org).toBe('org-a');
    }
  });
  it('refuses a third contact without inserting', async () => {
    replies.push([{ id: 'p1' }], [{ slot: 1 }, { slot: 2 }]);
    expect(await addContact('org-a', 'u1', 'p1', PERSON, 'manual')).toEqual({ ok: false, reason: 'full' });
    expect(calls).toHaveLength(2);
  });
  it('reports another organisation’s prospect as not found, and a repeated email as a duplicate', async () => {
    replies.push([]);
    expect(await addContact('org-b', 'u1', 'p1', PERSON, 'manual')).toEqual({ ok: false, reason: 'not_found' });
    replies.push([{ id: 'p1' }], [], []);
    expect(await addContact('org-a', 'u1', 'p1', PERSON, 'manual')).toEqual({ ok: false, reason: 'duplicate' });
    replies.push(pgError('23505'));
    expect(await updateContact('org-a', 'p1', 'c1', PERSON)).toBe('duplicate');
  });
  it('erases the personal data in the same statement that removes the contact', async () => {
    replies.push([{ id: 'c1' }]);
    expect(await eraseContacts('org-a', 'p1', 'c1')).toBe(1);
    for (const col of ['name', 'designation', 'email', 'phone']) expect(calls[0].sql).toContain(`${col} = ''`);
    expect(calls[0].sql).toContain('deleted_at = now()');
  });
  it('reads as "not set up" before the migration runs, and hides no other error', async () => {
    replies.push(pgError('42P01'));
    expect(await listContacts('org-a', 'p1')).toBeNull();
    replies.push(pgError('57014'));
    await expect(listContacts('org-a', 'p1')).rejects.toThrow('57014');
  });
});
