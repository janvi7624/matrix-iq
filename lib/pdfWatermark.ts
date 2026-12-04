import type { jsPDF } from 'jspdf';

// A faint NANTA logo across the middle of every page — the "original
// document" mark on POs and Delivery Challans. Drawn last, at very low
// opacity, so it sits behind the reading layer without hiding any text.
// NANTA.png is 935x267 (3.5:1).
export function addLogoWatermark(doc: jsPDF, logoDataUrl: string | null, opacity = 0.06): void {
  if (!logoDataUrl) return;
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const w = W * 0.62;
  const h = w / 3.5;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const GState = (doc as any).GState;
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (GState) (doc as any).setGState(new GState({ opacity }));
    doc.addImage(logoDataUrl, 'PNG', (W - w) / 2, (H - h) / 2, w, h, 'nanta-watermark', 'FAST');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (GState) (doc as any).setGState(new GState({ opacity: 1 }));
  }
}
