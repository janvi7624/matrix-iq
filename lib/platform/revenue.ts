import { billingSelect as select } from './billing';
import { monthsEnding, revenueReport, type RevenueInvoice, type RevenueLine, type RevenuePayment, type RevenueReport } from './revenueRules';

// Reads what the revenue report adds up (docs/enterprise-saas-audit.md §16).
// Control plane: platform_invoices / _lines / _payments in the shared
// database. Drafts and void invoices are never read. Dates are taken in IST,
// like invoice numbers and the rest of billing.

const IST = `'Asia/Kolkata'`;

export async function loadRevenueReport(month: string, count: number, today: string): Promise<RevenueReport> {
  const months = monthsEnding(month, count);
  const [invoices, lines, payments] = await Promise.all([
    select<RevenueInvoice>(
      `SELECT i.id, i.organization_id, COALESCE(o.name, '—') AS organization_name, i.kind, i.status,
         to_char(i.invoice_date, 'YYYY-MM-DD') AS invoice_date,
         to_char(i.created_at AT TIME ZONE ${IST}, 'YYYY-MM-DD') AS created_at,
         to_char(i.due_date, 'YYYY-MM-DD') AS due_date,
         i.amount::float8 AS amount, i.total::float8 AS total, i.amount_paid::float8 AS amount_paid
       FROM platform_invoices i LEFT JOIN organizations o ON o.id = i.organization_id
       WHERE i.status IN ('issued', 'partially_paid', 'paid')`
    ),
    select<RevenueLine>(
      `SELECT l.invoice_id, l.kind, l.amount::float8 AS amount, l.source_ref AS "sourceRef"
       FROM platform_invoice_lines l JOIN platform_invoices i ON i.id = l.invoice_id
       WHERE i.status IN ('issued', 'partially_paid', 'paid')`
    ),
    select<RevenuePayment>(
      `SELECT p.invoice_id, p.amount::float8 AS amount, p.status, to_char(p.verified_at AT TIME ZONE ${IST}, 'YYYY-MM-DD') AS verified_at
       FROM platform_payments p WHERE p.status = 'verified'`
    )
  ]);
  return revenueReport({ invoices, lines, payments, months, today });
}
