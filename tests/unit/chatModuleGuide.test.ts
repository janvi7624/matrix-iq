import { describe, expect, it } from 'vitest';
import { safeHref, FIND_MODULE, MODULE_GUIDE_KEY } from '../../lib/chat/user/tools/moduleGuide';
import { offeredTools } from '../../lib/chat/user/savedAnswers';
import { moduleSwitches } from '../../lib/chat/screens';

describe('chat module guide', () => {
  it('keeps only links inside MatrixIQ', () => {
    expect(safeHref('/hr/hiring')).toBe('/hr/hiring');
    expect(safeHref('/modules/my-custom')).toBe('/modules/my-custom');
    expect(safeHref('//evil.example')).toBeNull();
    expect(safeHref('https://evil.example')).toBeNull();
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('/\\evil')).toBeNull();
    expect(safeHref('')).toBeNull();
  });

  it('is offered whenever the guide is open, even with every switch off', () => {
    const names = offeredTools(moduleSwitches({}), [MODULE_GUIDE_KEY]).map((t) => t.name);
    expect(names).toEqual([FIND_MODULE]);
    expect(offeredTools(moduleSwitches({}), []).map((t) => t.name)).toEqual([]);
  });
});

import { safeCustomFields, lookUpCustomTool } from '../../lib/chat/user/tools/customLookUp';
import type { CustomFieldDef } from '../../lib/types';

describe('custom module reader', () => {
  const f = (label: string, type: CustomFieldDef['type']): CustomFieldDef => ({ id: label, label, type, required: false, options: [], order: 0 });
  it('never sends contact, file or private fields', () => {
    const kept = safeCustomFields([
      f('Site name', 'text'), f('Amount', 'currency'), f('Visit date', 'date'), f('Status', 'dropdown'),
      f('Contact', 'phone'), f('Mail', 'email'), f('Photo', 'image'), f('Doc', 'file'), f('Notes html', 'richtext'),
      f('Mobile number', 'text'), f('Bank account', 'text'), f('PAN', 'text'), f('Monthly salary', 'number'), f('Home address', 'textarea'), f('GST no', 'text')
    ]).map((x) => x.label);
    expect(kept).toEqual(['Site name', 'Amount', 'Visit date', 'Status']);
  });
  it('is offered only for custom modules that are open', () => {
    expect(lookUpCustomTool(['leads'])).toBeNull();
    const tool = lookUpCustomTool(['custom:site-audit', 'custom_modules'])!;
    expect(tool.schema.safeParse({ module: 'site-audit' }).success).toBe(true);
    expect(tool.schema.safeParse({ module: 'other' }).success).toBe(false);
  });
});
