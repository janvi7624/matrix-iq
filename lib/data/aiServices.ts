// AI department usage-billed products — MeetIQ and NTalk. Pure data.
//
// Billed per minute, with a minimum number of minutes. The rates are in
// lib/data/builtin/fixedPrices.ts (server only): this file reaches the browser.

export const MIN_BILLED_MINUTES = 5000;

export const MEETIQ = {
  name: 'MeetIQ',
  minMinutes: MIN_BILLED_MINUTES,
  hardware: {
    model: 'NT-MIQ-2802',
    label: 'MeetIQ hardware NT-MIQ-2802',
    freeMinutes: 5000
  }
} as const;

export const NTALK = {
  name: 'NTalk (Callbot)',
  minMinutes: MIN_BILLED_MINUTES
} as const;

/** Minutes to bill: never below the minimum. */
export function billedMinutes(requested: number, min: number = MIN_BILLED_MINUTES): number {
  const n = Math.round(Number(requested) || 0);
  return Math.max(min, n);
}
