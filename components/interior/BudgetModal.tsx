'use client';

import { useState } from 'react';
import Modal, { ModalCancelButton, ModalOkButton } from '../ui/Modal';
import { fitBudget, type BudgetFit } from '@/lib/imd/budget';
import type { Boq, PricingRoomItem } from '@/lib/imd/pricing';
import styles from './imd.module.css';

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Asks for the client's budget and shows which finishes to change to meet it. */
export default function BudgetModal({ rows, price, total, onApply, onClose }: {
  rows: PricingRoomItem[]; price: (rows: PricingRoomItem[]) => Boq; total: number;
  onApply: (options: Map<string, Record<string, string>>) => void; onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [keep, setKeep] = useState<string[]>([]);
  const [fit, setFit] = useState<{ budget: number; result: BudgetFit } | null>(null);
  const rooms = [...new Set(rows.map((r) => r.room))];
  const budget = Number(text);
  const work = (kept: string[]) => { if (budget > 0) setFit({ budget, result: fitBudget(rows, price, budget, new Set(kept)) }); };
  const r = fit?.result;
  const cheaper = !!r && r.before > fit.budget;

  return (
    <Modal title="Fit to the client's budget" ariaLabel="Fit to budget" size="wide" onClose={onClose}
      footer={<>
        <ModalCancelButton onClick={onClose}>Cancel</ModalCancelButton>
        <ModalOkButton disabled={!r?.changes.length} onClick={() => r && onApply(new Map(r.changes.map((c) => [c.id, c.options])))}>{r?.changes.length ? `Change ${r.changes.length} finish${r.changes.length === 1 ? '' : 'es'}` : 'Change finishes'}</ModalOkButton>
      </>}>
      <p className={styles.muted}>The design is {inr(total)} with GST now. Only finishes change: items, sizes and quantities stay as they are.</p>
      <form className={styles.budgetForm} onSubmit={(e) => { e.preventDefault(); work(keep); }}>
        <label className={styles.field}>Budget with GST, ₹
          <input type="number" min={1} step="any" inputMode="numeric" value={text} onChange={(e) => { setText(e.target.value); setFit(null); }} placeholder="750000" autoFocus />
        </label>
        <button type="submit" className={styles.formBtn} disabled={!(budget > 0)}>Find changes</button>
      </form>
      {rooms.length > 1 && (
        <fieldset className={styles.keep}>
          <legend>Rooms to leave as they are</legend>
          {rooms.map((name) => (
            <label key={name} className={styles.check}>
              <input type="checkbox" checked={keep.includes(name)} onChange={(e) => { const next = e.target.checked ? [...keep, name] : keep.filter((x) => x !== name); setKeep(next); if (fit) work(next); }} /> {name}
            </label>
          ))}
        </fieldset>
      )}
      {r && fit && (
        <div aria-live="polite">
          <div className={styles.budgetSum}>
            <div><span className={styles.muted}>Now</span><strong>{inr(r.before)}</strong></div>
            <div><span className={styles.muted}>After the changes</span><strong>{inr(r.after)}</strong></div>
            <div><span className={styles.muted}>{r.fits ? 'Left in the budget' : 'Over the budget'}</span><strong className={r.fits ? styles.under : styles.over}>{inr(Math.abs(fit.budget - r.after))}</strong></div>
          </div>
          {!r.fits && <p className={styles.warn}>Finishes alone cannot reach this budget: the least this design can cost{keep.length ? ' with those rooms left alone' : ''} is {inr(r.lowest)}. To go lower, remove items or change sizes.</p>}
          {r.fits && !cheaper && <p className={styles.muted}>{r.changes.length ? 'The design is already within the budget. These better finishes also fit:' : 'The design is already within the budget, and no better finish fits in what is left.'}</p>}
          {r.changes.length > 0 && (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead><tr><th>Room</th><th>Item</th><th>From</th><th>To</th><th className={styles.num}>Change</th></tr></thead>
                <tbody>{r.changes.map((c) => (
                  <tr key={c.id}><td>{c.room}</td><td>{c.name}{c.qty > 1 && ` (${c.qty} nos)`}</td><td>{c.from}</td><td><strong>{c.to}</strong></td><td className={styles.num}>{c.change < 0 ? '−' : '+'} {inr(Math.abs(c.change))}</td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
