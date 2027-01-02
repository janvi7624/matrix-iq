import { describe, expect, it } from 'vitest';
import { buildCompletionRecord, emptyCompletion, parseCompletion, projectFileCount, validateCompletion, type CompletionInput } from '@/lib/tmsProjectCompletion';

const PID = '11111111-1111-4111-8111-111111111111';
function valid(): CompletionInput {
  return {
    ...emptyCompletion(),
    departments: ['av', 'other'],
    otherDepartment: 'Solar',
    products: { av: { products: [{ id: PID, name: 'Interactive Panel' }], other: false, otherText: '' }, other: { products: [], other: true, otherText: 'Inverter' } },
    installationDate: '2026-12-20',
    warranty: true,
    warrantyTenure: '2 years',
    contacts: [{ name: 'QA_TEST_ Client', phone: '+91 98765 43210', designation: 'Facility Manager', company: '', email: '' }],
    serials: [{ product: 'Interactive Panel', serial: 'SN-1' }, { product: 'Interactive Panel', serial: 'SN-2' }],
    reports: ['/uploads/tms-projects/report.pdf']
  };
}

describe('tms project completion', () => {
  it('accepts a full multi-department record', () => {
    expect(validateCompletion(valid(), '2026-12-24')).toEqual({});
    expect(parseCompletion(valid()).ok).toBe(true);
  });

  it('requires department, products, contact, report', () => {
    const e = validateCompletion({ ...emptyCompletion(), contacts: [] }, '2026-12-24');
    expect(e.departments).toBeTruthy();
    expect(e.contacts).toBeTruthy();
    expect(e.reports).toBeTruthy();
    expect(validateCompletion({ ...valid(), products: {} }, '2026-12-24').products).toBeTruthy();
  });

  it('applies conditional rules', () => {
    expect(validateCompletion({ ...valid(), otherDepartment: '' }).otherDepartment).toBeTruthy();
    expect(validateCompletion({ ...valid(), warrantyTenure: '' }).warrantyTenure).toBeTruthy();
    expect(validateCompletion({ ...valid(), warranty: false, warrantyTenure: '' }).warrantyTenure).toBeUndefined();
    expect(validateCompletion({ ...valid(), installationDate: '' }).installationDate).toBeTruthy();
    expect(validateCompletion({ ...valid(), installationRequired: false, installationDate: '' }).installationDate).toBeUndefined();
    expect(validateCompletion({ ...valid(), installationDate: '2027-01-05' }, '2026-12-24').installationDate).toBeTruthy();
  });

  it('validates phone, email and serials', () => {
    const c = valid();
    c.contacts = [{ ...c.contacts[0], phone: '12ab', email: 'nope' }];
    c.serials = [{ product: 'A', serial: 'X1' }, { product: 'A', serial: 'x1' }, { product: 'A', serial: '' }];
    const e = validateCompletion(c, '2026-12-24');
    expect(e['contact.0.phone']).toBeTruthy();
    expect(e['contact.0.email']).toBeTruthy();
    expect(e['serial.1']).toMatch(/Duplicate/);
    expect(e['serial.2']).toBeTruthy();
  });

  it('parse drops bad report urls and unknown departments', () => {
    const r = parseCompletion({ ...valid(), departments: ['av', 'other', 'hr'], reports: ['javascript:alert(1)', '/uploads/a.pdf'] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.departments).toEqual(['av', 'other']);
      expect(r.value.reports).toEqual(['/uploads/a.pdf']);
    }
  });

  it('counts handover reports as project files, each file once', () => {
    const record = buildCompletionRecord({ ...valid(), reports: ['/u/a.pdf', '/u/b.pdf'] }, { username: 'a', name: 'A' }, null);
    expect(projectFileCount([], record)).toBe(2);
    expect(projectFileCount(['/u/a.pdf', '/u/c.pdf'], record)).toBe(3);
    expect(projectFileCount(['/u/c.pdf'], null)).toBe(1);
  });

  it('keeps previous version in history on edit', () => {
    const first = buildCompletionRecord(valid(), { username: 'a', name: 'A' }, null, '2026-12-24T10:00:00Z');
    const second = buildCompletionRecord({ ...valid(), warrantyTenure: '3 years' }, { username: 'b', name: 'B' }, first, '2026-12-25T10:00:00Z');
    expect(second.submittedBy).toBe('a');
    expect(second.updatedBy).toBe('b');
    expect(second.history).toHaveLength(1);
    expect(second.history[0].previous.warrantyTenure).toBe('2 years');
  });
});
