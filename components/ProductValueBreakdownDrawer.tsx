'use client';

import { useEffect, useState } from 'react';
import Link from './ui/AppLink';
import { PackageSearch } from 'lucide-react';
import Drawer from './ui/Drawer';
import Table, { TableColumn } from './ui/Table';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { SkeletonTable } from './ui/Skeleton';
import type { ProductManagerBreakdownLine } from '@/lib/productManagerStore';
import p from './adminProductManagers.module.css';

function money(n: number): string {
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

const COLUMNS: TableColumn<ProductManagerBreakdownLine>[] = [
  {
    key: 'quotation',
    header: 'Quotation',
    render: (l) => (
      <span className={p.pmText}>
        <Link href={`/quotation?tab=existing&highlight=${encodeURIComponent(l.quotation_id)}`} className={p.qLink}>{l.quotation_number}</Link>
        <span className={p.pmUser}>{l.quotation_date ? new Date(l.quotation_date).toLocaleDateString('en-IN') : ''}</span>
      </span>
    )
  },
  { key: 'client', header: 'Client', render: (l) => l.client },
  {
    key: 'product',
    header: 'Product',
    render: (l) => (
      <span className={p.pmText}>
        <span className={p.pmName}>{l.product_name || l.description}</span>
        {l.product_name && l.description && l.description !== l.product_name && <span className={p.pmUser}>{l.description}</span>}
      </span>
    )
  },
  { key: 'qty', header: 'Qty', headerClassName: p.num, cellClassName: p.num, render: (l) => `${l.qty}${l.unit ? ` ${l.unit}` : ''}` },
  { key: 'rate', header: 'Unit price', headerClassName: p.num, cellClassName: p.num, render: (l) => money(l.rate) },
  { key: 'amount', header: 'Amount', headerClassName: p.num, cellClassName: p.num, render: (l) => <strong>{money(l.amount)}</strong> }
];

/** The quotation lines behind a Pending / Won / Lost product value. Used by Admin → Product Managers and My Products. */
export default function ProductValueBreakdownDrawer({ url, title, onClose }: { url: string; title: string; onClose: () => void }) {
  const [lines, setLines] = useState<ProductManagerBreakdownLine[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLines(null);
    setError('');
    fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((data) => { if (active) setLines(data); })
      .catch(() => { if (active) setError('Could not load the breakdown.'); });
    return () => { active = false; };
  }, [url, attempt]);

  return (
    <Drawer size="lg" ariaLabel="Value breakdown" title={title} onClose={onClose}>
      {error ? (
        <ErrorState message={error} onRetry={() => setAttempt((n) => n + 1)} />
      ) : !lines ? (
        <SkeletonTable rows={5} columns={6} />
      ) : (
        <Table
          columns={COLUMNS}
          rows={lines}
          rowKey={(l) => `${l.quotation_id}:${l.product_id}:${l.description}:${l.amount}`}
          empty={<EmptyState icon={PackageSearch} title="No quotation lines" message="Nothing makes up this value." />}
        />
      )}
    </Drawer>
  );
}
