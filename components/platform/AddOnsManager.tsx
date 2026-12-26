'use client';

import { useMemo, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import Select from '@/components/ui/Select';
import FilterBar from '@/components/ui/FilterBar';
import SearchInput from '@/components/ui/SearchInput';
import Dropdown from '@/components/ui/Dropdown';
import Input from '@/components/ui/Input';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/ToastProvider';
import type { ModuleKey } from '@/lib/plans';
import { DEFAULT_FEATURE_PRICES, tierMultiplier, type MultiplierTier } from '@/lib/platform/subscriptionPricing';
import {
  ADDON_CHARGE_LABEL,
  CUSTOM_ADDON_PREFIX,
  addOnMonthly,
  listAddOns,
  marginOnCost,
  type AddOnCatalog,
  type AddOnCharge,
  type AddOnItem,
  type CustomAddOn,
  type PricingModel
} from '@/lib/platform/pricingShared';
import styles from './platform.module.css';

// Platform → Plans → Add-ons. Every feature not in a plan can be sold on top
// of it at a monthly base price × the employee multiplier (Billing rules), and
// more add-ons (storage, support, onboarding…) can be made here. Prices here
// are list prices: an organization keeps the price it agreed to until renewed.

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const per = (i: Pick<AddOnItem, 'charge'>) => (i.charge === 'perEmployee' ? '/ employee / month' : '/ month');
const costPer = (i: Pick<AddOnItem, 'charge'> & { kind: string }) => (i.kind !== 'feature' && i.charge === 'perEmployee' ? '/ employee / month' : '/ month');

interface EditState {
  key: string | null; // null = new custom add-on
  kind: 'feature' | 'custom';
  name: string;
  description: string;
  charge: AddOnCharge;
  cost: string;
  price: string;
  active: boolean;
}

export default function AddOnsManager({
  initialModel,
  initialCatalog,
  tiers,
  canEdit
}: {
  initialModel: PricingModel;
  initialCatalog: AddOnCatalog;
  tiers: MultiplierTier[];
  canEdit: boolean;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [model, setModel] = useState(initialModel);
  const [catalog, setCatalog] = useState(initialCatalog);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [show, setShow] = useState<'all' | 'feature' | 'custom' | 'off'>('all');
  const [employees, setEmployees] = useState('25');

  const items = useMemo(() => listAddOns(model, catalog), [model, catalog]);
  const shown = items.filter((i) => {
    if (show === 'feature' && i.kind !== 'feature') return false;
    if (show === 'custom' && i.kind !== 'custom') return false;
    if (show === 'off' && i.active) return false;
    const q = query.trim().toLowerCase();
    return !q || `${i.name} ${i.description} ${i.group}`.toLowerCase().includes(q);
  });
  const n = Math.max(0, Math.floor(Number(employees) || 0));
  const tier = tierMultiplier(tiers, n);

  async function persist(next: AddOnCatalog, featureCosts?: PricingModel['featureCosts']): Promise<boolean> {
    setBusy(true);
    const response = await fetch('/api/platform/add-ons', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ catalog: next, featureCosts })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      toast.error(data?.error || 'Could not save the add-ons.');
      return false;
    }
    setCatalog(data.catalog);
    setModel(data.model);
    return true;
  }

  function openEdit(item: AddOnItem) {
    // Module Master add-ons are priced in the Module Master, and never listed here.
    if (item.kind === 'module') return;
    const custom = item.kind === 'custom' ? catalog.custom.find((c) => `${CUSTOM_ADDON_PREFIX}${c.id}` === item.key) : null;
    setEdit({
      key: item.key,
      kind: item.kind,
      name: item.name,
      description: item.description,
      charge: item.charge,
      cost: item.kind === 'feature' ? (model.featureCosts[item.key as ModuleKey] ?? '').toString() : String(custom?.costInr ?? 0),
      price: item.autoPrice ? '' : String(item.unitPrice),
      active: item.active
    });
  }

  const openNew = () => setEdit({ key: null, kind: 'custom', name: '', description: '', charge: 'tiered', cost: '', price: '', active: true });

  async function saveEdit() {
    if (!edit) return;
    let ok: boolean;
    if (edit.kind === 'feature') {
      const key = edit.key as ModuleKey;
      const features = { ...catalog.features, [key]: { priceMonthly: edit.price === '' ? null : Number(edit.price), active: edit.active } };
      const featureCosts = { ...model.featureCosts };
      if (edit.cost === '') delete featureCosts[key];
      else featureCosts[key] = Number(edit.cost);
      ok = await persist({ ...catalog, features }, featureCosts);
    } else {
      const entry: CustomAddOn = {
        id: edit.key ? edit.key.slice(CUSTOM_ADDON_PREFIX.length) : '',
        name: edit.name,
        description: edit.description,
        charge: edit.charge,
        costInr: Number(edit.cost),
        priceInr: edit.price === '' ? null : Number(edit.price),
        active: edit.active
      };
      const custom = edit.key ? catalog.custom.map((c) => (`${CUSTOM_ADDON_PREFIX}${c.id}` === edit.key ? entry : c)) : [...catalog.custom, entry];
      ok = await persist({ ...catalog, custom });
    }
    if (ok) {
      toast.success(edit.key ? 'Add-on saved.' : 'Add-on added.');
      setEdit(null);
    }
  }

  async function remove(item: AddOnItem) {
    const yes = await confirm({
      title: `Delete ${item.name}?`,
      message: 'It can no longer be added to an organization. Organizations that already pay for it keep it at their price until you change their plan.',
      confirmLabel: 'Delete add-on',
      danger: true
    });
    if (!yes) return;
    if (await persist({ ...catalog, custom: catalog.custom.filter((c) => `${CUSTOM_ADDON_PREFIX}${c.id}` !== item.key) })) toast.success('Add-on deleted.');
  }

  async function toggle(item: AddOnItem) {
    if (item.kind === 'feature') {
      const key = item.key as ModuleKey;
      if (!item.priced) {
        toast.error(`${item.name} has no price yet. Edit it and set a monthly price first.`);
        return;
      }
      await persist({ ...catalog, features: { ...catalog.features, [key]: { ...catalog.features[key], active: !item.active } } });
    } else {
      await persist({ ...catalog, custom: catalog.custom.map((c) => (`${CUSTOM_ADDON_PREFIX}${c.id}` === item.key ? { ...c, active: !c.active } : c)) });
    }
  }

  // Live figures in the dialog: what it costs and earns for the employees above.
  const editListPrice = edit?.kind === 'feature' ? DEFAULT_FEATURE_PRICES[edit.key as ModuleKey] ?? null : null;
  const editUnitCost = edit ? (edit.cost === '' && edit.kind === 'feature' ? model.featureMonthlyInr : Number(edit.cost) || 0) : 0;
  const editUnitPrice = edit
    ? edit.price === ''
      ? edit.kind === 'feature'
        ? editListPrice ?? 0
        : editUnitCost * (1 + model.marginPct / 100)
      : Number(edit.price) || 0
    : 0;
  const editMonthly = edit ? addOnMonthly({ kind: edit.kind, charge: edit.charge, unitCost: editUnitCost, unitPrice: editUnitPrice }, n, 1, tiers) : null;

  return (
    <section className={styles.sectionCard}>
      <div className={styles.sectionHead}>
        <FilterBar className={styles.filterBar}>
          <SearchInput value={query} onChange={setQuery} placeholder="Search add-ons" aria-label="Search add-ons" />
          <Dropdown
            value={show}
            onChange={(v) => setShow((v || 'all') as typeof show)}
            clearable={false}
            label="Show"
            ariaLabel="Which add-ons"
            options={[
              { value: 'all', label: 'All add-ons', count: items.length },
              { value: 'feature', label: 'Features', count: items.filter((i) => i.kind === 'feature').length },
              { value: 'custom', label: 'Other add-ons', count: items.filter((i) => i.kind === 'custom').length },
              { value: 'off', label: 'Not offered', count: items.filter((i) => !i.active).length }
            ]}
          />
          <label className={styles.inlineRow} style={{ gap: 6 }}>
            <span className={styles.muted}>Monthly for</span>
            <Input auto value={employees} onChange={(e) => setEmployees(e.target.value)} inputMode="numeric" style={{ width: 80 }} aria-label="Employees for the monthly figure" />
            <span className={styles.muted}>employees</span>
          </label>
        </FilterBar>
        {canEdit && <button type="button" className={styles.primary} onClick={openNew}><Plus size={16} /> New add-on</button>}
      </div>

      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Add-on</th>
              <th>Charged</th>
              <th className={styles.num}>Max cost</th>
              <th className={styles.num}>Price</th>
              <th className={styles.num}>Margin</th>
              <th className={styles.num}>Monthly for {n}<div className={styles.muted}>{tier.label}</div></th>
              <th>Status</th>
              {canEdit && <th className={styles.actionsCell} aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={8} className={styles.muted}>No add-ons match.</td></tr>}
            {shown.map((i) => {
              const month = addOnMonthly(i, n, 1, tiers);
              const m = i.priced === false ? null : marginOnCost(month.price, month.maxCost);
              const monthly = month.price;
              return (
                <tr key={i.key} className={i.active ? undefined : styles.rowDeleted}>
                  <td>
                    <strong>{i.name}</strong>
                    <div className={styles.muted}>{i.group}{i.description ? ` · ${i.description}` : ''}</div>
                  </td>
                  <td>{ADDON_CHARGE_LABEL[i.charge]}</td>
                  <td className={styles.num}>{inr(month.maxCost)}<div className={styles.muted}>{inr(i.unitCost)} {costPer(i)}</div></td>
                  <td className={styles.num}>
                    {i.priced === false ? <span className={styles.muted}>Not priced</span> : <strong>{inr(i.unitPrice)}{i.priceFrom ? '+' : ''}</strong>}
                    <div className={styles.muted}>
                      {i.priced === false ? 'in every plan' : i.kind === 'feature' ? (i.autoPrice ? 'list price' : 'set by you') : i.autoPrice ? `cost + ${model.marginPct}%` : 'set by you'} {per(i)}
                    </div>
                  </td>
                  <td className={`${styles.num} ${m !== null && m < model.marginPct ? styles.negative : ''}`}>{m === null ? '—' : `${Math.round(m)}%`}</td>
                  <td className={styles.num}>
                    {i.priced === false ? '—' : inr(monthly)}
                    {i.charge === 'tiered' && i.priced !== false && <div className={styles.muted}>× {tier.multiplier ?? 'quote'}</div>}
                  </td>
                  <td><span className={`${styles.badge} ${i.active ? styles.badge_active : styles.badge_cancelled}`}>{i.active ? 'Offered' : 'Not offered'}</span></td>
                  {canEdit && (
                    <td className={styles.actionsCell}>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        <button type="button" className={styles.smallBtn} onClick={() => toggle(i)} disabled={busy}>{i.active ? 'Stop offering' : 'Offer'}</button>
                        <button type="button" className={styles.iconBtn} onClick={() => openEdit(i)} disabled={busy} aria-label={`Edit ${i.name}`} title="Edit"><Pencil size={15} /></button>
                        {i.kind === 'custom' && (
                          <button type="button" className={`${styles.iconBtn} ${styles.iconBtnDanger}`} onClick={() => remove(i)} disabled={busy} aria-label={`Delete ${i.name}`} title="Delete"><Trash2 size={15} /></button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {edit && (
        <Modal
          title={edit.key ? `Edit ${edit.name || 'add-on'}` : 'New add-on'}
          ariaLabel="Edit add-on"
          onClose={() => setEdit(null)}
          dismissible={!busy}
          footer={
            <>
              <button type="button" className={styles.secondary} onClick={() => setEdit(null)} disabled={busy}>Cancel</button>
              <button type="button" className={styles.primary} onClick={saveEdit} disabled={busy || (edit.kind === 'custom' && (!edit.name.trim() || edit.cost === ''))}>
                {busy ? 'Saving…' : edit.key ? 'Save' : 'Add'}
              </button>
            </>
          }
        >
          <div className={styles.form}>
            {edit.kind === 'custom' ? (
              <>
                <div className={`${styles.field} ${styles.fieldWide}`}>
                  <label htmlFor="ao-name">Name</label>
                  <input id="ao-name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Extra 50 GB storage" autoFocus />
                </div>
                <div className={`${styles.field} ${styles.fieldWide}`}>
                  <label htmlFor="ao-desc">Description</label>
                  <input id="ao-desc" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} placeholder="Shown to you when adding it to an organization" />
                </div>
                <div className={`${styles.field} ${styles.fieldWide}`}>
                  <label>Charged</label>
                  <Select value={edit.charge} onChange={(e) => setEdit({ ...edit, charge: e.target.value as EditState['charge'] })}>
                    <option value="tiered">Base price per month × employee multiplier</option>
                    <option value="flat">Flat amount per month</option>
                    <option value="perEmployee">Per employee per month</option>
                  </Select>
                </div>
              </>
            ) : (
              <p className={`${styles.hint} ${styles.fieldWide}`} style={{ margin: 0 }}>{edit.description}</p>
            )}
            <div className={styles.field}>
              <label htmlFor="ao-cost">Max cost, ₹ {costPer(edit)}</label>
              <input
                id="ao-cost"
                inputMode="decimal"
                value={edit.cost}
                onChange={(e) => setEdit({ ...edit, cost: e.target.value })}
                placeholder={edit.kind === 'feature' ? String(model.featureMonthlyInr) : '0'}
              />
              <span className={styles.hint}>{edit.kind === 'feature' ? `Empty = the cost per feature in the pricing model (₹${model.featureMonthlyInr}).` : 'What it costs us.'}</span>
            </div>
            <div className={styles.field}>
              <label htmlFor="ao-price">Price, ₹ {per(edit)}</label>
              <input
                id="ao-price"
                inputMode="decimal"
                value={edit.price}
                onChange={(e) => setEdit({ ...edit, price: e.target.value })}
                placeholder={edit.kind === 'feature' ? (editListPrice === null ? 'Not sold alone' : String(editListPrice)) : String(Math.round(editUnitCost * (1 + model.marginPct / 100) * 100) / 100)}
              />
              <span className={styles.hint}>
                {edit.kind === 'feature'
                  ? editListPrice === null
                    ? 'In every plan: set a price to sell it to custom plans.'
                    : `Empty = list price ₹${editListPrice.toLocaleString('en-IN')}. Multiplied by the employee multiplier.`
                  : `Empty = cost + ${model.marginPct}% margin.`}
              </span>
            </div>
            <label className={`${styles.checkLine} ${styles.fieldWide}`}>
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Offer this add-on to organizations
            </label>
            <div className={`${styles.quoteBox}`}>
              <div className={styles.quoteRows}>
                <span>For {n} employees</span><span>{tier.label}{edit.charge === 'tiered' ? ` · × ${tier.multiplier ?? 'quote'}` : ''}</span>
                <span>Max cost / month</span><span>{inr(editMonthly?.maxCost ?? 0)}</span>
                <span>Price / month</span><span><strong>{inr(editMonthly?.price ?? 0)}</strong></span>
                <span>Margin</span><span>{editMonthly && editMonthly.maxCost > 0 ? `${Math.round(((editMonthly.price - editMonthly.maxCost) / editMonthly.maxCost) * 100)}%` : '—'}</span>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
