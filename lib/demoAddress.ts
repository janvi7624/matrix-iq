// A demo's site address, captured as separate fields but stored in the one
// existing `location` text column (no migration) as:
//
//   "<address line>, <city>, <state> - <6-digit PIN>"
//
// Back Office raises the Delivery Challan and ships material from this, so
// an on-site demo cannot be submitted without a full address + PIN.
// Shared by the form (compose / parse back for editing) and the API routes
// (validate), so both sides agree on what "complete" means.

export interface DemoAddressParts {
  addressLine: string;
  city: string;
  state: string;
  pincode: string;
}

export const EMPTY_DEMO_ADDRESS: DemoAddressParts = { addressLine: '', city: '', state: '', pincode: '' };

const PIN_RE = /^[1-9]\d{5}$/;

export function composeDemoAddress(p: DemoAddressParts): string {
  const head = [p.addressLine.trim(), p.city.trim(), p.state.trim()].filter(Boolean).join(', ');
  const pin = p.pincode.trim();
  return pin ? `${head} - ${pin}` : head;
}

/** Best-effort split of a stored location back into fields (for editing). Old free-text locations land in addressLine. */
export function parseDemoAddress(location: string): DemoAddressParts {
  const text = (location || '').trim();
  const m = text.match(/^(.*)\s-\s([1-9]\d{5})$/);
  if (!m) return { ...EMPTY_DEMO_ADDRESS, addressLine: text };
  const parts = m[1].split(',').map((s) => s.trim());
  if (parts.length >= 3) {
    const state = parts.pop() as string;
    const city = parts.pop() as string;
    return { addressLine: parts.join(', '), city, state, pincode: m[2] };
  }
  return { addressLine: m[1].trim(), city: '', state: '', pincode: m[2] };
}

/** First problem with the address parts, or '' when complete. */
export function demoAddressProblem(p: DemoAddressParts): string {
  if (p.addressLine.trim().length < 8) return 'Write the full site address (building, street, area) — Back Office ships material here.';
  if (!p.city.trim()) return 'City is required for the site address.';
  if (!p.state.trim()) return 'State is required for the site address.';
  if (!PIN_RE.test(p.pincode.trim())) return 'Enter a valid 6-digit PIN code for the site address.';
  return '';
}

/** For an already-stored location (e.g. a draft being submitted): does it carry a PIN? */
export function storedLocationIsComplete(location: string): boolean {
  return /\s-\s[1-9]\d{5}$/.test((location || '').trim());
}
