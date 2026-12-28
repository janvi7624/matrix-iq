import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { acquisitionPermissions, canAcquisition } from '../../lib/acquisition/access';
import { companyKey, planImport, validateProspect, websiteDomain } from '../../lib/acquisition/prospectInput';
import {
  acceptedProducts,
  computeScore,
  isGrounded,
  pitchActionAllowed,
  prospectSourceText,
  sanitizeMatch,
  sanitizePitch,
  sanitizeResearch,
  sanitizeScore,
  validateMatchReview,
  type CatalogueProduct,
  type ProspectFacts
} from '../../lib/acquisition/intelligence';
import { toLeadInput, validateConvertInput } from '../../lib/acquisition/convert';

const NONE = { companyKeys: new Set<string>(), domains: new Set<string>() };

const FACTS: ProspectFacts = {
  companyName: 'QA_TEST_ Lakeview Hotels',
  website: 'qa-test-lakeview.example',
  industry: 'Hospitality',
  city: 'Udaipur',
  country: 'India',
  companySize: '201-1000',
  notes: 'Opening a conference wing. Wants video conferencing in meeting rooms.'
};
const TEXT = prospectSourceText(FACTS);
const PRODUCTS: CatalogueProduct[] = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'QA_TEST_ Room Kit', category: 'Video conferencing', description: 'Meeting room video conferencing kit.' },
  { id: '22222222-2222-4222-8222-222222222222', name: 'QA_TEST_ Signage', category: 'Digital signage', description: 'Lobby displays.' }
];

describe('access (role and permission restrictions)', () => {
  it('lets sales roles use the module but not approve', () => {
    expect(canAcquisition('user', 'view')).toBe(true);
    expect(canAcquisition('user', 'run_ai')).toBe(true);
    expect(canAcquisition('user', 'approve')).toBe(false);
  });
  it('lets managers approve', () => {
    expect(acquisitionPermissions('manager').approve).toBe(true);
  });
  it('denies unrelated and missing roles everything', () => {
    for (const role of ['hr', 'accounts', 'engineer', 'backoffice', '', null, undefined, 'partner']) {
      expect(Object.values(acquisitionPermissions(role)).some(Boolean)).toBe(false);
    }
  });
});

describe('prospect validation and duplicate keys', () => {
  it('normalises company names and domains', () => {
    expect(companyKey('Acme Robotics Pvt. Ltd.')).toBe(companyKey('ACME robotics'));
    expect(websiteDomain('https://www.Acme.com/about')).toBe('acme.com');
    expect(websiteDomain('not a url')).toBe('');
  });
  it('requires a company name and rejects personal contact data (D-51)', () => {
    expect(validateProspect({ companyName: '' }).ok).toBe(false);
    expect(validateProspect({ companyName: 'X', notes: 'call ravi@example.com' }).ok).toBe(false);
    expect(validateProspect({ companyName: 'X', notes: 'mobile +91 98765 43210' }).ok).toBe(false);
    expect(validateProspect({ companyName: 'X', companySize: '7' }).ok).toBe(false);
    expect(validateProspect({ companyName: 'QA_TEST_ Co', website: 'qa.example' }).ok).toBe(true);
  });
});

describe('CSV import plan', () => {
  it('classifies valid, invalid, in-file and existing duplicates', () => {
    const csv = [
      'Company,Website,Industry,City,Size',
      'QA_TEST_ Alpha Pvt Ltd,alpha.example,Retail,Pune,11-50',
      'QA_TEST_ alpha,,Retail,Pune,',
      ',beta.example,Retail,Pune,',
      'QA_TEST_ Gamma,www.gamma.example,Education,Delhi,',
      'QA_TEST_ Delta,https://alpha.example/x,Retail,,'
    ].join('\n');
    const plan = planImport(csv, { companyKeys: new Set(), domains: new Set(['gamma.example']) });
    expect(plan.fileErrors).toEqual([]);
    expect(plan.rows.map((r) => r.status)).toEqual(['valid', 'duplicate_in_file', 'invalid', 'duplicate_existing', 'duplicate_in_file']);
    expect(plan.summary).toEqual({ total: 5, valid: 1, duplicateInFile: 2, duplicateExisting: 1, invalid: 1, contacts: 0 });
  });
  it('refuses files with personal-data columns', () => {
    const plan = planImport('Company,Email\nQA_TEST_ A,a@example.com', NONE);
    expect(plan.fileErrors[0]).toMatch(/personal contact data/);
    expect(plan.rows).toEqual([]);
  });
  it('refuses files without a company column, empty files and oversized files', () => {
    expect(planImport('Website\nx.example', NONE).fileErrors.length).toBe(1);
    expect(planImport('', NONE).fileErrors.length).toBe(1);
    const big = ['Company', ...Array.from({ length: 1001 }, (_, i) => `QA_TEST_ ${i}`)].join('\n');
    expect(planImport(big, NONE).fileErrors[0]).toMatch(/At most 1000/);
  });
});

describe('evidence grounding (no fabricated findings)', () => {
  it('accepts only verbatim quotes', () => {
    expect(isGrounded('wants video conferencing', [TEXT])).toBe(true);
    expect(isGrounded('Wants   VIDEO conferencing', [TEXT])).toBe(true);
    expect(isGrounded('has 500 rooms', [TEXT])).toBe(false);
    expect(isGrounded('', [TEXT])).toBe(false);
  });
  it('drops research findings without evidence', () => {
    const r = sanitizeResearch(TEXT)({
      summary: 'Hotel opening a conference wing.',
      findings: [
        { finding: 'Needs VC', evidence: 'Wants video conferencing in meeting rooms' },
        { finding: 'Revenue is 50 crore', evidence: 'revenue 50 crore' }
      ]
    });
    expect(r?.findings.length).toBe(1);
    expect(r?.droppedUngrounded).toBe(1);
  });
  it('rejects a research reply without a summary', () => {
    expect(sanitizeResearch(TEXT)({ findings: [] })).toBeNull();
  });
});

describe('qualification score', () => {
  it('is deterministic and zeroes unsupported ratings', () => {
    const s = sanitizeScore([TEXT], FACTS)({
      criteria: [
        { criterion: 'industry_fit', rating: 3, reasoning: '', evidence: 'Industry: Hospitality' },
        { criterion: 'stated_need', rating: 3, reasoning: '', evidence: 'they told us they have budget' },
        { criterion: 'bogus', rating: 3 }
      ]
    });
    expect(s).not.toBeNull();
    expect(s!.criteria.find((c) => c.criterion === 'stated_need')!.rating).toBe(0);
    expect(s!.droppedUngrounded).toBe(1);
    expect(s!.value).toBe(computeScore(s!.criteria, 1).value);
    expect(s!.value).toBe(40); // 30 industry + 10 completeness
  });
  it('bands and qualifies from fixed thresholds', () => {
    const all3 = (['industry_fit', 'size_fit', 'stated_need', 'location_fit'] as const).map((criterion) => ({ criterion, rating: 3 as const, reasoning: '', evidence: 'x' }));
    expect(computeScore(all3, 1)).toEqual({ value: 100, band: 'hot', qualified: true });
    expect(computeScore([], 0).qualified).toBe(false);
  });
});

describe('product matching', () => {
  const sanitize = sanitizeMatch(PRODUCTS, TEXT, '');
  it('drops products not in this organisation’s active catalogue', () => {
    const r = sanitize({ candidates: [{ product_id: '99999999-9999-4999-8999-999999999999', relevance: 90, evidence: [{ source: 'prospect', quote: 'Hospitality' }] }] });
    expect(r!.candidates).toEqual([]);
    expect(r!.droppedUnknownProduct).toBe(1);
  });
  it('requires prospect evidence, not just product text', () => {
    const r = sanitize({ candidates: [{ product_id: PRODUCTS[0].id, relevance: 80, evidence: [{ source: 'product', quote: 'Meeting room video conferencing kit' }] }] });
    expect(r!.candidates).toEqual([]);
    expect(r!.droppedUngrounded).toBe(1);
  });
  it('keeps grounded candidates, clamps values and sorts by relevance', () => {
    const r = sanitize({
      candidates: [
        { product_id: PRODUCTS[1].id, relevance: 40, confidence: 'weird', rationale: 'lobby', evidence: [{ source: 'prospect', quote: 'Opening a conference wing' }] },
        { product_id: PRODUCTS[0].id, relevance: 400, confidence: 'high', rationale: 'VC', evidence: [{ source: 'prospect', quote: 'video conferencing' }] }
      ]
    });
    expect(r!.candidates.map((c) => c.productId)).toEqual([PRODUCTS[0].id, PRODUCTS[1].id]);
    expect(r!.candidates[0].relevance).toBe(100);
    expect(r!.candidates[1].confidence).toBe('low');
  });
  it('review must decide every candidate and may only add active products with a note', () => {
    const cands = sanitize({ candidates: [{ product_id: PRODUCTS[0].id, relevance: 80, evidence: [{ source: 'prospect', quote: 'video conferencing' }] }] })!.candidates;
    expect(validateMatchReview({ decisions: {} }, cands, PRODUCTS).ok).toBe(false);
    expect(validateMatchReview({ decisions: { [PRODUCTS[0].id]: 'accepted' }, added: [{ productId: 'nope', note: 'because' }] }, cands, PRODUCTS).ok).toBe(false);
    expect(validateMatchReview({ decisions: { [PRODUCTS[0].id]: 'accepted' }, added: [{ productId: PRODUCTS[1].id, note: 'no' }] }, cands, PRODUCTS).ok).toBe(false);
    const ok = validateMatchReview({ decisions: { [PRODUCTS[0].id]: 'rejected' }, added: [{ productId: PRODUCTS[1].id, note: 'lobby screens' }] }, cands, PRODUCTS);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(acceptedProducts(cands, ok.review).map((p) => p.productId)).toEqual([PRODUCTS[1].id]);
  });
});

describe('pitch approval separation', () => {
  const author = { userId: 'a', canApprove: true, canEdit: true };
  const other = { userId: 'b', canApprove: true, canEdit: true };
  const salesRep = { userId: 'c', canApprove: false, canEdit: true };
  it('the author (the prospect owner) may approve or reject their own pitch', () => {
    expect(pitchActionAllowed('approve', { status: 'submitted', createdById: 'a' }, author).ok).toBe(true);
    expect(pitchActionAllowed('reject', { status: 'submitted', createdById: 'a' }, author).ok).toBe(true);
  });
  it('a sales rep without approval rights may approve their OWN pitch only', () => {
    expect(pitchActionAllowed('approve', { status: 'submitted', createdById: 'c' }, salesRep).ok).toBe(true);
    expect(pitchActionAllowed('approve', { status: 'draft', createdById: 'c' }, salesRep).ok).toBe(false);
  });
  it('another approver can, but only a submitted pitch', () => {
    expect(pitchActionAllowed('approve', { status: 'submitted', createdById: 'a' }, other).ok).toBe(true);
    expect(pitchActionAllowed('approve', { status: 'draft', createdById: 'a' }, other).ok).toBe(false);
    expect(pitchActionAllowed('approve', { status: 'approved', createdById: 'a' }, other).ok).toBe(false);
  });
  it('users without approval rights cannot approve', () => {
    expect(pitchActionAllowed('approve', { status: 'submitted', createdById: 'a' }, salesRep).ok).toBe(false);
  });
  it('only drafts can be edited; approved text is never editable', () => {
    expect(pitchActionAllowed('edit', { status: 'draft', createdById: 'a' }, author).ok).toBe(true);
    for (const status of ['submitted', 'approved', 'rejected', 'superseded'] as const) {
      expect(pitchActionAllowed('edit', { status, createdById: 'a' }, author).ok).toBe(false);
    }
  });
  it('rejects malformed pitch replies', () => {
    expect(sanitizePitch({ subject: 'Hi', body: 'short' })).toBeNull();
    expect(sanitizePitch({ subject: 'Hi', body: 'x'.repeat(60) })).not.toBeNull();
  });
});

describe('CRM conversion mapping', () => {
  it('requires a contact and a mobile or email so duplicates can be detected', () => {
    expect(validateConvertInput({ contactName: 'QA_TEST_ Person' }).ok).toBe(false);
    expect(validateConvertInput({ contactName: '', mobile: '9999999999' }).ok).toBe(false);
    expect(validateConvertInput({ contactName: 'QA_TEST_ Person', email: 'bad' }).ok).toBe(false);
    expect(validateConvertInput({ contactName: 'QA_TEST_ Person', email: 'qa_test@example.com' }).ok).toBe(true);
  });
  it('maps to the existing createOrMergeLead input without changing CRM semantics', () => {
    const lead = toLeadInput({ company_name: 'QA_TEST_ Co', city: 'Pune', industry: 'Retail', website: 'qa.example' }, { contactName: 'QA_TEST_ P', mobile: '', email: 'qa_test@example.com', designation: '' }, { version: 2, subject: 'Hello' });
    expect(lead.company).toBe('QA_TEST_ Co');
    expect(lead.source).toBe('manual');
    expect(lead.leadSource).toBe('other');
    expect(lead.notes).toMatch(/AI Client Acquisition/);
    expect(lead.notes).toMatch(/v2/);
  });
});

describe('MVP-NOSEND: acquisition code has no outbound messaging path', () => {
  const roots = ['lib/acquisition', 'app/api/acquisition', 'components/acquisition', 'app/acquisition'];
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name)) files.push(p);
    }
  };
  roots.forEach((r) => walk(join(process.cwd(), r)));
  it('found the module files', () => {
    expect(files.length).toBeGreaterThan(10);
  });
  it('imports no mail, messaging or notification transport', () => {
    const banned = /(emailService|nodemailer|client-ses|@aws-sdk|sendEmail|whatsapp|twilio|linkedin|notificationStore|pushNotification)/i;
    // The ONE allowed sender: lib/acquisition/pitchEmail.ts — approved pitches only, off unless
    // ACQUISITION_EMAIL_ENABLED=true, unsubscribe-checked, once per pitch+address.
    const ALLOWED_SENDER = /[\\/]lib[\\/]acquisition[\\/]pitchEmail\.ts$/;
    // autonomous.ts may post an IN-APP notification to the lead owner (notificationStore), never mail.
    const IN_APP_ONLY = /[\\/]lib[\\/]acquisition[\\/]autonomous\.ts$/;
    // emailCheck.ts asks SES whether an address exists. It may use that one command and no other (next test).
    const LOOKUP_ONLY = /[\\/]lib[\\/]acquisition[\\/]emailCheck\.ts$/;
    const mailOnly = /(emailService|nodemailer|client-ses|@aws-sdk|sendEmail|whatsapp|twilio|linkedin|pushNotification)/i;
    const offenders = files.filter((f) => !ALLOWED_SENDER.test(f) && !LOOKUP_ONLY.test(f) && (IN_APP_ONLY.test(f) ? mailOnly : banned).test(readFileSync(f, 'utf8').split('\n').filter((l) => /\bimport\b|require\(/.test(l)).join('\n')));
    expect(offenders).toEqual([]);
  });
  it('the address checker can look up but not send', () => {
    const src = readFileSync(join(process.cwd(), 'lib/acquisition/emailCheck.ts'), 'utf8');
    expect(src.match(/^import .*@aws-sdk.*$/gm)).toEqual(["import { GetEmailAddressInsightsCommand, SESv2Client, type MailboxValidation } from '@aws-sdk/client-sesv2';"]);
    expect(src).not.toMatch(/emailService|nodemailer|require\(|import\(|Send\w*Command|sendEmail/i);
  });
});

describe('Client Master source (existing clients)', async () => {
  const { buildClientContexts, clientContextText, searchCandidates, asClientContext } = await import('../../lib/acquisition/clientContext');
  const row = (over: Partial<Record<string, unknown>>) => ({
    id: 'p1', company: 'QA_TEST Acme Industries Pvt Ltd', city: 'Pune', state: 'Maharashtra', status: 'won',
    created_at: '2025-01-10T00:00:00Z', updated_at: '2026-06-01T00:00:00Z', owner_name: 'QA Staff', domains: ['cctv'], ...over
  }) as never;

  it('groups projects of the same company into one company-level candidate', () => {
    const out = buildClientContexts([
      row({}),
      row({ id: 'p2', company: 'QA_TEST ACME Industries Pvt. Ltd.', status: 'active', domains: ['access_control', 'cctv'], updated_at: '2026-09-01T00:00:00Z' }),
      row({ id: 'p3', company: 'QA_TEST Other Co', domains: [] })
    ]);
    expect(out).toHaveLength(2);
    const acme = out.find((c) => c.projectCount === 2)!;
    expect(acme.statusCounts).toEqual({ won: 1, active: 1 });
    expect(acme.productsSupplied.length).toBe(2);
    expect(acme.firstProjectAt.slice(0, 10)).toBe('2025-01-10');
    expect(acme.lastActivityAt.slice(0, 10)).toBe('2026-09-01');
  });

  it('carries no personal contact fields (D-51)', () => {
    const [c] = buildClientContexts([row({ client_name: 'Ravi', phone: '9876543210', email: 'ravi@x.example' })]);
    const json = JSON.stringify(c);
    expect(json).not.toMatch(/9876543210|ravi@|Ravi/);
    expect(Object.keys(c).sort()).toEqual(['city', 'clientKey', 'displayName', 'firstProjectAt', 'lastActivityAt', 'owners', 'productsSupplied', 'projectCount', 'state', 'statusCounts']);
  });

  it('skips rows without a company name', () => {
    expect(buildClientContexts([row({ company: '   ' })])).toHaveLength(0);
  });

  it('relationship text reaches the AI source text so evidence can quote it', () => {
    const [c] = buildClientContexts([row({})]);
    const text = clientContextText(c);
    expect(text).toContain('Existing client of ours: 1 project(s) on record (1 won).');
    const src = prospectSourceText({ ...FACTS, relationship: text });
    expect(isGrounded('Existing client of ours', [src])).toBe(true);
    expect(prospectSourceText(FACTS)).not.toContain('Existing client');
  });

  it('search and stored-value narrowing', () => {
    const all = buildClientContexts([row({}), row({ id: 'p9', company: 'QA_TEST Zeta Labs', city: 'Surat' })]);
    expect(searchCandidates(all, 'surat').map((c) => c.displayName)).toEqual(['QA_TEST Zeta Labs']);
    expect(asClientContext(all[0])).not.toBeNull();
    expect(asClientContext({ foo: 1 })).toBeNull();
    expect(asClientContext(null)).toBeNull();
  });
});
