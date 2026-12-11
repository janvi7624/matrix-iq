// AI department usage-billed products — MeetIQ and NTalk. Pure data.
//
// MeetIQ: ₹3 / minute, at least 5,000 minutes must be bought. The optional
// NT-MIQ-2802 hardware comes with 5,000 free minutes on top of that.
// NTalk (callbot): ₹7 / minute, at least 5,000 minutes, plus a one-time
// ₹15,000 AI bot development charge.

export const MIN_BILLED_MINUTES = 5000;

export const MEETIQ = {
  name: 'MeetIQ',
  ratePerMinute: 3,
  minMinutes: MIN_BILLED_MINUTES,
  hardware: {
    model: 'NT-MIQ-2802',
    label: 'MeetIQ hardware NT-MIQ-2802',
    freeMinutes: 5000,
    /** Fixed price per unit (₹, before GST). */
    price: 25000
  }
} as const;

export const NTALK = {
  name: 'NTalk (Callbot)',
  ratePerMinute: 7,
  minMinutes: MIN_BILLED_MINUTES,
  botDevelopmentCost: 15000
} as const;

/** Minutes to bill: never below the minimum. */
export function billedMinutes(requested: number, min: number = MIN_BILLED_MINUTES): number {
  const n = Math.round(Number(requested) || 0);
  return Math.max(min, n);
}
