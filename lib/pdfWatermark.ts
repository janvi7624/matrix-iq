import type { jsPDF } from 'jspdf';

// A faint NANTA logo across the middle of every page — the "original
// document" mark on POs and Delivery Challans. Drawn last, at very low
// opacity, so it sits behind the reading layer without hiding any text.
// NANTA.png is 935x267 (3.5:1), the default; another organization's logo
// passes its own width/height ratio, capped so a tall logo stays mid-page.
export function addLogoWatermark(doc: jsPDF, logoDataUrl: string | null, opacity = 0.06, aspect = 3.5): void {
  if (!logoDataUrl) return;
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  let w = W * 0.62;
  let h = w / aspect;
  if (h > H * 0.4) {
    h = H * 0.4;
    w = h * aspect;
  }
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
