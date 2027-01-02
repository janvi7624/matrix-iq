'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { ADMIN_DEPARTMENT, adminOffer, amcFor, amcText, byDepartment, HOSTINGS, installationPrice, type Hosting, type ModuleDepartment, type PricedModule } from '@/lib/platform/modulePricing';
import { formatRupees, type BillingCycle } from '@/lib/platform/subscriptionPricing';
import type { ModuleQuote } from '@/lib/platform/moduleQuote';
import type { ModulePlan } from './useModulePlan';
import PriceSummary from './PriceSummary';
import s from './modulePlan.module.css';

// Build-your-own subscription: modules, Administration, where the database and
// files are kept, users and storage, billing cycle, with a live price summary. Used on /pricing, by an
// organization's own admin and by the Platform. Modules, departments and
// prices all come from the catalog.

const n = (v: number) => v.toLocaleString('en-IN');

const HOSTING_CHOICE: Record<Hosting, [string, string]> = {
  cloud: ['MatrixIQ cloud', 'We keep your database and files for you.'],
  onprem: ['Your own database and storage (on-premise)', 'MatrixIQ uses a database and file storage that you own. No monthly storage charge.']
};

export default function ModulePlanBuilder({
  plan,
  actions,
  disabled = false,
  quote = null,
  problem = plan.problem,
  summary = true,
  before,
  firstStep = 1,
  summaryTop,
  children
}: {
  plan: ModulePlan;
  actions?: ReactNode;
  disabled?: boolean;
  /** A quotation's extra charges, added to the summary. */
  quote?: ModuleQuote | null;
  /** Why it can't be submitted yet, when there is more to fill in than the selection. */
  problem?: string;
  /** false when the page shows the price itself. */
  summary?: boolean;
  /** More steps, below Billing. */
  children?: ReactNode;
  /** Steps above the modules (e.g. a quotation's customer), in the same column. */
  before?: ReactNode;
  /** Number of the modules step, when `before` adds numbered steps. */
  firstStep?: number;
  /** Shown at the top of the price summary. */
  summaryTop?: ReactNode;
}) {
  const { catalog, bill, selection } = plan;
  const { settings } = catalog;
  const [query, setQuery] = useState('');
  const picked = useMemo(() => new Set(selection.modules), [selection.modules]);
  const departments = useMemo(() => byDepartment(catalog.modules.filter((m) => !m.isAdmin)), [catalog]);
  const admin = useMemo(() => catalog.modules.filter((m) => m.isAdmin), [catalog]);
  const offer = adminOffer(catalog);
  const hostingStep = firstStep + (admin.length ? 2 : 1);
  const installationText = (h: Hosting) => {
    const price = installationPrice(settings, h);
    return plan.installed.includes(h) ? 'Already installed: no charge' : price ? `Installation ${formatRupees(price)} + GST, one time` : 'No installation charge';
  };
  const then = quote ? quote.renewal : bill.total;
  const first = quote ? quote.total : bill.installation?.amount ? bill.installation.firstTotal : then;
  const q = query.trim().toLowerCase();
  const shown = q
    ? departments
        .map((d) => ({ ...d, modules: d.name.toLowerCase().includes(q) ? d.modules : d.modules.filter((m) => `${m.name} ${m.description}`.toLowerCase().includes(q)) }))
        .filter((d) => d.modules.length)
    : departments;

  return (
    <div className={summary ? s.builder : `${s.builder} ${s.noSummary}`}>
      <div className={s.steps}>
        {before}
        <section className={s.step} aria-labelledby="mp-modules">
          <header className={s.stepHead}>
            <div>
              <h2 id="mp-modules">{firstStep}. Choose your modules</h2>
              <p>{bill.modules.length ? `${n(bill.modules.length)} selected · ${formatRupees(bill.moduleTotal)} a month` : 'Pick only what your team needs.'}</p>
            </div>
            <button type="button" className={s.textBtn} onClick={plan.clear} disabled={disabled || !selection.modules.length}>Clear selection</button>
          </header>
          <label className={s.search}>
            <Search size={17} aria-hidden="true" />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search modules" aria-label="Search modules" />
          </label>
          <p className={s.notice} role="status">{plan.notice}</p>
          {shown.map((d, i) => (
            <Department key={d.name} department={d} picked={picked} pick={plan.pick} disabled={disabled} startOpen={i === 0} forceOpen={!!q} priceOf={priceText} />
          ))}
          {!shown.length && <p className={s.none}>No module matches “{query.trim()}”.</p>}
        </section>

        {admin.length > 0 && (
          <section className={s.step} aria-labelledby="mp-admin">
            <header className={s.stepHead}>
              <div>
                <h2 id="mp-admin">{firstStep + 1}. Administration</h2>
                {offer ? (
                  <p>{bill.admin.mode === 'free' ? `You have reached ${formatRupees(settings.adminThreshold)} a month: all ${n(admin.length)} ${ADMIN_DEPARTMENT} modules are FREE.` : offer}</p>
                ) : (
                  <p>Each module has its own price.</p>
                )}
              </div>
            </header>
            {offer && bill.admin.mode !== 'free' && (
              <div className={s.progress}>
                <div className={s.track} aria-hidden="true"><span style={{ width: `${settings.adminThreshold ? Math.min(100, (bill.admin.qualifying / settings.adminThreshold) * 100) : 100}%` }} /></div>
                <p>{formatRupees(bill.admin.toFree)} more a month makes them free.{settings.adminFee > 0 ? ` Until then, one fee of ${formatRupees(settings.adminFee)} a month covers every ${ADMIN_DEPARTMENT} module you pick.` : ''}</p>
              </div>
            )}
            <Department
              department={{ name: ADMIN_DEPARTMENT, modules: admin }}
              picked={picked}
              pick={plan.pick}
              disabled={disabled}
              startOpen
              priceOf={(m) => (!offer || m.included || m.blocked ? priceText(m) : bill.admin.mode === 'free' ? 'FREE' : 'In the fee')}
            />
          </section>
        )}

        <section className={s.step} aria-labelledby="mp-hosting">
          <header className={s.stepHead}><div><h2 id="mp-hosting">{hostingStep}. Database and storage</h2><p>Where your data is kept.</p></div></header>
          <div className={s.cycles} role="radiogroup" aria-labelledby="mp-hosting">
            {HOSTINGS.map((h) => {
              const amc = amcFor(settings, h);
              return (
                <label key={h} className={`${s.cycle} ${selection.hosting === h ? s.cycleOn : ''}`}>
                  <input type="radio" name="mp-hosting" checked={selection.hosting === h} onChange={() => plan.setHosting(h)} disabled={disabled} />
                  <span>
                    <strong>{HOSTING_CHOICE[h][0]}</strong>
                    <small>{HOSTING_CHOICE[h][1]}</small>
                    <small className={s.charge}>{installationText(h)}</small>
                    {amc && <small>Annual maintenance (AMC): {amcText(amc)}</small>}
                  </span>
                </label>
              );
            })}
          </div>
        </section>

        <section className={s.step} aria-labelledby="mp-size">
          <header className={s.stepHead}><div><h2 id="mp-size">{hostingStep + 1}. Users and storage</h2></div></header>
          <div className={s.fields}>
            <label className={s.field}>
              <span>Number of users</span>
              <input type="number" inputMode="numeric" min={settings.minUsers} step={1} value={plan.usersText} onChange={(e) => plan.setUsers(e.target.value)} disabled={disabled} />
              <small>
                {settings.userPricingEnabled ? `${n(bill.users.count)} × ${formatRupees(bill.users.rate)} = ${formatRupees(bill.users.total)} a month` : 'No charge per user'}
                {settings.minUsers > 1 ? ` · at least ${n(settings.minUsers)} users` : ''}
              </small>
            </label>
            {selection.hosting === 'onprem' ? (
              <div className={s.field}><span>Storage</span><strong>Your own storage</strong><small>No charge per GB</small></div>
            ) : settings.storageEnabled ? (
              <label className={s.field}>
                <span>Storage (GB)</span>
                <input type="number" inputMode="numeric" min={settings.includedStorageGb} step={1} value={plan.storageText} onChange={(e) => plan.setStorage(e.target.value)} disabled={disabled} />
                <small>
                  {n(bill.storage.chargedGb)} GB × {formatRupees(bill.storage.rate)} = {formatRupees(bill.storage.total)} a month
                  {settings.includedStorageGb ? ` · first ${n(settings.includedStorageGb)} GB included` : ''}
                </small>
              </label>
            ) : (
              <div className={s.field}><span>Storage</span><strong>{n(settings.includedStorageGb)} GB included</strong></div>
            )}
          </div>
        </section>

        <section className={s.step} aria-labelledby="mp-cycle">
          <header className={s.stepHead}><div><h2 id="mp-cycle">{hostingStep + 2}. Billing</h2></div></header>
          <div className={s.cycles} role="radiogroup" aria-labelledby="mp-cycle">
            {(['monthly', 'yearly'] as BillingCycle[]).map((c) => (
              <label key={c} className={`${s.cycle} ${selection.cycle === c ? s.cycleOn : ''}`}>
                <input type="radio" name="mp-cycle" checked={selection.cycle === c} onChange={() => plan.setCycle(c)} disabled={disabled} />
                <span>
                  <strong>{c === 'monthly' ? 'Monthly' : `Yearly${catalog.yearlyDiscountPct ? ` · ${catalog.yearlyDiscountPct}% off` : ''}`}</strong>
                  <small>
                    {c === 'monthly'
                      ? `${formatRupees(bill.monthlySubtotal)} a month + GST`
                      : `${formatRupees(bill.monthlySubtotal * 12 - bill.yearlySaving)} a year + GST${bill.yearlySaving ? ` · you save ${formatRupees(bill.yearlySaving)}` : ''}`}
                  </small>
                </span>
              </label>
            ))}
          </div>
        </section>
        {children}
        {!summary && problem && <p className={s.problem}>{problem}</p>}
      </div>

      {summary && <aside className={s.aside} id="price-summary" aria-label="Price summary">
        {summaryTop}
        <PriceSummary bill={bill} quote={quote} title={quote ? 'Quotation' : undefined} />
        {problem && <p className={s.problem}>{problem}</p>}
        {actions && <div className={s.actions}>{actions}</div>}
      </aside>}

      {summary && <a href="#price-summary" className={s.bar}>
        <span>{formatRupees(then)} <small>/ {bill.cycle === 'yearly' ? 'year' : 'month'} incl. GST{first > then ? ` · first ${formatRupees(first)}` : ''}</small></span>
        <span>See summary</span>
      </a>}
    </div>
  );
}

function priceText(m: PricedModule): string {
  if (m.included) return 'Included';
  if (m.blocked) return m.blocked;
  return m.price ? `${formatRupees(m.price)} / month` : 'Free';
}

function Department({
  department,
  picked,
  pick,
  priceOf,
  disabled,
  startOpen,
  forceOpen = false
}: {
  department: ModuleDepartment;
  picked: ReadonlySet<string>;
  pick: (keys: string[], on: boolean) => void;
  priceOf: (m: PricedModule) => string;
  disabled: boolean;
  startOpen: boolean;
  forceOpen?: boolean;
}) {
  const [openState, setOpen] = useState(startOpen);
  const open = openState || forceOpen;
  const choices = department.modules.filter((m) => !m.included && !m.blocked);
  const chosen = choices.filter((m) => picked.has(m.key)).length;
  const count = chosen + department.modules.filter((m) => m.included).length;
  const all = choices.length > 0 && chosen === choices.length;
  return (
    <div className={s.dept}>
      <div className={s.deptHead}>
        <button type="button" className={s.deptToggle} aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown size={18} className={open ? s.chevOpen : s.chev} aria-hidden="true" />
          <strong>{department.name}</strong>
          <span className={count ? s.countOn : s.count}>{n(count)} of {n(department.modules.length)}</span>
        </button>
        {choices.length > 0 && (
          <button type="button" className={s.textBtn} disabled={disabled} onClick={() => pick(choices.map((m) => m.key), !all)} aria-label={`${all ? 'Clear' : 'Select all in'} ${department.name}`}>
            {all ? 'Clear' : 'Select all'}
          </button>
        )}
      </div>
      {open && (
        <ul className={s.modules}>
          {department.modules.map((m) => {
            const on = m.included || picked.has(m.key);
            const fixed = disabled || m.included || !!m.blocked;
            return (
              <li key={m.key}>
                <label className={`${s.module} ${on ? s.moduleOn : ''} ${fixed ? s.moduleFixed : ''}`}>
                  <input type="checkbox" checked={on} disabled={fixed} onChange={(e) => pick([m.key], e.target.checked)} />
                  <span className={s.moduleText}>
                    <strong>{m.name}</strong>
                    {m.description && <small>{m.description}</small>}
                  </span>
                  <span className={s.price}>{priceOf(m)}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
