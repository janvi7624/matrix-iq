'use client';

import { useContext, useEffect, useMemo, useState } from 'react';
import { matrixIqResult } from '@/lib/matrixIqQuotation';
import { selectAllOnFocus } from '@/lib/numberInputHelpers';
import type { ModulePricingCatalog, ModuleSelection } from '@/lib/platform/modulePricing';
import type { DomainResult } from '@/lib/types';
import ModulePlanBuilder from '../pricing/ModulePlanBuilder';
import { useModulePlan } from '../pricing/useModulePlan';
import steps from '../pricing/modulePlan.module.css';
import styles from '../calculator.module.css';
import { EstimatorMemoryContext, useEstimatorState } from './useEstimatorState';

interface EstimatorProps {
  active: boolean;
  onResultChange: (result: DomainResult) => void;
}

const PRICES_URL = '/api/quotation/matrixiq-modules';

// MatrixIQ on a sales quotation: the customer's modules, users and storage at
// the prices set in Platform → Pricing, the same as the public pricing page.
export function MatrixIqEstimator({ active, onResultChange }: EstimatorProps) {
  const [catalog, setCatalog] = useState<ModulePricingCatalog | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetch(PRICES_URL)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data: { catalog: ModulePricingCatalog }) => setCatalog(data.catalog))
      .catch(() => setFailed(true));
  }, []);

  return (
    <section className={`${styles.sectionPanel} ${active ? '' : styles.hidden}`}>
      <h2 className={styles.h2}>MatrixIQ Estimator</h2>
      <p className={styles.small}>Pick the modules, users and storage the customer needs. Prices are the ones on the public pricing page, before GST.</p>
      {failed && <p className={styles.small} role="alert">Could not load the MatrixIQ module prices. Refresh to try again.</p>}
      {!failed && !catalog && <p className={styles.small}>Loading modules…</p>}
      {catalog && <Selection catalog={catalog} active={active} onResultChange={onResultChange} />}
    </section>
  );
}

const SELECTION_KEY = 'matrixiq.selection';

function Selection({ catalog, active, onResultChange }: EstimatorProps & { catalog: ModulePricingCatalog }) {
  // What was being picked comes back with the draft.
  const { values, remember } = useContext(EstimatorMemoryContext);
  const plan = useModulePlan(catalog, { cycle: 'yearly', ...(values[SELECTION_KEY] as Partial<ModuleSelection> | undefined) });
  const [periods, setPeriods] = useEstimatorState('matrixiq.periods', '1');
  const { bill, selection, problem } = plan;
  // Nothing can be added to the quotation until the selection is complete.
  const result = useMemo(() => {
    const priced = matrixIqResult(bill, Number(periods));
    return problem ? { ...priced, lineItems: [], subtotal: 0 } : priced;
  }, [bill, periods, problem]);

  useEffect(() => {
    if (selection.modules.length || SELECTION_KEY in values) remember(SELECTION_KEY, selection);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `values` changes with every remember()
  }, [selection, remember]);

  useEffect(() => {
    if (active) onResultChange(result);
  }, [active, result, onResultChange]);

  return (
    <ModulePlanBuilder plan={plan} summary={false}>
      <section className={steps.step}>
        <label className={steps.field}>
          <span>Number of {bill.cycle === 'yearly' ? 'years' : 'months'} to quote</span>
          <input type="number" inputMode="numeric" min={1} step={1} value={periods} onFocus={selectAllOnFocus} onChange={(e) => setPeriods(e.target.value)} />
        </label>
      </section>
    </ModulePlanBuilder>
  );
}
