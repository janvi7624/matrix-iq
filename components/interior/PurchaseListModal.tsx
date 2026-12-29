'use client';

import { useMemo } from 'react';
import { FileDown } from 'lucide-react';
import Modal, { ModalOkButton } from '../ui/Modal';
import CommonButton from '../ui/CommonButton';
import { useToast } from '../ui/ToastProvider';
import type { CutMaterial } from '@/lib/imd/cutList';
import { purchaseList } from '@/lib/imd/purchase';
import type { ImdCatalogItem } from '@/lib/imd/catalogStore';
import type { BoqHardwareRow, PricingRoomItem, PricingSettings } from '@/lib/imd/pricing';
import styles from './imd.module.css';

/** What to order for the design, in one list. */
export default function PurchaseListModal({ name, rows, materials, hardware, settings, onClose }: {
  name: string; rows: (PricingRoomItem & { catalogItem: ImdCatalogItem | null })[]; materials: CutMaterial[]; hardware: BoqHardwareRow[]; settings: PricingSettings; onClose: () => void;
}) {
  const toast = useToast();
  const list = useMemo(() => purchaseList(rows, materials, hardware, settings), [rows, materials, hardware, settings]);
  const groups = [...new Set(list.rows.map((r) => r.group))];

  async function download() {
    try {
      const { exportListToXlsx } = await import('@/lib/exportXlsx');
      await exportListToXlsx(`Purchase list - ${name}`, ['Type', 'Item', 'Details', 'Quantity', 'Unit', 'Rooms'], list.rows.map((r) => [r.group, r.name, r.details, r.qty, r.unit, r.rooms]),
        `${name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'design'}-purchase-list.xlsx`);
    } catch {
      toast.error('The Excel file could not be made.');
    }
  }

  return (
    <Modal title="Purchase list" ariaLabel="Purchase list" size="full" onClose={onClose} footer={<ModalOkButton onClick={onClose}>Close</ModalOkButton>}>
      {list.rows.length === 0 ? <p>There is nothing to order yet. Add items to the design first.</p> : (
        <>
          <div className={styles.toolbar}>
            <span className={styles.muted}>From the design as it is now. Sheets are an estimate, and edge band includes the design’s wastage %.</span>
            <div className={styles.grow} />
            <CommonButton size="sm" variant="primary" leadingIcon={<FileDown size={14} />} onClick={() => void download()}>Purchase list (Excel)</CommonButton>
          </div>
          {list.missing.length > 0 && <p className={styles.warn}>⚠ Boards are not in this list yet for: {list.missing.join(', ')}. Choose their boards in the design.</p>}
          {list.tooBig.map((t) => <p key={t.name} className={styles.warn}>⚠ {t.pieces} piece{t.pieces === 1 ? '' : 's'} of {t.name} {t.pieces === 1 ? 'is' : 'are'} larger than a sheet, so the sheet count leaves {t.pieces === 1 ? 'it' : 'them'} out.</p>)}
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead><tr><th>Item</th><th>Details</th><th className={styles.num}>Quantity</th><th>Rooms</th></tr></thead>
              {groups.map((g) => (
                <tbody key={g}>
                  <tr><th scope="rowgroup" colSpan={4} style={{ position: 'static' }}>{g}</th></tr>
                  {list.rows.filter((r) => r.group === g).map((r, i) => <tr key={i}><td>{r.name}</td><td>{r.details || '—'}</td><td className={styles.num}><strong>{r.qty.toLocaleString('en-IN')}</strong> {r.unit}</td><td>{r.rooms || '—'}</td></tr>)}
                </tbody>
              ))}
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}
