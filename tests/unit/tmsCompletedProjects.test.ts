import { describe, expect, it } from 'vitest';
import {
  closedOn,
  completedDepartmentOptions,
  completedYearOptions,
  durationDays,
  filterCompletedRows,
  inBucket,
  productsOf,
  serialTotal,
  toCompletedRow,
  type CompletedBucket
} from '../../lib/tmsCompletedProjects';
import type { TmsCompletionDetails } from '../../lib/tmsProjectCompletion';
import type { TmsProjectRecord } from '../../lib/types';

// Fixtures named QA_TEST_* so nothing here can be mistaken for real project
// data. Nothing in this file touches a database or a network.

function completion(over: Partial<TmsCompletionDetails> = {}): TmsCompletionDetails {
  return {
    departments: ['robotics'],
    otherDepartment: '',
    products: { robotics: { products: [{ id: 'p1', name: 'T11 Delivery Robot' }], other: false, otherText: '' } },
    installationRequired: true,
    installationDate: '2026-11-02',
    warranty: true,
    warrantyTenure: '1 year',
    contacts: [{ name: 'QA_TEST_Contact', phone: '+91 90000 00000', designation: 'Facility Head', company: 'QA_TEST_Client Ltd', email: 'qa@example.invalid' }],
    serials: [{ product: 'T11 Delivery Robot', serial: 'QA-T11-001' }, { product: 'T11 Delivery Robot', serial: 'QA-T11-002' }],
    otherDetails: 'QA_TEST_ handover notes',
    reports: ['/api/uploads/qa-test-report.pdf'],
    submittedAt: '2026-11-18T09:30:00.000Z',
    submittedBy: 'qa_closer',
    submittedByName: 'QA_TEST_Closer',
    updatedAt: '2026-11-18T09:30:00.000Z',
    updatedBy: 'qa_closer',
    updatedByName: 'QA_TEST_Closer',
    history: [],
    ...over
  } as TmsCompletionDetails;
}

function project(over: Partial<TmsProjectRecord> = {}): TmsProjectRecord {
  return {
    id: 'id-1',
    project_code: 'QA-TMS-0001',
    name: 'QA_TEST_Robotics Rollout',
    client_name: 'QA_TEST_Client Ltd',
    department_name: 'Robotics',
    department_names: ['Robotics'],
    project_manager_name: 'QA_TEST_Manager',
    start_date: '2026-06-29',
    actual_close_date: '2026-11-18',
    updated_at: '2026-11-20T00:00:00.000Z',
    status: 'completed',
    completion_details: completion(),
    ...over
  } as unknown as TmsProjectRecord;
}

describe('closedOn falls back rather than showing a project as undated', () => {
  it('prefers the actual close date', () => {
    expect(closedOn(project(), completion())).toBe('2026-11-18');
  });

  it('falls back to when the handover record was submitted', () => {
    expect(closedOn(project({ actual_close_date: '' }), completion())).toBe('2026-11-18');
  });

  it('falls back to the row update when there is no handover record at all', () => {
    expect(closedOn(project({ actual_close_date: '' }), null)).toBe('2026-11-20');
  });

  it("is '' only when genuinely nothing records a close", () => {
    expect(closedOn(project({ actual_close_date: '', updated_at: '' }), null)).toBe('');
  });
});

describe('durationDays', () => {
  it('counts calendar days from kick-off to close', () => {
    expect(durationDays(project(), '2026-11-18')).toBe(142);
  });

  it('is null when either end is unknown, and never negative', () => {
    expect(durationDays(project({ start_date: '' }), '2026-11-18')).toBeNull();
    expect(durationDays(project(), '')).toBeNull();
    // Close before start is bad data, not a negative duration.
    expect(durationDays(project({ start_date: '2026-12-01' }), '2026-11-18')).toBeNull();
  });
});

describe('a row carries the handover record, not a guess at it', () => {
  it('reads departments, products, serial count and contact off the record', () => {
    const r = toCompletedRow(project());
    expect(r.departments).toEqual(['Robotics']);
    expect(r.products).toEqual(['T11 Delivery Robot']);
    expect(r.handedTo).toBe('QA_TEST_Contact · QA_TEST_Client Ltd');
    expect(r.completion?.serials).toHaveLength(2);
    expect(r.completion?.reports).toEqual(['/api/uploads/qa-test-report.pdf']);
    expect(r.completion?.otherDetails).toBe('QA_TEST_ handover notes');
  });

  it("uses the record's own departments when they differ from the project's", () => {
    const r = toCompletedRow(
      project({ department_names: ['Robotics'], completion_details: completion({ departments: ['av'], products: { av: { products: [{ id: 'x', name: 'LED Display' }], other: false, otherText: '' } } }) })
    );
    expect(r.departments).toEqual(['AV']);
    expect(r.products).toEqual(['LED Display']);
  });

  it('renders a typed "other" department under its typed name', () => {
    const r = toCompletedRow(project({ completion_details: completion({ departments: ['other'], otherDepartment: 'Civil Works', products: { other: { products: [], other: true, otherText: 'Ducting' } } }) }));
    expect(r.departments).toEqual(['Civil Works']);
    expect(r.products).toEqual(['Other: Ducting']);
  });

  it('de-duplicates a product delivered under two departments', () => {
    const c = completion({
      departments: ['robotics', 'av'],
      products: {
        robotics: { products: [{ id: 'a', name: 'Shared Unit' }], other: false, otherText: '' },
        av: { products: [{ id: 'b', name: 'Shared Unit' }], other: false, otherText: '' }
      }
    });
    expect(productsOf(c)).toEqual(['Shared Unit']);
  });
});

describe('a project closed before the handover form existed is marked, not faked', () => {
  const legacy = toCompletedRow(project({ id: 'id-legacy', completion_details: null }));

  it('has a null completion rather than an empty record', () => {
    expect(legacy.completion).toBeNull();
  });

  it('shows no invented products, contacts or serials', () => {
    expect(legacy.products).toEqual([]);
    expect(legacy.handedTo).toBe('');
    expect(serialTotal([legacy])).toBe(0);
  });

  it("still carries the project's own departments and a close date", () => {
    expect(legacy.departments).toEqual(['Robotics']);
    expect(legacy.closed).toBe('2026-11-18');
  });

  it('is counted by the noRecord bucket and by no other', () => {
    expect(inBucket(legacy, 'noRecord')).toBe(true);
    expect(inBucket(legacy, 'installed')).toBe(false);
    expect(inBucket(legacy, 'warranty')).toBe(false);
    expect(inBucket(legacy, 'all')).toBe(true);
  });
});

describe('KPI buckets and filters over a mixed set', () => {
  const rows = [
    // installed + warranty + 2 serials
    toCompletedRow(project()),
    // delivery only, no warranty, no serials, AV, closed 2025
    toCompletedRow(
      project({
        id: 'id-2',
        project_code: 'QA-TMS-0002',
        name: 'QA_TEST_Classroom AV',
        client_name: 'QA_TEST_University',
        actual_close_date: '2025-03-04',
        department_names: ['AV'],
        completion_details: completion({
          departments: ['av'],
          products: { av: { products: [{ id: 'l', name: 'LED Display' }], other: false, otherText: '' } },
          installationRequired: false,
          installationDate: '',
          warranty: false,
          warrantyTenure: '',
          serials: [],
          contacts: [{ name: 'QA_TEST_Registrar', phone: '+91 90000 00001', designation: '', company: 'QA_TEST_University', email: '' }]
        })
      })
    ),
    // no handover record
    toCompletedRow(project({ id: 'id-3', project_code: 'QA-TMS-0003', name: 'QA_TEST_Legacy Pilot', completion_details: null }))
  ];

  const count = (b: CompletedBucket) => rows.filter((r) => inBucket(r, b)).length;
  const all = { search: '', departments: [], years: [], bucket: 'all' as CompletedBucket };

  it('counts each tile independently', () => {
    expect(count('all')).toBe(3);
    expect(count('installed')).toBe(1);
    expect(count('warranty')).toBe(1);
    expect(count('noRecord')).toBe(1);
    expect(serialTotal(rows)).toBe(2);
  });

  it('a tile click narrows to exactly that bucket', () => {
    expect(filterCompletedRows(rows, { ...all, bucket: 'noRecord' }).map((r) => r.project.id)).toEqual(['id-3']);
    expect(filterCompletedRows(rows, { ...all, bucket: 'installed' }).map((r) => r.project.id)).toEqual(['id-1']);
    expect(filterCompletedRows(rows, { ...all, bucket: 'warranty' }).map((r) => r.project.id)).toEqual(['id-1']);
  });

  it('offers the departments and years actually present', () => {
    expect(completedDepartmentOptions(rows)).toEqual(['AV', 'Robotics']);
    // Newest first.
    expect(completedYearOptions(rows)).toEqual(['2026', '2025']);
  });

  it('filters by department and by delivered-in year', () => {
    expect(filterCompletedRows(rows, { ...all, departments: ['AV'] }).map((r) => r.project.id)).toEqual(['id-2']);
    expect(filterCompletedRows(rows, { ...all, years: ['2025'] }).map((r) => r.project.id)).toEqual(['id-2']);
    expect(filterCompletedRows(rows, { ...all, years: ['2026'] }).map((r) => r.project.id)).toEqual(['id-1', 'id-3']);
  });

  it('searches code, name, client, manager, product and handover contact', () => {
    const ids = (search: string) => filterCompletedRows(rows, { ...all, search }).map((r) => r.project.id);
    expect(ids('QA-TMS-0002')).toEqual(['id-2']);
    expect(ids('classroom')).toEqual(['id-2']);
    expect(ids('university')).toEqual(['id-2']);
    expect(ids('QA_TEST_Manager')).toEqual(['id-1', 'id-2', 'id-3']);
    expect(ids('LED Display')).toEqual(['id-2']);
    expect(ids('registrar')).toEqual(['id-2']);
    expect(ids('   ')).toHaveLength(3);
    expect(ids('nothing-matches-this')).toEqual([]);
  });

  it('combines filters conjunctively', () => {
    expect(filterCompletedRows(rows, { ...all, bucket: 'warranty', departments: ['AV'] })).toEqual([]);
    expect(filterCompletedRows(rows, { ...all, bucket: 'warranty', departments: ['Robotics'] }).map((r) => r.project.id)).toEqual(['id-1']);
  });
});
