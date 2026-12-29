'use client';

import { useEffect, useState } from 'react';
import { LEVEL_LABEL, LEVELS, type Level } from '@/lib/imd/levels';
import styles from './share.module.css';

type Line = { room: string; name: string; spec?: string; size: string; qty: number; unit: string; unit_price: number; discount: number; taxable: number; gst_percent: number; gst: number; amount: number };
type View = {
  design_name: string; client: string; version_no: number; version_label: string; lines: Line[];
  totals: { gross: number; discount: number; taxable: number; gst: number; gst_by_rate: Record<string, number>; grand_total: number };
  levels: { chosen: Level | null; totals: number[]; items: { name: string; qty: number; finishes: string[] }[]; same: number } | null;
  allow_response: boolean; expires_at: string; response: 'approved' | 'changes_requested' | null; response_note: string; responder_name: string; responded_at: string | null;
};
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function DesignSharePage({ token }: { token: string }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  /** Finish level the client picked; null = the proposal as it is. */
  const [picked, setPicked] = useState<Level | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    fetch(`/api/public/design-share/${encodeURIComponent(token)}?view=1`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'This link is not available.');
        setView(j);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'This link is not available.'));
  }, [token]);

  const levels = view?.levels ?? null;
  /** A level this proposal does not use: it is asked for, not approved. */
  const other = picked && picked !== levels?.chosen ? picked : null;

  async function respond(response: 'approved' | 'changes_requested') {
    setBusy(true);
    setFormError('');
    try {
      const r = await fetch(`/api/public/design-share/${encodeURIComponent(token)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ response, name, note, ...(other && { level: other }) }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Could not send your response.');
      setView(j);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not send your response.');
    } finally {
      setBusy(false);
    }
  }

  if (error) return <main className={styles.page}><div className={styles.card}><h1>Link not available</h1><p className={styles.muted}>{error}</p></div></main>;
  if (!view) return <main className={styles.page}><div className={styles.card}><p className={styles.muted}>Loading…</p></div></main>;

  const canPick = view.allow_response && !view.response;
  const choices: { level: Level | null; label: string; total: number }[] = levels
    ? [...(levels.chosen ? [] : [{ level: null, label: 'As proposed', total: view.totals.grand_total }]), ...LEVELS.map((level, i) => ({ level, label: LEVEL_LABEL[level], total: levels.totals[i] }))]
    : [];
  const current = picked ?? levels?.chosen ?? null;
  const rooms = [...new Set(view.lines.map((l) => l.room))];
  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <p className={styles.muted}>Interior design proposal{view.client ? ` for ${view.client}` : ''}</p>
        <h1>{view.design_name}</h1>
        <p className={styles.muted}>Version {view.version_no}{view.version_label && view.version_label !== `Version ${view.version_no}` ? ` · ${view.version_label}` : ''} · valid until {new Date(view.expires_at).toLocaleDateString('en-IN')}</p>
      </div>
      {rooms.map((room) => (
        <section key={room} className={styles.card}>
          <h2>{room}</h2>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead><tr><th>Item</th><th className={styles.wide}>Size</th><th className={styles.num}>Qty</th><th className={`${styles.num} ${styles.wide}`}>Rate</th><th className={`${styles.num} ${styles.wide}`}>GST</th><th className={styles.num}>Amount</th></tr></thead>
              <tbody>
                {view.lines.filter((l) => l.room === room).map((l, i) => (
                  <tr key={i}>
                    <td>{l.name}{l.spec && <div className={styles.muted}>{l.spec}</div>}{l.discount > 0 && <div className={styles.muted}>Discount {inr(l.discount)}</div>}
                      <div className={`${styles.muted} ${styles.narrow}`}>{l.size && <>{l.size}<br /></>}{inr(l.unit_price)} each + {l.gst_percent}% GST</div></td>
                    <td className={`${styles.muted} ${styles.wide}`}>{l.size}</td>
                    <td className={styles.num}>{l.qty} {l.unit}</td>
                    <td className={`${styles.num} ${styles.wide}`}>{inr(l.unit_price)}</td>
                    <td className={`${styles.num} ${styles.wide}`}>{l.gst_percent}%</td>
                    <td className={styles.num}><strong>{inr(l.amount)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <section className={styles.card}>
        <div className={styles.row}><span>Total before discount</span><span>{inr(view.totals.gross)}</span></div>
        {view.totals.discount > 0 && <div className={styles.row}><span>Discount</span><span>− {inr(view.totals.discount)}</span></div>}
        <div className={styles.row}><span>Taxable value</span><span>{inr(view.totals.taxable)}</span></div>
        {Object.entries(view.totals.gst_by_rate).map(([r, a]) => <div key={r} className={styles.row}><span>GST {r}%</span><span>{inr(a)}</span></div>)}
        <div className={`${styles.row} ${styles.grand}`}><span>Grand total</span><span>{inr(view.totals.grand_total)}</span></div>
      </section>
      {levels && (
        <section className={styles.card} aria-label="Finish levels">
          <h2>{canPick ? 'Choose your finishes' : 'Finish levels'}</h2>
          <p className={styles.muted}>The same design and sizes with three levels of finish. Prices include GST.</p>
          <div className={styles.levels} role={canPick ? 'radiogroup' : undefined} aria-label={canPick ? 'Finish level' : undefined}>
            {choices.map((c) => {
              const proposed = c.level === levels.chosen;
              const inside = (
                <>
                  <span className={styles.levelName}>{c.label}</span>
                  <strong className={styles.levelTotal}>{inr(c.total)}</strong>
                  {proposed && <span className={styles.muted}>This proposal</span>}
                </>
              );
              return canPick ? (
                <label key={c.label} className={`${styles.level} ${styles.levelPick} ${c.level === current ? styles.levelOn : ''}`}>
                  <input type="radio" name="level" checked={c.level === current} onChange={() => setPicked(c.level)} />
                  {inside}
                </label>
              ) : <div key={c.label} className={`${styles.level} ${proposed ? styles.levelOn : ''}`}>{inside}</div>;
            })}
          </div>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead><tr><th>Finishes</th>{LEVELS.map((l) => <th key={l}>{LEVEL_LABEL[l]}</th>)}</tr></thead>
              <tbody>
                {levels.items.map((it, i) => <tr key={i}><td>{it.name}{it.qty > 1 && ` (${it.qty} nos)`}</td>{it.finishes.map((f, k) => <td key={k}>{f}</td>)}</tr>)}
              </tbody>
            </table>
          </div>
          {levels.same > 0 && <p className={styles.muted} style={{ marginTop: 8 }}>{levels.same} other item{levels.same === 1 ? ' is' : 's are'} the same at every level.</p>}
        </section>
      )}
      <section className={styles.card}>
        {view.response ? (
          <div role="status">
            <h2>{view.response === 'approved' ? 'Thank you — design approved' : 'Thank you — change request sent'}</h2>
            <p className={styles.muted}>By {view.responder_name} on {view.responded_at ? new Date(view.responded_at).toLocaleString('en-IN') : ''}</p>
            {view.response_note && <p className={styles.note}>{view.response_note}</p>}
          </div>
        ) : view.allow_response ? (
          <>
            <h2>Your response</h2>
            <label className={styles.field}>Your name *<input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} /></label>
            {other && <p className={styles.picked} role="status">You chose the {LEVEL_LABEL[other]} finishes. Your designer will send you an updated proposal to approve.</p>}
            <label className={styles.field}>{other ? 'Comments (optional)' : 'Comments (required if you want changes)'}<textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} /></label>
            {formError && <p className={styles.error} role="alert">{formError}</p>}
            <div className={styles.actions}>
              {other ? (
                <button type="button" className={styles.primary} disabled={busy} onClick={() => respond('changes_requested')}>Ask for {LEVEL_LABEL[other]} finishes</button>
              ) : (
                <>
                  <button type="button" className={styles.secondary} disabled={busy} onClick={() => respond('changes_requested')}>Request changes</button>
                  <button type="button" className={styles.primary} disabled={busy} onClick={() => respond('approved')}>Approve design</button>
                </>
              )}
            </div>
          </>
        ) : (
          <p className={styles.muted}>This link is for viewing only. Please contact your designer with any questions.</p>
        )}
      </section>
    </main>
  );
}
