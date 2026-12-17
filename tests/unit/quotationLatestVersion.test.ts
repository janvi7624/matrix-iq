import { describe, expect, it } from 'vitest';
import { latestVersionsOnly } from '../../lib/quotationLatestVersion';

describe('latestVersionsOnly', () => {
  it('counts a revised quotation once, as its latest revision', () => {
    const rows = [
      { id: 'a', original_quotation_id: null, revision_number: 0, total: 100 },
      { id: 'a1', original_quotation_id: 'a', revision_number: 1, total: 90 },
      { id: 'a2', original_quotation_id: 'a', revision_number: 2, total: 80 },
      { id: 'b', original_quotation_id: '', revision_number: 0, total: 50 }
    ];
    expect(latestVersionsOnly(rows).map((r) => r.id)).toEqual(['a2', 'b']);
  });
});
