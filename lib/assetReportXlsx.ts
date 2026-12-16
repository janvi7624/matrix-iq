import type { Fill, Font } from 'exceljs';
import { ASSET_REPORT_HEADERS, assetReportRow, type EmployeeAssetRecord } from './assetShared';
import { POWERED_BY, docCompanyName, docCreator } from './documentBranding';
import type { OrgBranding } from './orgBrandingShared';

// The Employee-wise Asset Report as a spreadsheet — the same rows and columns
// as the on-screen report (assetReportRow), built server-side from the same
// filters. exceljs is imported dynamically so it only loads on export.

const HEADER_FILL: Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF9C4' } };
const ZEBRA: Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F5F5' } };
const NORMAL: Partial<Font> = { size: 10, name: 'Calibri' };
const BOLD: Partial<Font> = { bold: true, size: 10, name: 'Calibri' };
const TITLE: Partial<Font> = { bold: true, size: 16, name: 'Calibri' };
const WIDTHS = [7, 12, 24, 20, 12, 20, 22, 18, 10, 12, 14, 11];

export async function buildAssetReportXlsx(rows: EmployeeAssetRecord[], context: { filters: string; branding?: OrgBranding | null }): Promise<ArrayBuffer> {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = docCreator(context.branding);
  workbook.created = new Date();
  const ws = workbook.addWorksheet('Assets Report', { pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true } });

  const lastCol = ASSET_REPORT_HEADERS.length;
  ws.mergeCells(1, 1, 1, lastCol);
  ws.getCell(1, 1).value = `${docCompanyName(context.branding)} — Assets Report`;
  ws.getCell(1, 1).font = TITLE;
  ws.mergeCells(2, 1, 2, lastCol);
  ws.getCell(2, 1).value = `${context.filters} · Generated ${new Date().toLocaleString('en-IN')}`;
  ws.getCell(2, 1).font = NORMAL;

  const header = ws.getRow(4);
  ASSET_REPORT_HEADERS.forEach((h, i) => {
    const cell = header.getCell(i + 1);
    cell.value = h;
    cell.font = BOLD;
    cell.fill = HEADER_FILL;
    cell.border = { bottom: { style: 'thin' } };
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
  WIDTHS.forEach((w, i) => (ws.getColumn(i + 1).width = w));

  rows.forEach((r, i) => {
    const row = ws.getRow(5 + i);
    assetReportRow(r, i).forEach((v, c) => {
      const cell = row.getCell(c + 1);
      cell.value = v;
      cell.font = NORMAL;
      if (i % 2 === 1) cell.fill = ZEBRA;
    });
  });
  ws.views = [{ state: 'frozen', ySplit: 4 }];

  const footer = ws.getRow(6 + rows.length);
  footer.getCell(1).value = POWERED_BY;
  footer.getCell(1).font = { ...NORMAL, italic: true, color: { argb: 'FF6B7280' } };

  return workbook.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}
