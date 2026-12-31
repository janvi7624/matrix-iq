import type { ReactNode } from 'react';
import { Paperclip } from 'lucide-react';
import { friendlyFileName } from '@/lib/format';
import styles from './paymentEntries.module.css';

export interface PaymentEntry {
  id: string;
  title: string;
  /** Shown under the title, joined with dots. Empty values are dropped. */
  meta: (string | null | undefined)[];
  amount: number;
  bills?: string[];
}

const money = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The lines a payment is made of, in one compact list that ends with their total. */
export default function PaymentEntries({ entries, note, actions }: { entries: PaymentEntry[]; note?: string; actions?: ReactNode }) {
  const total = Math.round(entries.reduce((sum, e) => sum + e.amount, 0) * 100) / 100;
  return (
    <section aria-label="Expense entries">
      <div className={styles.head}>
        <div>
          <h3 className={styles.title}>Expense entries <span className={styles.count}>{entries.length}</span></h3>
          {note && <p className={styles.note}>{note}</p>}
        </div>
        {actions && <div className={styles.actions}>{actions}</div>}
      </div>
      <ul className={styles.list}>
        {entries.map((e) => (
          <li key={e.id} className={styles.row}>
            <div className={styles.text}>
              <div className={styles.name}>{e.title}</div>
              <div className={styles.meta}>{e.meta.filter(Boolean).join(' · ')}</div>
              {!!e.bills?.length && (
                <div className={styles.bills}>
                  {e.bills.map((url, i) => (
                    <a key={url} href={url} target="_blank" rel="noopener noreferrer" className={styles.bill} title={friendlyFileName(url)}>
                      <Paperclip size={13} aria-hidden="true" /> View bill{e.bills!.length > 1 ? ` ${i + 1}` : ''}
                    </a>
                  ))}
                </div>
              )}
            </div>
            <div className={styles.amount}>{money(e.amount)}</div>
          </li>
        ))}
        <li className={`${styles.row} ${styles.total}`}>
          <span>Total</span>
          <span className={styles.amount}>{money(total)}</span>
        </li>
      </ul>
    </section>
  );
}
