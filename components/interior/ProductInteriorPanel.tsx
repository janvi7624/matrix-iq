'use client';

import { useEffect, useState } from 'react';
import Link from '../ui/AppLink';
import type { ProductInteriorUsage } from '@/lib/imd/catalogStore';
import s from '../product360.module.css';

// Product 360 → interior catalogue entries linked to this product and the
// designs that use them. Renders nothing when the product has no interior link.
export default function ProductInteriorPanel({ productId }: { productId: string }) {
  const [data, setData] = useState<ProductInteriorUsage | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/interior/product/${productId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => alive && setData(j))
      .catch(() => alive && setData(null));
    return () => {
      alive = false;
    };
  }, [productId]);
  if (!data || data.items.length === 0) return null;
  return (
    <section className={s.section}>
      <header className={s.sectionHead}>
        <h3>Interior designs</h3>
        <span className={s.count}>{data.designs.length}</span>
      </header>
      <p className={s.muted} style={{ margin: '0 0 8px' }}>
        Linked catalogue entries:{' '}
        {data.items.map((i, n) => (
          <span key={i.id}>{n ? ', ' : ''}<Link href="/interior/catalogue">{i.code} · {i.name}</Link></span>
        ))}
      </p>
      {data.designs.length === 0 ? (
        <p className={s.muted}>No design uses them yet.</p>
      ) : (
        <ul className={s.list}>
          {data.designs.map((d) => (
            <li key={d.id}>
              <Link href={`/interior/designs/${d.id}`} className={s.row}>
                <span className={s.rowMain}>
                  <span className={s.rowTitle}>{d.name}</span>
                  <span className={s.rowSub}>{d.project_name}</span>
                </span>
                <span className={s.rowSub} style={{ textTransform: 'capitalize' }}>{d.status.replace('_', ' ')}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
