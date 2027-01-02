'use client';

import { useMemo, useState } from 'react';
import { BadgeCheck, Blocks, Gift, IndianRupee, Percent, ReceiptIndianRupee, Save, Search, Users, HardDrive, Wrench } from 'lucide-react';
import { useToast } from '@/components/ui/ToastProvider';
import { ADMIN_DEPARTMENT, adminOffer, amcFor, amcText, byDepartment, type ModulePricingCatalog, type ModulePricingSettings, type PricedModule } from '@/lib/platform/modulePricing';
import { formatRupees } from '@/lib/platform/subscriptionPricing';
import { Section, StatCard, StatGrid } from './ui';
import styles from './platform.module.css';
import p from './pricingDashboard.module.css';

// Platform → Pricing. Every module, its department and its name come from the
// live module list; this page only sets prices and rules. The server checks
// and saves, and answers with the prices as they now are.

const TABS = [
  ['modules', 'Module pricing'],
  ['admin', 'Administration'],
  ['users', 'User pricing'],
  ['storage', 'Storage pricing'],
  ['installation', 'Installation & AMC'],
  ['billing', 'Billing & tax']
] as const;
type Tab = (typeof TABS)[number][0];
type Draft = Record<string, { price: string; active: boolean }>;

const draftOf = (catalog: ModulePricingCatalog): Draft =>
  Object.fromEntries(catalog.modules.filter((m) => !m.included).map((m) => [m.key, { price: m.price === null ? '' : String(m.price), active: m.status === 'active' }]));

export default function PricingDashboard({ initial, canEdit, gstRegistered }: { initial: ModulePricingCatalog; canEdit: boolean; gstRegistered: boolean }) {
  const toast = useToast();
  const [catalog, setCatalog] = useState(initial);
  const [tab, setTab] = useState<Tab>('modules');
  const [draft, setDraft] = useState<Draft>(() => draftOf(initial));
  const [form, setForm] = useState(() => formOf(initial));
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);

  const { settings } = catalog;
  const priced = catalog.modules.filter((m) => !m.included);
  const active = catalog.modules.filter((m) => m.status === 'active');
  const paid = active.filter((m) => !m.included && m.price !== null && m.price > 0).length;
  const unpriced = priced.filter((m) => m.status === 'active' && m.price === null && !(m.isAdmin && settings.adminRuleEnabled));

  const changed = useMemo(
    () =>
      catalog.modules.filter((m) => {
        const d = draft[m.key];
        if (!d) return false;
        return d.active !== (m.status === 'active') || (d.price.trim() === '' ? m.price !== null : Number(d.price) !== m.price);
      }),
    [catalog, draft]
  );
  // A module left without a price can be switched on or off only once it has one.
  const missing = changed.filter((m) => draft[m.key].price.trim() === '');

  async function save(body: unknown, done: string) {
    setBusy(true);
    try {
      const response = await fetch('/api/platform/module-pricing', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return void toast.error(data?.error || 'Could not save.');
      setCatalog(data.catalog);
      // Keep what is being typed on the other tabs.
      if ((body as { modules?: unknown }).modules) setDraft(draftOf(data.catalog));
      else setForm(formOf(data.catalog));
      toast.success(done);
    } catch {
      toast.error('Could not reach the server. Nothing was saved.');
    } finally {
      setBusy(false);
    }
  }

  const saveModules = () => save({ modules: changed.map((m) => ({ key: m.key, price: draft[m.key].price, status: draft[m.key].active ? 'active' : 'inactive' })) }, 'Module prices saved.');
  const field = (key: keyof Form) => ({ value: String(form[key]), onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })), disabled: !canEdit || busy });
  const toggle = (key: 'userPricingEnabled' | 'storageEnabled' | 'adminRuleEnabled') => ({ checked: form[key], onChange: (e: { target: { checked: boolean } }) => setForm((f) => ({ ...f, [key]: e.target.checked })), disabled: !canEdit || busy });

  const q = query.trim().toLowerCase();
  // Administration has its own tab.
  const moduleRows = catalog.modules.filter((m) => !m.isAdmin && (!q || `${m.name} ${m.department}`.toLowerCase().includes(q)));
  const table = (list: PricedModule[]) => (
    <ModuleTable modules={list} draft={draft} setDraft={setDraft} canEdit={canEdit && !busy} />
  );
  const saveBar = canEdit && changed.length > 0 && (
    <div className={p.saveBar}>
      <span>{missing.length ? `Enter a price for ${missing.map((m) => m.name).join(', ')}.` : `${changed.length} module${changed.length === 1 ? '' : 's'} changed`}</span>
      <div className={styles.rowActions}>
        <button type="button" className={styles.secondary} onClick={() => setDraft(draftOf(catalog))} disabled={busy}>Discard</button>
        <button type="button" className={styles.primary} onClick={saveModules} disabled={busy || missing.length > 0}><Save size={16} /> {busy ? 'Saving…' : 'Save prices'}</button>
      </div>
    </div>
  );
  const withGst = (v: string) => formatRupees(Math.round((Number(v) || 0) * (100 + catalog.gstRate)) / 100);
  const amc = amcFor({ ...settings, installationOnPrem: Number(form.installationOnPrem) || 0, amcPct: Number(form.amcPct) || 0, amcAfterYears: Number(form.amcAfterYears) || 0 }, 'onprem');
  const saveButton = (body: unknown, done: string) =>
    canEdit && <div className={p.formActions}><button type="button" className={styles.primary} onClick={() => save(body, done)} disabled={busy}><Save size={16} /> {busy ? 'Saving…' : 'Save'}</button></div>;

  return (
    <>
      <div className={p.summary}><StatGrid>
        <StatCard icon={Blocks} tone="brand" label="Active modules" value={active.length} hint={`of ${catalog.modules.length}`} />
        <StatCard icon={IndianRupee} tone="blue" label="Paid modules" value={paid} hint={unpriced.length ? `${unpriced.length} need a price` : undefined} />
        <StatCard icon={Gift} tone="green" label="Free modules" value={active.filter((m) => m.price === 0).length} hint="Including always-on ones" />
        <StatCard icon={Users} tone="violet" label="Price per user" value={settings.userPricingEnabled ? formatRupees(settings.userPrice) : 'Off'} hint="per month" />
        <StatCard icon={HardDrive} tone="slate" label="Price per GB" value={settings.storageEnabled ? formatRupees(settings.storagePrice) : 'Off'} hint="per month" />
        <StatCard icon={Wrench} tone="blue" label="Installation" value={formatRupees(settings.installationCloud)} hint={`${formatRupees(settings.installationOnPrem)} on-premise`} />
        <StatCard icon={Percent} tone="amber" label="Yearly discount" value={`${catalog.yearlyDiscountPct}%`} />
        <StatCard icon={ReceiptIndianRupee} tone="slate" label="GST" value={`${catalog.gstRate}%`} />
      </StatGrid></div>

      {!canEdit && <div className={styles.notice}>Only platform owners and admins can change prices. You can view them here.</div>}
      {unpriced.length > 0 && (
        <div className={styles.notice}>
          <span>Customers see “Price on request” and can’t select these until you set a price: <strong>{unpriced.map((m) => m.name).join(', ')}</strong>.</span>
        </div>
      )}

      <div className={styles.tabs} role="tablist" aria-label="Pricing">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" id={`tab-${key}`} aria-selected={tab === key} aria-controls="pricing-panel" className={`${styles.tab} ${p.tabBtn} ${tab === key ? styles.tabActive : ''}`} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>

      <div id="pricing-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className={p.panel}>
        {tab === 'modules' && (
          <>
            <label className={p.search}>
              <Search size={16} aria-hidden="true" />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search modules or departments" aria-label="Search modules or departments" />
            </label>
            {byDepartment(moduleRows).map((d) => (
              <Section key={d.name} title={d.name} description={`${d.modules.length} module${d.modules.length === 1 ? '' : 's'}`} flush>
                {table(d.modules)}
              </Section>
            ))}
            {!moduleRows.length && <p className={styles.muted}>No module matches “{query.trim()}”.</p>}
            {saveBar}
          </>
        )}

        {tab === 'admin' && (
          <>
            <Section title={`Free ${ADMIN_DEPARTMENT}`} icon={BadgeCheck} description="Compared with the monthly amount for modules, users and storage, before GST and the yearly discount. The same for monthly and yearly billing.">
              <div className={styles.form}>
                <label className={p.check}><input type="checkbox" {...toggle('adminRuleEnabled')} /> <span><strong>Use this rule</strong><small>Off: each {ADMIN_DEPARTMENT} module is charged at its own price below.</small></span></label>
                <div className={styles.field}><label htmlFor="pr-threshold">Free from (₹ per month)</label><input id="pr-threshold" type="number" min={0} step="0.01" {...field('adminThreshold')} /></div>
                <div className={styles.field}><label htmlFor="pr-fee">Fee below that (₹ per month)</label><input id="pr-fee" type="number" min={0} step="0.01" {...field('adminFee')} /><span className={styles.hint}>One fee for every {ADMIN_DEPARTMENT} module picked.</span></div>
              </div>
              {adminOffer(catalog) && <p className={p.preview}>Customers read: “{adminOffer(catalog)}”</p>}
              {saveButton({ settings: { adminRuleEnabled: form.adminRuleEnabled, adminThreshold: form.adminThreshold, adminFee: form.adminFee } }, 'Administration rule saved.')}
            </Section>
            <Section title={`${ADMIN_DEPARTMENT} modules`} description={settings.adminRuleEnabled ? 'Their own prices are used only when the rule is off.' : 'Charged at these prices.'} flush>
              {table(catalog.modules.filter((m) => m.isAdmin))}
            </Section>
            {saveBar}
          </>
        )}

        {tab === 'users' && (
          <Section title="User pricing" icon={Users} description="Charged for every user, every month.">
            <div className={styles.form}>
              <label className={p.check}><input type="checkbox" {...toggle('userPricingEnabled')} /> <span><strong>Charge per user</strong><small>Off: any number of users costs nothing extra.</small></span></label>
              <div className={styles.field}><label htmlFor="pr-user">Price per user (₹ per month)</label><input id="pr-user" type="number" min={0} step="0.01" {...field('userPrice')} /></div>
              <div className={styles.field}><label htmlFor="pr-min">Minimum users</label><input id="pr-min" type="number" min={1} step={1} {...field('minUsers')} /></div>
            </div>
            <p className={p.preview}>10 users = {formatRupees(form.userPricingEnabled ? 10 * (Number(form.userPrice) || 0) : 0)} a month</p>
            {saveButton({ settings: { userPricingEnabled: form.userPricingEnabled, userPrice: form.userPrice, minUsers: form.minUsers } }, 'User pricing saved.')}
          </Section>
        )}

        {tab === 'storage' && (
          <Section title="Storage pricing" icon={HardDrive} description="Charged for every GB above the included storage, every month.">
            <div className={styles.form}>
              <label className={p.check}><input type="checkbox" {...toggle('storageEnabled')} /> <span><strong>Sell extra storage</strong><small>Off: everyone gets the included storage only.</small></span></label>
              <div className={styles.field}><label htmlFor="pr-gb">Price per GB (₹ per month)</label><input id="pr-gb" type="number" min={0} step="0.01" {...field('storagePrice')} /></div>
              <div className={styles.field}><label htmlFor="pr-inc">Included storage (GB)</label><input id="pr-inc" type="number" min={0} step={1} {...field('includedStorageGb')} /><span className={styles.hint}>Free with every subscription.</span></div>
            </div>
            <p className={p.preview}>50 GB = {formatRupees(form.storageEnabled ? Math.max(0, 50 - (Number(form.includedStorageGb) || 0)) * (Number(form.storagePrice) || 0) : 0)} a month</p>
            {saveButton({ settings: { storageEnabled: form.storageEnabled, storagePrice: form.storagePrice, includedStorageGb: form.includedStorageGb } }, 'Storage pricing saved.')}
          </Section>
        )}

        {tab === 'installation' && (
          <Section title="Installation & AMC" icon={Wrench} description="Installation is charged once to a new organization, on its first subscription invoice. Organizations that already run are not charged, unless they move to their own database and storage. Enter amounts before GST.">
            <div className={styles.form}>
              <div className={styles.field}><label htmlFor="pr-inst">On the MatrixIQ cloud (₹, one time)</label><input id="pr-inst" type="number" min={0} step="0.01" {...field('installationCloud')} /><span className={styles.hint}>{withGst(form.installationCloud)} with {catalog.gstRate}% GST. 0 = no charge.</span></div>
              <div className={styles.field}><label htmlFor="pr-inst-own">With own database and storage (₹, one time)</label><input id="pr-inst-own" type="number" min={0} step="0.01" {...field('installationOnPrem')} /><span className={styles.hint}>{withGst(form.installationOnPrem)} with {catalog.gstRate}% GST. Charged instead of the cloud amount; the customer then pays no storage.</span></div>
              <div className={styles.field}><label htmlFor="pr-amc">AMC (% of that installation, per year)</label><input id="pr-amc" type="number" min={0} max={100} step="0.01" {...field('amcPct')} /><span className={styles.hint}>Annual maintenance, only with own database and storage. 0 = none.</span></div>
              <div className={styles.field}><label htmlFor="pr-amc-years">AMC starts after (years)</label><input id="pr-amc-years" type="number" min={0} max={20} step={1} {...field('amcAfterYears')} /></div>
            </div>
            {amc && <p className={p.preview}>Customers read: “Annual maintenance (AMC): {amcText(amc)}”. It is not invoiced automatically: make a Maintenance invoice under Billing &amp; invoices when it is due.</p>}
            {saveButton({ settings: { installationCloud: form.installationCloud, installationOnPrem: form.installationOnPrem, amcPct: form.amcPct, amcAfterYears: form.amcAfterYears } }, 'Installation and AMC saved.')}
          </Section>
        )}

        {tab === 'billing' && (
          <Section title="Billing & tax" icon={Percent} description="Also used for invoices. Existing subscriptions keep the yearly discount they were agreed at.">
            <div className={styles.form}>
              <div className={styles.field}><label htmlFor="pr-year">Yearly discount (%)</label><input id="pr-year" type="number" min={0} max={90} step="0.01" {...field('yearlyDiscountPct')} /><span className={styles.hint}>Taken off 12 months when a customer pays yearly.</span></div>
              <div className={styles.field}><label htmlFor="pr-gst">GST (%)</label><input id="pr-gst" type="number" min={0} max={28} step="0.01" {...field('gstRate')} /><span className={styles.hint}>Added after every discount.</span></div>
            </div>
            {!gstRegistered && <p className={p.warn}>Your seller GSTIN is not filled in, so invoices carry no GST yet, while the pricing page shows {catalog.gstRate}%. Add the GSTIN under Billing &amp; invoices before you issue invoices.</p>}
            {saveButton({ yearlyDiscountPct: form.yearlyDiscountPct, gstRate: form.gstRate }, 'Billing and tax saved.')}
          </Section>
        )}
      </div>
    </>
  );
}

type Form = { [K in keyof ModulePricingSettings]: ModulePricingSettings[K] extends boolean ? boolean : string } & { yearlyDiscountPct: string; gstRate: string };

function formOf(c: ModulePricingCatalog): Form {
  const s = c.settings;
  return {
    userPricingEnabled: s.userPricingEnabled,
    userPrice: String(s.userPrice),
    minUsers: String(s.minUsers),
    storageEnabled: s.storageEnabled,
    storagePrice: String(s.storagePrice),
    includedStorageGb: String(s.includedStorageGb),
    adminRuleEnabled: s.adminRuleEnabled,
    adminThreshold: String(s.adminThreshold),
    adminFee: String(s.adminFee),
    installationCloud: String(s.installationCloud),
    installationOnPrem: String(s.installationOnPrem),
    amcPct: String(s.amcPct),
    amcAfterYears: String(s.amcAfterYears),
    yearlyDiscountPct: String(c.yearlyDiscountPct),
    gstRate: String(c.gstRate)
  };
}

function ModuleTable({ modules, draft, setDraft, canEdit }: { modules: PricedModule[]; draft: Draft; setDraft: (next: (d: Draft) => Draft) => void; canEdit: boolean }) {
  const patch = (key: string, value: Partial<Draft[string]>) => setDraft((d) => ({ ...d, [key]: { ...d[key], ...value } }));
  return (
    <table className={`${styles.table} ${p.table}`}>
      <thead><tr><th>Module</th><th>Department</th><th>Price / month (₹)</th><th>Status</th><th>Last changed</th></tr></thead>
      <tbody>
        {modules.map((m) => {
          const d = draft[m.key];
          return (
            <tr key={m.key}>
              <td><strong>{m.name}</strong>{m.description && <div className={styles.muted}>{m.description}</div>}</td>
              <td>{m.department}</td>
              <td>
                {d ? (
                  <input className={p.price} type="number" min={0} step="0.01" value={d.price} placeholder="Set price" aria-label={`Price of ${m.name}`} disabled={!canEdit} onChange={(e) => patch(m.key, { price: e.target.value })} />
                ) : (
                  <span className={styles.muted}>Free</span>
                )}
              </td>
              <td>
                {d ? (
                  <label className={p.status}><input type="checkbox" checked={d.active} disabled={!canEdit} onChange={(e) => patch(m.key, { active: e.target.checked })} /> {d.active ? 'Active' : 'Inactive'}</label>
                ) : (
                  <span className={styles.muted}>Always on</span>
                )}
              </td>
              <td className={styles.muted}>{m.updatedAt ? <>{new Date(m.updatedAt).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' })}<div>{m.updatedBy}</div></> : '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
