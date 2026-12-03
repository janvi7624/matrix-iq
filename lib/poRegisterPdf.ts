import { PO_STATUS_LABEL, PoRegisterRecord, poPendingQty } from './poRegisterShared';
import { ADDRESS, COMPANY, fetchLogo, generatedOn, toDataUrl } from './demoSummaryExport';

// One PO from the Regular PO Register as a PDF, in NANTA's standard document
// format — the letterhead of lib/dailyReportPdf.ts and Back Office's Demo &
// Expense Summary (logo, company + address, document title on the right, red
// double rule, navy table headers, "Confidential" footer with page X of Y).
// Built in the browser; jspdf loads only on click.

type RGB = [number, number, number];
const INK: RGB = [17, 24, 39];
const BODY: RGB = [55, 65, 81];
const MUTED: RGB = [107, 114, 128];
const RULE: RGB = [209, 213, 219];
const NAVY: RGB = [30, 41, 59];
const BAND: RGB = [241, 245, 249];
const ACCENT: RGB = [185, 28, 28];
const M = 15; // side margin, mm
const TOP = 34; // first content line under the letterhead
const BOTTOM = 18; // reserved for the footer
const DOC_TITLE = 'PURCHASE ORDER';

function fmtDate(iso: string | null): string {
  if (!iso) return '-';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}-${m}-${y}`;
}

function qty(n: number | null): string {
  return n === null || n === undefined ? '-' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export function poRegisterPdfFileName(r: PoRegisterRecord): string {
  return `PO_${r.po_number.replace(/[^A-Za-z0-9_-]+/g, '_')}.pdf`;
}

export async function downloadPoRegisterPdf(r: PoRegisterRecord, ctx: { srNo?: number; generatedBy?: string } = {}): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const { applyPlugin } = await import('jspdf-autotable');
  applyPlugin(jsPDF);

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const logoBuf = await fetchLogo();
  const logo = logoBuf ? toDataUrl(logoBuf) : null;
  const stamp = generatedOn();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lastY = () => ((doc as any).lastAutoTable?.finalY as number) ?? TOP;
  const table = (opts: Record<string, unknown>) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (doc as any).autoTable({
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2, textColor: BODY, lineColor: RULE, lineWidth: 0.2, valign: 'top', overflow: 'linebreak' },
      headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold', lineColor: NAVY },
      alternateRowStyles: { fillColor: [250, 250, 251] },
      margin: { left: M, right: M, top: TOP, bottom: BOTTOM },
      ...opts,
      didParseCell: (hook: { section: string; column: { index: number }; cell: { styles: { halign?: string } } }) => {
        if (hook.section === 'body') return;
        const col = (opts.columnStyles as Record<number, { halign?: string }> | undefined)?.[hook.column.index];
        if (col?.halign) hook.cell.styles.halign = col.halign;
      }
    });

  let y = TOP;
  const section = (title: string) => {
    if (y > H - BOTTOM - 30) {
      doc.addPage();
      y = TOP;
    }
    doc.setFillColor(...BAND);
    doc.rect(M, y, W - 2 * M, 7, 'F');
    doc.setFillColor(...ACCENT);
    doc.rect(M, y, 1.2, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...NAVY);
    doc.text(title.toUpperCase(), M + 4, y + 4.8);
    y += 9;
  };
  // Label | value | label | value particulars grid, as on the Daily Work Report cover.
  const particulars = (rows: string[][]) => {
    const labelW = 34;
    table({
      startY: y,
      body: rows,
      styles: { fontSize: 8.5, cellPadding: 2, textColor: INK, lineColor: RULE, lineWidth: 0.2 },
      alternateRowStyles: {},
      columnStyles: {
        0: { cellWidth: labelW, fontStyle: 'bold', fillColor: BAND, textColor: NAVY },
        1: { cellWidth: (W - 2 * M) / 2 - labelW },
        2: { cellWidth: labelW, fontStyle: 'bold', fillColor: BAND, textColor: NAVY }
      }
    });
    y = lastY() + 7;
  };

  // ── PO PARTICULARS ──
  section('Order Details');
  particulars([
    ['PO Number', r.po_number, 'PO Date', fmtDate(r.po_date)],
    ['Customer Name', r.customer_name, 'Order Status', PO_STATUS_LABEL[r.order_status] || r.order_status],
    ['PO Qty', qty(r.po_qty), 'Delivery Date', fmtDate(r.delivery_date)],
    ['Sr No', ctx.srNo ? String(ctx.srNo) : '-', 'Added By', r.created_by_name || '-']
  ]);

  // ── ITEMS ──
  const items = r.item_description.split('\n').map((l) => l.trim()).filter(Boolean);
  section('Item / Description');
  table({
    startY: y,
    head: [['Sr.No', 'Item / Description']],
    body: items.length ? items.map((item, i) => [String(i + 1), item]) : [['-', 'No items recorded.']],
    columnStyles: { 0: { cellWidth: 16, halign: 'center' } }
  });
  y = lastY() + 7;

  // ── DISPATCH & INVOICE ──
  section('Dispatch & Invoice');
  particulars([
    ['Dispatch Date', fmtDate(r.dispatch_date), 'Dispatch Qty', qty(r.dispatch_qty)],
    ['Invoice Number', r.invoice_number || '-', 'Invoice Date', fmtDate(r.invoice_date)],
    ['Pending Qty', r.po_qty === null ? '-' : qty(poPendingQty(r)), '', '']
  ]);

  // ── REMARKS ──
  section('Remarks');
  table({
    startY: y,
    body: [[r.remarks || '-']],
    styles: { fontSize: 9, cellPadding: 3, textColor: INK, lineColor: RULE, lineWidth: 0.2 },
    alternateRowStyles: {}
  });
  y = lastY() + 16;

  // ── SIGN-OFF ──
  if (y > H - BOTTOM - 22) {
    doc.addPage();
    y = TOP + 6;
  }
  doc.setDrawColor(...RULE);
  doc.setLineWidth(0.3);
  doc.line(W - M - 60, y, W - M, y);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...INK);
  doc.text(`For: ${COMPANY.toUpperCase()}`, W - M, y + 5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text('(Authorised Signatory)', W - M, y + 10, { align: 'right' });

  // ── LETTERHEAD + FOOTER on every page ── (same as lib/dailyReportPdf.ts)
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    let textX = M;
    if (logo) {
      // NANTA.png is 935x267 (3.5:1).
      doc.addImage(logo, 'PNG', M, 9, 35, 10, undefined, 'FAST');
      textX = M + 39;
    }
    doc.setFont('times', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...INK);
    doc.text(COMPANY, textX, 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...MUTED);
    doc.text(doc.splitTextToSize(ADDRESS, 95), textX, 18.5);

    doc.setFont('times', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...ACCENT);
    doc.text(DOC_TITLE, W - M, 14, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text(`PO No: ${r.po_number}  |  ${fmtDate(r.po_date)}`, W - M, 18.5, { align: 'right' });

    doc.setDrawColor(...ACCENT);
    doc.setLineWidth(0.7);
    doc.line(M, 25.5, W - M, 25.5);
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.2);
    doc.line(M, 26.6, W - M, 26.6);

    doc.setDrawColor(...RULE);
    doc.line(M, H - 12, W - M, H - 12);
    doc.setFontSize(7);
    doc.setTextColor(...MUTED);
    doc.text(`Confidential - for internal use only  |  Generated ${stamp}${ctx.generatedBy ? ` by ${ctx.generatedBy}` : ''}`, M, H - 7.5);
    doc.text(`Page ${i} of ${pages}`, W - M, H - 7.5, { align: 'right' });
  }

  doc.save(poRegisterPdfFileName(r));
}
