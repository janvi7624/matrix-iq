import { PoRegisterRecord, poAmounts } from './poRegisterShared';
import { COMPANY, fetchLogo, toDataUrl } from './demoSummaryExport';
import { numberToIndianWords } from './numberToWords';
import { addLogoWatermark } from './pdfWatermark';

// One PO from the Regular PO Register as a PDF, in the standard Indian
// purchase-order layout (the same one customers send us, e.g. a Tally PO):
//
//   PURCHASE ORDER
//   ┌ Invoice To ───────────┬ Voucher No. │ Dated ────────┐
//   │ Consignee (Ship to)   │ Reference   │ Payment terms │
//   │ Supplier (Bill from)  │ Dispatched  │ Destination   │
//   │                       │ Terms of delivery           │
//   ├ Sl │ Description │ Due on │ Qty │ Rate │ per │ Disc │ Amount ┤
//   ├ Amount in words …                              E. & O.E ┤
//   └ PAN / Declaration                 for <customer> / Signatory ┘
//
// Every optional field prints as blank rather than "-", so a PO with only
// the register basics still produces a clean document. Built in the
// browser; jspdf loads only on click.

type RGB = [number, number, number];
const INK: RGB = [17, 17, 17];
const LINE: RGB = [60, 60, 60];
const M = 12;
const LW = 0.25;
const ACCENT: RGB = [185, 28, 28]; // NANTA red
const MUTED: RGB = [100, 100, 100];

// The supplier on a customer's PO is us.
const SUPPLIER = {
  name: COMPANY.toUpperCase(),
  lines: ['Floor No. 2nd Floor', 'F Block, Office No-205-206-207', 'Shivalik Sharda Harmony', 'IIM Road, Ahmedabad'],
  gstin: '24AAICN9633K1Z1',
  state: 'Gujarat, Code : 24'
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function tallyDate(iso: string | null): string {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${Number(d)}-${MONTHS[Number(m) - 1]}-${y.slice(2)}`;
}
const inr = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyText = (n: number | null, unit: string) => (n === null || n === undefined ? '' : `${Number(n).toFixed(4)} ${unit}`);

export function poRegisterPdfFileName(r: PoRegisterRecord): string {
  return `PO_${r.po_number.replace(/[^A-Za-z0-9_-]+/g, '_')}.pdf`;
}

export async function downloadPoRegisterPdf(r: PoRegisterRecord, ctx: { srNo?: number; generatedBy?: string } = {}): Promise<void> {
  void ctx;
  const { jsPDF } = await import('jspdf');
  const { applyPlugin } = await import('jspdf-autotable');
  applyPlugin(jsPDF);

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const X2 = W - M;
  const IW = X2 - M;
  const SPLIT = M + IW * 0.5; // left block | right particulars
  const RMID = SPLIT + (X2 - SPLIT) / 2;
  const unit = r.unit || 'NOS';
  const { base, tax, total, pct } = poAmounts(r);

  doc.setLineWidth(LW);
  doc.setDrawColor(...LINE);
  doc.setTextColor(...INK);

  const font = (style: 'normal' | 'bold' | 'italic', size: number) => {
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
  };
  /** Writes wrapped lines at (x, y) within width w; returns the y after them. */
  const write = (text: string, x: number, y: number, w: number, lh: number): number => {
    if (!text) return y;
    const lines = doc.splitTextToSize(text, w) as string[];
    doc.text(lines, x, y);
    return y + lines.length * lh;
  };

  // ── Letterhead: NANTA logo left, document title right, red rule ──
  const logoBuf = await fetchLogo();
  const logoUrl = logoBuf ? toDataUrl(logoBuf) : null;
  if (logoUrl) {
    // NANTA.png is 935x267 (3.5:1).
    doc.addImage(logoUrl, 'PNG', M, 8, 38, 10.9, undefined, 'FAST');
  } else {
    font('bold', 14);
    doc.text(SUPPLIER.name, M, 15);
  }
  doc.setFont('times', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(...ACCENT);
  doc.text('PURCHASE ORDER', X2, 14, { align: 'right' });
  font('normal', 8);
  doc.setTextColor(...MUTED);
  doc.text(`No. ${r.po_number}   |   Dated ${tallyDate(r.po_date)}`, X2, 18.6, { align: 'right' });
  doc.setDrawColor(...ACCENT);
  doc.setLineWidth(0.8);
  doc.line(M, 22, X2, 22);
  doc.setDrawColor(...LINE);
  doc.setLineWidth(LW);
  doc.setTextColor(...INK);
  const top = 25;

  // ── Left block: Invoice To / Consignee / Supplier ──
  const pad = 1.6;
  const LX = M + pad;
  const LWD = SPLIT - M - 2 * pad;
  const partyBlock = (heading: string, name: string, address: string, gstin: string, state: string, y0: number, compact: boolean): number => {
    let y = y0 + 3.6;
    font('normal', 7.5);
    doc.text(heading, LX, y);
    y += 4;
    font('bold', 9.5);
    y = write(name, LX, y, LWD, 4);
    font('normal', compact ? 7 : 8);
    const lh = compact ? 3 : 3.5;
    y = write(address, LX, y - 0.6, LWD, lh);
    if (gstin) {
      doc.text('GSTIN/UIN', LX, y + 0.4);
      doc.text(`: ${gstin}`, LX + 20, y + 0.4);
      y += lh + 0.4;
    }
    if (state) {
      doc.text('State Name', LX, y + 0.4);
      doc.text(`: ${state}`, LX + 20, y + 0.4);
      y += lh + 0.4;
    }
    return y + 1;
  };

  const billAddr = r.bill_to_address || '';
  const shipSame = !r.ship_to_address;
  let ly = partyBlock('Invoice To', r.customer_name, billAddr, r.bill_to_gstin, r.bill_to_state, top, false);
  doc.line(M, ly, SPLIT, ly);
  ly = partyBlock(
    'Consignee (Ship to)',
    r.customer_name,
    shipSame ? billAddr : r.ship_to_address,
    shipSame ? r.bill_to_gstin : r.ship_to_gstin,
    shipSame ? r.bill_to_state : r.ship_to_state,
    ly,
    false
  );
  doc.line(M, ly, SPLIT, ly);
  ly = partyBlock('Supplier (Bill from)', SUPPLIER.name, SUPPLIER.lines.join('\n'), SUPPLIER.gstin, SUPPLIER.state, ly, false);

  // ── Right block: particulars grid ──
  const cell = (label: string, value: string, x: number, y: number, w: number, h: number) => {
    doc.rect(x, y, w, h);
    font('normal', 7.5);
    doc.text(label, x + pad, y + 3.4);
    font('bold', 9);
    if (value) write(value, x + pad, y + 7.6, w - 2 * pad, 3.8);
  };
  // Only particulars that have a value are printed — two per row, the
  // last one full width when the count is odd — so there is never an
  // empty box. (Payment terms and Destination are not printed.)
  const ch = 9.5;
  const rw = (X2 - SPLIT) / 2;
  const facts: [string, string][] = [
    ['Voucher No.', r.po_number],
    ['Dated', tallyDate(r.po_date)],
    ['Reference No. & Date.', r.reference_no && r.reference_no !== r.po_number ? r.reference_no : ''],
    ['Other References', r.other_references],
    ['Dispatched through', r.dispatched_through],
    ['Delivery Due', tallyDate(r.delivery_date)],
    ['Terms of Delivery', r.delivery_terms]
  ].filter(([, v]) => !!v) as [string, string][];
  let ry = top;
  for (let i = 0; i < facts.length; i += 2) {
    const [a, b] = [facts[i], facts[i + 1]];
    if (b) {
      cell(a[0], a[1], SPLIT, ry, rw, ch);
      cell(b[0], b[1], RMID, ry, rw, ch);
    } else {
      cell(a[0], a[1], SPLIT, ry, X2 - SPLIT, ch);
    }
    ry += ch;
  }

  // Order summary in the space under the particulars, so the right column
  // carries the key figures instead of an empty area.
  if (r.unit_rate !== null && r.unit_rate !== undefined) {
    const sx = SPLIT + 4;
    const sw = X2 - SPLIT - 8;
    let sy = ry + 6;
    font('bold', 8);
    doc.setTextColor(...ACCENT);
    doc.text('ORDER SUMMARY', sx, sy);
    doc.setTextColor(...INK);
    sy += 3;
    const lines: [string, string, boolean][] = [
      ['Quantity', qtyText(r.po_qty, r.unit || 'NOS'), false],
      ['Taxable value', `Rs. ${inr(base)}`, false],
      ...(pct ? [[r.tax_mode === 'cgst_sgst' ? `CGST + SGST @ ${pct}%` : `IGST @ ${pct}%`, `Rs. ${inr(tax)}`, false] as [string, string, boolean]] : []),
      ['Order total', `Rs. ${inr(total)}`, true]
    ];
    lines.forEach(([label, value, strong]) => {
      if (strong) {
        doc.setFillColor(243, 244, 246);
        doc.rect(sx - 1.5, sy + 0.6, sw + 3, 7, 'F');
      }
      font(strong ? 'bold' : 'normal', strong ? 9.5 : 8.5);
      doc.text(label, sx, sy + 5.2);
      doc.text(value, sx + sw, sy + 5.2, { align: 'right' });
      if (!strong) {
        doc.setDrawColor(225, 225, 225);
        doc.line(sx, sy + 7.4, sx + sw, sy + 7.4);
        doc.setDrawColor(...LINE);
      }
      sy += 7.6;
    });
    ry = sy + 2;
  }

  const headerBottom = Math.max(ly, ry) + 1;
  doc.line(SPLIT, top, SPLIT, headerBottom);
  doc.rect(M, top, IW, headerBottom - top);

  // ── Items table ──
  const items = r.item_description.split('\n').map((l) => l.trim()).filter(Boolean);
  const desc = items.length ? items.join('\n') : '';
  const hasRate = r.unit_rate !== null && r.unit_rate !== undefined;
  // Columns are only printed when they carry data — no blank Disc./Rate/per.
  type Col = { key: string; head: string; width: number | 'auto'; halign?: 'right' | 'center'; style?: string };
  const cols: Col[] = [
    { key: 'sl', head: 'Sl\nNo.', width: 9, halign: 'center' },
    { key: 'desc', head: 'Description of Goods', width: 'auto' },
    { key: 'qty', head: 'Quantity', width: 24, halign: 'right' },
    ...(hasRate ? [{ key: 'rate', head: 'Rate', width: 22, halign: 'right' as const }, { key: 'per', head: 'per', width: 11, halign: 'center' as const }] : []),
    ...(hasRate ? [{ key: 'amount', head: 'Amount', width: 32, halign: 'right' as const }] : [])
  ];
  type Cell = string | { content: string; styles: Record<string, unknown> };
  const row = (vals: Record<string, Cell>): Cell[] => cols.map((c) => vals[c.key] ?? '');
  const taxRows: Cell[][] = [];
  const taxRow = (label: string, amount: number) =>
    row({ desc: { content: `${label} @ ${pct / (r.tax_mode === 'cgst_sgst' ? 2 : 1)}%`, styles: { halign: 'right', fontStyle: 'bolditalic' } }, amount: { content: inr(amount), styles: { fontStyle: 'bold' } } });
  if (hasRate && r.tax_mode === 'igst' && pct) taxRows.push(taxRow('IGST', tax));
  if (hasRate && r.tax_mode === 'cgst_sgst' && pct) {
    const half = Math.round((tax / 2) * 100) / 100;
    taxRows.push(taxRow('CGST', half));
    taxRows.push(taxRow('SGST', Math.round((tax - half) * 100) / 100));
  }
  const body: Cell[][] = [
    row({
      sl: '1',
      desc: { content: desc || '-', styles: { fontStyle: 'bold' } },
      qty: { content: qtyText(r.po_qty, unit), styles: { fontStyle: 'bold' } },
      rate: hasRate ? inr(Number(r.unit_rate)) : '',
      per: hasRate ? unit : '',
      amount: { content: hasRate ? inr(base) : '', styles: { fontStyle: 'bold' } }
    }),
    // The note ("Warranty 3 Year OEM") sits under the item in italic, indented.
    ...(r.item_note ? [row({ desc: { content: r.item_note, styles: { fontStyle: 'italic', cellPadding: { top: 0, bottom: 1.6, left: 5, right: 1.4 } } } })] : []),
    // Breathing room before the tax line, as on a printed PO.
    ...(taxRows.length ? [row({ desc: { content: ' ', styles: { minCellHeight: 14 } } })] : []),
    ...taxRows
  ];

  // Fill the page like a printed PO: the item area stretches down, the
  // totals and declaration sit at the bottom.
  const footerH = 62;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (doc as any).autoTable({
    startY: headerBottom,
    margin: { left: M, right: M },
    theme: 'plain',
    head: [cols.map((c) => c.head)],
    body,
    styles: { font: 'helvetica', fontSize: 8.5, textColor: INK, cellPadding: { top: 1.6, bottom: 1.6, left: 1.4, right: 1.4 }, valign: 'top', lineWidth: 0 },
    headStyles: { fontStyle: 'bold', fontSize: 8, halign: 'center', valign: 'middle', fillColor: [243, 244, 246] },
    columnStyles: Object.fromEntries(cols.map((c, i) => [i, { cellWidth: c.width, ...(c.halign ? { halign: c.halign } : {}) }]))
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tableEnd = (doc as any).lastAutoTable.finalY as number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const colX: number[] = ((doc as any).lastAutoTable.columns as { width: number }[]).reduce(
    (acc: number[], c) => [...acc, acc[acc.length - 1] + c.width],
    [M]
  );

  const totalTop = Math.max(tableEnd + 4, H - M - footerH - 7);
  const totalBottom = totalTop + 7;
  // Column rules through the item area, header rule, total row.
  colX.slice(1, -1).forEach((x) => doc.line(x, headerBottom, x, totalBottom));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const headBottom = headerBottom + ((doc as any).lastAutoTable.head[0].height as number);
  doc.line(M, headBottom, X2, headBottom);
  doc.line(M, totalTop, X2, totalTop);
  font('normal', 8.5);
  const qi = cols.findIndex((c) => c.key === 'qty');
  doc.text('Total', colX[qi] - 1.5, totalTop + 4.8, { align: 'right' });
  font('bold', 8.5);
  doc.text(qtyText(r.po_qty, unit), colX[qi + 1] - 1.4, totalTop + 4.8, { align: 'right' });
  font('bold', 10);
  doc.text(hasRate ? `Rs. ${inr(total)}` : '', X2 - 1.4, totalTop + 4.9, { align: 'right' });
  doc.rect(M, headerBottom, IW, totalBottom - headerBottom);

  // ── Amount in words + footer block ──
  const fTop = totalBottom;
  const fBottom = H - M - 6;
  doc.rect(M, fTop, IW, fBottom - fTop);
  font('normal', 7.5);
  doc.text('Amount Chargeable (in words)', M + pad, fTop + 3.6);
  font('italic', 8);
  doc.text('E. & O.E', X2 - pad, fTop + 3.6, { align: 'right' });
  font('bold', 9);
  if (hasRate) write(`INR ${numberToIndianWords(Math.round(total)).replace(/^\s*rupees\s*/i, '').replace(/\s*only\s*$/i, '')} Only`, M + pad, fTop + 8, IW * 0.6, 4);

  const sigTop = fBottom - 22;
  const sigX = M + IW * 0.5;
  let dy = sigTop - 8;
  if (r.customer_pan) {
    font('normal', 8.5);
    doc.text("Company's PAN", M + pad, dy);
    font('bold', 8.5);
    doc.text(`:  ${r.customer_pan}`, M + pad + 30, dy);
  }
  dy = sigTop + 3.6;
  font('normal', 7.5);
  doc.text('Declaration', M + pad, dy);
  doc.line(M + pad, dy + 0.6, M + pad + doc.getTextWidth('Declaration'), dy + 0.6);
  font('normal', 7.5);
  write(
    `For queries about this order, please contact${r.contact_details ? `\n${r.contact_details}` : ''}`,
    M + pad,
    dy + 3.6,
    sigX - M - 2 * pad,
    3.2
  );
  doc.rect(sigX, sigTop, X2 - sigX, fBottom - sigTop);
  font('bold', 8);
  doc.text(doc.splitTextToSize(`for ${r.customer_name.toUpperCase()}`, X2 - sigX - 2 * pad), X2 - pad, sigTop + 4, { align: 'right' });
  font('normal', 7.5);
  doc.text('Authorised Signatory', X2 - pad, fBottom - 2, { align: 'right' });

  font('normal', 7.5);
  doc.setTextColor(...MUTED);
  doc.text(`This is a Computer Generated Document  ·  ${SUPPLIER.name}, Ahmedabad  ·  GSTIN ${SUPPLIER.gstin}`, W / 2, fBottom + 4, { align: 'center' });
  doc.setTextColor(...INK);

  addLogoWatermark(doc, logoUrl);
  doc.save(poRegisterPdfFileName(r));
}
