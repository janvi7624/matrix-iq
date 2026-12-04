'use client';

import { useSearchParams } from 'next/navigation';
import AppShell from './AppShell';
import SegmentedToggle from './ui/SegmentedToggle';
import ProductMasterView from './ProductMasterView';
import ProductCatalogView from './ProductCatalogView';
import { usePersistentFilter } from '@/lib/persistentFilter';

const TABS = [
  { key: 'master' as const, label: 'Product Master' },
  { key: 'catalog' as const, label: 'Product Catalog' }
];
type ProductsTab = (typeof TABS)[number]['key'];

// Merges what used to be two separate Administration sidebar entries
// (Product Master, Product Catalog) into one — they manage unrelated data
// (free-form CRUD products feeding the quotation "Custom Products" picker,
// vs. price/name overrides on 11 hardcoded AV/Robotics/AI/VisitIQ catalogs),
// so neither view's internals changed; this just tabs them together.
// The tab switcher is handed to the active view, which renders it on the left
// of its action row with that tab's buttons on the right.
export default function ProductsAdminView() {
  const initialTab = useSearchParams().get('tab') === 'catalog' ? 'catalog' : 'master';
  const [tab, setTab] = usePersistentFilter<ProductsTab>('products.admin.tab', initialTab);

  const tabs = (
    <SegmentedToggle<ProductsTab>
      value={tab}
      onChange={setTab}
      options={TABS.map((t) => ({ value: t.key, label: t.label }))}
    />
  );

  return (
    <AppShell fillPage title="Products" subtitle="Administration › products available in quotations, and price/name overrides on the built-in AV, Robotics, AI Analytics & VisitIQ catalogs.">
      {tab === 'master' ? <ProductMasterView embedded tabs={tabs} /> : <ProductCatalogView embedded tabs={tabs} />}
    </AppShell>
  );
}
