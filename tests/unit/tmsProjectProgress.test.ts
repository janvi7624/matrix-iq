import { describe, expect, it } from 'vitest';
import { progressForStatus, statusForProgress, tmsProjectProgress } from '@/lib/tmsLabels';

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

describe('Edit project: status and progress stay in step', () => {
  it('status sets progress', () => {
    const at40 = { status: 'in_progress' as const, progressPercent: 40 };
    expect(progressForStatus(at40, 'completed', 40)).toBe(100);
    expect(progressForStatus(at40, 'on_hold', 40)).toBe(40);
    expect(progressForStatus(at40, 'not_started', 40)).toBe(0);
    expect(progressForStatus({ status: 'completed', progressPercent: 100 }, 'in_progress', 40)).toBe(40);
  });
  it('progress sets status', () => {
    expect(statusForProgress('in_progress', 100, 'in_progress')).toBe('completed');
    expect(statusForProgress('completed', 60, 'on_hold')).toBe('on_hold');
    expect(statusForProgress('not_started', 10, 'not_started')).toBe('in_progress');
    expect(statusForProgress('completed', 10, 'not_started')).toBe('in_progress');
    expect(statusForProgress('planning', 10, 'planning')).toBe('planning');
    expect(statusForProgress('cancelled', 100, 'cancelled')).toBe('cancelled');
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
