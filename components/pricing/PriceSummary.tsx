import { ADMIN_DEPARTMENT, type ModuleBill } from '@/lib/platform/modulePricing';
import { formatRupees } from '@/lib/platform/subscriptionPricing';
import s from './modulePlan.module.css';

// The price of a module subscription, line by line in the order it is worked
// out. Also shows a saved one (a request, an organization's subscription).

const n = (v: number) => v.toLocaleString('en-IN');

export default function PriceSummary({ bill, title = 'Your subscription' }: { bill: ModuleBill; title?: string }) {
  const { admin, users, storage } = bill;
  const yearly = bill.cycle === 'yearly';
  const all = [...bill.modules, ...admin.modules];
  return (
    <div className={s.summary}>
      <h3>{title}</h3>
      <details className={s.picked}>
        <summary>{n(all.length)} selected module{all.length === 1 ? '' : 's'}</summary>
        {all.length ? (
          <ul>
            {all.map((m) => (
              <li key={m.key}>
                <span>{m.name}</span>
                <span>{m.price === null ? (admin.mode === 'free' ? 'FREE' : 'In the fee') : m.price ? formatRupees(m.price) : 'Free'}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p>Nothing selected yet.</p>
        )}
      </details>
      <dl>
        <Row label="Modules" value={formatRupees(bill.moduleTotal)} />
        <Row
          label={ADMIN_DEPARTMENT}
          hint={admin.mode === 'free' && admin.modules.length ? `Free from ${formatRupees(admin.threshold)} a month` : undefined}
          value={admin.mode === 'free' ? 'FREE' : formatRupees(admin.total)}
          good={admin.mode === 'free'}
        />
        <Row label="Users" hint={`${n(users.count)} × ${formatRupees(users.rate)}`} value={formatRupees(users.total)} />
        <Row label="Storage" hint={`${n(storage.gb)} GB${storage.includedGb ? `, ${n(storage.includedGb)} included` : ''} × ${formatRupees(storage.rate)}`} value={formatRupees(storage.total)} />
        {bill.specialDiscount > 0 && <Row label="Special discount" value={`−${formatRupees(bill.specialDiscount)}`} good />}
        <Row label="Monthly subtotal" value={formatRupees(bill.monthlySubtotal)} strong />
        {yearly && <Row label="12 months" value={formatRupees(bill.periodSubtotal)} />}
        {yearly && <Row label={`Yearly discount (${bill.yearlyDiscountPct}%)`} value={`−${formatRupees(bill.yearlyDiscount)}`} good />}
        <Row label={`GST (${bill.gstRate}%)`} value={formatRupees(bill.gst)} />
      </dl>
      <div className={s.total}>
        <span>Payable per {yearly ? 'year' : 'month'}</span>
        <strong>{formatRupees(bill.total)}</strong>
      </div>
      {yearly && <p className={s.equivalent}>{formatRupees(bill.monthlyEquivalent)} a month before GST, billed once a year.</p>}
    </div>
  );
}

function Row({ label, value, hint, strong = false, good = false }: { label: string; value: string; hint?: string; strong?: boolean; good?: boolean }) {
  return (
    <div className={strong ? s.rowStrong : undefined}>
      <dt>{label}{hint && <small>{hint}</small>}</dt>
      <dd className={good ? s.good : undefined}>{value}</dd>
    </div>
  );
}
