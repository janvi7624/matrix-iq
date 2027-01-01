'use client';

import { useEffect, useMemo } from 'react';
import { useEstimatorState } from './useEstimatorState';
import { formatMoney } from '@/lib/format';
import { selectAllOnFocus } from '@/lib/numberInputHelpers';
import { DomainResult, LineItem } from '@/lib/types';
import { MEETIQ, NTALK, billedMinutes } from '@/lib/data/aiServices';
import styles from '../calculator.module.css';

interface EstimatorProps {
  active: boolean;
  onResultChange: (result: DomainResult) => void;
}

const num = (v: string) => Math.max(0, Number(v) || 0);
const fmtInt = (n: number) => n.toLocaleString('en-IN');

function MinutesField({ id, value, onChange, min }: { id: string; value: string; onChange: (v: string) => void; min: number }) {
  const below = value !== '' && num(value) < min;
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>Minutes to buy (minimum {fmtInt(min)})</label>
      <input id={id} type="number" min={min} step={500} className={styles.formControl} value={value} onFocus={selectAllOnFocus} onChange={(e) => onChange(e.target.value)} />
      {below && <span className={styles.small}>Minimum purchase is {fmtInt(min)} minutes — billed as {fmtInt(min)}.</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// MeetIQ — ₹3/min, min 5,000 minutes; optional NT-MIQ-2802 hardware with
// 5,000 free minutes.
// ---------------------------------------------------------------------------
export function MeetIqEstimator({ active, onResultChange }: EstimatorProps) {
  const [minutes, setMinutes] = useEstimatorState('meetiq.minutes', String(MEETIQ.minMinutes));
  const [withHardware, setWithHardware] = useEstimatorState('meetiq.withHardware', false);
  const [hwQty, setHwQty] = useEstimatorState('meetiq.hwQty', '1');

  const result = useMemo<DomainResult>(() => {
    const billed = billedMinutes(num(minutes), MEETIQ.minMinutes);
    const lineItems: LineItem[] = [
      { description: `MeetIQ usage — ${fmtInt(billed)} minutes @ ₹${MEETIQ.ratePerMinute}/minute`, qty: billed, rate: MEETIQ.ratePerMinute, amount: billed * MEETIQ.ratePerMinute, unit: 'Minutes' }
    ];
    if (withHardware) {
      const q = Math.max(1, Math.round(num(hwQty)) || 1);
      const p = MEETIQ.hardware.price;
      lineItems.push({ description: `${MEETIQ.hardware.label}`, qty: q, rate: p, amount: p * q, unit: 'Nos' });
      lineItems.push({ description: `Free MeetIQ minutes with hardware (${fmtInt(MEETIQ.hardware.freeMinutes)} per unit)`, qty: MEETIQ.hardware.freeMinutes * q, rate: 0, amount: 0, unit: 'Minutes' });
    }
    const subtotal = lineItems.reduce((s, l) => s + l.amount, 0);
    const free = withHardware ? MEETIQ.hardware.freeMinutes * Math.max(1, Math.round(num(hwQty)) || 1) : 0;
    return {
      label: `MeetIQ — ${fmtInt(billed)} minutes${withHardware ? ' + hardware' : ''}`,
      domainKey: 'ai',
      lineItems,
      subtotal,
      summary: [
        { label: 'Paid minutes', value: fmtInt(billed) },
        { label: 'Total minutes', value: fmtInt(billed + free) },
        { label: 'Subtotal', value: formatMoney(subtotal) }
      ]
    };
  }, [minutes, withHardware, hwQty]);

  useEffect(() => {
    if (active) onResultChange(result);
  }, [active, result, onResultChange]);

  return (
    <section className={`${styles.sectionPanel} ${active ? '' : styles.hidden}`}>
      <h2 className={styles.h2}>MeetIQ Estimator</h2>
      <p className={styles.small}>₹{MEETIQ.ratePerMinute} per minute. At least {fmtInt(MEETIQ.minMinutes)} minutes must be bought; more is fine. Hardware is optional and comes with {fmtInt(MEETIQ.hardware.freeMinutes)} free minutes.</p>
      <div className={`${styles.row} ${styles.columns}`}>
        <MinutesField id="meetiqMinutes" value={minutes} onChange={setMinutes} min={MEETIQ.minMinutes} />
      </div>
      <label className={styles.small}>
        <input type="checkbox" checked={withHardware} onChange={(e) => setWithHardware(e.target.checked)} /> Add {MEETIQ.hardware.label} — {formatMoney(MEETIQ.hardware.price)} (optional — includes {fmtInt(MEETIQ.hardware.freeMinutes)} free minutes)
      </label>
      {withHardware && (
        <div className={`${styles.row} ${styles.columns}`}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="meetiqHwQty">Hardware quantity</label>
            <input id="meetiqHwQty" type="number" min={1} className={styles.formControl} value={hwQty} onFocus={selectAllOnFocus} onChange={(e) => setHwQty(e.target.value)} />
          </div>
          <div className={styles.field}>
            <span className={styles.label}>Hardware price</span>
            <span className={styles.small}>{formatMoney(MEETIQ.hardware.price)} per unit (fixed)</span>
          </div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// NTalk (callbot) — ₹7/min, min 5,000 minutes + one-time ₹15,000 bot development.
// ---------------------------------------------------------------------------
export function NtalkEstimator({ active, onResultChange }: EstimatorProps) {
  const [minutes, setMinutes] = useEstimatorState('ntalk.minutes', String(NTALK.minMinutes));

  const result = useMemo<DomainResult>(() => {
    const billed = billedMinutes(num(minutes), NTALK.minMinutes);
    const lineItems: LineItem[] = [
      { description: 'NTalk AI callbot development (one-time)', qty: 1, rate: NTALK.botDevelopmentCost, amount: NTALK.botDevelopmentCost, unit: 'Nos' },
      { description: `NTalk callbot usage — ${fmtInt(billed)} minutes @ ₹${NTALK.ratePerMinute}/minute`, qty: billed, rate: NTALK.ratePerMinute, amount: billed * NTALK.ratePerMinute, unit: 'Minutes' }
    ];
    const subtotal = lineItems.reduce((s, l) => s + l.amount, 0);
    return {
      label: `NTalk Callbot — ${fmtInt(billed)} minutes`,
      domainKey: 'ai',
      lineItems,
      subtotal,
      summary: [
        { label: 'Minutes', value: fmtInt(billed) },
        { label: 'Subtotal', value: formatMoney(subtotal) }
      ]
    };
  }, [minutes]);

  useEffect(() => {
    if (active) onResultChange(result);
  }, [active, result, onResultChange]);

  return (
    <section className={`${styles.sectionPanel} ${active ? '' : styles.hidden}`}>
      <h2 className={styles.h2}>NTalk (Callbot) Estimator</h2>
      <p className={styles.small}>₹{NTALK.ratePerMinute} per minute, at least {fmtInt(NTALK.minMinutes)} minutes (more is fine), plus a one-time AI bot development charge of {formatMoney(NTALK.botDevelopmentCost)}.</p>
      <div className={`${styles.row} ${styles.columns}`}>
        <MinutesField id="ntalkMinutes" value={minutes} onChange={setMinutes} min={NTALK.minMinutes} />
      </div>
    </section>
  );
}
