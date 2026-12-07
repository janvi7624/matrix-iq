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

import { isStageStepDone } from '@/lib/projectStages';
describe('isStageStepDone', () => {
  it('Quotation is not done without a quotation, even when the stage is past it', () => {
    expect(isStageStepDone('quotation', 2, 4, { quote_value: '' })).toBe(false);
    expect(isStageStepDone('quotation', 2, 4, { quote_value: 0 })).toBe(false);
  });
  it('Quotation is done once a quotation exists', () => {
    expect(isStageStepDone('quotation', 2, 4, { quote_value: 250000 })).toBe(true);
  });
  it('other passed steps are done; current and later are not', () => {
    expect(isStageStepDone('site_visit', 1, 4, { quote_value: '' })).toBe(true);
    expect(isStageStepDone('demo', 4, 4, { quote_value: 1 })).toBe(false);
  });
});
