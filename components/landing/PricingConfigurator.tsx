'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import Link from '@/components/ui/AppLink';
import { Check, Info, Minus, Plus } from 'lucide-react';
import type { Plan } from '@/lib/plans';
import type { PublicFeature } from '@/lib/publicPricing';
import { basicFeaturePrice, cheapestPlan, estimateCustomPlan, isAlwaysFreeFeature } from '@/lib/customPlanEstimate';
import { formatRupees, tierMultiplier, type BillingCycle, type MultiplierTier, type PriceJson } from '@/lib/platform/subscriptionPricing';
import base from './landing.module.css';
import styles from './pricing.module.css';

// /pricing — plan cards, feature add-ons and a live price summary. The
// browser only keeps the selection: every figure in the summary comes from
// /api/public/pricing-quote, which prices it on the server with the same
// calculator as quotations and invoices. Card prices are the list prices.
// The custom (Enterprise) plan includes nothing: the visitor picks features
// and storage, and sees an estimate from the listed prices; the final price
// is sent as a quotation. Of the features with no price of their own, one per
// department is free (CUSTOM_PLAN_FREE_FEATURES); the rest cost the cheapest
// feature price until the paid features reach the cheapest plan's price.

const MAX_EMPLOYEES = 100_000;
const MAX_STORAGE_GB = 100_000;

export default function PricingConfigurator({
  plans,
  features,
  tiers,
  annualDiscountPct,
  gstRate,
  storagePricePerGb
}: {
  plans: Plan[];
  features: PublicFeature[];
  tiers: MultiplierTier[];
  annualDiscountPct: number;
  gstRate: number;
  /** Custom plan storage, ₹ per GB per month. */
  storagePricePerGb: number;
}) {
  const initial = plans.find((p) => p.featured) ?? plans[0];
  const [planId, setPlanId] = useState<string>(initial?.id ?? '');
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [employeesText, setEmployeesText] = useState(String(initial?.includedUsers ?? 25));
  const [selected, setSelected] = useState<string[]>([]);
  const [storageText, setStorageText] = useState('10');
  // The last answer from the server, for the selection it was asked about.
  const [answer, setAnswer] = useState<{ key: string; quote: PriceJson | null; error: string } | null>(null);
  const request = useRef(0);

  const plan = plans.find((p) => p.id === planId) ?? initial;
  const employees = Math.min(MAX_EMPLOYEES, Math.max(1, Math.floor(Number(employeesText) || 0)));
  const tier = tierMultiplier(tiers, employees);
  const enterprise = plan?.monthlyPrice === null;
  const storageGb = Math.min(MAX_STORAGE_GB, Math.max(0, Math.floor(Number(storageText) || 0)));
  // A custom plan starts empty: nothing is included until it is picked.
  const included = useMemo(() => new Set<string>(enterprise ? [] : plan?.modules ?? []), [plan, enterprise]);
  // Never send a feature the plan already includes.
  const addOns = useMemo(() => selected.filter((k) => !included.has(k)), [selected, included]);
  const selectionKey = JSON.stringify([plan?.id, employees, cycle, addOns]);
  const quote = answer?.quote ?? null;
  const error = answer?.key === selectionKey ? answer.error : '';
  const loading = answer?.key !== selectionKey;
  const groups = useMemo(() => {
    const out = new Map<string, PublicFeature[]>();
    for (const f of features) out.set(f.group, [...(out.get(f.group) ?? []), f]);
    return [...out];
  }, [features]);

  useEffect(() => {
    // Enterprise is quoted by a person: the summary shows a request instead of a price.
    if (!plan || plan.monthlyPrice === null) return;
    const id = ++request.current;
    const key = JSON.stringify([plan.id, employees, cycle, addOns]);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/public/pricing-quote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ planId: plan.id, employees, cycle, addOns })
        });
        const data = await res.json().catch(() => ({}));
        if (id !== request.current) return;
        if (!res.ok) setAnswer({ key, quote: null, error: data?.error || 'Could not work out the price.' });
        else setAnswer({ key, quote: data as PriceJson, error: '' });
      } catch {
        if (id === request.current) setAnswer({ key, quote: null, error: 'Could not reach the server. Check your connection.' });
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [plan, employees, cycle, addOns]);

  const choose = (p: Plan) => {
    setPlanId(p.id);
    document.getElementById('build')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const toggle = (key: string) => setSelected((s) => (s.includes(key) ? s.filter((k) => k !== key) : [...s, key]));
  const step = (d: number) => setEmployeesText(String(Math.min(MAX_EMPLOYEES, Math.max(1, employees + d))));
  // The quotation / demo form gets the whole choice; the server prices it
  // again from the catalog and stores it on the lead.
  const chosen = enterprise ? selected : addOns;
  const contactHref =
    `/request-demo?plan=${encodeURIComponent(plan?.id ?? '')}&employees=${employees}&cycle=${cycle}` +
    (chosen.length ? `&features=${encodeURIComponent(chosen.join(','))}` : '') +
    (enterprise ? `&storage=${storageGb}` : '');

  const basicPrice = useMemo(() => basicFeaturePrice(features), [features]);
  const starter = cheapestPlan(plans);
  const starterPrice = starter?.monthlyPrice ?? null;
  const starterName = starter?.name ?? 'Starter';
  const estimate = useMemo(
    () =>
      enterprise
        ? estimateCustomPlan({ plans, features, tiers, annualDiscountPct, gstRate, storagePricePerGb }, { employees, cycle, selected, storageGb })
        : null,
    [enterprise, plans, features, tiers, annualDiscountPct, gstRate, storagePricePerGb, employees, cycle, selected, storageGb]
  );
  const waived = estimate?.waived ?? false;

  return (
    <>
      <section className={base.section} style={{ paddingTop: 32 }}>
        <div className={base.container}>
          <div className={styles.cycleRow}>
            <div className={styles.cycleToggle} role="radiogroup" aria-label="Billing cycle">
              <button type="button" role="radio" aria-checked={cycle === 'monthly'} className={cycle === 'monthly' ? styles.cycleOn : ''} onClick={() => setCycle('monthly')}>Monthly</button>
              <button type="button" role="radio" aria-checked={cycle === 'yearly'} className={cycle === 'yearly' ? styles.cycleOn : ''} onClick={() => setCycle('yearly')}>
                Yearly {annualDiscountPct > 0 && <span className={styles.save}>Save {annualDiscountPct}%</span>}
              </button>
            </div>
          </div>
          <div className={styles.plans}>
            {plans.map((p) => (
              <PlanCard key={p.id} plan={p} selected={p.id === plan?.id} cycle={cycle} annualDiscountPct={annualDiscountPct} onSelect={() => choose(p)} />
            ))}
          </div>
        </div>
      </section>

      <section id="build" className={`${base.section} ${base.sectionLight}`}>
        <div className={base.container}>
          <div className={base.sectionHead}>
            <span className={base.eyebrow}>Build your plan</span>
            <h2 className={base.h2}>Add the features you need. See the price as you go.</h2>
          </div>
          <div className={styles.builder}>
            <div className={styles.builderMain}>
              <div className={styles.builderBar}>
                <label className={styles.fieldLabel}>
                  Plan
                  <select className={styles.select} value={plan?.id} onChange={(e) => setPlanId(e.target.value)}>
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </label>
                <div className={styles.fieldLabel}>
                  <span id="emp-label">Active employees</span>
                  <div className={styles.stepper}>
                    <button type="button" onClick={() => step(-1)} aria-label="Fewer employees"><Minus size={16} /></button>
                    <input aria-labelledby="emp-label" inputMode="numeric" value={employeesText} onChange={(e) => setEmployeesText(e.target.value.replace(/\D/g, '').slice(0, 6))} onBlur={() => setEmployeesText(String(employees))} />
                    <button type="button" onClick={() => step(1)} aria-label="More employees"><Plus size={16} /></button>
                  </div>
                </div>
                {enterprise && (
                  <label className={styles.fieldLabel}>
                    File storage (GB)
                    <input
                      className={styles.select}
                      inputMode="numeric"
                      value={storageText}
                      onChange={(e) => setStorageText(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      onBlur={() => setStorageText(String(storageGb))}
                    />
                    <small className={styles.muted}>{formatRupees(storagePricePerGb)} per GB / month</small>
                  </label>
                )}
                <div className={styles.tierChip}>
                  <span>Add-on multiplier</span>
                  <strong>{tier.multiplier === null ? 'Custom quote' : `${tier.multiplier}×`}</strong>
                  <small>{tier.label}</small>
                </div>
              </div>

              {groups.map(([group, list]) => (
                <div key={group} className={styles.featureGroup}>
                  <h3>{group}</h3>
                  <ul className={styles.featureList}>
                    {list.map((f) => {
                      const inPlan = included.has(f.key);
                      // On a custom plan a feature that is in every plan can be picked too.
                      const basic = enterprise && f.price === null && f.inEveryPlan;
                      const alwaysFree = basic && isAlwaysFreeFeature(f.key);
                      const sellable = !inPlan && (f.price !== null || basic);
                      const on = sellable && selected.includes(f.key);
                      const shownPrice = basic ? basicPrice : f.price;
                      const scaled = shownPrice !== null && tier.multiplier !== null ? shownPrice * tier.multiplier : null;
                      return (
                        <li key={f.key} className={`${styles.featureRow} ${on ? styles.featureOn : ''} ${inPlan ? styles.featureIncluded : ''}`}>
                          <label>
                            <input type="checkbox" checked={inPlan || on} disabled={!sellable} onChange={() => toggle(f.key)} aria-label={`${f.name}${inPlan ? ' (included)' : ''}`} />
                            <span className={styles.featureText}>
                              <strong>{f.name}</strong>
                              <small>{f.description}</small>
                            </span>
                          </label>
                          <span className={styles.featurePrice}>
                            {inPlan ? (
                              <span className={styles.badgeIncluded}><Check size={13} /> Included</span>
                            ) : alwaysFree ? (
                              <><strong>Free</strong><small>one per department</small></>
                            ) : basic && waived ? (
                              <><strong>Free</strong><small>your features are above {starterName}</small></>
                            ) : basic ? (
                              <>
                                <strong>{formatRupees(basicPrice)}</strong>
                                <small>
                                  /mo{tier.multiplier !== null && tier.multiplier !== 1 && scaled !== null ? ` × ${tier.multiplier} = ${formatRupees(scaled)}` : ''}
                                  {starterPrice !== null ? ` · free once other features reach ${formatRupees(starterPrice)}/mo` : ''}
                                </small>
                              </>
                            ) : f.price === null ? (
                              <span className={styles.badgeNot}>Not included</span>
                            ) : (
                              <>
                                <strong>{formatRupees(f.price)}{f.priceFrom ? '+' : ''}</strong>
                                <small>
                                  /mo{tier.multiplier !== null && tier.multiplier !== 1 && scaled !== null ? ` × ${tier.multiplier} = ${formatRupees(scaled)}` : ''}
                                  {f.priceFrom ? ' · onwards' : ''}
                                </small>
                              </>
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>

            <aside className={styles.summary} aria-live="polite">
              <h3>Price summary</h3>
              <div className={styles.summaryPlan}>
                <strong>{plan?.name}</strong>
                <span>{employees.toLocaleString('en-IN')} employees · {cycle === 'yearly' ? 'billed yearly' : 'billed monthly'}</span>
              </div>
              {enterprise && estimate ? (
                <div>
                  <dl className={styles.summaryRows}>
                    {estimate.lines.length === 0 && (<><dt>Features</dt><dd>Pick features</dd></>)}
                    {estimate.lines.map((l) => (
                      <Fragment key={l.key}>
                        <dt>{l.name}{l.base > 0 && estimate.mult !== 1 ? <small>{formatRupees(l.base)} × {estimate.mult}</small> : null}</dt>
                        <dd>{l.amount > 0 ? `${formatRupees(l.amount)}${l.from ? '+' : ''}` : 'Free'}</dd>
                      </Fragment>
                    ))}
                    <dt>File storage<small>{storageGb.toLocaleString('en-IN')} GB × {formatRupees(storagePricePerGb)}</small></dt><dd>{formatRupees(estimate.storage)}</dd>
                    <dt className={styles.sumStrong}>Monthly estimate</dt><dd className={styles.sumStrong}>{formatRupees(estimate.monthly)}</dd>
                    {cycle === 'yearly' && (
                      <>
                        <dt>× 12 months</dt><dd>{formatRupees(estimate.annual)}</dd>
                        <dt>Annual discount<small>{annualDiscountPct}%</small></dt><dd>−{formatRupees(estimate.annualDiscount)}</dd>
                      </>
                    )}
                    <dt>GST<small>{gstRate}%</small></dt><dd>{formatRupees(estimate.gst)}</dd>
                  </dl>
                  <div className={styles.summaryTotal}>
                    <span>{cycle === 'yearly' ? 'Estimated per year' : 'Estimated per month'}</span>
                    <strong>{formatRupees(estimate.total)}</strong>
                  </div>
                  <div className={styles.summaryWarn}>
                    <Info size={15} />
                    <span>
                      An estimate from the listed prices{tier.multiplier === null ? ` (base prices: ${tier.label} is quoted)` : ''}. Setup, integration and dedicated support are added in your quotation.
                      {!estimate.waived && starterPrice !== null && estimate.lines.some((l) => l.basic && l.amount > 0)
                        ? ` Basic features turn free once your other features reach ${formatRupees(starterPrice)}/mo.`
                        : ''}
                    </span>
                  </div>
                  <Link href={contactHref} className={`${base.primaryBtn} ${styles.summaryCta}`}>Request a quotation</Link>
                </div>
              ) : error ? (
                <p className={styles.summaryError}>{error}</p>
              ) : !quote ? (
                <p className={styles.muted}>Working out the price…</p>
              ) : (
                <div className={loading ? styles.summaryBusy : undefined}>
                  <dl className={styles.summaryRows}>
                    <dt>Base plan</dt><dd>{formatRupees(quote.plan)}</dd>
                    <dt>Employee overage{quote.extraEmployees ? <small>{quote.extraEmployees} × {formatRupees(quote.extraEmployeeRate)}</small> : null}</dt><dd>{formatRupees(quote.overage)}</dd>
                    <dt>Selected add-ons{quote.lines.filter((l) => l.kind === 'addon').length ? <small>{quote.lines.filter((l) => l.kind === 'addon').length} at base price</small> : null}</dt><dd>{formatRupees(quote.addOnsBase)}</dd>
                    <dt>Add-on scaling<small>{quote.multiplier === null ? 'custom' : `${quote.multiplier}× for ${quote.tierLabel}`}</small></dt><dd>{formatRupees(quote.addOnScaling)}</dd>
                    {quote.monthlyDiscount > 0 && (<><dt>Discount</dt><dd>−{formatRupees(quote.monthlyDiscount)}</dd></>)}
                    <dt className={styles.sumStrong}>Monthly subtotal</dt><dd className={styles.sumStrong}>{formatRupees(quote.monthlySubtotal)}</dd>
                    {cycle === 'yearly' && (
                      <>
                        <dt>× 12 months</dt><dd>{formatRupees(quote.annualSubtotal)}</dd>
                        <dt>Annual discount<small>{quote.annualDiscountPct}%</small></dt><dd>−{formatRupees(quote.annualDiscount)}</dd>
                      </>
                    )}
                    <dt>GST<small>{quote.gstRate}%</small></dt><dd>{formatRupees(quote.due.gst)}</dd>
                  </dl>
                  <div className={styles.summaryTotal}>
                    <span>{cycle === 'yearly' ? 'Payable per year' : 'Payable per month'}</span>
                    <strong>{formatRupees(quote.due.total)}</strong>
                  </div>
                  {quote.requiresQuote && (
                    <div className={styles.summaryWarn}>
                      <Info size={15} />
                      <span>{quote.quoteReasons.join(' ')} We will send you a quotation.</span>
                    </div>
                  )}
                  <Link href={contactHref} className={`${base.primaryBtn} ${styles.summaryCta}`}>{quote.requiresQuote ? 'Request a quotation' : `Choose ${plan?.name}`}</Link>
                  <p className={styles.summaryFine}>Prices in INR. {gstRate > 0 ? `GST ${gstRate}% added after discounts.` : 'GST is added on the invoice where applicable.'} Paid by invoice — bank transfer, UPI or cheque.</p>
                </div>
              )}
            </aside>
          </div>
        </div>
      </section>
    </>
  );
}

function PlanCard({ plan, selected, cycle, annualDiscountPct, onSelect }: { plan: Plan; selected: boolean; cycle: BillingCycle; annualDiscountPct: number; onSelect: () => void }) {
  const quoted = plan.monthlyPrice === null;
  const perMonthYearly = quoted ? null : Math.round(plan.monthlyPrice! * (1 - annualDiscountPct / 100) * 100) / 100;
  return (
    <article className={`${styles.plan} ${plan.featured ? styles.planFeatured : ''} ${selected ? styles.planSelected : ''}`}>
      {plan.featured && <span className={styles.ribbon}>Most popular</span>}
      <h2 className={styles.planName}>{plan.name}</h2>
      <p className={styles.planTagline}>{plan.tagline}</p>
      <div>
        <span className={styles.price}>{quoted ? 'Custom' : formatRupees(cycle === 'yearly' ? perMonthYearly : plan.monthlyPrice)}</span>
        {!quoted && <span className={styles.per}> /month</span>}
      </div>
      <div className={styles.yearly}>
        {quoted ? 'Annual contract' : cycle === 'yearly' ? `${formatRupees(Math.round(plan.monthlyPrice! * 12 * (1 - annualDiscountPct / 100) * 100) / 100)} billed yearly` : `or ${formatRupees(perMonthYearly)}/month billed yearly`}
      </div>
      <dl className={styles.planFacts}>
        <dt>Employees</dt><dd>{plan.includedUsers === null ? 'Custom' : `Up to ${plan.includedUsers.toLocaleString('en-IN')}`}</dd>
        <dt>Features</dt><dd>{quoted ? 'Your choice' : plan.modules.length}</dd>
        <dt>Extra employee</dt><dd>{plan.extraUserPrice === null ? 'Custom' : `${formatRupees(plan.extraUserPrice)}/mo`}</dd>
      </dl>
      <button type="button" className={`${selected || plan.featured ? base.primaryBtn : base.ghostBtn} ${styles.planCta}`} onClick={onSelect} aria-pressed={selected}>
        {selected ? 'Selected' : quoted ? 'Configure Enterprise' : `Select ${plan.name}`}
      </button>
      <ul className={styles.points}>
        {plan.highlights.map((h) => (
          <li key={h}><Check size={16} aria-hidden />{h}</li>
        ))}
        <li><Check size={16} aria-hidden />{plan.support}</li>
      </ul>
    </article>
  );
}
