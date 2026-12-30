// Generic "export this list as a PDF" helper for the project-pipeline
// modules (Projects, Site Visits, Demo, Customer Response, Negotiation, PO,
// Installation) — same jsPDF + autoTable stack as the full quotation PDF in
// lib/pdf.ts, but a plain title + table instead of a full letterhead layout.
// No company name is printed, so there is no organization branding to apply —
// only the "Powered by MatrixIQ" line every generated PDF carries.
import { addPoweredByFooter } from './documentBranding';
import { pdfText } from './format';

export interface PdfSection {
  /** Printed above the table. */
  heading?: string;
  /** A muted line under the heading, e.g. the filters used. */
  note?: string;
  columns: string[];
  rows: (string | number)[][];
}

export function exportListToPdf(title: string, columns: string[], rows: (string | number)[][], filename: string): Promise<void> {
  return exportSectionsToPdf(title, [{ columns, rows }], filename);
}

/** Several tables in one PDF, one under the other. */
export async function exportSectionsToPdf(title: string, sections: PdfSection[], filename: string): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const { applyPlugin } = await import('jspdf-autotable');
  applyPlugin(jsPDF);

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(220, 38, 38);
  doc.setFontSize(16);
  doc.text(pdfText(title), 14, 16);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(107, 114, 128);
  doc.setFontSize(9);
  doc.text(`Exported ${new Date().toLocaleString('en-IN')}`, 14, 22);

  let y = 26;
  for (const { heading, note, columns, rows } of sections) {
    if (heading) {
      const lines: string[] = note ? doc.splitTextToSize(pdfText(note), doc.internal.pageSize.getWidth() - 28) : [];
      // Keep the heading with the start of its table.
      if (y + 30 + lines.length * 4 > doc.internal.pageSize.getHeight()) {
        doc.addPage();
        y = 14;
      }
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(17, 24, 39);
      doc.setFontSize(12);
      doc.text(pdfText(heading), 14, y + 5);
      y += 9;
      if (lines.length) {
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(107, 114, 128);
        doc.setFontSize(9);
        doc.text(lines, 14, y + 1);
        y += lines.length * 4;
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (doc as any).autoTable({
      head: [columns.map(pdfText)],
      body: rows.length ? rows.map((row) => row.map((cell) => (typeof cell === 'string' ? pdfText(cell) : cell))) : heading ? [[{ content: 'No records match these filters', colSpan: columns.length }]] : [],
      startY: y,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [220, 38, 38], textColor: [255, 255, 255] },
      margin: { left: 14, right: 14 }
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY ?? y) + 10;
  }

  addPoweredByFooter(doc);
  doc.save(filename);
}
