import type { CartItem, CostInputs, CustomProduct, Discount, DomainResult, QuotationDetails } from './types';
import type { ProposalDetails } from './quotationProposal';

// What the quotation builder auto-saves (lib/formDraft.ts), and which draft an
// address opens. A revision and an "add quotation" from a project each keep
// their own draft, so opening one never overwrites another.

export const QUOTATION_DRAFT_FORM = 'quotation';
export const QUOTATION_DRAFT_DAYS = 14;

export interface QuotationDraft {
  domain: string;
  avProjectType: string;
  aiProduct: string;
  costInputs: CostInputs;
  /** Without the quotation number, which is today's when the draft is opened again. */
  details: Omit<QuotationDetails, 'quotationNumber'> & { quotationNumber?: undefined };
  cartItems: CartItem[];
  discounts: Discount[];
  customProducts: CustomProduct[];
  activeResult: DomainResult | null;
  roomSeats: number;
  projectId: string;
  revisingFrom: { id: string; quotationNumber: string } | null;
  revisionReason: string;
  wizardStep: number;
  quotationMode: 'standard' | 'custom' | 'proposal';
  proposalValue: ProposalDetails;
  /** Settings of the product being configured, not yet added (useEstimatorState). */
  estimators: Record<string, unknown>;
}

export function quotationDraftSlot(params: { get(name: string): string | null }): string {
  const reviseId = params.get('reviseId');
  if (reviseId) return `revise:${reviseId}`;
  const projectId = params.get('projectId');
  return projectId ? `project:${projectId}` : 'new';
}

export function quotationDraftHref(slot: string): string {
  const [kind, id] = [slot.slice(0, slot.indexOf(':')), slot.slice(slot.indexOf(':') + 1)];
  if (kind === 'revise') return `/quotation?reviseId=${encodeURIComponent(id)}`;
  if (kind === 'project') return `/quotation?projectId=${encodeURIComponent(id)}`;
  return '/quotation?tab=new';
}

/** How a draft is named in the list. */
export function quotationDraftTitle(draft: QuotationDraft): string {
  const client = draft.details.clientCompany.trim() || draft.details.clientName.trim() || draft.proposalValue.projectName.trim();
  if (draft.revisingFrom) return `Revision of ${draft.revisingFrom.quotationNumber}${client ? ` — ${client}` : ''}`;
  return client || 'Client not entered yet';
}

export function quotationDraftSummary(draft: QuotationDraft): string {
  if (draft.quotationMode === 'proposal') return 'Tender / project proposal';
  const items = draft.cartItems.length + draft.customProducts.length;
  return items ? `${items} item${items === 1 ? '' : 's'}` : 'No items added yet';
}

/** The next free row id, past every one a restored draft already uses. */
export function nextRowId(...lists: { id: number }[][]): number {
  return Math.max(0, ...lists.flat().map((row) => row.id)) + 1;
}
