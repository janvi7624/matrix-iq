'use client';

import { useMemo, useState } from 'react';
import { LayoutGrid, Lock, Search } from 'lucide-react';
import { DEFAULT_SECTION_ICON, resolveModuleIcon, sectionIconFor } from '@/lib/icons';
import { allItems, type ScreenItem, type ScreenSection } from '@/lib/platform/screenPlan';
import styles from './screenSections.module.css';

// The organization's screens, laid out like the app itself: its menu sections
// on the left, the chosen section's screens as equal tiles on the right. Used
// by the Modules tab and "Add organization". The parent decides what a switch
// does (switchScreens in screenPlan.ts).

const ALL = '';

export default function ScreenSections({
  sections,
  on,
  onSwitch,
  disabled = false,
  changed
}: {
  sections: ScreenSection[];
  on: ReadonlySet<string>;
  onSwitch: (keys: string[], turnOn: boolean, label: string) => void;
  disabled?: boolean;
  /** Screens changed but not saved yet. */
  changed?: ReadonlySet<string>;
}) {
  const [active, setActive] = useState(ALL);
  const [query, setQuery] = useState('');
  const label = useMemo(() => new Map(allItems(sections).map((i) => [i.key, i.label])), [sections]);
  const names = (keys: string[]) => keys.map((k) => label.get(k) ?? k).join(', ');

  const q = query.trim().toLowerCase();
  const matches = (i: ScreenItem) => !q || i.label.toLowerCase().includes(q) || i.tabs.some((t) => t.label.toLowerCase().includes(q));
  // A search looks through every section, whichever one is open.
  const shown = sections
    .filter((s) => q || active === ALL || s.label === active)
    .map((s) => ({ ...s, items: s.items.filter(matches) }))
    .filter((s) => s.items.length > 0);

  // Every screen the section shows in the sidebar: the switchable ones that
  // are on, plus the core ones every organization always has (no moduleKey).
  const countOf = (items: ScreenItem[]) => ({ total: items.length, on: items.filter((i) => !i.moduleKey || on.has(i.key)).length });
  const total = countOf(allItems(sections));

  const railItem = (key: string, name: string, Icon: typeof LayoutGrid, count: { on: number; total: number }, dirty: boolean) => {
    const current = !q && active === key;
    return (
      <button
        key={key || 'all'}
        type="button"
        className={`${styles.railItem} ${current ? styles.railItemActive : ''}`}
        aria-current={current ? 'true' : undefined}
        onClick={() => { setActive(key); setQuery(''); }}
      >
        <Icon size={17} aria-hidden="true" />
        <span className={styles.railName}>{name}</span>
        {dirty && <span className={styles.railDot} title="Unsaved changes" />}
        <span className={styles.railCount}>{count.on}/{count.total}</span>
      </button>
    );
  };

  const tile = (section: ScreenSection, item: ScreenItem) => {
    const Icon = (item.icon && resolveModuleIcon(item.icon)) || DEFAULT_SECTION_ICON;
    const isOn = on.has(item.key);
    const missing = isOn ? item.requires.filter((k) => !on.has(k)) : [];
    const note = missing.length
      ? `Won’t work without ${names(missing)}`
      : item.requires.length
        ? `Needs ${names(item.requires)}`
        : item.tabs.length
          ? `Includes ${item.tabs.map((t) => t.label).join(', ')}`
          : (item.note ?? '');
    return (
      <button
        key={item.key}
        type="button"
        role="switch"
        aria-checked={isOn}
        aria-label={`${section.label}: ${item.label}${note ? `. ${note}` : ''}`}
        title={note || undefined}
        disabled={disabled}
        className={`${styles.tile} ${isOn ? styles.tileOn : ''} ${changed?.has(item.key) ? styles.tileChanged : ''}`}
        onClick={() => onSwitch([item.key], !isOn, item.label)}
      >
        <span className={styles.tileIcon} aria-hidden="true"><Icon size={18} /></span>
        <span className={styles.tileText}>
          <span className={styles.tileName}>{item.label}</span>
          {note && <span className={missing.length ? styles.tileWarn : styles.tileNote}>{note}</span>}
        </span>
        <span className={styles.toggle} aria-hidden="true"><span /></span>
      </button>
    );
  };

  return (
    <div className={styles.wrap}>
      <nav className={styles.rail} aria-label="Module sections">
        <label className={styles.search}>
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            value={query}
            placeholder="Find a module"
            aria-label="Find a module"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
          />
        </label>
        <div className={styles.railList}>
          {railItem(ALL, 'All modules', LayoutGrid, total, false)}
          {sections.map((s) => railItem(s.label, s.label, sectionIconFor(s.label), countOf(s.items), s.items.some((i) => changed?.has(i.key))))}
        </div>
      </nav>

      <div className={styles.panel}>
        {shown.length === 0 && <p className={styles.empty}>No module matches “{query.trim()}”.</p>}
        {shown.map((section) => {
          const switchable = section.items.filter((i) => i.moduleKey);
          const always = section.items.filter((i) => !i.moduleKey);
          const count = countOf(section.items);
          const allOn = switchable.length > 0 && switchable.every((i) => on.has(i.key));
          return (
            <section key={section.label} className={styles.group} aria-label={section.label}>
              <header className={styles.groupHead}>
                <h3>{section.label}</h3>
                {count.total > 0 && <span className={styles.groupCount}>{count.on} of {count.total} on</span>}
                {switchable.length > 1 && (
                  <button type="button" className={styles.allBtn} disabled={disabled} onClick={() => onSwitch(switchable.map((i) => i.key), !allOn, section.label)}>
                    {allOn ? 'Turn all off' : 'Turn all on'}
                  </button>
                )}
              </header>
              {switchable.length > 0 && <div className={styles.tiles}>{switchable.map((i) => tile(section, i))}</div>}
              {always.length > 0 && (
                <p className={styles.always}>
                  <Lock size={13} aria-hidden="true" />
                  <span><strong>Always included:</strong> {always.map((i) => i.label).join(', ')}</span>
                </p>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
