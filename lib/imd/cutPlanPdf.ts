import type { CutList } from './cutList';

// The cutting plan for the workshop: one landscape page per different sheet,
// drawn to scale, then the numbered pieces. Browser only.

export async function buildCutPlanPdf(name: string, list: CutList) {
  const { jsPDF } = await import('jspdf');
  const { applyPlugin } = await import('jspdf-autotable');
  applyPlugin(jsPDF);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const title = (a: string, b: string) => {
    doc.setFont('helvetica', 'bold').setFontSize(13).setTextColor(17).text(doc.splitTextToSize(a, 273)[0], 12, 13);
    doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(90).text(b, 12, 19);
  };
  let first = true;
  for (const s of list.sheets) {
    let from = 1;
    for (const { count, placed } of s.layouts) {
      if (!first) doc.addPage();
      first = false;
      title(`${s.name}: ${count > 1 ? `sheets ${from} to ${from + count - 1} of ${s.sheets}, all cut the same` : `sheet ${from} of ${s.sheets}`}`, `${name.replace(/[^\x20-\x7e]/g, '')}  |  Sheet ${s.length} x ${s.width} mm  |  Numbers match the list of pieces  |  4 mm saw cut allowed`);
      from += count;
      const k = Math.min(273 / s.length, 170 / s.width);
      doc.setDrawColor(60).setLineWidth(0.4).setFillColor(238, 240, 243).rect(12, 24, s.length * k, s.width * k, 'FD');
      doc.setLineWidth(0.2);
      for (const p of placed) {
        const [x, y, w, h] = [12 + p.x * k, 24 + p.y * k, p.l * k, p.w * k];
        // The text colour is the fill colour too, so set it for every piece.
        doc.setFillColor(255, 255, 255).rect(x, y, w, h, 'FD');
        const text = `${p.no}`;
        const size = `${p.l} x ${p.w}`;
        const upright = w < 24 && h > w;
        const room = upright ? w : h;
        const run = upright ? h : w;
        doc.setTextColor(17).setFontSize(Math.min(11, Math.max(5, room * 1.6)));
        const label = run > 24 ? `${text}:  ${size}` : text;
        if (upright) doc.text(label, x + w / 2 + 1, y + h / 2 + doc.getTextWidth(label) / 2, { angle: 90 });
        else doc.text(label, x + w / 2, y + h / 2 + 1, { align: 'center' });
      }
    }
  }
  if (!first) doc.addPage();
  const notes = [
    ...list.sheets.filter((s) => s.tooBig).map((s) => `NOT DRAWN: ${s.tooBig} piece${s.tooBig === 1 ? '' : 's'} of ${s.name}, too large for a sheet of ${s.length} x ${s.width} mm.`),
    ...(list.missing.length ? [`NOT DRAWN: no board chosen for ${list.missing.join(', ')}.`] : []),
    ...(list.skipped.length ? [`NOT IN THIS LIST: ${list.skipped.join(', ')}.`] : [])
  ].flatMap((t) => doc.setFontSize(9).splitTextToSize(t, 273) as string[]);
  title('Pieces', name.replace(/[^\x20-\x7e]/g, ''));
  if (notes.length) doc.setTextColor(180, 30, 30).text(notes, 12, 25);
  (doc as unknown as { autoTable: (o: unknown) => void }).autoTable({
    startY: 23 + notes.length * 4, margin: { left: 12, right: 12 }, styles: { fontSize: 8, cellPadding: 1.6 }, headStyles: { fillColor: [220, 38, 38] }, rowPageBreak: 'avoid',
    head: [['No.', 'Board', 'Room', 'Item', 'Part', 'Length mm', 'Width mm', 'Qty', 'Edge band', 'Finish']],
    body: list.rows.map((r, i) => [i + 1, r.board || 'Not chosen', r.room, r.item, r.part, r.length, r.width, r.qty, r.edges, r.finish])
  });
  return doc;
}
