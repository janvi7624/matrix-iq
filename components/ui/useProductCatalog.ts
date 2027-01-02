'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { fetchCached } from '@/lib/fetchCached';
import { EMPTY_CATALOG, type CatalogBaseResponse } from '@/lib/catalogBase';
import { NO_PRICES, type FixedPrices } from '@/lib/data/fixedPrices';
import { EMPTY_DEMO_CATALOG, type DemoCatalog } from '@/lib/domainProducts';

/** The organization's built-in product list (empty for an organization that started without one). */
export function useProductCatalog(): { catalog: CatalogBaseResponse; loaded: boolean; failed: boolean; reload: () => void } {
  const [catalog, setCatalog] = useState<CatalogBaseResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetchCached<CatalogBaseResponse>('/api/product-catalog')
      .then((c) => { if (!cancelled) { setCatalog(c); setFailed(false); } })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { catalog: catalog ?? EMPTY_CATALOG, loaded: catalog !== null, failed, reload };
}

/** Product and model names for the demo / site visit forms. Partners use their own endpoint. */
export function useDemoCatalog(url: '/api/product-catalog/demo-products' | '/api/partner/demo-products'): { demoCatalog: DemoCatalog; loaded: boolean } {
  const [demoCatalog, setDemoCatalog] = useState<DemoCatalog | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetchCached<DemoCatalog>(url)
      .then((c) => { if (!cancelled) setDemoCatalog(c); })
      .catch(() => { if (!cancelled) setDemoCatalog(EMPTY_DEMO_CATALOG); });
    return () => { cancelled = true; };
  }, [url]);
  return { demoCatalog: demoCatalog ?? EMPTY_DEMO_CATALOG, loaded: demoCatalog !== null };
}

/** Set by the quotation builder around its calculators, once the list has loaded. */
export const ProductCatalogContext = createContext<CatalogBaseResponse>(EMPTY_CATALOG);

const NONE = {};
/** One catalog's built-in records, for a quotation calculator. */
export function useBaseRecords<T>(catalogId: string): Record<string, T> {
  return (useContext(ProductCatalogContext).records[catalogId] ?? NONE) as Record<string, T>;
}

/** One calculator's prices, or null when they did not come with the list. Never treat null as ₹0. */
export function useFixedPrices<K extends keyof FixedPrices>(calculator: K): FixedPrices[K] {
  return (useContext(ProductCatalogContext).prices ?? NO_PRICES)[calculator];
}
