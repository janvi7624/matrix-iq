'use client';

import { useEffect, useMemo, useState } from 'react';
import { useEstimatorState } from './useEstimatorState';
import { AI_SLAB_LABELS, type AiAnalyticsFeature, getAiSlabIndex } from '@/lib/data/aiAnalytics';
import { useBaseRecords, useFixedPrices } from '@/components/ui/useProductCatalog';
import type { AiPrices } from '@/lib/data/fixedPrices';
import {
  AI_CHANNEL_LABEL,
  AiBundle,
  AiChannel,
  bundleLicenceRate,
  resolveBundleFeatureNames
} from '@/lib/data/aiBundles';
import { formatMoney } from '@/lib/format';
import { selectAllOnFocus } from '@/lib/numberInputHelpers';
import { DomainResult, LineItem } from '@/lib/types';
import { isDiscontinued, applyOverride, extraProductKeys, overrideMapKey, OverrideMap } from '@/lib/catalogOverrides';
import CommonButton from '../ui/CommonButton';
import PricesMissing from './PricesMissing';
import styles from '../calculator.module.css';
import Select from '@/components/ui/Select';

// NTRA pricing — the NTRA bundle price sheet (not in this repository) (GPU cloud not used):
// licence is ONE-TIME perpetual per camera (slab + channel tier), software
// installation per camera with a per-site minimum, AMC from Year 2.

interface AiAnalyticsEstimatorProps {
  active: boolean;
  onResultChange: (result: DomainResult) => void;
  canEditPricing: boolean;
  overrides: OverrideMap;
}

type PricingMode = 'bundle' | 'ala-carte' | 'custom-bundle';
type InfraCostMode = 'none' | 'hardware' | 'cloud' | 'client';

const CUSTOM_BUNDLE_MIN_FEATURES = 3;
const UNIT = 'Licence/cam (one-time)';

function channelFactor(channel: AiChannel, prices: AiPrices): number {
  return channel === 'partner' ? 1 - prices.partnerDiscount : channel === 'distributor' ? 1 - prices.distributorDiscount : 1;
}

export default function AiAnalyticsEstimator(props: AiAnalyticsEstimatorProps) {
  const prices = useFixedPrices('ai');
  return prices ? <AiAnalyticsEstimatorPriced {...props} prices={prices} /> : <PricesMissing active={props.active} />;
}

function AiAnalyticsEstimatorPriced({ active, onResultChange, canEditPricing, overrides, prices }: AiAnalyticsEstimatorProps & { prices: AiPrices }) {
  const analyticsRecords = useBaseRecords<AiAnalyticsFeature>('ai-analytics');
  const bundleRecords = useBaseRecords<AiBundle>('ai-bundles');
  const [cameraCount, setCameraCount] = useEstimatorState('ntra.cameraCount', 20);
  const [siteCount, setSiteCount] = useEstimatorState('ntra.siteCount', 1);
  const [channel, setChannel] = useEstimatorState<AiChannel>('ntra.channel', 'customer');
  const [pricingMode, setPricingMode] = useEstimatorState<PricingMode>('ntra.pricingMode', 'bundle');
  // A quotation can carry several bundles, because a bundle IS a use case:
  // "Factory – Standard" and "Retail – Plus" on one order are two use cases.
  // The analytics inside a bundle are functionalities and never add to that
  // count — see useCaseCount below.
  const [bundleIndices, setBundleIndices] = useEstimatorState<Set<number>>('ntra.bundleIndices', new Set([0]));
  const [selected, setSelected] = useEstimatorState<Set<number>>('ntra.selected', new Set());
  const [addOnSearch, setAddOnSearch] = useState('');
  const [detectionOverrides, setDetectionOverrides] = useEstimatorState<Record<number, number>>('ntra.detectionOverrides', {});
  const [installOverride, setInstallOverride] = useEstimatorState<number | null>('ntra.installOverride', null);
  const [includeAmc, setIncludeAmc] = useEstimatorState('ntra.includeAmc', false);
  const [amcPercent, setAmcPercent] = useEstimatorState('ntra.amcPercent', prices.amcPercent);
  const [otherOptions, setOtherOptions] = useEstimatorState<Set<number>>('ntra.otherOptions', new Set());
  const [customDevIndex, setCustomDevIndex] = useEstimatorState('ntra.customDevIndex', -1);
  const [customDevAmount, setCustomDevAmount] = useEstimatorState('ntra.customDevAmount', 0);
  const [infraCostMode, setInfraCostMode] = useEstimatorState<InfraCostMode>('ntra.infraCostMode', 'none');
  const [hardwareCost, setHardwareCost] = useEstimatorState('ntra.hardwareCost', 0);
  const [cloudCost, setCloudCost] = useEstimatorState('ntra.cloudCost', 0);

  const cameras = Math.max(1, Math.round(cameraCount) || 1);
  const sites = Math.max(1, Math.round(siteCount) || 1);
  const slabIndex = getAiSlabIndex(cameras);

  useEffect(() => {
    if (!canEditPricing && pricingMode === 'custom-bundle') setPricingMode('bundle');
  }, [canEditPricing, pricingMode, setPricingMode]);

  // Admin-added features/bundles (Product Catalog) are appended from their override record.
  const effectiveAnalytics = useMemo(() => {
    const aiAnalytics = Object.values(analyticsRecords);
    const base = aiAnalytics.map((f) => applyOverride(f, overrides.get(overrideMapKey('ai-analytics', f.name)), null));
    const extraNames = extraProductKeys('ai-analytics', aiAnalytics.map((f) => f.name), overrides);
    const extra = extraNames.map((name) => applyOverride({} as AiAnalyticsFeature, overrides.get(overrideMapKey('ai-analytics', name)), null));
    return [...base, ...extra].filter((f) => !isDiscontinued('ai-analytics', f.name, overrides));
  }, [overrides, analyticsRecords]);
  const effectiveBundles = useMemo(() => {
    const aiBundles = Object.values(bundleRecords);
    const base = aiBundles.map((b) => applyOverride(b, overrides.get(overrideMapKey('ai-bundles', b.name)), 'name'));
    const extraNames = extraProductKeys('ai-bundles', aiBundles.map((b) => b.name), overrides);
    const extra = extraNames.map((name) => applyOverride({} as AiBundle, overrides.get(overrideMapKey('ai-bundles', name)), 'name'));
    // Keyed by the ORIGINAL name (override rows are), so check before the rename.
    return [...base, ...extra].filter((_, i) => !isDiscontinued('ai-bundles', i < aiBundles.length ? aiBundles[i].name : extraNames[i - aiBundles.length], overrides));
  }, [overrides, bundleRecords]);

  // In bundle order, so the quotation lines read in the order they are listed
  // rather than the order they happened to be ticked.
  const selectedBundles = useMemo(
    () => effectiveBundles.filter((_, i) => bundleIndices.has(i)),
    [effectiveBundles, bundleIndices]
  );

  /** Add-on licence ₹/camera: slab price, then the channel discount (licence only). */
  function addOnRate(feature: AiAnalyticsFeature, index: number): number {
    const override = detectionOverrides[index];
    if (override !== undefined) return override;
    return Math.round((feature.tiers[slabIndex] * channelFactor(channel, prices)) / 100) * 100;
  }

  const customBundleCount = pricingMode === 'custom-bundle' ? selected.size : 0;
  const customBundleQualifies = customBundleCount >= CUSTOM_BUNDLE_MIN_FEATURES;

  // Installation is per CAMERA, not per bundle: the same camera is configured
  // once however many bundles run on it. So several bundles take the highest
  // per-camera rate among them, never the sum, which would bill the same
  // physical work twice.
  const installPerCamera = Math.max(0, ...selectedBundles.map((b) => b.installationPerCamera || 0));
  const autoInstallation =
    pricingMode === 'bundle'
      ? Math.max(installPerCamera * cameras, prices.installationSiteMin * sites)
      : prices.installationSiteMin * sites;
  const installation = installOverride ?? autoInstallation;

  /**
   * How many USE CASES the quotation covers.
   *
   * A use case is a packaged bundle, not a detection. Picking "Factory –
   * Standard" (9 analytics) and "Retail – Plus" (6 analytics) is 2 use cases,
   * not 15: the analytics are functionalities inside their use case. A custom
   * bundle is one use case once it qualifies. Individual add-ons are
   * functionalities on their own and never raise the count.
   */
  const useCaseCount =
    pricingMode === 'bundle' ? selectedBundles.length : pricingMode === 'custom-bundle' && canEditPricing && selected.size >= CUSTOM_BUNDLE_MIN_FEATURES ? 1 : 0;

  const result = useMemo<DomainResult | null>(() => {
    const lineItems: LineItem[] = [];
    let licenceTotal = 0;
    let label = `NTRA AI Video Analytics — ${cameras} cameras`;
    const channelNote = channel === 'customer' ? '' : ` (${AI_CHANNEL_LABEL[channel]} price)`;

    if (pricingMode === 'bundle' && selectedBundles.length) {
      // One priced line per bundle — one per use case. The included analytics
      // are still named so the client can see what they get, but WITHOUT a
      // count in front of them: counting them was what made a single use case
      // read as nine, and made totals across bundles meaningless.
      selectedBundles.forEach((bundle) => {
        const rate = bundleLicenceRate(bundle, slabIndex, channel, prices);
        const amount = rate * cameras;
        licenceTotal += amount;
        const names = resolveBundleFeatureNames(bundle);
        lineItems.push({
          description: `${bundle.name}${bundle.code ? ` [${bundle.code}]` : ''} bundle${channelNote}${names.length ? ` — includes: ${names.join(', ')}` : ''}`,
          qty: cameras,
          rate,
          amount,
          unit: UNIT
        });
      });
      const names = selectedBundles.map((b) => b.name).join(' + ');
      label = `NTRA AI Video Analytics — ${names} — ${cameras} cameras`;
    }

    if (pricingMode === 'custom-bundle') {
      if (canEditPricing && customBundleQualifies) {
        const picked: string[] = [];
        let sum = 0;
        effectiveAnalytics.forEach((f, i) => {
          if (!selected.has(i)) return;
          sum += addOnRate(f, i);
          picked.push(f.name);
        });
        const rate = Math.round(sum * (1 - prices.customBundleDiscountPercent / 100));
        const amount = rate * cameras;
        licenceTotal += amount;
        lineItems.push({
          description: `Custom Bundle${channelNote} — includes: ${picked.join(', ')} — ${prices.customBundleDiscountPercent}% off list`,
          qty: cameras,
          rate,
          amount,
          unit: UNIT
        });
        label = `NTRA AI Video Analytics — Custom Bundle — ${cameras} cameras`;
      }
    } else {
      // Add-ons: standalone (Individual) or on top of a bundle.
      effectiveAnalytics.forEach((f, i) => {
        if (!selected.has(i)) return;
        const rate = addOnRate(f, i);
        const amount = rate * cameras;
        licenceTotal += amount;
        lineItems.push({ description: `${f.name} — add-on${channelNote}`, qty: cameras, rate, amount, unit: UNIT });
      });
    }

    if (installation > 0) {
      // installPerCamera, not the first bundle's rate: with several bundles
      // the charge is the highest per-camera rate among them, so quoting any
      // other number here would not match the amount being billed.
      const perCam = pricingMode === 'bundle' ? installPerCamera : 0;
      lineItems.push({
        description: `Software installation — configuration, zone drawing, calibration & accuracy testing (${sites} site${sites > 1 ? 's' : ''}${perCam ? `, ₹${perCam.toLocaleString('en-IN')}/camera` : ''}, min ₹${prices.installationSiteMin.toLocaleString('en-IN')}/site)`,
        qty: 1,
        rate: installation,
        amount: installation,
        unit: 'Lot (one-time)'
      });
    }

    let otherTotal = 0;
    prices.otherOptions.forEach((o, i) => {
      if (!otherOptions.has(i)) return;
      const amount = o.price * sites;
      otherTotal += amount;
      lineItems.push({ description: `${o.name} (${o.note})`, qty: sites, rate: o.price, amount, unit: 'per site (one-time)' });
    });

    const dev = Number(customDevAmount) || 0;
    if (customDevIndex >= 0 && dev > 0) {
      const d = prices.customDevelopment[customDevIndex];
      otherTotal += dev;
      lineItems.push({ description: `Custom AI development — ${d.complexity} (${d.timeline}): ${d.example}`, qty: 1, rate: dev, amount: dev, unit: 'Lot (one-time)' });
    }

    const amcPerYear = Math.round(licenceTotal * ((Number(amcPercent) || 0) / 100));
    let amcAmount = 0;
    if (includeAmc && amcPerYear > 0) {
      amcAmount = amcPerYear;
      lineItems.push({ description: `AMC from Year 2 — model updates, patches & support (${amcPercent}% of licence per year)`, qty: 1, rate: amcAmount, amount: amcAmount, unit: 'per year' });
    }

    let infraAmount = 0;
    if (infraCostMode === 'hardware' && hardwareCost) {
      infraAmount = Number(hardwareCost) || 0;
      lineItems.push({ description: 'Hardware / on-site server cost (one-time)', qty: 1, rate: infraAmount, amount: infraAmount, unit: 'Nos' });
    } else if (infraCostMode === 'cloud' && cloudCost) {
      infraAmount = Number(cloudCost) || 0;
      lineItems.push({ description: 'Cloud / server hosting cost', qty: 1, rate: infraAmount, amount: infraAmount, unit: 'per month' });
    }

    const summary = [
      { label: 'Cameras', value: String(cameras) },
      { label: 'Sites', value: String(sites) },
      { label: 'Volume slab', value: AI_SLAB_LABELS[slabIndex] },
      { label: 'Channel', value: AI_CHANNEL_LABEL[channel] },
      {
        label: 'Pricing mode',
        value:
          pricingMode === 'bundle'
            ? `Bundle — ${selectedBundles.map((b) => b.name).join(' + ') || 'none selected'}`
            : pricingMode === 'custom-bundle'
              ? 'Custom Bundle'
              : 'Individual add-ons'
      },
      // The headline count the quotation is meant to report. Bundles, not
      // detections: a use case stays one use case however many analytics it
      // contains.
      {
        label: 'Total use cases',
        value: useCaseCount
          ? String(useCaseCount)
          : pricingMode === 'ala-carte'
            ? '0 — individual add-ons only'
            : '0'
      },
      { label: 'Licence total (one-time)', value: formatMoney(licenceTotal) },
      { label: 'Installation (one-time)', value: formatMoney(installation) },
      ...(otherTotal ? [{ label: 'Other options / development', value: formatMoney(otherTotal) }] : []),
      { label: `AMC from Year 2 (${amcPercent}% p.a.)`, value: `${formatMoney(amcPerYear)}/yr${includeAmc ? ' — in quote' : ' — not in quote'}` },
      ...(infraCostMode === 'hardware' ? [{ label: 'Hardware cost (one-time)', value: formatMoney(infraAmount) }] : []),
      ...(infraCostMode === 'cloud' ? [{ label: 'Cloud cost (per month)', value: formatMoney(infraAmount) }] : []),
      ...(infraCostMode === 'client' ? [{ label: 'Infrastructure', value: 'Provided by client' }] : [])
    ];

    return { label, domainKey: 'ai', lineItems, subtotal: licenceTotal + installation + otherTotal + amcAmount + infraAmount, summary };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    pricingMode, selectedBundles, selected, slabIndex, cameras, sites, channel, installation, otherOptions, customDevIndex, customDevAmount,
    includeAmc, amcPercent, infraCostMode, hardwareCost, cloudCost, detectionOverrides, canEditPricing, customBundleQualifies, useCaseCount, effectiveAnalytics, prices
  ]);

  useEffect(() => {
    if (active && result) onResultChange(result);
  }, [active, result, onResultChange]);

  const toggle = (setter: typeof setSelected, index: number) =>
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  return (
    <section className={`${styles.sectionPanel} ${active ? '' : styles.hidden}`}>
      <h2 className={styles.h2}>NTRA — AI Video Analytics Estimator</h2>

      <div className={`${styles.row} ${styles.columns}`}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="aiCameraCount">Number of cameras</label>
          <input id="aiCameraCount" className={styles.formControl} type="number" step={1} min={1} value={cameraCount} onFocus={selectAllOnFocus} onChange={(e) => setCameraCount(parseInt(e.target.value, 10) || 1)} />
          <span className={styles.small}>Slab: {AI_SLAB_LABELS[slabIndex]}</span>
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="aiSiteCount">Number of sites</label>
          <input id="aiSiteCount" className={styles.formControl} type="number" step={1} min={1} value={siteCount} onFocus={selectAllOnFocus} onChange={(e) => setSiteCount(parseInt(e.target.value, 10) || 1)} />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="aiChannel">Channel tier</label>
          <Select id="aiChannel" value={channel} onChange={(e) => { setChannel(e.target.value as AiChannel); setDetectionOverrides({}); }}>
            <option value="customer">Customer (list)</option>
            <option value="partner">Partner (−{prices.partnerDiscount * 100}% licence)</option>
            <option value="distributor">AD Distributor (−{prices.distributorDiscount * 100}% licence)</option>
          </Select>
        </div>
      </div>

      <div className={`${styles.row} ${styles.columns}`}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="aiPricingMode">Pricing mode</label>
          <Select id="aiPricingMode" value={pricingMode} onChange={(e) => { setPricingMode(e.target.value as PricingMode); setInstallOverride(null); }}>
            <option value="bundle">Bundle (recommended)</option>
            <option value="ala-carte">Individual add-ons only</option>
            {canEditPricing && <option value="custom-bundle">Custom Bundle ({prices.customBundleDiscountPercent}% off, min {CUSTOM_BUNDLE_MIN_FEATURES} add-ons)</option>}
          </Select>
        </div>
      </div>

      {pricingMode === 'bundle' && (
        <div className={styles.field}>
          {/* Multi-select: one bundle is one use case, and a project can cover
              several. Each ticked bundle becomes its own priced quotation
              line. */}
          <label className={styles.label}>
            Bundles — tick one per use case
            {useCaseCount > 0 && <span className={styles.small}> · {useCaseCount} selected</span>}
          </label>
          <div className={styles.aiFeatureList}>
            {effectiveBundles.map((b, i) => (
              <label key={b.name} className={`${styles.aiFeatureItem} ${bundleIndices.has(i) ? styles.aiFeatureItemOn : ''}`}>
                <input
                  type="checkbox"
                  className={styles.aiFeatureCheckbox}
                  checked={bundleIndices.has(i)}
                  onChange={() => { toggle(setBundleIndices, i); setInstallOverride(null); }}
                />
                <div className={styles.aiFeatureInfo}>
                  <div className={styles.aiFeatureName}>{b.code ? `${b.code} · ` : ''}{b.name}</div>
                  <div className={styles.aiFeatureDesc}>{b.description}</div>
                </div>
                <div className={styles.aiFeaturePrice}>{formatMoney(bundleLicenceRate(b, slabIndex, channel, prices))}/cam</div>
              </label>
            ))}
          </div>
          <span className={styles.small}>
            Total use cases: <strong>{useCaseCount}</strong>
            {useCaseCount === 0 && <span className={styles.dangerText}> — pick at least one bundle.</span>}
          </span>
        </div>
      )}

      {pricingMode === 'bundle' && selectedBundles.map((bundle) => (
        <div key={bundle.name} className={styles.domainPanel}>
          <p className={styles.small}><strong>{bundle.name}</strong> — for: {bundle.description}</p>
          {/* Named, not counted: the analytics in a bundle are what the use
              case does, not a quantity the quotation should total. */}
          <p className={styles.small}><strong>Includes:</strong> {resolveBundleFeatureNames(bundle).join(', ')}</p>
          <div className={styles.lineItemRow}>
            <span className={styles.flexFill}>
              Licence at {AI_SLAB_LABELS[slabIndex]}: <strong>{formatMoney(bundleLicenceRate(bundle, slabIndex, channel, prices))}/camera one-time</strong>
              {' '}· Installation {formatMoney(bundle.installationPerCamera || 0)}/camera
            </span>
          </div>
        </div>
      ))}

      {pricingMode === 'custom-bundle' && (
        <div className={styles.domainPanel}>
          <p className={styles.small}>
            Pick at least {CUSTOM_BUNDLE_MIN_FEATURES} add-ons below — combined into one bundle line at {prices.customBundleDiscountPercent}% off. Selected: <strong>{customBundleCount}</strong>
            {!customBundleQualifies && customBundleCount > 0 && <span className={styles.dangerText}> — need {CUSTOM_BUNDLE_MIN_FEATURES - customBundleCount} more.</span>}
          </p>
        </div>
      )}

      <div className={styles.field}>
        <label className={styles.label}>{pricingMode === 'bundle' ? 'Add-ons (optional, on top of the bundle)' : 'Select add-ons'}</label>
        <input
          type="search"
          className={styles.formControl}
          placeholder={`Search ${effectiveAnalytics.length} use cases…`}
          value={addOnSearch}
          onChange={(e) => setAddOnSearch(e.target.value)}
          aria-label="Search add-ons"
          style={{ marginBottom: 8 }}
        />
        <div className={styles.aiFeatureList}>
          {effectiveAnalytics.map((feature, index) => {
            const q = addOnSearch.trim().toLowerCase();
            if (q && !selected.has(index) && !`${feature.name} ${feature.desc} ${feature.category}`.toLowerCase().includes(q)) return null;
            const groupHeading = !q && feature.category && feature.category !== effectiveAnalytics[index - 1]?.category ? (
              <div key={`grp-${feature.category}`} className={styles.label} style={{ gridColumn: '1 / -1', marginTop: index ? 10 : 0 }}>
                {feature.category === 'Other' || feature.category === 'Add-on' ? 'Other add-ons' : `${feature.category} Group`}
              </div>
            ) : null;
            const listRate = Math.round((feature.tiers[slabIndex] * channelFactor(channel, prices)) / 100) * 100;
            const rate = addOnRate(feature, index);
            return [groupHeading, (
              <label key={feature.name} className={`${styles.aiFeatureItem} ${selected.has(index) ? styles.aiFeatureItemOn : ''}`}>
                <input type="checkbox" className={styles.aiFeatureCheckbox} checked={selected.has(index)} onChange={() => toggle(setSelected, index)} />
                <div className={styles.aiFeatureInfo}>
                  <div className={styles.aiFeatureName}>{feature.name}</div>
                  <div className={styles.aiFeatureDesc}>{feature.desc}{feature.placeholder ? ' · placeholder price' : ''}</div>
                </div>
                {canEditPricing ? (
                  <div className={`${styles.aiFeaturePrice} ${styles.inlineFlexGap6}`} onClick={(e) => e.preventDefault()}>
                    <input
                      type="number"
                      step="any"
                      min={0}
                      className={`${styles.formControl} ${styles.priceInputNarrow}`}
                      value={rate}
                      onFocus={selectAllOnFocus}
                      onChange={(e) => {
                        const value = parseFloat(e.target.value);
                        setDetectionOverrides((prev) => {
                          const next = { ...prev };
                          if (Number.isNaN(value)) delete next[index];
                          else next[index] = value;
                          return next;
                        });
                      }}
                    />
                    <span>/cam</span>
                    {detectionOverrides[index] !== undefined && (
                      <CommonButton variant="secondary" size="sm" title={`Reset to ${formatMoney(listRate)}`} onClick={() => setDetectionOverrides((prev) => { const next = { ...prev }; delete next[index]; return next; })}>
                        Reset
                      </CommonButton>
                    )}
                  </div>
                ) : (
                  <div className={styles.aiFeaturePrice}>{formatMoney(rate)}/cam</div>
                )}
              </label>
            )];
          })}
        </div>
      </div>

      <div className={`${styles.row} ${styles.columns}`}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="aiInstallation">Software installation, one-time (₹)</label>
          <input
            id="aiInstallation"
            className={styles.formControl}
            type="number"
            step="any"
            min={0}
            value={installation}
            disabled={!canEditPricing}
            onFocus={selectAllOnFocus}
            onChange={(e) => setInstallOverride(parseFloat(e.target.value) || 0)}
          />
          <span className={styles.small}>
            Auto: {formatMoney(autoInstallation)} (min {formatMoney(prices.installationSiteMin)}/site)
            {installOverride !== null && <> · <button type="button" className={styles.linkButton} onClick={() => setInstallOverride(null)}>use auto</button></>}
          </span>
        </div>
        <div className={styles.field}>
          <label className={`${styles.label} ${styles.inlineFlexGap8}`}>
            <input type="checkbox" checked={includeAmc} onChange={(e) => setIncludeAmc(e.target.checked)} />
            Add AMC (from Year 2) to this quote
          </label>
          <div className={styles.inlineFlexGap8}>
            <input
              id="aiAmcPercent"
              className={`${styles.formControl} ${styles.priceInputNarrow}`}
              type="number"
              step="any"
              min={0}
              max={100}
              value={amcPercent}
              disabled={!canEditPricing}
              onFocus={selectAllOnFocus}
              onChange={(e) => setAmcPercent(parseFloat(e.target.value) || 0)}
            />
            <span className={styles.small}>% of licence per year</span>
          </div>
        </div>
      </div>

      <div className={styles.field}>
        <label className={styles.label}>Other options (per site, one-time)</label>
        {prices.otherOptions.map((o, i) => (
          <label key={o.name} className={`${styles.small} ${styles.inlineFlexGap8}`}>
            <input type="checkbox" checked={otherOptions.has(i)} onChange={() => toggle(setOtherOptions, i)} />
            {o.name} — {formatMoney(o.price)} <span>({o.note})</span>
          </label>
        ))}
      </div>

      <div className={`${styles.row} ${styles.columns}`}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="aiCustomDev">Custom development (per use case)</label>
          <Select
            id="aiCustomDev"
            value={customDevIndex}
            onChange={(e) => {
              const i = parseInt(e.target.value, 10);
              setCustomDevIndex(i);
              setCustomDevAmount(i >= 0 ? prices.customDevelopment[i].min : 0);
            }}
          >
            <option value={-1}>None</option>
            {prices.customDevelopment.map((d, i) => (
              <option key={d.complexity} value={i}>{d.complexity} — {formatMoney(d.min)}–{formatMoney(d.max)} ({d.timeline})</option>
            ))}
          </Select>
          {customDevIndex >= 0 && (
            <span className={styles.small}>{prices.customDevelopment[customDevIndex].example} · Licence after dev {prices.customDevelopment[customDevIndex].licenceAfter}</span>
          )}
        </div>
        {customDevIndex >= 0 && (
          <div className={styles.field}>
            <label className={styles.label} htmlFor="aiCustomDevAmount">Development amount (₹)</label>
            <input
              id="aiCustomDevAmount"
              className={styles.formControl}
              type="number"
              step="any"
              min={prices.customDevelopment[customDevIndex].min}
              max={prices.customDevelopment[customDevIndex].max}
              value={customDevAmount}
              onFocus={selectAllOnFocus}
              onChange={(e) => setCustomDevAmount(parseFloat(e.target.value) || 0)}
            />
          </div>
        )}
      </div>

      <div className={`${styles.row} ${styles.columns}`}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="aiInfraCostMode">Hardware / cloud infrastructure</label>
          <Select id="aiInfraCostMode" value={infraCostMode} onChange={(e) => setInfraCostMode(e.target.value as InfraCostMode)}>
            <option value="none">Not included in this quote</option>
            <option value="hardware">Hardware / on-site server (one-time cost)</option>
            <option value="cloud">Cloud / hosted server (monthly cost)</option>
            <option value="client">Client-provided (in client&apos;s scope — no cost)</option>
          </Select>
        </div>
        {infraCostMode === 'hardware' && (
          <div className={styles.field}>
            <label className={styles.label} htmlFor="aiHardwareCost">Hardware cost, one-time (₹)</label>
            <input id="aiHardwareCost" className={styles.formControl} type="number" step="any" min={0} value={hardwareCost} onFocus={selectAllOnFocus} onChange={(e) => setHardwareCost(parseFloat(e.target.value) || 0)} />
          </div>
        )}
        {infraCostMode === 'cloud' && (
          <div className={styles.field}>
            <label className={styles.label} htmlFor="aiCloudCost">Cloud cost, per month (₹)</label>
            <input id="aiCloudCost" className={styles.formControl} type="number" step="any" min={0} value={cloudCost} onFocus={selectAllOnFocus} onChange={(e) => setCloudCost(parseFloat(e.target.value) || 0)} />
          </div>
        )}
      </div>

      <p className={styles.small}>
        Prices exclusive of 18% GST. Licence is one-time perpetual per camera; slab is decided by total cameras. Cameras, NVR/VMS, cabling and physical installation excluded.
      </p>

      <details className={`${styles.domainPanel} ${styles.mt14}`}>
        <summary className={styles.cursorPointerBold}>Worked example ({prices.workedExample.cameras} cameras, {prices.workedExample.bundleName})</summary>
        <div className={styles.lineItemRow}><span className={styles.flexFill}>Slab</span><span>{prices.workedExample.slabLabel}</span></div>
        <div className={styles.lineItemRow}><span className={styles.flexFill}>Licence ₹/camera (one-time)</span><span>{formatMoney(prices.workedExample.licencePerCamera)}</span></div>
        <div className={styles.lineItemRow}><span className={styles.flexFill}>Licence total</span><span>{formatMoney(prices.workedExample.licenceTotal)}</span></div>
        <div className={styles.lineItemRow}><span className={styles.flexFill}>Installation total</span><span>{formatMoney(prices.workedExample.installationTotal)}</span></div>
        <div className={styles.lineItemRow}><span className={styles.flexFill}>One-time subtotal (before GST)</span><span>{formatMoney(prices.workedExample.oneTimeBeforeGst)}</span></div>
        <div className={styles.lineItemRow}><span className={styles.flexFill}>GST @ 18%</span><span>{formatMoney(prices.workedExample.gstAmount)}</span></div>
        <div className={styles.lineItemRow}><span className={styles.flexFill}><strong>Total (incl. GST)</strong></span><span><strong>{formatMoney(prices.workedExample.oneTimeInclGst)}</strong></span></div>
        <div className={styles.lineItemRow}><span className={styles.flexFill}>AMC from Year 2 (per year, before GST)</span><span>{formatMoney(prices.workedExample.amcFromYear2)}</span></div>
      </details>

      <details className={`${styles.domainPanel} ${styles.mt10}`}>
        <summary className={styles.cursorPointerBold}>Terms &amp; notes</summary>
        <ul className={`${styles.mt8} ${styles.pl18}`}>
          {prices.salesGuidelines.map((line) => (
            <li key={line} className={`${styles.small} ${styles.mb4}`}>{line}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
