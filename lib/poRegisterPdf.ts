import { PoRegisterRecord, poAmounts, poLineAmount, poLines } from './poRegisterShared';
import { COMPANY, fetchLogo, toDataUrl } from './demoSummaryExport';
import { numberToIndianWords } from './numberToWords';
import { addLogoWatermark } from './pdfWatermark';
import { addPoweredByFooter, customLetterhead, fitLogo } from './documentBranding';
import type { OrgBranding } from './orgBrandingShared';

// One PO from the Regular PO Register as a formal A4 purchase order:
//
//   [NANTA logo]                                   PURCHASE ORDER
//   supplier address / GSTIN                       No. … · Dated …
//   ══════════════════════════════════════════════════════════════
//   │ Voucher No. │ Dated │ Delivery Due │ Terms of Delivery │ …   (details strip)
//   ┌ INVOICE TO ─────┐ ┌ CONSIGNEE (SHIP TO) ┐ ┌ SUPPLIER (BILL FROM) ┐
//   ┌ Sl │ Description of Goods │ Quantity │ Rate │ per │ Amount ┐ (dark head)
//   │ … item area stretches to fill the page …                    │
//   ┌ Amount in words / PAN ──────────┐ ┌ Total qty / Taxable / Tax ┐
//   └─────────────────────────────────┘ └ GRAND TOTAL (red band) ───┘
//   ┌ Declaration ────────────────────┐ ┌ for CUSTOMER / Signatory ─┐
//   computer-generated footer
//
// Every optional field is simply left out when empty, so a PO with only
// the register basics still prints cleanly. Built in the browser; jspdf
// loads only on click.

type RGB = [number, number, number];
const INK: RGB = [15, 23, 42];
const BODY: RGB = [51, 65, 85];
const MUTED: RGB = [100, 116, 139];
const BORDER: RGB = [203, 213, 225];
const HEAD: RGB = [30, 41, 59];
const SOFT: RGB = [248, 250, 252];
const ACCENT: RGB = [185, 28, 28]; // NANTA red
const TINT: RGB = [254, 242, 242];
const WHITE: RGB = [255, 255, 255];
const M = 12;
const LW = 0.25;

// The supplier on a customer's PO is us — NANTA unless the organization has
// its own letterhead (lib/documentBranding.ts).
const NANTA_SUPPLIER = {
  name: COMPANY.toUpperCase(),
  lines: ['Floor No. 2nd Floor', 'F Block, Office No-205-206-207', 'Shivalik Sharda Harmony', 'IIM Road, Ahmedabad'],
  gstin: '24AAICN9633K1Z1',
  state: 'Gujarat, Code : 24',
  // The footer's "<NAME>, <city>" — NANTA's documents have always said Ahmedabad.
  footer: `${COMPANY.toUpperCase()}, Ahmedabad`
};

function supplierFor(branding?: OrgBranding | null): typeof NANTA_SUPPLIER {
  const lh = customLetterhead(branding);
  if (!lh) return NANTA_SUPPLIER;
  const name = lh.legalName.toUpperCase();
  return { name, lines: lh.addressLines, gstin: lh.gstin, state: lh.stateName, footer: name };
}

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

interface Party {
  title: string;
  name: string;
  address: string;
  contact: string;
  gstin: string;
  state: string;
}

export async function downloadPoRegisterPdf(
  r: PoRegisterRecord,
  ctx: { srNo?: number; generatedBy?: string; branding?: OrgBranding | null } = {}
): Promise<void> {
  const SUPPLIER = supplierFor(ctx.branding);
  // The letterhead's two address rows: the lines split in half (NANTA's four
  // print as two pairs, as always), GSTIN after the second.
  const half = Math.ceil(SUPPLIER.lines.length / 2);
  const addressRow1 = SUPPLIER.lines.slice(0, half).join(', ');
  const addressRow2 = [SUPPLIER.lines.slice(half).join(', '), SUPPLIER.gstin ? `GSTIN ${SUPPLIER.gstin}` : ''].filter(Boolean).join('  ·  ');
  const { jsPDF } = await import('jspdf');
  const { applyPlugin } = await import('jspdf-autotable');
  applyPlugin(jsPDF);

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const X2 = W - M;
  const IW = X2 - M;
  const unit = r.unit || 'NOS';
  const { base, tax, total, pct } = poAmounts(r);
  // One row per product (line items), or the single legacy item.
  const items = poLines(r);
  const hasRate = items.some((l) => l.rate !== null && l.rate !== undefined);
  const totalQty = items.reduce<number | null>((sum, l) => (l.qty === null ? sum : (sum ?? 0) + Number(l.qty)), null);

  const font = (style: 'normal' | 'bold' | 'italic' | 'bolditalic', size: number, color: RGB = INK) => {
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const split = (text: string, w: number): string[] => (text ? (doc.splitTextToSize(text, w) as string[]) : []);
  const stroke = (c: RGB, w = LW) => {
    doc.setDrawColor(...c);
    doc.setLineWidth(w);
  };
  const box = (x: number, y: number, w: number, h: number, fill?: RGB, border: RGB | null = BORDER) => {
    if (fill) doc.setFillColor(...fill);
    if (border) stroke(border);
    doc.rect(x, y, w, h, fill && border ? 'FD' : fill ? 'F' : 'S');
  };

  // ── Letterhead ──
  const logoImg = await fetchLogo(ctx.branding);
  const logoUrl = logoImg ? toDataUrl(logoImg.buffer) : null;
  if (logoUrl && logoImg) {
    // NANTA.png is 935x267 (3.5:1); another organization's logo keeps its shape.
    const { w, h } = fitLogo(40, 11.4, logoImg, logoImg.isDefault);
    doc.addImage(logoUrl, 'PNG', M, 9, w, h, undefined, 'FAST');
  } else {
    font('bold', 15);
    doc.text(SUPPLIER.name, M, 17);
  }
  font('bold', 7.6, INK);
  doc.text(SUPPLIER.name, M, 25.2);
  font('normal', 7, MUTED);
  doc.text(addressRow1, M, 28.6);
  doc.text(addressRow2, M, 31.8);

  font('bold', 19, INK);
  doc.text('PURCHASE ORDER', X2, 16.5, { align: 'right' });
  doc.setFillColor(...ACCENT);
  doc.rect(X2 - 22, 19, 22, 0.9, 'F');
  font('bold', 9, INK);
  doc.text(`No. ${r.po_number}`, X2, 26, { align: 'right' });
  font('normal', 8, MUTED);
  doc.text(`Dated ${tallyDate(r.po_date)}`, X2, 30.2, { align: 'right' });

  stroke(ACCENT, 0.9);
  doc.line(M, 35, X2, 35);
  stroke(BORDER, 0.2);
  doc.line(M, 36.3, X2, 36.3);

  // ── Details strip: only particulars that carry a value, up to 4 a row ──
  const facts = (
    [
      ['Voucher No.', r.po_number],
      ['Dated', tallyDate(r.po_date)],
      ['Delivery Due', tallyDate(r.delivery_date)],
      ['Terms of Delivery', r.delivery_terms],
      ['Dispatched through', r.dispatched_through],
      ['Other References', r.other_references],
      ['Reference No. & Date', r.reference_no && r.reference_no !== r.po_number ? r.reference_no : '']
    ] as [string, string][]
  ).filter(([, v]) => !!v);
  let y = 40;
  const cellH = 11.5;
  for (let i = 0; i < facts.length; i += 4) {
    const rowFacts = facts.slice(i, i + 4);
    const cw = IW / rowFacts.length;
    rowFacts.forEach(([label, value], j) => {
      const x = M + j * cw;
      box(x, y, cw, cellH, SOFT);
      font('normal', 6.6, MUTED);
      doc.text(label.toUpperCase(), x + 2.5, y + 4.2);
      font('bold', 9, INK);
      doc.text(split(value, cw - 5)[0] || '', x + 2.5, y + 9);
    });
    y += cellH;
  }

  // ── Parties: three equal columns ──
  const billAddr = r.bill_to_address || '';
  const shipSame = !r.ship_to_address;
  const parties: Party[] = [
    { title: 'Invoice To', name: r.customer_name, address: billAddr, contact: r.bill_to_contact, gstin: r.bill_to_gstin, state: r.bill_to_state },
    {
      title: 'Consignee (Ship To)',
      name: r.customer_name,
      address: shipSame ? billAddr : r.ship_to_address,
      contact: shipSame ? r.bill_to_contact : '',
      gstin: shipSame ? r.bill_to_gstin : r.ship_to_gstin,
      state: shipSame ? r.bill_to_state : r.ship_to_state
    },
    { title: 'Supplier (Bill From)', name: SUPPLIER.name, address: SUPPLIER.lines.join('\n'), contact: '', gstin: SUPPLIER.gstin, state: SUPPLIER.state }
  ];
  const gap = 4;
  const pw = (IW - 2 * gap) / 3;
  const ptxt = pw - 5;
  const headH = 6.5;
  const measure = (p: Party) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    const nameL = split(p.name, ptxt);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    const addrL = split(p.address, ptxt);
    const contactL = split(p.contact, ptxt);
    const h = headH + 3 + nameL.length * 4 + (addrL.length + contactL.length) * 3.3 + (p.gstin ? 3.8 : 0) + (p.state ? 3.8 : 0) + 3.5;
    return { nameL, addrL, contactL, h };
  };
  const measured = parties.map(measure);
  const partyTop = y + 5;
  const partyH = Math.max(...measured.map((m) => m.h));
  parties.forEach((p, i) => {
    const x = M + i * (pw + gap);
    const m = measured[i];
    box(x, partyTop, pw, partyH);
    box(x, partyTop, pw, headH, TINT);
    doc.setFillColor(...ACCENT);
    doc.rect(x, partyTop, 1.1, headH, 'F');
    font('bold', 7.2, ACCENT);
    doc.text(p.title.toUpperCase(), x + 3, partyTop + 4.4);
    let py = partyTop + headH + 4.6;
    font('bold', 9, INK);
    doc.text(m.nameL, x + 2.5, py);
    py += m.nameL.length * 4;
    font('normal', 7.4, BODY);
    if (m.addrL.length) doc.text(m.addrL, x + 2.5, py - 0.4);
    py += m.addrL.length * 3.3;
    if (m.contactL.length) doc.text(m.contactL, x + 2.5, py - 0.4);
    py += m.contactL.length * 3.3;
    const kv = (k: string, v: string) => {
      font('normal', 7, MUTED);
      doc.text(k, x + 2.5, py + 0.6);
      font('bold', 7.4, INK);
      doc.text(split(v, ptxt - 17)[0] || '', x + 19.5, py + 0.6);
      py += 3.8;
    };
    if (p.gstin) kv('GSTIN/UIN', p.gstin);
    if (p.state) kv('State', p.state);
  });

  // ── Bottom blocks are anchored to the page foot; the item area fills
  //    everything between the parties and them, like a printed PO. ──
  const footRule = H - 12;
  const declH = 27;
  const declTop = footRule - 3 - declH;
  type TotRow = [string, string];
  const totRows: TotRow[] = [['Total Quantity', qtyText(totalQty, unit) || '-']];
  if (hasRate) {
    totRows.push(['Taxable Value', `Rs. ${inr(base)}`]);
    if (pct && r.tax_mode === 'igst') totRows.push([`IGST @ ${pct}%`, `Rs. ${inr(tax)}`]);
    if (pct && r.tax_mode === 'cgst_sgst') {
      const half = Math.round((tax / 2) * 100) / 100;
      totRows.push([`CGST @ ${pct / 2}%`, `Rs. ${inr(half)}`]);
      totRows.push([`SGST @ ${pct / 2}%`, `Rs. ${inr(Math.round((tax - half) * 100) / 100)}`]);
    }
  }
  const trH = 6.6;
  const grandH = hasRate ? 9 : 0;
  const totH = totRows.length * trH + grandH;
  const sumH = Math.max(totH, 24);
  const sumTop = declTop - 4 - sumH;

  // ── Items table ──
  const itemTop = partyTop + partyH + 6;
  const itemBottom = sumTop - 4;
  type Col = { key: string; head: string; width: number | 'auto'; halign?: 'right' | 'center' };
  const cols: Col[] = [
    { key: 'sl', head: 'Sl No.', width: 12, halign: 'center' },
    { key: 'desc', head: 'Description of Goods', width: 'auto' },
    { key: 'qty', head: 'Quantity', width: 26, halign: 'right' },
    ...(hasRate
      ? [
          { key: 'rate', head: 'Rate', width: 24, halign: 'right' as const },
          { key: 'per', head: 'per', width: 12, halign: 'center' as const },
          { key: 'amount', head: 'Amount', width: 30, halign: 'right' as const }
        ]
      : [])
  ];
  type Cell = string | { content: string; styles: Record<string, unknown> };
  const row = (vals: Record<string, Cell>): Cell[] => cols.map((c) => vals[c.key] ?? '');
  const body: Cell[][] = items.length
    ? items.flatMap((l, i) => {
        const lineRate = l.rate !== null && l.rate !== undefined;
        return [
          row({
            sl: String(i + 1),
            desc: { content: l.model || '-', styles: { fontStyle: 'bold', textColor: INK } },
            qty: { content: qtyText(l.qty, unit), styles: { fontStyle: 'bold', textColor: INK } },
            rate: lineRate ? inr(Number(l.rate)) : '',
            per: lineRate ? unit : '',
            amount: { content: lineRate ? inr(poLineAmount(l)) : '', styles: { fontStyle: 'bold', textColor: INK } }
          }),
          ...(l.note
            ? [row({ desc: { content: l.note, styles: { fontStyle: 'italic', textColor: MUTED, cellPadding: { top: 0, bottom: 2, left: 6, right: 2 } } } })]
            : [])
        ];
      })
    : [row({ sl: '1', desc: '-' })];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (doc as any).autoTable({
    startY: itemTop,
    margin: { left: M, right: M },
    theme: 'plain',
    head: [cols.map((c) => c.head)],
    body,
    styles: { font: 'helvetica', fontSize: 8.6, textColor: BODY, cellPadding: { top: 2.2, bottom: 2.2, left: 2, right: 2 }, valign: 'top', lineWidth: 0 },
    headStyles: { fontStyle: 'bold', fontSize: 8, halign: 'center', valign: 'middle', fillColor: HEAD, textColor: WHITE, minCellHeight: 8 },
    columnStyles: Object.fromEntries(cols.map((c, i) => [i, { cellWidth: c.width, ...(c.halign ? { halign: c.halign } : {}) }]))
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lastTable = (doc as any).lastAutoTable;
  const colX: number[] = (lastTable.columns as { width: number }[]).reduce((acc: number[], c) => [...acc, acc[acc.length - 1] + c.width], [M]);
  const headBottom = itemTop + (lastTable.head[0].height as number);
  const frameBottom = Math.max(itemBottom, (lastTable.finalY as number) + 2);
  stroke(BORDER);
  colX.slice(1, -1).forEach((x) => doc.line(x, headBottom, x, frameBottom));
  doc.rect(M, itemTop, IW, frameBottom - itemTop);

  // ── Amount in words (left) + totals (right) ──
  const totW = 78;
  const totX = X2 - totW;
  const wordsW = totX - 4 - M;
  box(M, sumTop, wordsW, sumH);
  font('normal', 6.8, MUTED);
  doc.text('AMOUNT CHARGEABLE (IN WORDS)', M + 2.5, sumTop + 4.4);
  font('italic', 7, MUTED);
  doc.text('E. & O.E', M + wordsW - 2.5, sumTop + 4.4, { align: 'right' });
  if (hasRate) {
    font('bold', 9, INK);
    const words = `INR ${numberToIndianWords(Math.round(total)).replace(/^\s*rupees\s*/i, '').replace(/\s*only\s*$/i, '')} Only`;
    doc.text(split(words, wordsW - 5), M + 2.5, sumTop + 9.4);
  } else {
    font('italic', 8, MUTED);
    doc.text('Rate not specified on this order.', M + 2.5, sumTop + 9.4);
  }
  if (r.customer_pan) {
    font('normal', 7.4, MUTED);
    doc.text("Company's PAN", M + 2.5, sumTop + sumH - 3);
    font('bold', 8, INK);
    doc.text(r.customer_pan, M + 24, sumTop + sumH - 3);
  }

  box(totX, sumTop, totW, sumH);
  let ty = sumTop;
  totRows.forEach(([label, value], i) => {
    if (i > 0) {
      stroke(BORDER, 0.15);
      doc.line(totX + 2, ty, X2 - 2, ty);
    }
    font('normal', 8, BODY);
    doc.text(label, totX + 3, ty + 4.4);
    font('bold', 8.4, INK);
    doc.text(value, X2 - 3, ty + 4.4, { align: 'right' });
    ty += trH;
  });
  if (hasRate) {
    const gy = sumTop + sumH - grandH;
    doc.setFillColor(...ACCENT);
    doc.rect(totX, gy, totW, grandH, 'F');
    font('bold', 9, WHITE);
    doc.text('GRAND TOTAL', totX + 3, gy + 5.9);
    font('bold', 10.5, WHITE);
    doc.text(`Rs. ${inr(total)}`, X2 - 3, gy + 6, { align: 'right' });
  }

  // ── Declaration (left) + signatory (right) ──
  const sigW = 78;
  const sigX = X2 - sigW;
  const decW = sigX - 4 - M;
  box(M, declTop, decW, declH, SOFT);
  font('bold', 7.2, ACCENT);
  doc.text('DECLARATION', M + 2.5, declTop + 4.6);
  font('normal', 7.4, BODY);
  doc.text(
    split(`For queries about this order, please contact${r.contact_details ? `\n${r.contact_details}` : '.'}`, decW - 5).slice(0, 5),
    M + 2.5,
    declTop + 9
  );

  box(sigX, declTop, sigW, declH);
  font('bold', 8.2, INK);
  doc.text(split(`for ${r.customer_name.toUpperCase()}`, sigW - 6).slice(0, 2), X2 - 3, declTop + 5, { align: 'right' });
  stroke(MUTED, 0.2);
  doc.line(sigX + 10, declTop + declH - 7, X2 - 6, declTop + declH - 7);
  font('normal', 7.2, MUTED);
  doc.text('Authorised Signatory', X2 - 6, declTop + declH - 3, { align: 'right' });

  // ── Footer ──
  stroke(BORDER, 0.2);
  doc.line(M, footRule, X2, footRule);
  font('normal', 6.8, MUTED);
  doc.text('This is a computer generated document.', M, footRule + 4);
  doc.text([SUPPLIER.footer, SUPPLIER.gstin ? `GSTIN ${SUPPLIER.gstin}` : ''].filter(Boolean).join('  ·  '), X2, footRule + 4, { align: 'right' });

  addLogoWatermark(doc, logoUrl, 0.045, logoImg && !logoImg.isDefault ? logoImg.width / logoImg.height : undefined);
  addPoweredByFooter(doc);
  doc.save(poRegisterPdfFileName(r));
}
