'use client';

import { useState } from 'react';
import type { CostReport } from '@/lib/platform/costs';
import styles from '@/components/platform/platform.module.css';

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
    { header: 'Plan', key: 'plan', width: 12 },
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
    { header: 'Plan revenue ₹', key: 'revenueInr', width: 14 },
    { header: 'Margin ₹', key: 'marginInr', width: 13 }
  ];
  ws.getRow(1).font = { bold: true };
  for (const r of report.rows) {
    ws.addRow({
      name: r.name,
      plan: r.plan || '',
      status: r.status,
      dbRows: r.dbRows,
      dbMb: r2(r.dbBytes / MB),
      files: r.storageFiles,
      storageMb: r2(r.storageBytes / MB),
      emails: r.emails,
      aiCalls: r.aiCalls,
      aiUsd: r2(r.aiUsd),
      dbInr: r2(r.dbInr),
      storageInr: r2(r.storageInr),
      emailInr: r2(r.emailInr),
      aiInr: r2(r.aiInr),
      serverInr: r2(r.serverInr),
      totalInr: r2(r.totalInr),
      revenueInr: r2(r.revenueInr),
      marginInr: r2(r.marginInr)
    });
  }
  const t = report.total;
  const totalRow = ws.addRow({
    name: 'Total',
    dbMb: r2(t.dbBytes / MB),
    storageMb: r2(t.storageBytes / MB),
    emails: t.emails,
    aiUsd: r2(t.aiUsd),
    dbInr: r2(t.dbInr),
    storageInr: r2(t.storageInr),
    emailInr: r2(t.emailInr),
    aiInr: r2(t.aiInr),
    serverInr: r2(t.serverInr),
    totalInr: r2(t.totalInr),
    revenueInr: r2(t.revenueInr),
    marginInr: r2(t.marginInr)
  });
  totalRow.font = { bold: true };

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
