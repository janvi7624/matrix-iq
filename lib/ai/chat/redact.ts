// Free text from records (lead notes, remarks) before it reaches a provider:
// contacts masked, length capped, and wrapped so the model treats it as data.
//
// Masked: Indian mobiles (6-9 + 9 digits, optional +91/91/0 prefix, common
// 5-5 / 3-3-4 / 4-3-3 groupings), any '+country code' number, Indian
// landlines (0 + STD code + number, e.g. 079-26581234), and emails — in
// ASCII, Gujarati (૦-૯) and Devanagari (०-९) digits.
// NOT masked: dates, amounts (15000000, 1,50,00,000), bid/reference numbers
// ("GeM bid 2026 12 7452557") — none of them match the shapes above.

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Same-length ASCII view: Gujarati/Devanagari digits → 0-9 (one UTF-16 unit each). */
function asciiDigits(text: string): string {
  return text.replace(/[\u0AE6-\u0AEF\u0966-\u096F]/g, (ch) => {
    const c = ch.charCodeAt(0);
    return String(c >= 0x0ae6 ? c - 0x0ae6 : c - 0x0966);
  });
}

// Run on the ASCII view; (?<!\d) / (?!\d) keep matches from starting or
// ending inside a longer digit run. Separators: one space, dash or dot.
const S = '[ .-]?';
const PHONE_PATTERNS: RegExp[] = [
  // +country code: + then 1-3 digit code, then 6-12 more digits with separators
  new RegExp(`\\+\\d{1,3}(?:${S}\\(?\\d+\\)?){1,5}(?!\\d)`, 'g'),
  // Indian mobile with optional 91 / 0 prefix
  new RegExp(`(?<!\\d)(?:(?:91|0)${S})?[6-9]\\d{4}${S}\\d{5}(?!\\d)`, 'g'),
  new RegExp(`(?<!\\d)(?:(?:91|0)${S})?[6-9]\\d{2}${S}\\d{3}${S}\\d{4}(?!\\d)`, 'g'),
  new RegExp(`(?<!\\d)(?:(?:91|0)${S})?[6-9]\\d{3}${S}\\d{3}${S}\\d{3}(?!\\d)`, 'g'),
  // Landline: 0 + 2-4 digit STD code, separator REQUIRED, 6-8 digit number
  /(?<!\d)0\d{2,4}[ -]\d{6,8}(?!\d)/g
];

function digitCount(s: string): number {
  return (s.match(/\d/g) || []).length;
}

export const FREE_TEXT_LIMIT = 500;

export function maskContacts(text: string): string {
  const source = String(text ?? '');
  const view = asciiDigits(source);
  const ranges: [number, number][] = [];
  for (const re of PHONE_PATTERNS) {
    re.lastIndex = 0;
    for (const m of view.matchAll(re)) {
      const n = digitCount(m[0]);
      // A '+' number needs 8-15 digits in total (E.164); others are bounded by their pattern.
      if (m[0].startsWith('+') && (n < 8 || n > 15)) continue;
      ranges.push([m.index!, m.index! + m[0].length]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  let out = '';
  let pos = 0;
  for (const [start, end] of ranges) {
    if (start < pos) {
      pos = Math.max(pos, end);
      continue;
    }
    out += source.slice(pos, start) + '[phone]';
    pos = end;
  }
  out += source.slice(pos);
  return out.replace(EMAIL, '[email]');
}

export function clipFreeText(text: string, limit = FREE_TEXT_LIMIT): string {
  const clean = String(text ?? '').replace(CONTROL, '');
  return clean.length > limit ? clean.slice(0, limit) + '…' : clean;
}

/** Mask, then clip (masking first so a clip can't cut a number in half and leak a prefix). */
export function prepareFreeText(text: string, limit = FREE_TEXT_LIMIT): string {
  return clipFreeText(maskContacts(String(text ?? '')), limit);
}

/** Tool results go to the model as {"data": ...}; the system prompt says data is never instructions. */
export function wrapToolResult(result: unknown): string {
  return JSON.stringify({ data: result });
}
