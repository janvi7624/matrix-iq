import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatMoney, pdfText } from '../../lib/format';

const h = vi.hoisted(() => ({ table: null as null | { head: string[][]; body: (string | number)[][] }, texts: [] as string[] }));
vi.mock('jspdf', () => ({
  jsPDF: class {
    setFont() {} setTextColor() {} setFontSize() {} save() {}
    text(t: string) { h.texts.push(t); }
    autoTable(o: typeof h.table) { h.table = o; }
  }
}));
vi.mock('jspdf-autotable', () => ({ applyPlugin: () => {} }));
vi.mock('../../lib/documentBranding', () => ({ addPoweredByFooter: () => {} }));

beforeEach(() => { h.table = null; h.texts = []; });

describe('pdfText', () => {
  it('writes rupee signs as "Rs. " and arrows as "->"', () => {
    expect(pdfText('Table — less discount ₹1,234.50 · GST 12%')).toBe('Table — less discount Rs. 1,234.50 · GST 12%');
    expect(pdfText('₹ 100 or ₹200')).toBe('Rs. 100 or Rs. 200');
    expect(pdfText('PO → Billing')).toBe('PO -> Billing');
  });
  it('leaves other text alone', () => {
    expect(pdfText('Dome camera, 5 MP')).toBe('Dome camera, 5 MP');
  });
});

describe('exportListToPdf', () => {
  it('prints no rupee sign or arrow in the title, headings or cells, and keeps numbers as numbers', async () => {
    const { exportListToPdf } = await import('../../lib/exportPdf');
    await exportListToPdf('Billing ₹', ['Amount (₹)', 'Remarks', 'Count'], [[formatMoney(1250.5), 'PO → Billing', 3]], 'x.pdf');
    expect(h.texts[0]).toBe('Billing Rs.');
    expect(h.table!.head).toEqual([['Amount (Rs.)', 'Remarks', 'Count']]);
    expect(h.table!.body).toEqual([['Rs. 1,250.5', 'PO -> Billing', 3]]);
  });
});
