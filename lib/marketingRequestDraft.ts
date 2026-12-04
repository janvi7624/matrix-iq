// The fields of a new (or draft) marketing request, read from a request body.
//
// Pure — no db imports — so it is unit-tested directly and shared by
// POST /api/marketing-requests and PUT /api/marketing-requests/[id]/draft.
// A real submission needs a title and a description (unchanged from before);
// a DRAFT needs only something to recognise it by — a title or a description
// — because a draft is by definition unfinished. What IS supplied is checked
// the same either way: a known priority, a real date, strings for files.

import { parseRequestTypes } from './marketingRequestHelpers';
import {
  MARKETING_PRODUCT_CATEGORIES,
  MarketingProductCategory,
  MarketingRequestPriority,
  MarketingRequestType
} from './types';

const VALID_PRIORITY: MarketingRequestPriority[] = ['low', 'medium', 'high', 'urgent'];
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const TITLE_MAX = 255;

export interface MarketingRequestFields {
  title: string;
  description: string;
  additionalInfo: string;
  /** '' only on a draft whose product hasn't been picked yet. */
  productCategory: MarketingProductCategory;
  requestTypes: MarketingRequestType[];
  priority: MarketingRequestPriority;
  neededByDate: string;
  projectId: string;
  attachments: string[];
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

export function parseMarketingRequestFields(
  body: Record<string, unknown> | null | undefined,
  opts: { draft: boolean }
): { ok: true; fields: MarketingRequestFields } | { ok: false; error: string } {
  if (!body) return { ok: false, error: 'Invalid request body' };

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (opts.draft) {
    if (!title && !description) return { ok: false, error: 'Add a title or a description to save a draft' };
  } else if (!title || !description) {
    return { ok: false, error: 'Title and description are required' };
  }
  if (title.length > TITLE_MAX) return { ok: false, error: `Title is too long (max ${TITLE_MAX} characters)` };

  const rawProductCategory = typeof body.productCategory === 'string' ? body.productCategory.trim() : '';
  // A submission with no product falls back to 'Other', as it always has; a
  // draft keeps the blank so reopening it still asks the question.
  const productCategory: MarketingProductCategory =
    rawProductCategory && (MARKETING_PRODUCT_CATEGORIES as readonly string[]).includes(rawProductCategory)
      ? rawProductCategory
      : rawProductCategory || (opts.draft ? '' : 'Other');

  const neededByDate = typeof body.neededByDate === 'string' ? body.neededByDate.trim() : '';
  if (neededByDate && (!DATE_ONLY.test(neededByDate) || Number.isNaN(new Date(`${neededByDate}T00:00:00Z`).getTime()))) {
    return { ok: false, error: 'Needed-by date is not a valid date' };
  }

  return {
    ok: true,
    fields: {
      title,
      description,
      additionalInfo: typeof body.additionalInfo === 'string' ? body.additionalInfo.trim() : '',
      productCategory,
      requestTypes: parseRequestTypes(body),
      priority: VALID_PRIORITY.includes(body.priority as MarketingRequestPriority) ? (body.priority as MarketingRequestPriority) : 'medium',
      neededByDate,
      projectId: typeof body.projectId === 'string' ? body.projectId.trim() : '',
      attachments: toStringArray(body.attachments)
    }
  };
}
