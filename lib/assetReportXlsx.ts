import type { Fill, Font } from 'exceljs';
import { sectionTotalRow, type AssetReportSection } from './assetReport';
import { POWERED_BY, docCompanyName, docCreator } from './documentBranding';
import type { OrgBranding } from './orgBrandingShared';

// The Assets Report as a spreadsheet: one sheet per section (Employee Assets,
// Office Assets). exceljs is imported dynamically so it only loads on export.

const HEADER_FILL: Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF9C4' } };
const ZEBRA: Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F5F5' } };
const NORMAL: Partial<Font> = { size: 10, name: 'Calibri' };
const BOLD: Partial<Font> = { bold: true, size: 10, name: 'Calibri' };
const TITLE: Partial<Font> = { bold: true, size: 16, name: 'Calibri' };

export async function buildAssetReportXlsx(sections: AssetReportSection[], branding?: OrgBranding | null): Promise<ArrayBuffer> {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = docCreator(branding);
  workbook.created = new Date();

  for (const section of sections) {
    const ws = workbook.addWorksheet(section.title, { pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToHeight: 0 } });
    const lastCol = section.headers.length;
    ws.mergeCells(1, 1, 1, lastCol);
    ws.getCell(1, 1).value = `${docCompanyName(branding)} — ${section.title} Report`;
    ws.getCell(1, 1).font = TITLE;
    ws.mergeCells(2, 1, 2, lastCol);
    ws.getCell(2, 1).value = `${section.filters} · Generated ${new Date().toLocaleString('en-IN')}`;
    ws.getCell(2, 1).font = NORMAL;

    const header = ws.getRow(4);
    section.headers.forEach((h, i) => {
      const cell = header.getCell(i + 1);
      cell.value = h;
      cell.font = BOLD;
      cell.fill = HEADER_FILL;
      cell.border = { bottom: { style: 'thin' } };
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
    section.widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));

    section.rows.forEach((values, i) => {
      const row = ws.getRow(5 + i);
      values.forEach((v, c) => {
        const cell = row.getCell(c + 1);
        cell.value = v;
        cell.font = NORMAL;
        if (i % 2 === 1) cell.fill = ZEBRA;
      });
    });
    ws.views = [{ state: 'frozen', ySplit: 4 }];

    let next = 5 + section.rows.length;
    if (!section.rows.length) {
      ws.getCell(next, 1).value = 'No records match these filters';
      ws.getCell(next, 1).font = NORMAL;
      next++;
    } else {
      ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: next - 1, column: lastCol } };
    }
    const total = sectionTotalRow(section);
    if (total) {
      total.forEach((v, c) => {
        const cell = ws.getCell(next, c + 1);
        cell.value = v;
        cell.font = BOLD;
        cell.border = { top: { style: 'thin' } };
      });
      // SUBTOTAL, so the total follows whatever the sheet is filtered to.
      const col = ws.getColumn(section.totalCol! + 1).letter;
      ws.getCell(next, section.totalCol! + 1).value = { formula: `SUBTOTAL(109,${col}5:${col}${next - 1})`, result: Number(total[section.totalCol!]) };
      next++;
    }

    const footer = ws.getCell(next + 1, 1);
    footer.value = POWERED_BY;
    footer.font = { ...NORMAL, italic: true, color: { argb: 'FF6B7280' } };
  }

  return workbook.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}
