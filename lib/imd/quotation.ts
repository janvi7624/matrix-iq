import type { Boq } from './pricing';

// A frozen design version → the existing quotation shape (products_json =
// one group per room, each with its own line items), so My Quotations, the
// re-download PDF and follow-ups work unchanged. Pure; tested.

export interface ModularQuotationFigures {
  products: { label: string; lineItems: { description: string; qty: number; rate: number; amount: number; unit: string; gstPercent: number; gstAmount: number }[] }[];
  productsSummary: string;
  subtotal: number;
  discountTotal: number;
  gstAmount: number;
  total: number;
}

export function boqToQuotation(boq: Boq, designName: string): ModularQuotationFigures {
  const groups = new Map<string, ModularQuotationFigures['products'][number]>();
  for (const l of boq.lines) {
    const g = groups.get(l.room) ?? { label: l.room, lineItems: [] };
    const gst = l.gst_percent !== 18 ? ` · GST ${l.gst_percent}%` : '';
    g.lineItems.push({
      description: [l.name, l.spec, l.size, l.discount ? `less discount ₹${l.discount.toLocaleString('en-IN')}` : ''].filter(Boolean).join(' — ') + gst,
      qty: l.qty,
      rate: l.unit_price,
      amount: l.gross,
      unit: l.unit,
      gstPercent: l.gst_percent,
      gstAmount: l.gst
    });
    groups.set(l.room, g);
  }
  const products = [...groups.values()];
  return {
    products,
    productsSummary: `${designName}: ${products.map((p) => `${p.label} (${p.lineItems.length})`).join(', ')}`.slice(0, 1000),
    subtotal: boq.totals.gross,
    discountTotal: boq.totals.discount,
    gstAmount: boq.totals.gst,
    total: boq.totals.grand_total
  };
}
