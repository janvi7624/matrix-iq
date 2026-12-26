import type { OrgBranding } from '../orgBrandingShared';
import { addPoweredByFooter, docLogoSource, fitLogo, loadImageAsPng } from '../documentBranding';
import { formatMoneyPdf, formatNumberPdf } from '../format';
import type { Boq } from './pricing';

// Client presentation PDF for a frozen interior design version (browser only).
// Cover → one page per room (items, sizes, finishes, amounts) → summary with
// GST by rate → materials schedule. Figures are the version's frozen BOQ.

export interface PresentationInput {
  designName: string;
  clientName: string;
  projectName: string;
  versionNo: number;
  versionLabel: string;
  preparedBy: string;
  boq: Boq;
  branding?: OrgBranding | null;
  includeMaterials?: boolean;
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return [17, 24, 39];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function presentationFileName(designName: string, versionNo: number): string {
  return `${designName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'design'}-v${versionNo}.pdf`;
}

export async function downloadPresentationPdf(input: PresentationInput): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const { applyPlugin } = await import('jspdf-autotable');
  applyPlugin(jsPDF);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 16;
  const brand = hexToRgb(input.branding?.primaryColor || '');
  const company = input.branding?.displayName || '';

  let logo: { dataUrl: string; w: number; h: number } | null = null;
  const src = docLogoSource(input.branding);
  if (src) {
    try {
      const png = await loadImageAsPng(src.url, '#ffffff');
      const box = fitLogo(40, 22, png, false);
      logo = { dataUrl: png.dataUrl, ...box };
    } catch {
      logo = null;
    }
  }

  // ---- cover ----
  doc.setFillColor(...brand);
  doc.rect(0, 0, W, 8, 'F');
  if (logo) doc.addImage(logo.dataUrl, 'PNG', M, 22, logo.w, logo.h, undefined, 'FAST');
  doc.setTextColor(110, 110, 110);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text('INTERIOR DESIGN PROPOSAL', M, 90);
  doc.setTextColor(17, 24, 39);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(28);
  doc.text(doc.splitTextToSize(input.designName, W - 2 * M), M, 104);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(13);
  let y = 130;
  for (const [k, v] of [
    ['Prepared for', input.clientName || input.projectName],
    ['Project', input.projectName],
    ['Version', `v${input.versionNo}${input.versionLabel && input.versionLabel !== `Version ${input.versionNo}` ? ` - ${input.versionLabel}` : ''}`],
    ['Date', new Date().toLocaleDateString('en-IN')],
    ['Prepared by', input.preparedBy]
  ]) {
    if (!v) continue;
    doc.setTextColor(110, 110, 110);
    doc.setFontSize(10);
    doc.text(k, M, y);
    doc.setTextColor(17, 24, 39);
    doc.setFontSize(13);
    doc.text(String(v), M + 36, y);
    y += 10;
  }
  const rooms = [...new Set(input.boq.lines.filter((l) => l.method !== 'service').map((l) => l.room))];
  doc.setFillColor(243, 244, 246);
  doc.roundedRect(M, H - 70, W - 2 * M, 34, 3, 3, 'F');
  doc.setFontSize(10);
  doc.setTextColor(110, 110, 110);
  doc.text(`${rooms.length} room${rooms.length === 1 ? '' : 's'}  |  ${input.boq.totals.item_count} items`, M + 8, H - 58);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(17, 24, 39);
  doc.text(`Total ${formatMoneyPdf(input.boq.totals.grand_total)}`, M + 8, H - 45);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(110, 110, 110);
  doc.text('inclusive of GST', M + 8, H - 40);
  if (company) doc.text(company, W - M, H - 16, { align: 'right' });

  const header = (title: string) => {
    doc.setFillColor(...brand);
    doc.rect(0, 0, W, 4, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.setTextColor(17, 24, 39);
    doc.text(title, M, 20);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(110, 110, 110);
    doc.text(`${input.designName}  |  v${input.versionNo}`, W - M, 20, { align: 'right' });
  };
  const table = (startY: number, head: string[], body: (string | number)[][], right: number[]) =>
    (doc as unknown as { autoTable: (o: unknown) => void }).autoTable({
      startY,
      head: [head],
      body,
      margin: { left: M, right: M },
      styles: { fontSize: 8.5, cellPadding: 2, valign: 'top' },
      headStyles: { fillColor: brand, textColor: 255 },
      columnStyles: Object.fromEntries(right.map((i) => [i, { halign: 'right' }])),
      alternateRowStyles: { fillColor: [249, 250, 251] }
    });
  const lastY = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  // ---- one page per room ----
  for (const room of rooms) {
    doc.addPage();
    header(room);
    const lines = input.boq.lines.filter((l) => l.room === room);
    table(28, ['Item', 'Size (W x H x D)', 'Qty', 'Rate', 'GST', 'Amount'],
      lines.map((l) => [l.name + (l.spec ? `\n${l.spec}` : '') + (l.discount ? `\nDiscount ${formatNumberPdf(l.discount)}` : ''), l.size || '-', `${l.qty} ${l.unit}`, formatNumberPdf(l.unit_price), `${l.gst_percent}%`, formatNumberPdf(l.amount)]),
      [2, 3, 4, 5]);
    const total = lines.reduce((s, l) => s + l.amount, 0);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(17, 24, 39);
    doc.text(`${room} total: ${formatMoneyPdf(total)}`, W - M, lastY() + 10, { align: 'right' });
  }

  // ---- summary ----
  doc.addPage();
  header('Summary');
  const roomRows = rooms.map((r) => {
    const ls = input.boq.lines.filter((l) => l.room === r);
    return [r, String(ls.length), formatNumberPdf(ls.reduce((s, l) => s + l.taxable, 0)), formatNumberPdf(ls.reduce((s, l) => s + l.gst, 0)), formatNumberPdf(ls.reduce((s, l) => s + l.amount, 0))];
  });
  for (const svc of input.boq.lines.filter((l) => l.method === 'service')) roomRows.push([svc.name, '-', formatNumberPdf(svc.taxable), formatNumberPdf(svc.gst), formatNumberPdf(svc.amount)]);
  table(28, ['Room', 'Items', 'Taxable', 'GST', 'Amount'], roomRows, [1, 2, 3, 4]);
  y = lastY() + 10;
  const t = input.boq.totals;
  const rows: [string, string][] = [['Total before discount', formatNumberPdf(t.gross)]];
  if (t.discount) rows.push(['Discount', `- ${formatNumberPdf(t.discount)}`]);
  rows.push(['Taxable value', formatNumberPdf(t.taxable)]);
  for (const [r, a] of Object.entries(t.gst_by_rate)) rows.push([`GST @ ${r}%`, formatNumberPdf(a)]);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  for (const [k, v] of rows) {
    doc.setTextColor(75, 85, 99);
    doc.text(k, W - M - 70, y);
    doc.text(v, W - M, y, { align: 'right' });
    y += 6;
  }
  doc.setDrawColor(...brand);
  doc.line(W - M - 70, y - 2, W - M, y - 2);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(17, 24, 39);
  doc.text('Grand total', W - M - 70, y + 5);
  doc.text(formatMoneyPdf(t.grand_total), W - M, y + 5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(110, 110, 110);
  doc.text(doc.splitTextToSize('Sizes are in millimetres. Prices are for this version only and are subject to final site measurement. A formal quotation follows separately.', W - 2 * M), M, y + 20);

  // ---- materials schedule ----
  if (input.includeMaterials !== false && (input.boq.materials.length || input.boq.hardware.length)) {
    doc.addPage();
    header('Materials & hardware');
    table(28, ['Material / hardware', 'Type', 'Quantity'], [
      ...input.boq.materials.map((m) => [m.name, m.kind.replace('_', ' '), `${formatNumberPdf(m.quantity)} ${m.unit === 'sqft' ? 'sq ft' : 'rmt'}`]),
      ...input.boq.hardware.map((h) => [h.name, 'hardware', `${h.qty} nos`])
    ], [2]);
  }

  // page numbers (not on the cover)
  const pages = doc.getNumberOfPages();
  for (let p = 2; p <= pages; p++) {
    doc.setPage(p);
    doc.setFontSize(8);
    doc.setTextColor(150, 150, 150);
    doc.text(`Page ${p - 1} of ${pages - 1}`, W - M, H - 8, { align: 'right' });
  }
  addPoweredByFooter(doc);
  doc.save(presentationFileName(input.designName, input.versionNo));
}
