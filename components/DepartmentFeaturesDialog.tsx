'use client';

import { useEffect, useMemo, useState } from 'react';
import { Save } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import CommonButton from '@/components/ui/CommonButton';
import SearchInput from '@/components/ui/SearchInput';
import { useToast } from '@/components/ui/ToastProvider';
import { refreshShellData } from '@/lib/shellDataStore';
import styles from '@/app/admin/departments/departmentsPage.module.css';

// Department Master → "Features": tick the modules this department's
// employees may see. Saved through /api/admin/departments/[id]/modules,
// which edits the same per-module department list Module Manager shows.
// Roles still apply on top; Admins and Super Admins always see everything.

interface FeatureRow {
  key: string;
  label: string;
  section: string;
  enabled: boolean;
  visible: boolean;
  allDepartments: boolean;
}

export default function DepartmentFeaturesDialog({ departmentId, departmentName, onClose }: { departmentId: string; departmentName: string; onClose: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<FeatureRow[] | null>(null);
  // Turned-off modules this department can see today — not listed, but kept as they are on save.
  const [hiddenKept, setHiddenKept] = useState<string[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState('');

  useEffect(() => {
    let alive = true;
    fetch(`/api/admin/departments/${departmentId}/modules`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!alive) return;
        if (!res.ok) {
          setError(body.error || 'Could not load features.');
          return;
        }
        const all = body.modules as FeatureRow[];
        const list = all.filter((m) => m.enabled);
        setHiddenKept(all.filter((m) => !m.enabled && m.visible).map((m) => m.key));
        setRows(list);
        setChosen(new Set(list.filter((m) => m.visible).map((m) => m.key)));
      })
      .catch(() => alive && setError('Could not load features.'));
    return () => {
      alive = false;
    };
  }, [departmentId]);

  const sections = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const map = new Map<string, FeatureRow[]>();
    for (const r of rows ?? []) {
      if (needle && !`${r.label} ${r.section}`.toLowerCase().includes(needle)) continue;
      map.set(r.section, [...(map.get(r.section) ?? []), r]);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [rows, q]);

  function toggle(key: string) {
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function setSection(list: FeatureRow[], on: boolean) {
    setChosen((prev) => {
      const next = new Set(prev);
      for (const r of list) {
        if (on) next.add(r.key);
        else next.delete(r.key);
      }
      return next;
    });
  }

  async function save() {
    if (!rows) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/departments/${departmentId}/modules`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keys: [...chosen, ...hiddenKept] })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not save.');
      const kept: string[] = body.onlyThisDepartment ?? [];
      if (kept.length) {
        toast.error(`${kept.join(', ')} ${kept.length === 1 ? 'is' : 'are'} only for ${departmentName}, so ${kept.length === 1 ? 'it was' : 'they were'} left on. Change ${kept.length === 1 ? 'it' : 'them'} in Module Manager.`);
      } else {
        toast.success(`Saved what ${departmentName} can see.`);
      }
      void refreshShellData();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  const total = rows?.length ?? 0;

  return (
    <Modal
      size="wide"
      title={`Features for ${departmentName}`}
      ariaLabel={`Features ${departmentName} employees can see`}
      onClose={onClose}
      dismissible={!saving}
      footer={
        <>
          <CommonButton variant="secondary" onClick={onClose} disabled={saving}>Cancel</CommonButton>
          <CommonButton variant="primary" leadingIcon={<Save />} onClick={save} loading={saving} loadingLabel="Saving…" disabled={!rows}>
            Save
          </CommonButton>
        </>
      }
    >
      <div className={styles.featuresBody}>
        <p className={styles.featuresHint}>
          Tick what employees in <strong>{departmentName}</strong> can see. Their role still decides the rest (Module Manager).
          Admins and Super Admins always see everything. Turned-off modules aren&apos;t listed.
        </p>
        {error && <div className={styles.featuresError}>{error}</div>}
        {!rows && !error && <p className={styles.featuresHint}>Loading…</p>}
        {rows && (
          <>
            <div className={styles.featuresToolbar}>
              <SearchInput inline value={q} onChange={setQ} placeholder="Search features…" aria-label="Search features" />
              <span className={styles.featuresCount}>
                {chosen.size} of {total} visible
              </span>
            </div>
            {sections.map(([section, list]) => {
              const on = list.filter((r) => chosen.has(r.key)).length;
              return (
                <fieldset key={section} className={styles.featuresSection}>
                  <legend className={styles.featuresLegend}>
                    {section}
                    <span className={styles.featuresCount}>{on} of {list.length}</span>
                    <button type="button" className={styles.featuresLink} onClick={() => setSection(list, on < list.length)}>
                      {on < list.length ? 'Select all' : 'Clear'}
                    </button>
                  </legend>
                  <div className={styles.featuresGrid}>
                    {list.map((r) => (
                      <label key={r.key} className={styles.featureItem}>
                        <input type="checkbox" checked={chosen.has(r.key)} onChange={() => toggle(r.key)} />
                        <span>{r.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            })}
            {!sections.length && <p className={styles.featuresHint}>No features match “{q}”.</p>}
          </>
        )}
      </div>
    </Modal>
  );
}
