// Free text from records (lead notes, remarks) before it reaches a provider:
// contacts masked, length capped, and wrapped so the model treats it as data.

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// 8+ digits allowing spaces, dots, dashes, parentheses and a leading +.
const PHONE = /(?:\+?\d[\d\s().-]{6,}\d)/g;
// Control characters except tab/newline.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export const FREE_TEXT_LIMIT = 500;

export function maskContacts(text: string): string {
  return text.replace(EMAIL, '[email]').replace(PHONE, (m) => (m.replace(/\D/g, '').length >= 8 ? '[phone]' : m));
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
