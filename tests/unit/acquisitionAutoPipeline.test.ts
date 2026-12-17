import { describe, expect, it } from 'vitest';
import { autoSystemPrompt, compactCatalogue, mentionsUnmatchedProduct, sanitizeAuto } from '../../lib/acquisition/autoPipeline';
import { prospectSourceText, type CatalogueProduct, type ProspectFacts } from '../../lib/acquisition/intelligence';

const facts: ProspectFacts = {
  companyName: 'QA_TEST_ Riverside Hotels',
  website: '',
  industry: 'Hospitality',
  city: 'Pune',
  country: 'India',
  companySize: '201-1000',
  notes: 'Building a new conference wing with six meeting rooms.',
  relationship: 'Existing client. Products already supplied: Interactive Flat Panel.'
};
const text = prospectSourceText(facts);
const products: CatalogueProduct[] = [
  { id: 'p-vc', name: 'Video Conferencing Kit', category: 'Meeting rooms', description: 'Camera, speakerphone and controller for meeting rooms of up to 12 people.' },
  { id: 'p-ds', name: 'Digital Signage Player', category: 'Signage', description: 'x'.repeat(400) },
  { id: 'p-ifp', name: 'Interactive Flat Panel', category: 'Displays', description: 'Touch display.' }
];

const good = {
  research: {
    summary: 'A hotel group in Pune building a conference wing.',
    findings: [
      { finding: 'Building a conference wing', evidence: 'Building a new conference wing with six meeting rooms.' },
      { finding: 'Invented revenue', evidence: 'Revenue of 900 crore' }
    ],
    unknowns: ['Budget'],
    general_context: 'Hotels often equip meeting rooms.'
  },
  score: {
    criteria: [
      { criterion: 'industry_fit', rating: 3, reasoning: 'hotel', evidence: 'Industry: Hospitality' },
      { criterion: 'stated_need', rating: 3, reasoning: 'rooms', evidence: 'six meeting rooms' },
      { criterion: 'size_fit', rating: 2, reasoning: 'made up', evidence: 'a very large chain' }
    ]
  },
  match: {
    candidates: [
      { product_id: 'p-vc', relevance: 90, confidence: 'high', rationale: 'Meeting rooms', evidence: [{ source: 'prospect', quote: 'six meeting rooms' }] },
      { product_id: 'p-fake', relevance: 99, confidence: 'high', rationale: 'Invented', evidence: [{ source: 'prospect', quote: 'six meeting rooms' }] }
    ]
  },
  pitch: { subject: 'Video conferencing for your new conference wing', body: 'Thank you for working with us. For the six new meeting rooms, our Video Conferencing Kit gives every room one-touch calls. Could we set up a short demo next week?' }
};

describe('automatic acquisition pipeline', () => {
  it('keeps only grounded findings, real products and a deterministic score', () => {
    const r = sanitizeAuto(text, facts, products)(good)!;
    expect(r.research.findings).toHaveLength(1);
    expect(r.research.droppedUngrounded).toBe(1);
    expect(r.score!.criteria.find((c) => c.criterion === 'size_fit')!.rating).toBe(0); // ungrounded positive → 0
    expect(r.match!.candidates.map((c) => c.productId)).toEqual(['p-vc']);
    expect(r.match!.droppedUnknownProduct).toBe(1);
    expect(r.pitch?.subject).toContain('Video conferencing');
  });

  it('discards a pitch that names a product that was not matched', () => {
    const bad = { ...good, pitch: { subject: 'Upgrade', body: `${good.pitch.body} We can also add our Digital Signage Player in the lobby.` } };
    const r = sanitizeAuto(text, facts, products)(bad)!;
    expect(r.pitch).toBeNull();
    expect(r.pitchSkipped).toContain('Digital Signage Player');
    expect(r.match!.candidates).toHaveLength(1); // the rest of the result is still kept
  });

  it('drafts no pitch when no product fits', () => {
    const r = sanitizeAuto(text, facts, products)({ ...good, match: { candidates: [] } })!;
    expect(r.pitch).toBeNull();
    expect(r.pitchSkipped).toMatch(/no pitch/i);
  });

  it('drafts no pitch when the catalogue is empty', () => {
    const r = sanitizeAuto(text, facts, [])(good)!;
    expect(r.match).toBeNull();
    expect(r.pitch).toBeNull();
  });

  it('rejects a reply without usable research', () => {
    expect(sanitizeAuto(text, facts, products)({ ...good, research: {} })).toBeNull();
    expect(sanitizeAuto(text, facts, products)('nope')).toBeNull();
  });

  it('does not flag a product name contained in a matched product name', () => {
    const ps: CatalogueProduct[] = [
      { id: 'a', name: 'Smart Panel Pro', category: '', description: '' },
      { id: 'b', name: 'Smart Panel', category: '', description: '' }
    ];
    expect(mentionsUnmatchedProduct({ subject: 's', body: 'Our Smart Panel Pro fits.' }, ps, new Set(['a']))).toBeNull();
    expect(mentionsUnmatchedProduct({ subject: 's', body: 'Our Smart Panel fits.' }, ps, new Set(['a']))).toBeNull();
  });

  it('sends a compact catalogue and one short prompt', () => {
    const cat = compactCatalogue(products);
    expect(cat.split('\n')).toHaveLength(3);
    expect(cat.length).toBeLessThan(600); // 400-char description trimmed to 160
    expect(autoSystemPrompt(products).length).toBeLessThan(2600);
  });
});
