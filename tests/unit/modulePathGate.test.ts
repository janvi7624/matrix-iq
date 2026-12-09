import { describe, expect, it } from 'vitest';
import { isPathBlocked, modulePath } from '../../lib/modulePathGate';

describe('modulePath', () => {
  it('drops the query and trailing slash', () => {
    expect(modulePath('/quotation?tab=existing')).toBe('/quotation');
    expect(modulePath('/leads/')).toBe('/leads');
    expect(modulePath('/')).toBe('/');
  });
});

describe('isPathBlocked', () => {
  it('blocks a feature page and its sub-pages', () => {
    expect(isPathBlocked('/leads', ['/leads'], [])).toBe(true);
    expect(isPathBlocked('/leads/123', ['/leads'], [])).toBe(true);
  });

  it('does not block look-alike paths or unrelated pages', () => {
    expect(isPathBlocked('/leads-archive', ['/leads'], [])).toBe(false);
    expect(isPathBlocked('/projects', ['/leads'], [])).toBe(false);
    expect(isPathBlocked('/', ['/'], [])).toBe(false);
  });

  it('keeps a page open when a visible feature shares it', () => {
    expect(isPathBlocked('/quotation', ['/quotation'], ['/quotation'])).toBe(false);
  });

  it('lets the most specific path decide', () => {
    // TMS dashboard hidden, TMS projects visible.
    expect(isPathBlocked('/tms/projects/9', ['/tms'], ['/tms/projects'])).toBe(false);
    expect(isPathBlocked('/tms/tasks', ['/tms'], ['/tms/projects'])).toBe(true);
    // A visible parent doesn't open a hidden, more specific page.
    expect(isPathBlocked('/hr/reports', ['/hr/reports'], ['/hr'])).toBe(true);
  });
});
