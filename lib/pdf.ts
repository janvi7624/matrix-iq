import { LineItem, ProductGroup, Totals } from './types';
import { formatMoneyPdf, formatNumberPdf, pdfText } from './format';
import { gstRows } from './gstRows';
import { addPoweredByFooter, customLetterhead, docLogoSource, effectiveCompanyOverride, fitLogo, loadImageAsPng } from './documentBranding';
import type { OrgBranding } from './orgBrandingShared';
import { includedCustomTerms, isDeliveryTerm, isTermIncluded, isWarrantyTerm, standardTerms, unplacedDealTerms, type QuotationTermsChoice } from './quotationTerms';

type PdfCell = string | { content: string; colSpan?: number; styles: Record<string, unknown>; imageUrl?: string };

function buildPdfTableRows(lineItems: LineItem[], productGroups: ProductGroup[], withImages = false) {
  const groups = (productGroups || []).filter((g) => g.end > g.start);
  const rows: PdfCell[][] = [];
  let sr = 1;
  const cols = withImages ? 7 : 6;
  const asRow = (item: LineItem): PdfCell[] => {
    const row: PdfCell[] = [String(sr++), pdfText(item.description), item.unit, String(item.qty), formatNumberPdf(item.rate), formatNumberPdf(item.amount)];
    // A row with a picture is made tall enough to show it; the image itself is drawn in didDrawCell.
    if (withImages) row.push(item.imageUrl ? { content: '', imageUrl: item.imageUrl, styles: { minCellHeight: IMAGE_ROW_HEIGHT } } : '');
    return row;
  };

  if (!groups.length) {
    lineItems.forEach((item) => rows.push(asRow(item)));
    return rows;
  }

  groups.forEach((group, gi) => {
    if (groups.length > 1) {
      rows.push([
        {
          content: pdfText(`Product ${gi + 1}: ${group.label}`),
          colSpan: cols,
          styles: { fillColor: [243, 244, 246], fontStyle: 'bold', textColor: [17, 24, 39], halign: 'left' }
        }
      ]);
    }
    for (let i = group.start; i < group.end; i++) {
      rows.push(asRow(lineItems[i]));
    }
    if (group.remark && group.remark.trim()) {
      rows.push([
        {
          content: pdfText(`Remark: ${group.remark.trim()}`),
          colSpan: cols,
          styles: { fillColor: [255, 255, 255], fontStyle: 'italic', fontSize: 8.5, textColor: [107, 114, 128], halign: 'left' }
        }
      ]);
    }
  });
  return rows;
}

function loadImageAsDataURL(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('canvas 2d context unavailable');
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch (error) {
        reject(error);
      }
    };
    img.onerror = reject;
    img.src = url;
  });
}

/** Height (mm) of a table row that carries a product picture. */
const IMAGE_ROW_HEIGHT = 34;
const IMAGE_COL_WIDTH = 40;

export interface QuotationPdfInput {
  quotationNumber: string;
  preparedBy: string;
  preparedByPhone: string;
  preparedByEmail: string;
  clientCompany: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  clientAddress: string;
  projectVertical: string;
  validityDays: number;
  /** Quoted price already covers delivery. */
  freightIncluded?: boolean;
  /** Quoted price already covers installation. */
  installationIncluded?: boolean;
  customTerms?: string;
  /** Per-quotation T&C choice: un-ticked standard terms are left out, ticked custom terms added. */
  terms?: QuotationTermsChoice | null;
  lineItems: LineItem[];
  productGroups: ProductGroup[];
  totals: Totals;
  // Sourced from Application Configuration (/admin/settings) when available —
  // falls back to the values below if the caller doesn't fetch/pass it, so
  // this stays safe to call without them.
  companyOverride?: { legalName: string; addressLines: string[]; contactEmail: string };
  termsOverride?: string[];
  /** Replaces just the varying part of the standard "Standard delivery
      period: ..." T&C line (e.g. "15-20 working days") when set. */
  deliveryPeriod?: string;
  /** Replaces the entire standard warranty T&C line with this text when set. */
  warrantyTerms?: string;
  /**
   * The organization's branding (logo, letterhead) — under companyOverride,
   * over the NANTA defaults below. NANTA's when absent.
   */
  branding?: OrgBranding | null;
}

export async function generateQuotationPdf(input: QuotationPdfInput): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const { applyPlugin } = await import('jspdf-autotable');
  // jspdf-autotable only self-attaches to a global `window.jsPDF`; since jsPDF is
  // imported as a local ES module binding here, it must be applied explicitly.
  applyPlugin(jsPDF);

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const rightX = pageWidth - marginX;

  // NANTA.png keeps its long-standing 26x18 box; another organization's
  // logo keeps its own shape inside that box; none -> no logo.
  const logoSource = docLogoSource(input.branding);
  let logoDataUrl: string | null = null;
  let logoBox = { w: 26, h: 18 };
  try {
    if (logoSource?.isDefault) {
      logoDataUrl = await loadImageAsDataURL(logoSource.url);
    } else if (logoSource) {
      const png = await loadImageAsPng(logoSource.url);
      logoDataUrl = png.dataUrl;
      logoBox = fitLogo(26, 18, png, false);
    }
  } catch {
    logoDataUrl = null;
  }

  const quotationNumber = input.quotationNumber;
  const dateStr = new Date().toLocaleDateString('en-IN');

  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'PNG', marginX, 9, logoBox.w, logoBox.h, undefined, 'FAST');
  }

  doc.setFont('times', 'bold');
  doc.setTextColor(220, 38, 38);
  doc.setFontSize(24);
  doc.text('QUOTATION', rightX, 18, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(60, 60, 60);
  doc.text(`Quotation No: ${quotationNumber}   |   Version-1`, rightX, 26, { align: 'right' });
  doc.text(`Quotation Date: ${dateStr}`, rightX, 31, { align: 'right' });

  doc.setDrawColor(220, 38, 38);
  doc.setLineWidth(0.6);
  doc.line(marginX, 35, rightX, 35);

  const boxY = 40;
  const boxWidth = (pageWidth - marginX * 2 - 6) / 2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const override = effectiveCompanyOverride(input.companyOverride, input.branding);
  const letterhead = customLetterhead(input.branding);
  const companyLegalName = override?.legalName || letterhead?.legalName || 'NANTA TECH LIMITED';
  const companyAddressLines = override?.addressLines?.length
    ? override.addressLines
    : letterhead
      ? letterhead.addressLines
      : ['205, F Block, Shivalik Sharda Harmony,', 'Panjarapole Cross Rd, Ambawadi,', 'Ahmedabad, Gujarat - 380015'];
  const companyContactEmail = override?.contactEmail || (letterhead ? letterhead.email : 'sales@nantatech.com');

  const fromLines = [
    companyLegalName,
    ...companyAddressLines,
    `Prepared by: ${input.preparedBy || '-'}`,
    input.preparedByPhone ? `Mobile number: ${input.preparedByPhone}` : '',
    input.preparedByEmail ? `Email ID: ${input.preparedByEmail}` : companyContactEmail ? `Email ID: ${companyContactEmail}` : ''
  ].filter(Boolean);

  const toLines = [
    input.clientCompany || 'N/A',
    input.clientName ? `Attn: ${input.clientName}` : '',
    input.clientEmail ? `Email: ${input.clientEmail}` : '',
    input.clientPhone ? `Phone: ${input.clientPhone}` : '',
    input.projectVertical ? `Vertical: ${input.projectVertical}` : ''
  ].filter(Boolean);
  if (input.clientAddress) {
    const wrappedAddress = doc.splitTextToSize(input.clientAddress, boxWidth - 8);
    toLines.splice(1, 0, ...wrappedAddress);
  }

  // Size the box to whichever side has more lines, so content never spills
  // past the bottom edge (fromLines alone can run to 7 lines).
  const boxLineHeight = 4.4;
  const boxTopPadding = 12;
  const boxBottomPadding = 6;
  const maxLines = Math.max(fromLines.length, toLines.length);
  const boxHeight = Math.max(36, boxTopPadding + maxLines * boxLineHeight + boxBottomPadding);

  doc.setDrawColor(210, 200, 200);
  doc.setFillColor(249, 245, 245);
  doc.roundedRect(marginX, boxY, boxWidth, boxHeight, 2, 2, 'FD');
  doc.roundedRect(marginX + boxWidth + 6, boxY, boxWidth, boxHeight, 2, 2, 'FD');

  doc.setTextColor(17, 24, 39);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Quotation From', marginX + 4, boxY + 6);
  doc.text('Quotation For', marginX + boxWidth + 10, boxY + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  fromLines.forEach((line, i) => doc.text(line, marginX + 4, boxY + boxTopPadding + i * boxLineHeight));
  toLines.forEach((line, i) => doc.text(line, marginX + boxWidth + 10, boxY + boxTopPadding + i * boxLineHeight));

  // Product pictures are optional: the Image column only exists when at least
  // one line has one, so a quotation without pictures looks exactly as before.
  const imageUrls = [...new Set(input.lineItems.map((li) => li.imageUrl).filter((u): u is string => !!u))];
  const images = new Map<string, { dataUrl: string; width: number; height: number }>();
  await Promise.all(
    imageUrls.map(async (url) => {
      try {
        const png = await loadImageAsPng(url);
        images.set(url, { dataUrl: png.dataUrl, width: png.width, height: png.height });
      } catch {
        // A picture that cannot be loaded is skipped, never fatal.
      }
    })
  );
  const withImages = images.size > 0;
  const tableBody = buildPdfTableRows(input.lineItems.map((li) => (li.imageUrl && !images.has(li.imageUrl) ? { ...li, imageUrl: undefined } : li)), input.productGroups, withImages);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (doc as any).autoTable({
    startY: boxY + boxHeight + 8,
    head: [withImages ? ['Sr.No', 'Description', 'Unit', 'Qty', 'Unit Rate', 'Amount', 'Image'] : ['Sr.No', 'Description', 'Unit', 'Qty', 'Unit Rate', 'Amount']],
    body: tableBody,
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 9.5, cellPadding: 3, textColor: [31, 41, 55], valign: 'middle', lineColor: [209, 213, 219], lineWidth: 0.2 },
    headStyles: { fillColor: [17, 24, 39], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9.5, halign: 'center' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { cellWidth: 18, halign: 'center' },
      1: { cellWidth: 'auto', halign: 'left' },
      2: { cellWidth: 18, halign: 'center' },
      3: { cellWidth: 14, halign: 'center' },
      4: { cellWidth: 30, halign: 'right', font: 'courier', fontSize: 9 },
      5: { cellWidth: 32, halign: 'right', font: 'courier', fontSize: 9, fontStyle: 'bold' },
      ...(withImages ? { 0: { cellWidth: 12, halign: 'center' }, 2: { cellWidth: 14, halign: 'center' }, 3: { cellWidth: 12, halign: 'center' }, 4: { cellWidth: 26, halign: 'right', font: 'courier', fontSize: 8.5 }, 5: { cellWidth: 28, halign: 'right', font: 'courier', fontSize: 8.5, fontStyle: 'bold' }, 6: { cellWidth: IMAGE_COL_WIDTH, halign: 'center' } } : {})
    },
    // Draw each product picture centred and scaled to fit its cell, keeping its shape.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    didDrawCell: (data: any) => {
      if (!withImages || data.section !== 'body' || data.column.index !== 6) return;
      const url = data.cell.raw && typeof data.cell.raw === 'object' ? (data.cell.raw as { imageUrl?: string }).imageUrl : undefined;
      const img = url ? images.get(url) : undefined;
      if (!img) return;
      const pad = 2;
      const boxW = data.cell.width - pad * 2;
      const boxH = data.cell.height - pad * 2;
      const scale = Math.min(boxW / img.width, boxH / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      doc.addImage(img.dataUrl, 'PNG', data.cell.x + (data.cell.width - w) / 2, data.cell.y + (data.cell.height - h) / 2, w, h, undefined, 'FAST');
    },
    margin: { left: marginX, right: marginX }
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let y = (doc as any).lastAutoTable.finalY + 6;
  const gst = gstRows(input.lineItems, input.totals.gstAmount);
  // Each extra GST row needs its own line of space.
  if (y > pageHeight - 40 - (gst.length - 1) * 6.5) {
    doc.addPage();
    y = 20;
  }

  const totalsX = rightX - 80;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(31, 41, 55);
  doc.text('Subtotal', totalsX, y);
  doc.setFont('courier', 'normal');
  doc.text(formatNumberPdf(input.totals.subtotal), rightX, y, { align: 'right' });
  y += 6.5;

  if (input.totals.discountTotal) {
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(21, 128, 61);
    doc.text('Discount', totalsX, y);
    doc.setFont('courier', 'normal');
    doc.text(`- ${formatNumberPdf(input.totals.discountTotal)}`, rightX, y, { align: 'right' });
    doc.setTextColor(31, 41, 55);
    y += 6.5;
  }

  doc.setTextColor(31, 41, 55);
  for (const row of gst) {
    doc.setFont('helvetica', 'normal');
    doc.text(row.label, totalsX, y);
    doc.setFont('courier', 'normal');
    doc.text(formatNumberPdf(row.amount), rightX, y, { align: 'right' });
    y += 6.5;
  }

  y -= 2.5;

  doc.setFillColor(254, 226, 226);
  doc.rect(totalsX - 4, y, rightX - totalsX + 4, 10.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(185, 28, 28);
  doc.text('Grand Total', totalsX, y + 7.2);
  doc.setFont('courier', 'bold');
  doc.text(formatMoneyPdf(input.totals.total), rightX, y + 7.2, { align: 'right' });
  y += 18;

  const validUntil = new Date();
  validUntil.setDate(validUntil.getDate() + input.validityDays);
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8.5);
  doc.setTextColor(107, 114, 128);
  // This sentence used to be fixed, so a quotation whose price already
  // covered delivery or installation still told the client both would be
  // charged extra — contradicting the figure above it.
  //
  // All four combinations are spelled out rather than composed from two
  // half-sentences: "delivered, installation extra" is the case most likely
  // to be disputed later, and it reads far more clearly as one written
  // sentence than as two clauses stitched together.
  const freightNote = input.freightIncluded
    ? input.installationIncluded
      ? 'Freight/transportation and installation charges are included in the quoted price.'
      : 'Freight/transportation charges are included in the quoted price. Installation charges, if applicable, will be extra.'
    : input.installationIncluded
      ? 'Installation charges are included in the quoted price. Freight/transportation charges, if applicable, will be extra.'
      : 'Freight/transportation and installation charges, if applicable, will be extra.';
  const noteText = `Prices valid till ${validUntil.toLocaleDateString('en-IN')} (${input.validityDays} days from quotation date). ${freightNote}`;
  const wrappedNote = doc.splitTextToSize(noteText, rightX - marginX);
  doc.text(wrappedNote, marginX, y);
  y += wrappedNote.length * 4 + 4;

  if (y > pageHeight - 30) {
    doc.addPage();
    y = 20;
  }

  const customTermLines = input.terms ? includedCustomTerms(input.terms) : (input.customTerms || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  // standardTerms strips any legacy embedded "N.", then everything is
  // numbered uniformly below so custom terms continue the same sequence.
  const standard = standardTerms(input.termsOverride, input.branding?.orgId);
  // Standard terms the rep un-ticked for this quotation are left out.
  const baseTerms = standard.filter((t) => !input.terms || isTermIncluded(input.terms, t));
  // Per-quotation overrides for the two lines that commonly get negotiated
  // per deal — everything else in the standard list stays fixed. Delivery
  // period keeps the template sentence (only the duration varies); warranty
  // is a full free-text replacement since what's agreed can differ in shape,
  // not just in a number. Matched by keyword rather than array position, so
  // reordering Application Configuration's list can't
  // silently stop the substitution from finding its line.
  const withOverrides = baseTerms.map((line) => {
    if (input.deliveryPeriod?.trim() && isDeliveryTerm(line)) {
      return `Standard delivery period: ${input.deliveryPeriod.trim()} from the date of order. Installation after delivery.`;
    }
    if (input.warrantyTerms?.trim() && isWarrantyTerm(line)) {
      return input.warrantyTerms.trim();
    }
    return line;
  });
  const dealTerms = unplacedDealTerms(standard, input.deliveryPeriod, input.warrantyTerms);
  const allTerms = [...withOverrides, ...dealTerms, ...customTermLines].map((line, i) => pdfText(`${i + 1}. ${line}`));

  // No terms at all (an organization that has not written any): no empty heading.
  if (allTerms.length) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (doc as any).autoTable({
      startY: y,
      head: [['Terms and Conditions']],
      body: allTerms.map((term) => [term]),
      theme: 'plain',
      styles: { font: 'helvetica', fontSize: 7.8, cellPadding: 1.2, textColor: [55, 65, 81] },
      headStyles: { fontStyle: 'bold', fontSize: 9.5, textColor: [17, 24, 39] },
      margin: { left: marginX, right: marginX }
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = (doc as any).lastAutoTable.finalY;
  }

  y += 10;
  if (y > pageHeight - 20) {
    doc.addPage();
    y = 20;
  }

  doc.setFont('times', 'bolditalic');
  doc.setFontSize(13);
  doc.setTextColor(220, 38, 38);
  doc.text('Thank You', pageWidth / 2, y, { align: 'center' });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pageCount = (doc.internal as any).getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(156, 163, 175);
    doc.text(`Page ${p} of ${pageCount}`, rightX, pageHeight - 8, { align: 'right' });
  }

  addPoweredByFooter(doc);
  const fileDate = new Date().toISOString().slice(0, 10);
  doc.save(`quotation-${quotationNumber.replace(/[^a-z0-9-]+/gi, '_')}-${fileDate}.pdf`);
}
