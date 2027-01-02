import type { CostRates } from './settings';

// The "View" cost summary for one organization and month: every part of its
// cost as a line saying WHAT was measured, the RATE applied, HOW it was
// worked out, the ₹ amount and its share of the total. Pure (tested); the
// numbers are the same ones the Costs & margin table shows.

const GB = 1024 ** 3;

export interface CostSummaryInput {
  dbBytes: number;
  dbRows: number;
  dbInr: number;
  storageBytes: number;
  storageFiles: number;
  storageInr: number;
  emails: number;
  emailInr: number;
  aiUsd: number;
  aiCalls: number;
  aiTokens: number;
  aiInr: number;
  records: number;
  logins: number;
  serverInr: number;
  totalInr: number;
  revenueInr: number;
  revenueQuoted: boolean;
  marginInr: number;
}

export interface CostSummaryLine {
  key: 'database' | 'databasePlan' | 'storage' | 'email' | 'ai' | 'server';
  label: string;
  /** What was measured, in plain words. */
  measured: string;
  /** The rate applied. */
  rate: string;
  /** How the amount was worked out. */
  formula: string;
  amountInr: number;
  /** Share of the total cost, 0–100. */
  sharePct: number;
}

export interface CostSummary {
  lines: CostSummaryLine[];
  totalInr: number;
  revenueInr: number;
  revenueQuoted: boolean;
  marginInr: number;
  /** Margin as % of revenue; null when there is no revenue. */
  marginPct: number | null;
  /** The biggest cost line, for the headline sentence. */
  biggest: CostSummaryLine | null;
}

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: n !== 0 && Math.abs(n) < 100 ? 2 : 0 })}`;
const n = (v: number) => v.toLocaleString('en-IN');
const gb = (bytes: number) => (bytes / GB).toLocaleString('en-IN', { maximumFractionDigits: bytes < GB ? 4 : 2 });
const mb = (bytes: number) => (bytes / 1024 / 1024).toLocaleString('en-IN', { maximumFractionDigits: 2 });

export function summarizeCost(row: CostSummaryInput, rates: CostRates): CostSummary {
  const dbStorageInr = (row.dbBytes / GB) * rates.dbInrPerGbMonth;
  const dbPlanInr = Math.max(0, row.dbInr - dbStorageInr);
  const total = row.totalInr;
  const share = (amount: number) => (total > 0 ? (amount / total) * 100 : 0);

  const lines: CostSummaryLine[] = [
    {
      key: 'database',
      label: 'Database',
      measured: `${n(row.dbRows)} records · ${mb(row.dbBytes)} MB of data`,
      rate: `${inr(rates.dbInrPerGbMonth)} per GB per month`,
      formula: `${gb(row.dbBytes)} GB × ${inr(rates.dbInrPerGbMonth)}`,
      amountInr: dbStorageInr,
      sharePct: share(dbStorageInr)
    },
    ...(rates.dbPlanMonthlyInr > 0
      ? [
          {
            key: 'databasePlan' as const,
            label: 'Database server bill (share)',
            measured: 'Its share of all database data',
            rate: `${inr(rates.dbPlanMonthlyInr)} per month, shared by data size`,
            formula: 'Monthly bill × its share of database bytes',
            amountInr: dbPlanInr,
            sharePct: share(dbPlanInr)
          }
        ]
      : []),
    {
      key: 'storage',
      label: 'File storage',
      measured: `${n(row.storageFiles)} files · ${mb(row.storageBytes)} MB`,
      rate: `${inr(rates.storageInrPerGbMonth)} per GB per month`,
      formula: `${gb(row.storageBytes)} GB × ${inr(rates.storageInrPerGbMonth)}`,
      amountInr: row.storageInr,
      sharePct: share(row.storageInr)
    },
    {
      key: 'email',
      label: 'Email',
      measured: `${n(row.emails)} emails sent (counted per recipient)`,
      rate: `${inr(rates.emailInrPer1000)} per 1,000 emails`,
      formula: `${n(row.emails)} ÷ 1,000 × ${inr(rates.emailInrPer1000)}`,
      amountInr: row.emailInr,
      sharePct: share(row.emailInr)
    },
    {
      key: 'ai',
      label: 'AI',
      measured: `${n(row.aiCalls)} AI calls · ${n(row.aiTokens)} tokens · $${row.aiUsd.toFixed(2)}`,
      rate: `₹${rates.usdToInr} per US$`,
      formula: `$${row.aiUsd.toFixed(2)} × ₹${rates.usdToInr}`,
      amountInr: row.aiInr,
      sharePct: share(row.aiInr)
    },
    {
      key: 'server',
      label: 'Server (share)',
      measured: `${n(row.records)} records created + ${n(row.logins)} logins this month`,
      rate: `${inr(rates.serverMonthlyInr)} per month, shared by activity`,
      formula: 'Server bill × its share of all activity',
      amountInr: row.serverInr,
      sharePct: share(row.serverInr)
    }
  ];

  const biggest = lines.reduce<CostSummaryLine | null>((best, l) => (l.amountInr > (best?.amountInr ?? 0) ? l : best), null);
  return {
    lines,
    totalInr: total,
    revenueInr: row.revenueInr,
    revenueQuoted: row.revenueQuoted,
    marginInr: row.marginInr,
    marginPct: row.revenueInr > 0 ? (row.marginInr / row.revenueInr) * 100 : null,
    biggest
  };
}
