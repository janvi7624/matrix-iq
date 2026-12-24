'use client';

import s from './billingSettings.module.css';

export default function BillingPrintButton({ label = 'Print / save as PDF' }: { label?: string }) {
  return <button type="button" className={`${s.button} ${s.noPrint}`} onClick={() => window.print()}>{label}</button>;
}
