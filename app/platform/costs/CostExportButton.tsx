'use client';

import { useState } from 'react';
import type { CostBreakdown, CostReport } from '@/lib/platform/costs';
import styles from '@/components/platform/platform.module.css';
import { subscriptionLabel } from '@/lib/platform/pricingShared';

// "Export to Excel" for /platform/costs — built in the browser with exceljs
// (loaded on click, so it never weighs on the page).

const MB = 1024 * 1024;
const r2 = (n: number) => Math.round(n * 100) / 100;

async function exportCosts(report: CostReport): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'MatrixIQ Platform';
  wb.created = new Date();
  const ws = wb.addWorksheet(`Costs ${report.month.month}`);
  ws.columns = [
    { header: 'Organization', key: 'name', width: 28 },
    { header: 'Rates', key: 'rates', width: 8 },
    { header: 'Subscription', key: 'plan', width: 12 },
    { header: 'Status', key: 'status', width: 11 },
    { header: 'DB rows', key: 'dbRows', width: 11 },
    { header: 'DB MB', key: 'dbMb', width: 10 },
    { header: 'Files', key: 'files', width: 9 },
    { header: 'Storage MB', key: 'storageMb', width: 11 },
    { header: 'Emails', key: 'emails', width: 9 },
    { header: 'AI calls', key: 'aiCalls', width: 9 },
    { header: 'AI USD', key: 'aiUsd', width: 10 },
    { header: 'DB ₹', key: 'dbInr', width: 11 },
    { header: 'Storage ₹', key: 'storageInr', width: 11 },
    { header: 'Email ₹', key: 'emailInr', width: 11 },
    { header: 'AI ₹', key: 'aiInr', width: 11 },
    { header: 'Server share ₹', key: 'serverInr', width: 14 },
    { header: 'Total cost ₹', key: 'totalInr', width: 13 },
    { header: 'Subscription revenue ₹', key: 'revenueInr', width: 14 },
    { header: 'Margin ₹', key: 'marginInr', width: 13 }
  ];
  ws.getRow(1).font = { bold: true };
  const money = (b: CostBreakdown) => ({
    dbInr: r2(b.dbInr),
    storageInr: r2(b.storageInr),
    emailInr: r2(b.emailInr),
    aiInr: r2(b.aiInr),
    serverInr: r2(b.serverInr),
    totalInr: r2(b.totalInr),
    revenueInr: r2(b.revenueInr),
    marginInr: r2(b.marginInr)
  });
  // Two rows per org: Min rates, then Max rates.
  for (const r of report.rows) {
    const usage = {
      name: r.name,
      plan: subscriptionLabel(r.plan),
      status: r.status,
      dbRows: r.dbRows,
      dbMb: r2(r.dbBytes / MB),
      files: r.storageFiles,
      storageMb: r2(r.storageBytes / MB),
      emails: r.emails,
      aiCalls: r.aiCalls,
      aiUsd: r2(r.aiUsd)
    };
    ws.addRow({ ...usage, rates: 'Min', ...money(r.min) });
    ws.addRow({ ...usage, rates: 'Max', ...money(r) });
  }
  const t = report.total;
  const totalUsage = {
    name: 'Total',
    dbMb: r2(t.dbBytes / MB),
    storageMb: r2(t.storageBytes / MB),
    emails: t.emails,
    aiUsd: r2(t.aiUsd)
  };
  ws.addRow({ ...totalUsage, rates: 'Min', ...money(report.totalMin) }).font = { bold: true };
  ws.addRow({ ...totalUsage, rates: 'Max', ...money(t) }).font = { bold: true };

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `MatrixIQ_Costs_${report.month.month}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function CostExportButton({ report }: { report: CostReport }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={styles.secondary}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await exportCosts(report);
        } catch (error) {
          console.error('[platform] cost export failed', error);
          alert('Could not build the Excel file.');
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? 'Preparing…' : 'Export to Excel'}
    </button>
  );
}
