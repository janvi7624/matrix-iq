'use client';

import { useEffect, useMemo } from 'react';
import { useEstimatorState } from './useEstimatorState';
import Image from 'next/image';
import type { RoboticsProduct } from '@/lib/data/roboticsProducts';
import { useBaseRecords } from '@/components/ui/useProductCatalog';
import { formatMoney } from '@/lib/format';
import { selectAllOnFocus } from '@/lib/numberInputHelpers';
import { DomainResult, LineItem } from '@/lib/types';
import { activeKeys, applyOverride, extraProductKeys, overrideMapKey, OverrideMap } from '@/lib/catalogOverrides';
import styles from '../calculator.module.css';
import Select from '../ui/Select';

interface RoboticsEstimatorProps {
  active: boolean;
  onResultChange: (result: DomainResult) => void;
  overrides: OverrideMap;
}

type Tier = 'distributor' | 'partner' | 'customer';

export default function RoboticsEstimator({ active, onResultChange, overrides }: RoboticsEstimatorProps) {
  const roboticsProducts = useBaseRecords<RoboticsProduct>('robotics');
  const baseModelKeys = Object.keys(roboticsProducts);
  const [modelKey, setModelKey] = useEstimatorState('robotics.modelKey', baseModelKeys[0]);
  const [priceTier, setPriceTier] = useEstimatorState<Tier>('robotics.priceTier', 'distributor');
  const [quantity, setQuantity] = useEstimatorState('robotics.quantity', 1);

  // Admin-added products (Product Catalog) have no entry in the hardcoded
  // roboticsProducts file — union their keys in and merge overrides on top
  // of whatever base exists (or {} for a brand-new product).
  const modelKeys = useMemo(() => activeKeys('robotics', [...baseModelKeys, ...extraProductKeys('robotics', baseModelKeys, overrides)], overrides), [overrides]);
  // A model discontinued in Product Catalog drops out of modelKeys — move off it.
  useEffect(() => {
    if (modelKeys.length && !modelKeys.includes(modelKey)) setModelKey(modelKeys[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelKeys]);

  const effectiveProducts = useMemo(() => {
    const map: Record<string, RoboticsProduct> = {};
    modelKeys.forEach((key) => {
      map[key] = applyOverride(roboticsProducts[key] || ({} as RoboticsProduct), overrides.get(overrideMapKey('robotics', key)), 'description');
    });
    return map;
  }, [modelKeys, overrides, roboticsProducts]);

  const product = effectiveProducts[modelKey];

  const result = useMemo<DomainResult | null>(() => {
    if (!product) return null;
    const qty = Math.max(1, Math.round(quantity) || 1);
    const unitPrice = priceTier === 'distributor' ? product.distributorPrice : priceTier === 'partner' ? product.partnerPrice : product.customerPrice;
    const baseCost = qty * unitPrice;

    const lineItems: LineItem[] = [{ description: `${modelKey} — ${product.category}`, qty, rate: unitPrice, amount: baseCost, unit: 'Nos' }];

    const tierLabel = priceTier === 'distributor' ? 'Distributor price' : priceTier === 'partner' ? 'Partner price' : 'Customer price';
    const summary = [
      { label: 'Robot model', value: `${modelKey} — ${product.category}` },
      { label: 'Price tier', value: tierLabel },
      { label: 'Quantity', value: String(qty) },
      { label: 'Unit price', value: formatMoney(unitPrice) },
      { label: 'Base cost', value: formatMoney(baseCost) }
    ];

    return { label: `Robotics — ${modelKey}`, domainKey: 'robotics', lineItems, subtotal: baseCost, summary };
  }, [product, modelKey, priceTier, quantity]);

  useEffect(() => {
    if (active && result) onResultChange(result);
  }, [active, result, onResultChange]);

  if (!product) return null;

  return (
    <section className={`${styles.sectionPanel} ${active ? '' : styles.hidden}`}>
      <h2 className={styles.h2}>Robotics Estimator</h2>
      <div className={`${styles.row} ${styles.columns}`}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="roboticsModel">Robot model</label>
          <Select id="roboticsModel" value={modelKey} onChange={(e) => setModelKey(e.target.value)}>
            {modelKeys.map((key) => (
              <option key={key} value={key}>{key} — {effectiveProducts[key]?.category}</option>
            ))}
          </Select>
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="roboticsPriceTier">Price tier</label>
          <Select id="roboticsPriceTier" value={priceTier} onChange={(e) => setPriceTier(e.target.value as Tier)}>
            <option value="distributor">Distributor price</option>
            <option value="partner">Partner price</option>
            <option value="customer">Customer price</option>
          </Select>
        </div>
      </div>
      <div className={`${styles.row} ${styles.columns}`}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="roboticsQuantity">Quantity</label>
          <input id="roboticsQuantity" className={styles.formControl} type="number" step={1} min={1} value={quantity} onFocus={selectAllOnFocus} onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value, 10) || 1))} />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="roboticsDetails">Model details</label>
          <textarea id="roboticsDetails" className={styles.formControl} rows={3} readOnly value={`${product.description}\nCategory: ${product.category}`} />
        </div>
      </div>
      {product.image && (
        <div className={`${styles.row} ${styles.columns}`}>
          <div className={`${styles.field} ${styles.standeePreview}`}>
            <label className={styles.label}>Preview</label>
            <div className={styles.imageHolder}>
              <Image src={product.image} alt={`${modelKey} preview`} width={220} height={220} className={styles.previewImg} unoptimized />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
