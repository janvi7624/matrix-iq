import { describe, expect, it } from 'vitest';
import { tmsProjectProgress } from '@/lib/tmsLabels';

describe('tmsProjectProgress', () => {
  it('a Completed project is always 100%', () => {
    expect(tmsProjectProgress({ status: 'completed', progress_percent: 0 })).toBe(100);
  });
  it('otherwise shows the manual figure, clamped', () => {
    expect(tmsProjectProgress({ status: 'in_progress', progress_percent: 40 })).toBe(40);
    expect(tmsProjectProgress({ status: 'planning', progress_percent: null })).toBe(0);
    expect(tmsProjectProgress({ status: 'in_progress', progress_percent: 140 })).toBe(100);
  });
});
