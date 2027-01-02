'use client';

import { useMemo, useState } from 'react';
import { pickModules, priceModules, type Hosting, type ModuleBill, type ModulePricingCatalog, type ModuleSelection } from '@/lib/platform/modulePricing';
import type { BillingCycle, PriceDiscount } from '@/lib/platform/subscriptionPricing';

// What somebody is picking in <ModulePlanBuilder>, and its price. The price is
// worked out by the same function the server uses on submit.

export interface ModulePlan {
  catalog: ModulePricingCatalog;
  selection: ModuleSelection;
  bill: ModuleBill;
  /** Hostings the organization already has: their installation is not charged again. */
  installed: readonly Hosting[];
  /** Why it can't be submitted yet; '' when it can. */
  problem: string;
  /** Says which other modules changed with the last pick. */
  notice: string;
  usersText: string;
  storageText: string;
  setUsers: (text: string) => void;
  setStorage: (text: string) => void;
  setCycle: (cycle: BillingCycle) => void;
  setHosting: (hosting: Hosting) => void;
  pick: (keys: string[], on: boolean) => void;
  clear: () => void;
}

const wholeNumber = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : NaN);
/** One array for every render, so the price is not worked out again for nothing. */
const NOTHING_INSTALLED: readonly Hosting[] = [];

export function useModulePlan(catalog: ModulePricingCatalog, initial: Partial<ModuleSelection> = {}, discount: PriceDiscount | null = null, installed: readonly Hosting[] = NOTHING_INSTALLED): ModulePlan {
  const { settings } = catalog;
  // Only what can still be picked, with what it needs.
  const [modules, setModules] = useState<string[]>(() => pickModules(catalog, [], initial.modules ?? [], true).next);
  const [usersText, setUsers] = useState(String(Math.max(initial.users ?? 10, settings.minUsers)));
  const [hosting, setHosting] = useState<Hosting>(initial.hosting ?? 'cloud');
  // A selection with its own storage has no GB to start from.
  const [storageText, setStorage] = useState(String(Math.max((initial.hosting === 'onprem' ? null : initial.storageGb) ?? 10, settings.includedStorageGb)));
  const [cycle, setCycle] = useState<BillingCycle>(initial.cycle ?? 'monthly');
  const [notice, setNotice] = useState('');

  const users = wholeNumber(usersText);
  const storage = wholeNumber(storageText);
  const selection = useMemo<ModuleSelection>(
    () => ({ modules, users: Number.isFinite(users) ? users : settings.minUsers, storageGb: hosting === 'onprem' ? 0 : Number.isFinite(storage) ? storage : settings.includedStorageGb, cycle, hosting }),
    [modules, users, storage, cycle, hosting, settings]
  );
  const bill = useMemo(() => priceModules(catalog, selection, discount, installed), [catalog, selection, discount, installed]);

  const problem = !modules.length
    ? 'Choose at least one module.'
    : !Number.isFinite(users) || users < settings.minUsers
      ? `Enter ${settings.minUsers.toLocaleString('en-IN')} or more users.`
      : hosting === 'cloud' && settings.storageEnabled && !Number.isFinite(storage)
        ? 'Enter the storage in whole GB.'
        : '';

  return {
    catalog,
    selection,
    bill,
    installed,
    problem,
    notice,
    usersText,
    storageText,
    setUsers,
    setStorage,
    setCycle,
    setHosting,
    pick(keys, on) {
      const { next, also } = pickModules(catalog, modules, keys, on);
      setModules(next);
      const names = also.map((m) => m.name).join(', ');
      setNotice(also.length ? (on ? `Also added, because your choice needs it: ${names}.` : `Also removed, because it can’t work without your choice: ${names}.`) : '');
    },
    clear() {
      setModules([]);
      setNotice('');
    }
  };
}
