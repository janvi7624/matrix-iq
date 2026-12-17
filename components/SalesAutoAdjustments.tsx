'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { AutoAdjustment } from '@/lib/salesAutoAdjustments';
import type { WorkLinkOption } from './WorkLinkSelect';
import styles from './dailyReport.module.css';

interface Props {
  measures: string[];
  channels: string[];
  projects: WorkLinkOption[] | null;
  items: AutoAdjustment[];
  disabled?: boolean;
  onChange: (next: AutoAdjustment[]) => void;
}

export default function SalesAutoAdjustments({ measures, channels, projects, items, disabled, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ measure: measures[0] ?? '', channel: channels[0] ?? '', projectId: '', count: '1', note: '' });
  const count = Math.floor(Number(draft.count));
  const valid = !!draft.projectId && count >= 1 && count <= 999;

  function add() {
    if (!valid) return;
    const p = projects?.find((x) => x.id === draft.projectId);
    const note = draft.note.trim();
    onChange([...items, { measure: draft.measure, channel: draft.channel, projectId: draft.projectId, projectName: p?.name ?? '', count, ...(note ? { note } : {}) }]);
    setDraft((d) => ({ ...d, projectId: '', count: '1', note: '' }));
    setOpen(false);
  }

  if (disabled && !items.length) return null;

  return (
    <div className={styles.adjBox}>
      <div className={styles.adjHead}>
        <span className={styles.adjTitle}>Manual additions</span>
        {!disabled && !open && (
          <button type="button" className={styles.adjAddBtn} onClick={() => setOpen(true)}>
            <Plus size={14} /> Add
          </button>
        )}
      </div>

      {open && (
        <div className={styles.adjForm}>
          <select className={styles.adjInput} value={draft.measure} onChange={(e) => setDraft({ ...draft, measure: e.target.value })} aria-label="Measure">
            {measures.map((m) => <option key={m}>{m}</option>)}
          </select>
          <select className={styles.adjInput} value={draft.channel} onChange={(e) => setDraft({ ...draft, channel: e.target.value })} aria-label="Vertical">
            {channels.map((c) => <option key={c}>{c}</option>)}
          </select>
          <select className={`${styles.adjInput} ${styles.adjGrow}`} value={draft.projectId} onChange={(e) => setDraft({ ...draft, projectId: e.target.value })} aria-label="Sales project">
            <option value="">{projects ? 'Sales project…' : 'Loading…'}</option>
            {(projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <input className={`${styles.adjInput} ${styles.adjNum}`} type="number" min={1} max={999} value={draft.count} onChange={(e) => setDraft({ ...draft, count: e.target.value })} aria-label="Count" />
          <input className={`${styles.adjInput} ${styles.adjGrow}`} maxLength={200} placeholder="Note (optional)" value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} aria-label="Note" />
          <button type="button" className={styles.adjSave} disabled={!valid} onClick={add}>Add</button>
          <button type="button" className={styles.adjCancel} onClick={() => setOpen(false)}>Cancel</button>
        </div>
      )}

      {items.length > 0 && (
        <ul className={styles.adjList}>
          {items.map((a, i) => (
            <li key={i} className={styles.adjChip}>
              <b>+{a.count}</b> {a.measure} · {a.channel} · {a.projectName || 'Project'}
              {a.note && <span className={styles.adjNote}> — {a.note}</span>}
              {!disabled && (
                <button type="button" className={styles.adjRemove} onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Remove">
                  <X size={12} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
