// Interior catalogue Excel import/export (browser). Columns are plain fields;
// hardware is "Name x Qty @ Rate; ..." so it round-trips in one cell.

export const ITEM_COLUMNS = [
  'code', 'name', 'item_type', 'category', 'pricing_method', 'unit', 'rate', 'gst_percent',
  'width_mm', 'height_mm', 'depth_mm', 'min_width_mm', 'max_width_mm', 'min_height_mm', 'max_height_mm', 'min_depth_mm', 'max_depth_mm',
  'variant_label', 'shelves', 'shutters', 'drawers', 'back', 'hardware', 'labour_basis', 'labour_rate', 'brand', 'description', 'status'
] as const;

export const MATERIAL_COLUMNS = ['code', 'name', 'kind', 'thickness_mm', 'rate', 'rate_unit', 'gst_percent', 'brand', 'color', 'has_grain', 'status'] as const;

type Row = Record<string, unknown>;

export function hardwareToText(h: { name: string; qty: number; rate: number }[] = []): string {
  return h.map((x) => `${x.name} x ${x.qty} @ ${x.rate}`).join('; ');
}

export function hardwareFromText(s: unknown): { name: string; qty: number; rate: number }[] {
  return String(s ?? '')
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const m = p.match(/^(.*?)\s*x\s*([\d.]+)\s*@\s*([\d.]+)$/i);
      return m ? { name: m[1].trim(), qty: Number(m[2]), rate: Number(m[3]) } : { name: p, qty: 1, rate: 0 };
    });
}

/** Catalogue item → flat sheet row. */
export function itemToRow(i: Row): Row {
  const c = (i.construction || {}) as Row;
  return {
    ...Object.fromEntries(ITEM_COLUMNS.map((k) => [k, i[k] ?? ''])),
    shelves: c.shelves ?? '', shutters: c.shutters ?? '', drawers: c.drawers ?? '', back: c.back ? 'yes' : '',
    hardware: hardwareToText(i.hardware as never)
  };
}

/** Flat sheet row → API body. */
export function rowToItem(r: Row): Row {
  const yes = (v: unknown) => /^(y|yes|true|1)$/i.test(String(v ?? '').trim());
  return {
    ...r,
    construction: { shelves: r.shelves, shutters: r.shutters, drawers: r.drawers, back: yes(r.back) },
    hardware: hardwareFromText(r.hardware)
  };
}

export async function downloadSheet(name: string, columns: readonly string[], rows: Row[]): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(name);
  ws.columns = columns.map((c) => ({ header: c, key: c, width: Math.max(12, c.length + 4) }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows) ws.addRow(r);
  const buffer = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `interior-${name.toLowerCase()}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function readSheet(file: File): Promise<Row[]> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const headers: string[] = [];
  ws.getRow(1).eachCell((cell, col) => (headers[col] = String(cell.value ?? '').trim()));
  const rows: Row[] = [];
  ws.eachRow((row, idx) => {
    if (idx === 1) return;
    const r: Row = {};
    row.eachCell((cell, col) => {
      const v = cell.value as unknown;
      if (headers[col]) r[headers[col]] = v && typeof v === 'object' && 'result' in (v as Row) ? (v as Row).result : v;
    });
    if (Object.values(r).some((v) => v !== null && v !== '')) rows.push(r);
  });
  return rows;
}
