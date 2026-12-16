'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Package, Plus, Trash2, UserRound } from 'lucide-react';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import Dropdown, { DropdownOption } from './ui/Dropdown';
import PageBackButton from './ui/PageBackButton';
import ErrorState from './ui/ErrorState';
import { SkeletonForm } from './ui/Skeleton';
import { useToast } from './ui/ToastProvider';
import s from './hrAssets.module.css';
import rd from './tmsRecordDetail.module.css';
import { AssetLineFields, EmployeeFacts, api, employeeLabel, errorText, linePayload, newLine, today, type LineForm } from './hrAssetForm';
import type { AssetEmployee, AssetMasterItem } from '@/lib/assetShared';

// HR → Assets Management → Assign assets, as a full page (/hr/assets/new) —
// the same way the other modules' Add forms open. Issues one or more assets
// to one employee, then goes back to the list.

const LIST_ROUTE = '/hr/assets';

export default function HrAssetAssignForm({ initialEmployeeId }: { initialEmployeeId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [employees, setEmployees] = useState<AssetEmployee[]>([]);
  const [master, setMaster] = useState<AssetMasterItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [employeeId, setEmployeeId] = useState(initialEmployeeId);
  const [lines, setLines] = useState<LineForm[]>(() => [newLine()]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api<AssetEmployee[]>('/api/hr/assets/employees'), api<AssetMasterItem[]>('/api/hr/assets/master')])
      .then(([emps, mst]) => {
        if (cancelled) return;
        setEmployees(emps);
        setMaster(mst);
        setLoadError('');
        // A stale ?employee= (someone since removed) just leaves the picker empty.
        setEmployeeId((id) => (id && emps.some((e) => e.id === id) ? id : ''));
      })
      .catch((e) => {
        if (!cancelled) setLoadError(errorText(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const employeeOptions: DropdownOption[] = useMemo(
    () => employees.map((e) => ({ value: e.id, label: employeeLabel(e), description: [e.designation, e.department].filter(Boolean).join(' · ') })),
    [employees]
  );
  const activeMaster = useMemo(() => master.filter((m) => m.is_active), [master]);
  const employee = employees.find((e) => e.id === employeeId);

  const updateLine = (key: string, patch: Partial<LineForm>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const addLine = () => setLines((ls) => [...ls, newLine({ issueDate: ls[ls.length - 1]?.issueDate || today() })]);
  const removeLine = (key: string) => setLines((ls) => ls.filter((l) => l.key !== key));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!employeeId) return toast.error('Choose an employee');
    if (lines.some((l) => !l.assetMasterId)) return toast.error('Choose the asset description for every asset');
    setSaving(true);
    try {
      await api('/api/hr/assets', { method: 'POST', body: JSON.stringify({ employeeId, items: lines.map(linePayload) }) });
      toast.success(lines.length > 1 ? `${lines.length} assets assigned` : 'Asset assigned');
      router.push(LIST_ROUTE);
    } catch (err) {
      toast.error(errorText(err));
      setSaving(false);
    }
  }

  return (
    <AppShell title="Assign assets" subtitle="Issue one or more company assets to an employee">
      <div className={rd.topBar}>
        <PageBackButton fallbackRoute={LIST_ROUTE} label="Back to assets" />
      </div>

      {loading ? (
        <SkeletonForm fields={8} />
      ) : loadError ? (
        <ErrorState
          message={loadError}
          onRetry={() => {
            setLoading(true);
            setReloadTick((t) => t + 1);
          }}
        />
      ) : (
        <form onSubmit={submit} className={s.page}>
          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>
              <UserRound size={16} aria-hidden="true" /> Employee
            </h3>
            <div className={s.grid}>
              <label className={s.field}>
                <span>Employee ID *</span>
                <Dropdown value={employeeId} onChange={setEmployeeId} options={employeeOptions} placeholder="Select employee…" searchable fullWidth required />
              </label>
            </div>
            <EmployeeFacts employee={employee} />
          </section>

          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>
              <Package size={16} aria-hidden="true" /> Assets
            </h3>
            {!activeMaster.length && <div className={s.notice}>The Assets Master has no active assets you can issue. Ask an admin or the HR Manager to add them.</div>}
            {lines.map((line, i) => (
              <div key={line.key} className={s.assetLine}>
                <div className={s.assetLineHead}>
                  <span>Asset {i + 1}</span>
                  {lines.length > 1 && (
                    <CommonButton variant="ghost" size="sm" iconOnly aria-label={`Remove asset ${i + 1}`} title="Remove" onClick={() => removeLine(line.key)}>
                      <Trash2 />
                    </CommonButton>
                  )}
                </div>
                <AssetLineFields line={line} master={activeMaster} onChange={(patch) => updateLine(line.key, patch)} handoverHint="Leave empty while the employee has it." />
              </div>
            ))}
            <div>
              <CommonButton variant="secondary" size="sm" leadingIcon={<Plus />} onClick={addLine}>
                Add another asset
              </CommonButton>
            </div>
          </section>

          <div className={s.pageActions}>
            <CommonButton variant="secondary" onClick={() => router.push(LIST_ROUTE)} disabled={saving}>
              Cancel
            </CommonButton>
            <CommonButton type="submit" variant="primary" leadingIcon={<Check />} loading={saving} loadingLabel="Saving…" disabled={!activeMaster.length}>
              {lines.length > 1 ? `Assign ${lines.length} assets` : 'Assign asset'}
            </CommonButton>
          </div>
        </form>
      )}
    </AppShell>
  );
}
