import { CartItem, CustomProduct, Discount, DomainResult, LineItem, ProductGroup, Totals } from './types';
import { GST_RATE_PERCENT } from './format';

export interface QuoteComposition {
  lineItems: LineItem[];
  productGroups: ProductGroup[];
  totals: Totals;
}

// Matches a domain calculator's line-item description (e.g. "LED Display -
// 55in x 4") against the Product Master catalog by name, so AV/Robotics/
// AI/VisitIQ line items count toward that Product's manager rollup the same
// way a Custom Products catalog pick already does — without touching how
// any calculator prices or labels its own output. Longest-name-wins avoids a
// short catalog name (e.g. "AV Cables") falsely matching inside an unrelated
// longer description.
function matchCatalogProductId(description: string, catalog: { id: string; name: string }[]): string | undefined {
  if (!catalog.length) return undefined;
  const haystack = description.toLowerCase();
  let best: { id: string; length: number } | undefined;
  for (const product of catalog) {
    const name = product.name.trim().toLowerCase();
    if (!name || !haystack.includes(name)) continue;
    if (!best || name.length > best.length) best = { id: product.id, length: name.length };
  }
  return best?.id;
}

export function composeQuote(params: {
  activeResult: DomainResult | null;
  cartItems: CartItem[];
  customProducts: CustomProduct[];
  discounts: Discount[];
  markupPercent: number;
  catalog?: { id: string; name: string }[];
}): QuoteComposition {
  const { activeResult, cartItems, customProducts, discounts, markupPercent, catalog = [] } = params;
  const lineItems: LineItem[] = [];
  const productGroups: ProductGroup[] = [];

  // Only fold the currently-open (not yet "added") product into the quote when
  // nothing has been explicitly added — so a quick single-product quote still
  // works with zero clicks. Once anything is in the cart, whatever the user
  // happens to have open in the estimator is just a live preview and must be
  // explicitly added via "Add to Quote" before it counts, otherwise switching
  // products to look at pricing would silently tack an extra line onto the PDF.
  const includeActiveResult = Boolean(activeResult) && cartItems.length === 0;

  if (includeActiveResult && activeResult) {
    lineItems.push(...activeResult.lineItems.map((li) => ({ ...li, productId: li.productId ?? matchCatalogProductId(li.description, catalog) })));
    productGroups.push({ label: activeResult.label, start: 0, end: lineItems.length });
  }

  let cartTotal = 0;
  cartItems.forEach((item) => {
    const start = lineItems.length;
    lineItems.push(...item.lineItems.map((li, i) => ({ ...li, productId: li.productId ?? matchCatalogProductId(li.description, catalog), ...(i === 0 && item.imageUrl ? { imageUrl: item.imageUrl } : {}) })));
    productGroups.push({ label: item.label, start, end: lineItems.length, remark: item.remark });
    cartTotal += item.subtotal;
  });

  let customProductsTotal = 0;
  if (customProducts.length) {
    const start = lineItems.length;
    customProducts.forEach((item) => {
      const qty = Math.max(1, Math.round(item.qty) || 1);
      const price = Number(item.price) || 0;
      const amount = qty * price;
      customProductsTotal += amount;
      const name = item.name && item.name.trim() ? item.name.trim() : 'Custom product';
      const spec = item.description && item.description.trim() ? ` — ${item.description.trim()}` : '';
      const remark = item.remarks && item.remarks.trim() ? ` (${item.remarks.trim()})` : '';
      lineItems.push({
        description: `${name}${spec}${remark}`,
        qty,
        rate: price,
        amount,
        unit: item.unit && item.unit.trim() ? item.unit.trim() : 'Nos',
        productId: item.productId,
        ...(item.imageUrl ? { imageUrl: item.imageUrl } : {})
      });
    });
    productGroups.push({ label: 'Custom products', start, end: lineItems.length });
  }

  // The grand total is still accumulated from each source's own declared
  // subtotal (a cart item's subtotal is authoritative and isn't required to
  // equal the sum of its own lineItems — unchanged from before this
  // change), just scaled by markup like everything else.
  const rawSubtotal = (includeActiveResult ? activeResult?.subtotal || 0 : 0) + cartTotal + customProductsTotal;

  // Markup is baked directly into each line item's own rate/amount rather
  // than shown as a separate line — a ₹10,000 item with 100% markup reads
  // as a ₹20,000 line item, matching what actually appears on the quote.
  // Replacing (not mutating) each entry avoids corrupting the original
  // objects held in estimator/cart state, which this function doesn't own.
  const markupFactor = 1 + markupPercent / 100;
  if (markupFactor !== 1) {
    for (let i = 0; i < lineItems.length; i++) {
      lineItems[i] = { ...lineItems[i], rate: lineItems[i].rate * markupFactor, amount: lineItems[i].amount * markupFactor };
    }
  }

  const subtotal = rawSubtotal * markupFactor;

  let discountTotal = 0;
  discounts.forEach((d) => {
    const value = Number(d.value) || 0;
    discountTotal += d.type === 'percent' ? subtotal * (value / 100) : value;
  });

  const preGstTotal = Math.max(0, subtotal - discountTotal);
  const gstAmount = preGstTotal * (GST_RATE_PERCENT / 100);
  const total = preGstTotal + gstAmount;

  const totals: Totals = {
    subtotal,
    markup: markupPercent,
    discountTotal,
    preGstTotal,
    gstAmount,
    total
  };

  return { lineItems, productGroups, totals };
}
