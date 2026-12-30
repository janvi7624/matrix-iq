import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { DEMO_OBJECTIVE_MIN, demoObjectiveProblem } from '@/lib/demoObjective';

describe('demo objective', () => {
  it('is required', () => {
    for (const v of [undefined, null, 5, '', '   \n ']) expect(demoObjectiveProblem(v)).toMatch(/^Write the demo objective/);
  });

  it('refuses filler, including filler padded with spaces', () => {
    for (const v of ['demo', '-', 'a' + ' '.repeat(40) + 'b']) expect(demoObjectiveProblem(v)).toMatch(/a little more/);
  });

  it('accepts a real one', () => {
    expect(demoObjectiveProblem('x'.repeat(DEMO_OBJECTIVE_MIN))).toBe('');
    expect(demoObjectiveProblem('Client wants VC for 12 rooms — show auto-framing')).toBe('');
  });

  it('is checked on the form and on every route that sends a demo for approval', () => {
    for (const file of [
      'components/DemoScheduleView.tsx',
      'app/api/demo-schedule/route.ts',
      'app/api/demo-schedule/[id]/revise/route.ts',
      'app/api/demo-schedule/[id]/route.ts'
    ]) {
      expect(readFileSync(file, 'utf8'), file).toMatch(/demoObjectiveProblem\(/);
    }
  });
});
