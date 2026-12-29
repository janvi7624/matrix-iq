'use client';

import { useMemo } from 'react';
import { FileDown } from 'lucide-react';
import Modal, { ModalOkButton } from '../ui/Modal';
import CommonButton from '../ui/CommonButton';
import { useToast } from '../ui/ToastProvider';
import { cutList, type CutMaterial } from '@/lib/imd/cutList';
import type { ImdCatalogItem } from '@/lib/imd/catalogStore';
import type { PricingRoomItem, PricingSettings } from '@/lib/imd/pricing';
import styles from './imd.module.css';

/** Board pieces for the workshop, with the sheets to buy. */
export default function CuttingListModal({ name, rows, materials, settings, onClose }: {
  name: string; rows: (PricingRoomItem & { catalogItem: ImdCatalogItem | null })[]; materials: CutMaterial[]; settings: PricingSettings; onClose: () => void;
}) {
  const toast = useToast();
  const list = useMemo(() => cutList(rows, materials, settings), [rows, materials, settings]);
  const tooBig = list.sheets.filter((s) => s.tooBig);
  const file = (what: string) => `${name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'design'}-${what}.xlsx`;

  async function download(what: 'pieces' | 'boards') {
    try {
      const { exportListToXlsx } = await import('@/lib/exportXlsx');
      if (what === 'pieces') {
        await exportListToXlsx(`Cutting list - ${name}`, ['No.', 'Board', 'Room', 'Item', 'Part', 'Length mm', 'Width mm', { header: 'Qty', total: true }, 'Edge band', 'Finish'],
          list.rows.map((r, i) => [i + 1, r.board || 'Not chosen', r.room, r.item, r.part, r.length, r.width, r.qty, r.edges, r.finish]), file('cutting-list'));
      } else {
        await exportListToXlsx(`Boards needed - ${name}`, ['Material', 'Size', 'Quantity', 'Unit'],
          [...list.sheets.map((s) => [s.name, `${s.sheet} mm`, s.sheets, 'sheets (estimate)']), ...list.bands.map((b) => [b.name, '', b.metres, 'metres'])], file('boards'));
      }
    } catch {
      toast.error('The Excel file could not be made.');
    }
  }

  return (
    <Modal title="Cutting list" ariaLabel="Cutting list" size="full" onClose={onClose} footer={<ModalOkButton onClick={onClose}>Close</ModalOkButton>}>
      {list.rows.length === 0 ? (
        <p>No cabinet in this design has board details yet, so there is nothing to cut.</p>
      ) : (
        <>
          <div className={styles.toolbar}>
            <span className={styles.muted}>From the design as it is now. Check sizes on site before cutting: edge band thickness and joints are not taken off.</span>
            <div className={styles.grow} />
            <CommonButton size="sm" variant="outlined" leadingIcon={<FileDown size={14} />} onClick={() => void download('boards')}>Boards (Excel)</CommonButton>
            <CommonButton size="sm" variant="primary" leadingIcon={<FileDown size={14} />} onClick={() => void download('pieces')}>Cutting list (Excel)</CommonButton>
          </div>
          {list.missing.length > 0 && <p className={styles.warn}>⚠ No board is chosen yet for: {list.missing.join(', ')}.</p>}
          {tooBig.map((s) => <p key={s.id} className={styles.warn}>⚠ {s.tooBig} piece{s.tooBig === 1 ? ' is' : 's are'} larger than a sheet of {s.name} ({s.sheet} mm) and not in its count.</p>)}
          <div className={styles.sectionTitle}>Boards needed (estimate)</div>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead><tr><th>Material</th><th>Sheet size</th><th className={styles.num}>Pieces</th><th className={styles.num}>To buy</th></tr></thead>
              <tbody>
                {list.sheets.map((s) => <tr key={s.id}><td>{s.name}</td><td>{s.sheet} mm</td><td className={styles.num}>{s.pieces}</td><td className={styles.num}><strong>{s.sheets} sheet{s.sheets === 1 ? '' : 's'}</strong></td></tr>)}
                {list.bands.map((b) => <tr key={b.name}><td>{b.name}</td><td /><td /><td className={styles.num}><strong>{b.metres} m</strong></td></tr>)}
              </tbody>
            </table>
          </div>
          <div className={styles.sectionTitle}>Pieces</div>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead><tr><th>Board</th><th>Room</th><th>Item</th><th>Part</th><th className={styles.num}>Length mm</th><th className={styles.num}>Width mm</th><th className={styles.num}>Qty</th><th>Edge band</th><th>Finish</th></tr></thead>
              <tbody>{list.rows.map((r, i) => <tr key={i}><td>{r.board || '—'}</td><td>{r.room}</td><td>{r.item}</td><td>{r.part}</td><td className={styles.num}>{r.length}</td><td className={styles.num}>{r.width}</td><td className={styles.num}>{r.qty}</td><td>{r.edges}</td><td>{r.finish || '—'}</td></tr>)}</tbody>
            </table>
          </div>
        </>
      )}
      {list.skipped.length > 0 && <p className={styles.warn} style={{ marginTop: 12 }}>Not included: {list.skipped.join(', ')}. {list.skipped.length === 1 ? 'It has' : 'They have'} no board details yet. Open {list.skipped.length === 1 ? 'it' : 'each one'} in the catalogue and fill in “Board pieces”: the price stays as it is.</p>}
    </Modal>
  );
}
