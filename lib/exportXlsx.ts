// Generic "export this list as an Excel file" helper — the spreadsheet
// counterpart of lib/exportPdf.ts's exportListToPdf, with the same shape of
// arguments, so a view that already has an Export PDF action can offer
// Export Excel beside it without restating its columns.
//
// The point of the spreadsheet over the PDF is that it can be WORKED with,
// and every decision below follows from that:
//   * money, counts and percentages go in as real numbers with a number
//     format, never as pre-formatted text, so they sum and sort;
//   * dates go in as real Dates for the same reason — "21-Dec-2026" as text
//     sorts alphabetically, which puts April before January;
//   * an empty cell is left blank, not "-", so AVERAGE and COUNT skip it;
//   * the totals row uses SUBTOTAL(109), not SUM, so it re-totals to match
//     whatever the user filters the sheet down to.
//
// exceljs is imported dynamically, so none of it is in the page bundle until
// somebody actually exports.
export type XlsxCell = string | number | Date | null | undefined;

export interface XlsxColumn {
  header: string;
  /** Excel number format, e.g. '#,##0.00' or '0%'. Applied to numbers and dates. */
  numberFormat?: string;
  width?: number;
  align?: 'left' | 'center' | 'right';
  /** Add this column to a totals row at the bottom. */
  total?: boolean;
}

const BRAND = 'FFDC2626';
const INK_MUTED = 'FF6B7280';
const ZEBRA = 'FFF8F9FB';
const GRID = 'FFE5E7EB';
const FONT = 'Calibri';
const DEFAULT_DATE_FORMAT = 'dd-mmm-yyyy';

const thin = { style: 'thin' as const, color: { argb: GRID } };

// exceljs turns a JS Date into an Excel serial using its UTC value, so a
// demo at 11:04 IST lands in the sheet as 05:34 (verified, 2026-12-21).
// Excel serials carry no timezone, so the only correct thing to store is the
// local wall-clock time the user saw on screen — shifting by the offset is
// what produces that. Applied at write time only; the caller still passes a
// normal Date.
function toSheetDate(d: Date): Date {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000);
}
const BODY_BORDER = { top: thin, left: thin, bottom: thin, right: thin };

/**
 * The workbook itself, as bytes. Split out from the download so it can be
 * built and inspected without a browser — the download half below is the
 * only part that needs `document`.
 */
export async function buildListXlsx(
  title: string,
  columns: (string | XlsxColumn)[],
  rows: XlsxCell[][]
): Promise<ArrayBuffer> {
  const ExcelJS = (await import('exceljs')).default;
  const cols: XlsxColumn[] = columns.map((c) => (typeof c === 'string' ? { header: c } : c));
  const lastCol = Math.max(cols.length, 1);

  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date();
  // Excel rejects a sheet name over 31 characters or containing : \ / ? * [ ]
  const sheetName = title.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31).trim() || 'Export';
  const ws = workbook.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: 4 }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.3, right: 0.3, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 }
    },
    headerFooter: { oddFooter: '&L&"Calibri"&8&K808080' + title + '&R&"Calibri"&8&K808080Page &P of &N' }
  });
  // The header row repeats at the top of every printed page.
  ws.pageSetup.printTitlesRow = '4:4';

  // Title block — rows 1-2, then row 3 left empty as breathing room.
  ws.mergeCells(1, 1, 1, lastCol);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { bold: true, size: 15, name: FONT, color: { argb: BRAND } };
  titleCell.alignment = { vertical: 'middle' };
  ws.getRow(1).height = 24;

  ws.mergeCells(2, 1, 2, lastCol);
  const subtitleCell = ws.getCell(2, 1);
  subtitleCell.value = `Exported ${new Date().toLocaleString('en-IN')} · ${rows.length} row${rows.length === 1 ? '' : 's'}`;
  subtitleCell.font = { size: 9.5, name: FONT, color: { argb: INK_MUTED } };
  ws.getRow(3).height = 6;

  const HEADER_ROW = 4;
  const headerRow = ws.getRow(HEADER_ROW);
  cols.forEach((c, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = c.header;
    cell.font = { bold: true, size: 10, name: FONT, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } };
    cell.alignment = { vertical: 'middle', horizontal: c.align || 'left', wrapText: true };
    cell.border = BODY_BORDER;
  });
  headerRow.height = 26;

  rows.forEach((row, r) => {
    const sheetRow = ws.getRow(HEADER_ROW + 1 + r);
    cols.forEach((c, i) => {
      const value = row[i];
      const cell = sheetRow.getCell(i + 1);
      const isDate = value instanceof Date;
      const isNumber = typeof value === 'number' && Number.isFinite(value);
      // null/undefined stays genuinely empty rather than becoming the text
      // "-", which would otherwise land in every SUM and AVERAGE.
      cell.value = value === null || value === undefined ? null : isDate ? toSheetDate(value) : value;
      cell.font = { size: 10, name: FONT };
      if (isDate) cell.numFmt = c.numberFormat || DEFAULT_DATE_FORMAT;
      else if (isNumber && c.numberFormat) cell.numFmt = c.numberFormat;
      cell.alignment = {
        vertical: 'top',
        // Numbers right, dates centred, text left — unless the column says
        // otherwise. Readable without the user touching anything.
        horizontal: c.align || (isNumber ? 'right' : isDate ? 'center' : 'left'),
        wrapText: typeof value === 'string' && value.length > 40
      };
      cell.border = BODY_BORDER;
      if (r % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA } };
    });
  });

  const lastDataRow = HEADER_ROW + rows.length;

  if (rows.length) {
    ws.autoFilter = { from: { row: HEADER_ROW, column: 1 }, to: { row: lastDataRow, column: cols.length } };
  }

  // Totals row. SUBTOTAL(109, …) ignores rows the autofilter hides, so the
  // total always matches what is on screen — a plain SUM would not.
  if (rows.length && cols.some((c) => c.total)) {
    const totalRow = ws.getRow(lastDataRow + 1);
    cols.forEach((c, i) => {
      const cell = totalRow.getCell(i + 1);
      const col = ws.getColumn(i + 1).letter;
      if (c.total) {
        cell.value = { formula: `SUBTOTAL(109,${col}${HEADER_ROW + 1}:${col}${lastDataRow})` };
        if (c.numberFormat) cell.numFmt = c.numberFormat;
        cell.alignment = { horizontal: c.align || 'right' };
      } else if (i === 0) {
        cell.value = 'Total';
        cell.alignment = { horizontal: 'left' };
      }
      cell.font = { bold: true, size: 10, name: FONT };
      cell.border = { ...BODY_BORDER, top: { style: 'medium', color: { argb: BRAND } } };
    });
    totalRow.height = 20;
  }

  // Width from the widest value actually in each column, clamped so one long
  // remark cannot push a column off the screen.
  cols.forEach((c, i) => {
    if (c.width) {
      ws.getColumn(i + 1).width = c.width;
      return;
    }
    const longest = rows.reduce((max, row) => {
      const v = row[i];
      if (v === null || v === undefined) return max;
      // A Date renders as its format, not as its ISO string — measuring
      // String(date) would give every date column ~55 characters.
      return Math.max(max, v instanceof Date ? (c.numberFormat || DEFAULT_DATE_FORMAT).length : String(v).length);
    }, c.header.length);
    ws.getColumn(i + 1).width = Math.min(Math.max(longest + 3, 10), 42);
  });

  return workbook.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}

export async function exportListToXlsx(
  title: string,
  columns: (string | XlsxColumn)[],
  rows: XlsxCell[][],
  filename: string
): Promise<void> {
  downloadXlsx(await buildListXlsx(title, columns, rows), filename);
}

/** Save workbook bytes as a file. Browser only. */
export function downloadXlsx(buffer: ArrayBuffer, filename: string): void {
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
