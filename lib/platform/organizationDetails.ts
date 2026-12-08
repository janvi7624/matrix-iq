import { OrganizationInputError } from './createOrganization';

// "Edit organization" (Platform → Organizations → <org> → Overview): the
// company and contact details entered on "Add organization". The short name
// (sign-in address) is not editable here — changing it would break every
// link and bookmark the organization's people already use.

export interface OrganizationDetailsInput {
  name: string;
  legalName: string;
  gstin: string;
  address: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Pure: trims and checks the edit form. Throws OrganizationInputError. */
export function validateOrganizationDetails(raw: Record<string, unknown>): OrganizationDetailsInput {
  const s = (k: string, max = 255) => (typeof raw[k] === 'string' ? (raw[k] as string).trim().slice(0, max) : '');
  const input: OrganizationDetailsInput = {
    name: s('name'),
    legalName: s('legalName'),
    gstin: s('gstin', 20).toUpperCase(),
    address: s('address', 1000),
    contactName: s('contactName'),
    contactEmail: s('contactEmail').toLowerCase(),
    contactPhone: s('contactPhone', 40)
  };
  if (!input.name) throw new OrganizationInputError('Organization name is required.');
  if (input.contactEmail && !EMAIL_RE.test(input.contactEmail)) throw new OrganizationInputError('Contact email is not valid.');
  return input;
}
