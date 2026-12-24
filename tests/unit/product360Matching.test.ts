import { describe, expect, it } from 'vitest';
import { matchName, textMatches } from '../../lib/product360';

/**
 * Product Master holds two very different kinds of name: descriptive ones
 * ("NTRA Retail - Plus") and bare model codes ("T11", "C40", "S100"). The
 * matcher has to attribute quotation lines for both without the short codes
 * turning into substring noise.
 */
describe('matchName', () => {
  it('normalises case and whitespace', () => {
    expect(matchName('  Go2   Pro  ')).toBe('go2 pro');
  });

  it('keeps short model codes, which the old 5-character floor dropped', () => {
    for (const code of ['T8', 'T9', 'T10', 'T11', 'C30', 'C40', 'C55', 'S100', 'S300', 'W3', 'ATV3', 'Go2 X']) {
      expect(matchName(code), code).not.toBe('');
    }
  });

  it('still drops a name with nothing to match on', () => {
    expect(matchName('X')).toBe('');
    expect(matchName('  -  ')).toBe('');
  });
});

describe('textMatches', () => {
  it('attributes a real robotics quotation line to its model code', () => {
    expect(textMatches('T11 — Delivery Robot', [matchName('T11')])).toBe(true);
    expect(textMatches('C40 — Cleaning Robot', [matchName('C40')])).toBe(true);
    expect(textMatches('T10 — advanced marketing-cum-serving robot', [matchName('T10')])).toBe(true);
  });

  it('does not let a short code match inside a longer token', () => {
    expect(textMatches('NT8 industrial controller', [matchName('T8')])).toBe(false);
    expect(textMatches('part812 bracket', [matchName('T8')])).toBe(false);
    expect(textMatches('T110 conveyor', [matchName('T11')])).toBe(false);
    expect(textMatches('S1000 transport unit', [matchName('S100')])).toBe(false);
  });

  it('separates sibling codes that share a prefix', () => {
    expect(textMatches('T10 — Delivery Robot', [matchName('T11')])).toBe(false);
    expect(textMatches('S300 — Transport Robot', [matchName('S100')])).toBe(false);
  });

  it('matches a short code at either end of the description', () => {
    expect(textMatches('W3', [matchName('W3')])).toBe(true);
    expect(textMatches('Service robot W3', [matchName('W3')])).toBe(true);
    expect(textMatches('W3 service robot', [matchName('W3')])).toBe(true);
  });

  it('keeps plain substring behaviour for long, distinctive names', () => {
    expect(textMatches('Supply of MeetIQ hardware NT-MIQ-2802', [matchName('MeetIQ')])).toBe(true);
    expect(textMatches('NTalk callbot usage — 5,000 minutes', [matchName('NTalk')])).toBe(true);
  });

  it('ignores empty needles and null haystacks', () => {
    expect(textMatches(null, [matchName('T11')])).toBe(false);
    expect(textMatches('T11 — Delivery Robot', [''])).toBe(false);
  });
});
