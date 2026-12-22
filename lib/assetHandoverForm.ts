import { ASSET_CONDITION_LABEL, ASSET_STATUS_LABEL, formatAssetDate, type EmployeeAssetRecord } from './assetShared';
import { POWERED_BY, addPoweredByFooter, docCompanyName, docCreator, docLogoSource, fitLogo, loadImageAsPng, type PngImage } from './documentBranding';
import type { OrgBranding } from './orgBrandingShared';

// The standard Asset Handover Form for ONE asset record — what the View
// dialog on HR → Assets shows, and what its Download Excel / Download PDF
// buttons produce. Both files are built in the browser from the record the
// viewer already has on screen (no extra API, no wider access), from the same
// sections below, so screen, Excel and PDF always agree. Layout of both files
// (A4 portrait, one page):
//   letterhead (logo · legal name · address · contact)
//   ASSET HANDOVER FORM + Form No. / Date / Status strip
//   Employee Details · Asset Details · Issue & Return   (label | value | label | value)
//   Employee Declaration
//   Return Acknowledgement (blank, filled in by hand when the asset comes back)
//   three signature boxes · system-generated footer

export interface FormSection {
  title: string;
  fields: [label: string, value: string][];
}

export function assetFormSections(r: EmployeeAssetRecord): FormSection[] {
  return [
    {
      title: 'Employee Details',
      fields: [
        ['Employee ID', r.employee_code],
        ['Employee Name', r.employee_name],
        ['Designation', r.designation],
        ['Department', r.department],
        ['Location', r.location]
      ]
    },
    {
      title: 'Asset Details',
      fields: [
        ['Assets Department', r.asset_department],
        ['Asset Description', r.asset_description],
        ['Brand / Model', r.brand_model],
        ['Serial No.', r.serial_no],
        ['Condition at Issue', ASSET_CONDITION_LABEL[r.condition]],
        ['Status', ASSET_STATUS_LABEL[r.status] + (r.replaces_id ? ' (replacement)' : '')]
      ]
    },
    {
      title: 'Issue & Return',
      fields: [
        ['Issue Date', formatAssetDate(r.issue_date)],
        ['Handover / Return Date', formatAssetDate(r.handover_date)],
        ['Entered By', r.created_by_name],
        ['Remarks', r.remarks]
      ]
    }
  ];
}

export const ASSET_FORM_TITLE = 'Asset Handover Form';
const DECLARATION =
  'I hereby acknowledge that I have received the company asset described above in the condition stated. I will use it only for official purposes, take reasonable care of it, report any loss or damage immediately, and return it in good working condition on demand or at the time of leaving the company. Any loss or damage caused by negligence may be recovered as per company policy.';
const RETURN_FIELDS = ['Returned On', 'Condition on Return', 'Received By', 'Remarks'];
const SIGNATURES = ['Employee', 'Issued By', 'Approved By (HR)'];

/** e.g. AHF-1A2B3C4D — stable per record, so a reprint carries the same number. */
export function assetFormNumber(r: EmployeeAssetRecord): string {
  return `AHF-${r.id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

export function assetFormFileStem(r: EmployeeAssetRecord): string {
  const safe = (v: string) => v.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return ['Asset-Handover-Form', safe(r.employee_code || r.employee_name), safe(r.asset_description)].filter(Boolean).join('_');
}

const todayText = () => formatAssetDate(new Date().toISOString().slice(0, 10));

interface Letterhead {
  company: string;
  addressLines: string[];
  contact: string;
  logo: (PngImage & { isDefault: boolean }) | null;
}

async function letterhead(branding?: OrgBranding | null): Promise<Letterhead> {
  const lh = branding?.letterhead;
  const src = docLogoSource(branding);
  let logo: Letterhead['logo'] = null;
  if (src) {
    try {
      logo = { ...(await loadImageAsPng(src.url, '#ffffff')), isDefault: src.isDefault };
    } catch {
      logo = null; // a missing logo never blocks the download
    }
  }
  const contact = [lh?.phone && `Ph: ${lh.phone}`, lh?.email, lh?.website].filter(Boolean).join('  |  ');
  return { company: lh?.legalName || docCompanyName(branding), addressLines: (lh?.addressLines ?? []).filter(Boolean), contact, logo };
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Pairs fields into rows of two: [[l1, v1, l2, v2], …]. */
function pairRows(fields: [string, string][]): string[][] {
  const rows: string[][] = [];
  for (let i = 0; i < fields.length; i += 2) {
    const [a, b] = [fields[i], fields[i + 1]];
    rows.push([a[0], a[1] || '—', b?.[0] ?? '', b ? b[1] || '—' : '']);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// PDF

const RED: [number, number, number] = [192, 28, 40];
const INK: [number, number, number] = [31, 41, 55];
const MUTED: [number, number, number] = [107, 114, 128];
const LINE: [number, number, number] = [203, 208, 216];
const LABEL_BG: [number, number, number] = [245, 246, 248];

export async function downloadAssetFormPdf(r: EmployeeAssetRecord, branding?: OrgBranding | null): Promise<void> {
  const [{ jsPDF }, { applyPlugin }, head] = await Promise.all([import('jspdf'), import('jspdf-autotable'), letterhead(branding)]);
  applyPlugin(jsPDF);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setProperties({ title: `${ASSET_FORM_TITLE} — ${r.employee_name}`, creator: docCreator(branding) });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 14;
  const CW = W - 2 * M;

  // Letterhead: logo left, company block right-aligned.
  let y = 12;
  if (head.logo) {
    const { w, h } = fitLogo(42, 16, head.logo, head.logo.isDefault);
    doc.addImage(head.logo.dataUrl, 'PNG', M, y, w, h, undefined, 'FAST');
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...INK);
  doc.text(head.company, W - M, y + 4, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  let ly = y + 9;
  for (const line of [...head.addressLines, head.contact].filter(Boolean)) {
    doc.text(line, W - M, ly, { align: 'right' });
    ly += 3.6;
  }
  y = Math.max(y + 18, ly) + 1;
  doc.setDrawColor(...RED);
  doc.setLineWidth(0.8);
  doc.line(M, y, W - M, y);

  // Title + Form No. / Date / Status strip.
  y += 9;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(...RED);
  doc.text(ASSET_FORM_TITLE.toUpperCase(), W / 2, y, { align: 'center', charSpace: 0.6 });
  y += 5;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const auto = (opts: any) => { (doc as any).autoTable(opts); return (doc as any).lastAutoTable.finalY as number; };
  const base = {
    theme: 'grid' as const,
    margin: { left: M, right: M },
    tableWidth: CW,
    styles: { font: 'helvetica', fontSize: 8.8, textColor: INK, lineColor: LINE, lineWidth: 0.2, cellPadding: { top: 2.2, bottom: 2.2, left: 2.5, right: 2.5 }, valign: 'middle' as const }
  };
  y = auto({
    ...base,
    startY: y,
    body: [['Form No.', assetFormNumber(r), 'Date', todayText(), 'Status', ASSET_STATUS_LABEL[r.status]]],
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: LABEL_BG, cellWidth: 22 }, 1: { cellWidth: 40 },
      2: { fontStyle: 'bold', fillColor: LABEL_BG, cellWidth: 16 }, 3: { cellWidth: 34 },
      4: { fontStyle: 'bold', fillColor: LABEL_BG, cellWidth: 18 }, 5: {}
    }
  }) + 5;

  const labelW = 34;
  const valueW = CW / 2 - labelW;
  const sectionTable = (title: string, body: string[][], opts: object = {}) =>
    auto({
      ...base,
      startY: y,
      head: [[{ content: title.toUpperCase(), colSpan: 4 }]],
      body,
      headStyles: { fillColor: RED, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, cellPadding: { top: 2, bottom: 2, left: 2.5, right: 2.5 } },
      columnStyles: {
        0: { fontStyle: 'bold', fillColor: LABEL_BG, cellWidth: labelW, textColor: [75, 85, 99] }, 1: { cellWidth: valueW },
        2: { fontStyle: 'bold', fillColor: LABEL_BG, cellWidth: labelW, textColor: [75, 85, 99] }, 3: { cellWidth: valueW }
      },
      ...opts
    }) + 5;

  for (const sec of assetFormSections(r)) {
    const remarks = sec.fields.find(([l]) => l === 'Remarks');
    const rest = sec.fields.filter(([l]) => l !== 'Remarks');
    const body: (string | object)[][] = pairRows(rest);
    if (remarks) body.push([remarks[0], { content: remarks[1] || '—', colSpan: 3 }]);
    y = sectionTable(sec.title, body as string[][]);
  }

  // Declaration.
  doc.setFontSize(8.8);
  const decl = doc.splitTextToSize(DECLARATION, CW - 8);
  const declH = decl.length * 3.9 + 11;
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.2);
  doc.setFillColor(252, 248, 248);
  doc.rect(M, y, CW, declH, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...RED);
  doc.text('EMPLOYEE DECLARATION', M + 4, y + 5.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...INK);
  doc.text(decl, M + 4, y + 10.5, { lineHeightFactor: 1.35 });
  y += declH + 5;

  // Return acknowledgement — left blank for the hand-written return.
  y = sectionTable('Return Acknowledgement (to be filled when the asset is returned)', pairRows(RETURN_FIELDS.map((l) => [l, ' '] as [string, string])), {
    bodyStyles: { minCellHeight: 8 }
  });

  // Signature boxes.
  const gap = 5;
  const boxW = (CW - gap * (SIGNATURES.length - 1)) / SIGNATURES.length;
  const boxH = 30;
  if (y + boxH > H - 16) {
    doc.addPage();
    y = 16;
  }
  SIGNATURES.forEach((who, i) => {
    const x = M + i * (boxW + gap);
    doc.setDrawColor(...LINE);
    doc.rect(x, y, boxW, boxH);
    doc.setFillColor(...LABEL_BG);
    doc.rect(x, y, boxW, 6.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...INK);
    doc.text(who, x + boxW / 2, y + 4.4, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(...MUTED);
    doc.setDrawColor(...LINE);
    const name = i === 0 ? r.employee_name : i === 1 ? r.created_by_name : '';
    doc.text(`Name: ${name}`, x + 3, y + 12.5, { maxWidth: boxW - 6 });
    doc.line(x + 3, y + 22, x + boxW - 3, y + 22);
    doc.text('Signature', x + 3, y + 25.5);
    doc.text('Date: ___________', x + boxW - 3, y + 25.5, { align: 'right' });
  });

  // Footer.
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...LINE);
    doc.line(M, H - 11, W - M, H - 11);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...MUTED);
    doc.text(`${assetFormNumber(r)}  ·  System-generated on ${new Date().toLocaleString('en-IN')}`, M, H - 7.5);
    doc.text(`Page ${p} of ${pages}`, W - M, H - 7.5, { align: 'right' });
  }
  addPoweredByFooter(doc);
  doc.save(`${assetFormFileStem(r)}.pdf`);
}

// ---------------------------------------------------------------------------
// Excel — the same form on a 4-column grid (label | value | label | value),
// print-ready: A4 portrait, fit to one page wide, gridlines hidden.

const X_RED = 'FFC01C28';
const X_LABEL = 'FFF5F6F8';
const X_LINE = 'FFCBD0D8';
const X_INK = 'FF1F2937';
const X_MUTED = 'FF6B7280';

export async function downloadAssetFormXlsx(r: EmployeeAssetRecord, branding?: OrgBranding | null): Promise<void> {
  const [ExcelJS, head] = await Promise.all([import('exceljs').then((m) => m.default), letterhead(branding)]);
  const wb = new ExcelJS.Workbook();
  wb.creator = docCreator(branding);
  wb.created = new Date();
  const ws = wb.addWorksheet('Asset Handover Form', {
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 }
    },
    headerFooter: { oddFooter: `&L&8${assetFormNumber(r)}&R&8Page &P of &N` }
  });
  ws.columns = [{ width: 22 }, { width: 30 }, { width: 22 }, { width: 30 }];
  const font = (extra: object = {}) => ({ name: 'Calibri', size: 10, color: { argb: X_INK }, ...extra });
  const thin = { style: 'thin' as const, color: { argb: X_LINE } };
  const box = { top: thin, left: thin, bottom: thin, right: thin };
  const fill = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } });
  let row = 1;

  // Letterhead: logo over A1:B4, company block right-aligned in C:D.
  if (head.logo) {
    const { w, h } = fitLogo(170, 62, head.logo, head.logo.isDefault);
    const id = wb.addImage({ buffer: head.logo.buffer, extension: 'png' });
    ws.addImage(id, { tl: { col: 0.1, row: 0.2 }, ext: { width: w, height: h } });
  }
  const headLines: [string, object][] = [
    [head.company, font({ bold: true, size: 14 })],
    ...head.addressLines.map((l) => [l, font({ size: 9, color: { argb: X_MUTED } })] as [string, object]),
    ...(head.contact ? [[head.contact, font({ size: 9, color: { argb: X_MUTED } })] as [string, object]] : [])
  ];
  const headRows = Math.max(4, headLines.length);
  for (let i = 0; i < headRows; i++) {
    ws.mergeCells(row + i, 3, row + i, 4);
    const c = ws.getCell(row + i, 3);
    if (headLines[i]) {
      c.value = headLines[i][0];
      c.font = headLines[i][1];
    }
    c.alignment = { horizontal: 'right', vertical: 'middle' };
    ws.getRow(row + i).height = i === 0 ? 20 : 14;
  }
  row += headRows;
  for (let c = 1; c <= 4; c++) ws.getCell(row, c).border = { bottom: { style: 'medium', color: { argb: X_RED } } };
  ws.getRow(row).height = 6;
  row += 2;

  // Title.
  ws.mergeCells(row, 1, row, 4);
  const title = ws.getCell(row, 1);
  title.value = ASSET_FORM_TITLE.toUpperCase();
  title.font = font({ bold: true, size: 16, color: { argb: X_RED } });
  title.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(row).height = 26;
  row += 1;

  const labelCell = (rr: number, cc: number, v: string) => {
    const c = ws.getCell(rr, cc);
    c.value = v;
    c.font = font({ bold: true, color: { argb: 'FF4B5563' } });
    c.fill = fill(X_LABEL);
    c.border = box;
    c.alignment = { vertical: 'middle', wrapText: true, indent: 1 };
  };
  const valueCell = (rr: number, cc: number, v: string) => {
    const c = ws.getCell(rr, cc);
    c.value = v;
    c.font = font();
    c.border = box;
    c.alignment = { vertical: 'middle', wrapText: true, indent: 1 };
  };
  const sectionHead = (text: string) => {
    ws.mergeCells(row, 1, row, 4);
    const c = ws.getCell(row, 1);
    c.value = text.toUpperCase();
    c.font = font({ bold: true, color: { argb: 'FFFFFFFF' } });
    c.fill = fill(X_RED);
    c.alignment = { vertical: 'middle', indent: 1 };
    ws.getRow(row).height = 20;
    row++;
  };

  // Form No. / Date / Status.
  labelCell(row, 1, 'Form No.');
  valueCell(row, 2, assetFormNumber(r));
  labelCell(row, 3, 'Date');
  valueCell(row, 4, todayText());
  ws.getRow(row).height = 18;
  row++;
  labelCell(row, 1, 'Status');
  valueCell(row, 2, ASSET_STATUS_LABEL[r.status]);
  labelCell(row, 3, 'Generated By');
  valueCell(row, 4, 'System');
  ws.getRow(row).height = 18;
  row += 2;

  for (const sec of assetFormSections(r)) {
    sectionHead(sec.title);
    const remarks = sec.fields.find(([l]) => l === 'Remarks');
    for (const [l1, v1, l2, v2] of pairRows(sec.fields.filter(([l]) => l !== 'Remarks'))) {
      labelCell(row, 1, l1);
      valueCell(row, 2, v1);
      labelCell(row, 3, l2);
      valueCell(row, 4, v2);
      ws.getRow(row).height = 18;
      row++;
    }
    if (remarks) {
      labelCell(row, 1, remarks[0]);
      ws.mergeCells(row, 2, row, 4);
      valueCell(row, 2, remarks[1] || '—');
      for (const c of [3, 4]) ws.getCell(row, c).border = box;
      ws.getRow(row).height = Math.max(18, Math.ceil((remarks[1] || '').length / 75) * 14);
      row++;
    }
    row++;
  }

  // Declaration.
  sectionHead('Employee Declaration');
  ws.mergeCells(row, 1, row, 4);
  const d = ws.getCell(row, 1);
  d.value = DECLARATION;
  d.font = font({ size: 9.5 });
  d.alignment = { wrapText: true, vertical: 'top', indent: 1 };
  d.fill = fill('FFFCF8F8');
  for (let c = 1; c <= 4; c++) ws.getCell(row, c).border = box;
  ws.getRow(row).height = 64;
  row += 2;

  // Return acknowledgement (blank).
  sectionHead('Return Acknowledgement (to be filled when the asset is returned)');
  for (const [l1, , l2] of pairRows(RETURN_FIELDS.map((l) => [l, ' '] as [string, string]))) {
    labelCell(row, 1, l1);
    valueCell(row, 2, '');
    labelCell(row, 3, l2);
    valueCell(row, 4, '');
    ws.getRow(row).height = 22;
    row++;
  }
  row++;

  // Signatures: Employee (A:B), Issued By (C), Approved By HR (D).
  const sigCols: [number, number][] = [[1, 2], [3, 3], [4, 4]];
  const names = [r.employee_name, r.created_by_name, ''];
  const sigRows = [
    (i: number) => ({ v: SIGNATURES[i], f: font({ bold: true }), fl: fill(X_LABEL), h: 18, a: 'center' as const }),
    (i: number) => ({ v: `Name: ${names[i]}`, f: font({ size: 9, color: { argb: X_MUTED } }), h: 26, a: 'left' as const }),
    () => ({ v: '', f: font(), h: 34, a: 'left' as const }),
    () => ({ v: 'Signature & Date', f: font({ size: 9, color: { argb: X_MUTED } }), h: 16, a: 'left' as const })
  ];
  sigRows.forEach((make, k) => {
    sigCols.forEach(([from, to], i) => {
      if (to > from) ws.mergeCells(row, from, row, to);
      const spec = make(i);
      const c = ws.getCell(row, from);
      c.value = spec.v;
      c.font = spec.f;
      if ('fl' in spec && spec.fl) c.fill = spec.fl;
      c.alignment = { horizontal: spec.a, vertical: 'middle', wrapText: true, indent: spec.a === 'left' ? 1 : 0 };
      for (let cc = from; cc <= to; cc++) {
        ws.getCell(row, cc).border = {
          left: cc === from ? thin : undefined,
          right: cc === to ? thin : undefined,
          top: k === 0 || k === 3 ? thin : undefined,
          bottom: k === 0 || k === 3 ? thin : undefined
        };
      }
    });
    ws.getRow(row).height = make(0).h;
    row++;
  });
  row++;

  ws.mergeCells(row, 1, row, 4);
  const foot = ws.getCell(row, 1);
  foot.value = `${assetFormNumber(r)}  ·  System-generated on ${new Date().toLocaleString('en-IN')}  ·  ${POWERED_BY}`;
  foot.font = font({ italic: true, size: 8, color: { argb: X_MUTED } });
  foot.alignment = { horizontal: 'center' };
  ws.pageSetup.printArea = `A1:D${row}`;

  const buf = await wb.xlsx.writeBuffer();
  saveBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${assetFormFileStem(r)}.xlsx`);
}
