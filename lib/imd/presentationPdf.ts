import type { OrgBranding } from '../orgBrandingShared';
import { addPoweredByFooter, customLetterhead, docLogoSource, fitLogo, loadImageAsPng } from '../documentBranding';
import { formatMoneyPdf, formatNumberPdf } from '../format';
import { LEVEL_LABEL, LEVELS } from './levels';
import type { Boq, BoqLine } from './pricing';

// Client presentation PDF for a frozen interior design version (browser only).
// Laid out like the standard quotation PDF (lib/pdf.ts): logo + red title,
// From / For boxes, one grid table grouped by room, totals with a red grand
// total band, notes, materials schedule, "Thank You", page numbers.
// Figures are the version's frozen BOQ.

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
  /** The design in 3D: a JPEG data URL, shaped like PICTURE_MM. */
  picture?: string | null;
}

const PICTURE_MM = { w: 182, h: 96 };

type Cell = string | { content: string; colSpan?: number; styles: Record<string, unknown> };

export function presentationFileName(designName: string, versionNo: number): string {
  return `${designName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'design'}-v${versionNo}.pdf`;
}

/** Description cell: name, variant/options, discount — one fact per line. */
function describe(l: BoqLine): string {
  return [l.name, l.spec || '', l.discount ? `Less discount ${formatNumberPdf(l.discount)}` : ''].filter(Boolean).join('\n');
}

/** Size column: "1800 × 2400 × 620 mm (31 sq ft @ 250/sq ft)" → plain ASCII, wraps cleanly. */
function sizeText(l: BoqLine): string {
  return (l.size || '-').replace(/×/g, 'x').replace(/–/g, '-');
}

export async function downloadPresentationPdf(input: PresentationInput): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const { applyPlugin } = await import('jspdf-autotable');
  applyPlugin(jsPDF);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const rightX = pageWidth - marginX;
  const dateStr = new Date().toLocaleDateString('en-IN');

  // Same logo box as the quotation PDF (26 x 18).
  const logoSource = docLogoSource(input.branding);
  let logo: { dataUrl: string; w: number; h: number } | null = null;
  if (logoSource) {
    try {
      const png = await loadImageAsPng(logoSource.url);
      logo = { dataUrl: png.dataUrl, ...fitLogo(26, 18, png, logoSource.isDefault) };
    } catch {
      logo = null;
    }
  }
  if (logo) doc.addImage(logo.dataUrl, 'PNG', marginX, 9, logo.w, logo.h, undefined, 'FAST');

  // ---- title block ----
  doc.setFont('times', 'bold');
  doc.setTextColor(220, 38, 38);
  doc.setFontSize(22);
  doc.text('DESIGN PROPOSAL', rightX, 18, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(60, 60, 60);
  const versionText = `Version ${input.versionNo}${input.versionLabel && input.versionLabel !== `Version ${input.versionNo}` ? ` (${input.versionLabel})` : ''}`;
  doc.text(`${input.designName}   |   ${versionText}`, rightX, 26, { align: 'right' });
  doc.text(`Date: ${dateStr}`, rightX, 31, { align: 'right' });
  doc.setDrawColor(220, 38, 38);
  doc.setLineWidth(0.6);
  doc.line(marginX, 35, rightX, 35);

  // ---- From / For boxes ----
  const boxY = 40;
  const boxWidth = (pageWidth - marginX * 2 - 6) / 2;
  const letterhead = customLetterhead(input.branding);
  const fromLines = [
    letterhead ? letterhead.legalName || input.branding?.displayName || '' : 'NANTA TECH LIMITED',
    ...(letterhead ? letterhead.addressLines : ['205, F Block, Shivalik Sharda Harmony,', 'Panjarapole Cross Rd, Ambawadi,', 'Ahmedabad, Gujarat - 380015']),
    letterhead?.gstin ? `GSTIN: ${letterhead.gstin}` : '',
    `Prepared by: ${input.preparedBy || '-'}`
  ].filter(Boolean);
  const rooms = [...new Set(input.boq.lines.filter((l) => l.method !== 'service').map((l) => l.room))];
  const toLines = [
    input.clientName || input.projectName || 'N/A',
    input.projectName && input.projectName !== input.clientName ? `Project: ${input.projectName}` : '',
    `Design: ${input.designName}`,
    `${rooms.length} room${rooms.length === 1 ? '' : 's'}  |  ${input.boq.totals.item_count} item${input.boq.totals.item_count === 1 ? '' : 's'}`
  ]
    .filter(Boolean)
    .flatMap((line) => doc.splitTextToSize(line, boxWidth - 8) as string[]);
  const lineH = 4.4;
  const boxHeight = Math.max(36, 12 + Math.max(fromLines.length, toLines.length) * lineH + 6);
  doc.setDrawColor(210, 200, 200);
  doc.setFillColor(249, 245, 245);
  doc.setLineWidth(0.2);
  doc.roundedRect(marginX, boxY, boxWidth, boxHeight, 2, 2, 'FD');
  doc.roundedRect(marginX + boxWidth + 6, boxY, boxWidth, boxHeight, 2, 2, 'FD');
  doc.setTextColor(17, 24, 39);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Proposal From', marginX + 4, boxY + 6);
  doc.text('Proposal For', marginX + boxWidth + 10, boxY + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  fromLines.forEach((line, i) => doc.text(line, marginX + 4, boxY + 12 + i * lineH));
  toLines.forEach((line, i) => doc.text(line, marginX + boxWidth + 10, boxY + 12 + i * lineH));

  // ---- items, grouped by room ----
  const COLS = 7;
  const body: Cell[][] = [];
  let sr = 1;
  const groups = [...new Set(input.boq.lines.map((l) => l.room))];
  for (const room of groups) {
    const lines = input.boq.lines.filter((l) => l.room === room);
    body.push([{ content: room, colSpan: COLS, styles: { fillColor: [243, 244, 246], fontStyle: 'bold', textColor: [17, 24, 39], halign: 'left' } }]);
    for (const l of lines) {
      body.push([String(sr++), describe(l), sizeText(l), `${l.qty} ${l.unit}`, formatNumberPdf(l.unit_price), `${l.gst_percent}%`, formatNumberPdf(l.gross)]);
    }
    if (groups.length > 1 && lines.some((l) => l.method !== 'service')) {
      const t = lines.reduce((a, l) => ({ taxable: a.taxable + l.taxable, amount: a.amount + l.amount }), { taxable: 0, amount: 0 });
      body.push([
        { content: `${room} total  (taxable ${formatNumberPdf(t.taxable)}, incl. GST)`, colSpan: COLS - 1, styles: { halign: 'right', fontStyle: 'italic', textColor: [75, 85, 99], fillColor: [255, 255, 255] } },
        { content: formatNumberPdf(t.amount), styles: { halign: 'right', font: 'courier', fontStyle: 'bold', fillColor: [255, 255, 255] } }
      ]);
    }
  }

  const autoTable = (o: unknown) => (doc as unknown as { autoTable: (o: unknown) => void }).autoTable(o);
  const lastY = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  const itemTable = {
    head: [['Sr.No', 'Description', 'Size (mm)', 'Qty', 'Unit Rate', 'GST', 'Amount']],
    theme: 'grid',
    rowPageBreak: 'avoid',
    styles: { font: 'helvetica', fontSize: 8.8, cellPadding: 2.6, textColor: [31, 41, 55], valign: 'middle', lineColor: [209, 213, 219], lineWidth: 0.2 },
    headStyles: { fillColor: [17, 24, 39], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, halign: 'center' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { cellWidth: 15, halign: 'center' },
      1: { cellWidth: 'auto', halign: 'left' },
      2: { cellWidth: 34, halign: 'left', fontSize: 8 },
      3: { cellWidth: 15, halign: 'center' },
      4: { cellWidth: 25, halign: 'right', font: 'courier', fontSize: 8.5 },
      5: { cellWidth: 12, halign: 'center' },
      6: { cellWidth: 27, halign: 'right', font: 'courier', fontSize: 8.5, fontStyle: 'bold' }
    },
    margin: { left: marginX, right: marginX }
  };
  // A room heading never sits alone at the foot of a page: lay the rows out on a
  // scratch document first, and start a new page at any heading cut off from its items.
  const isHeading = (r: Cell[]) => r.length === 1;
  let rest = body;
  let startY = boxY + boxHeight + 8;
  if (input.picture) {
    doc.addImage(input.picture, 'JPEG', marginX, startY, PICTURE_MM.w, PICTURE_MM.h, undefined, 'FAST');
    doc.setDrawColor(209, 213, 219);
    doc.setLineWidth(0.2);
    doc.rect(marginX, startY, PICTURE_MM.w, PICTURE_MM.h);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(107, 114, 128);
    doc.text('3D view of the design. Shapes and colours are indicative.', marginX, startY + PICTURE_MM.h + 4);
    startY += PICTURE_MM.h + 9;
  }
  while (rest.length) {
    const pageOf: number[] = [];
    const scratch = new jsPDF({ unit: 'mm', format: 'a4' });
    (scratch as unknown as { autoTable: (o: unknown) => void }).autoTable({
      ...itemTable,
      startY,
      body: rest,
      didDrawCell: (d: { section: string; row: { index: number } }) => {
        if (d.section === 'body') pageOf[d.row.index] ??= scratch.getNumberOfPages();
      }
    });
    const cut = rest.findIndex((r, i) => i > 0 && isHeading(r) && pageOf[i + 1] > pageOf[i]);
    autoTable({ ...itemTable, startY, body: cut < 0 ? rest : rest.slice(0, cut) });
    if (cut < 0) break;
    doc.addPage();
    startY = marginX;
    rest = rest.slice(cut);
  }

  // ---- totals (same block as the quotation PDF) ----
  const t = input.boq.totals;
  const gstRows = Object.entries(t.gst_by_rate).filter(([, a]) => a);
  const hasMaterials = input.includeMaterials !== false && (input.boq.materials.length > 0 || input.boq.hardware.length > 0);
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8.5);
  const note = doc.splitTextToSize(
    'Sizes are in millimetres (W x H x D). Unit Rate and Amount are before discount and GST; the discount and GST are applied in the totals above. Prices are for this design version only and are subject to final site measurement. A formal quotation follows separately.',
    rightX - marginX
  );
  // Totals, note and "Thank You" stay on one page, so the last page is never just a closing line.
  const totalRows = 1 + (t.discount ? 2 : 0) + gstRows.length;
  const closingHeight = totalRows * 6.5 + 13.5 + note.length * 4 + (hasMaterials ? 0 : 6);
  let y = lastY() + 6;
  if (y + closingHeight > pageHeight - 13) {
    doc.addPage();
    y = 20;
  }
  const totalsX = rightX - 80;
  const row = (label: string, value: string, color: [number, number, number] = [31, 41, 55]) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(...color);
    doc.text(label, totalsX, y);
    doc.setFont('courier', 'normal');
    doc.text(value, rightX, y, { align: 'right' });
    y += 6.5;
  };
  row('Subtotal', formatNumberPdf(t.gross));
  if (t.discount) row('Discount', `- ${formatNumberPdf(t.discount)}`, [21, 128, 61]);
  if (t.discount) row('Taxable value', formatNumberPdf(t.taxable));
  for (const [rate, amount] of gstRows) row(`GST (${rate}%)`, formatNumberPdf(amount));
  y -= 2.5;
  doc.setFillColor(254, 226, 226);
  doc.rect(totalsX - 4, y, rightX - totalsX + 4, 10.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(185, 28, 28);
  doc.text('Grand Total', totalsX, y + 7.2);
  doc.setFont('courier', 'bold');
  doc.text(formatMoneyPdf(t.grand_total), rightX, y + 7.2, { align: 'right' });
  y += 16;

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8.5);
  doc.setTextColor(107, 114, 128);
  doc.text(note, marginX, y);
  y += note.length * 4 + 6;

  // ---- Good / Better / Best ----
  const levels = input.boq.levels;
  if (levels) {
    doc.addPage();
    y = 20;
    doc.setFont('times', 'bold');
    doc.setFontSize(16);
    doc.setTextColor(220, 38, 38);
    doc.text('Good, Better, Best', marginX, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(60, 60, 60);
    const intro = doc.splitTextToSize(
      `The same design and sizes with three levels of finish. Prices include GST${t.discount ? ' and the discount' : ''}. ${levels.chosen ? `This proposal uses the ${LEVEL_LABEL[levels.chosen]} finishes.` : `This proposal mixes finishes, for a Grand Total of ${formatMoneyPdf(t.grand_total)}.`}`,
      rightX - marginX
    );
    doc.text(intro, marginX, y + 6);
    const chosen = levels.chosen ? LEVELS.indexOf(levels.chosen) + 1 : -1;
    const names = LEVELS.map((l) => LEVEL_LABEL[l]);
    const table = {
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8.8, cellPadding: 2.6, textColor: [31, 41, 55], valign: 'middle', lineColor: [209, 213, 219], lineWidth: 0.2 },
      headStyles: { fillColor: [17, 24, 39], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, halign: 'center' },
      footStyles: { fillColor: [254, 226, 226], textColor: [185, 28, 28], fontStyle: 'bold', fontSize: 9.5 },
      rowPageBreak: 'avoid',
      showFoot: 'lastPage',
      margin: { left: marginX, right: marginX, bottom: 24 },
      didParseCell: (d: { section: string; column: { index: number }; cell: { styles: Record<string, unknown> } }) => {
        if (d.section === 'body' && d.column.index === chosen) d.cell.styles.fillColor = [254, 242, 242];
        if (d.section === 'foot' && d.column.index > 0) Object.assign(d.cell.styles, { halign: 'right', font: 'courier' });
      }
    };
    const money = { cellWidth: 38, halign: 'right', font: 'courier', fontSize: 8.5 };
    autoTable({
      ...table,
      startY: y + 6 + intro.length * 4 + 2,
      head: [['Room', ...names.map((n, i) => (i + 1 === chosen ? `${n} (this proposal)` : n))]],
      body: levels.rooms.map((r) => [r.name, ...r.amounts.map(formatNumberPdf)]),
      foot: [['Grand Total', ...levels.totals.map((x) => formatNumberPdf(x.grand_total))]],
      columnStyles: { 1: money, 2: money, 3: money }
    });
    autoTable({
      ...table,
      startY: lastY() + 8,
      head: [['Finishes', ...names]],
      body: levels.items.map((i) => [i.qty > 1 ? `${i.name} (${i.qty} nos)` : i.name, ...i.finishes]),
      columnStyles: { 1: { cellWidth: 42 }, 2: { cellWidth: 42 }, 3: { cellWidth: 42 } }
    });
    y = lastY() + 6;
    if (levels.same) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8.5);
      doc.setTextColor(107, 114, 128);
      doc.text(`${levels.same} other item${levels.same === 1 ? ' is' : 's are'} the same at every level.`, marginX, y);
      y += 6;
    }
    y += 4;
  }

  // ---- materials schedule ----
  if (hasMaterials) {
    if (y > pageHeight - 40) {
      doc.addPage();
      y = 20;
    }
    autoTable({
      startY: y,
      head: [['Sr.No', 'Material / Hardware', 'Type', 'Quantity']],
      body: [
        ...input.boq.materials.map((m) => [m.name, m.kind.replace('_', ' '), `${formatNumberPdf(m.quantity)} ${m.unit === 'sqft' ? 'sq ft' : 'rmt'}`]),
        ...input.boq.hardware.map((h) => [h.name, 'hardware', `${h.qty} nos`])
      ].map((r, i) => [String(i + 1), ...r]),
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8.8, cellPadding: 2.4, textColor: [31, 41, 55], lineColor: [209, 213, 219], lineWidth: 0.2 },
      headStyles: { fillColor: [17, 24, 39], textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: { 0: { cellWidth: 15, halign: 'center' }, 2: { cellWidth: 32 }, 3: { cellWidth: 32, halign: 'right', font: 'courier' } },
      // The bottom margin keeps room for "Thank You" under the last row.
      margin: { left: marginX, right: marginX, bottom: 24 }
    });
    y = lastY() + 10;
  }

  doc.setFont('times', 'bolditalic');
  doc.setFontSize(13);
  doc.setTextColor(220, 38, 38);
  doc.text('Thank You', pageWidth / 2, y, { align: 'center' });

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(156, 163, 175);
    doc.text(`Page ${p} of ${pages}`, rightX, pageHeight - 8, { align: 'right' });
  }
  addPoweredByFooter(doc);
  doc.save(presentationFileName(input.designName, input.versionNo));
}
