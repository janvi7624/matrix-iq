'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { AnimatePresence, motion, useMotionValue, useSpring, useTransform } from 'motion/react';
import { Check, type LucideIcon } from 'lucide-react';
import type { ModuleCard } from '@/lib/landingContent';
import styles from './moduleExplorer.module.css';

// Matched to the login showcase's SCENE_MS (components/auth/LoginShowcase.tsx)
// so the two auto-rotating sections of the site move at the same pace —
// they were 6000 here against 2000 there, which read as two different
// products. The tab progress bar derives its duration from this, so the
// bar and the advance can never drift apart.
const AUTO_MS = 2000;

/**
 * Home-page "Modules" section as an interactive explorer: a tab list of
 * every module on the left, a tilting detail panel on the right that
 * animates in with Motion. Cycles on its own until the visitor picks one.
 * Full tab semantics (arrow keys, aria-selected) for keyboard users.
 */
export default function ModuleExplorer({ modules, icons, fallback }: { modules: ModuleCard[]; icons: Record<string, LucideIcon>; fallback: LucideIcon }) {
  const [index, setIndex] = useState(0);
  const [auto, setAuto] = useState(true);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const panelRef = useRef<HTMLDivElement>(null);

  // Auto-advance until the visitor interacts; paused for reduced motion.
  useEffect(() => {
    if (!auto || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = window.setTimeout(() => setIndex((i) => (i + 1) % modules.length), AUTO_MS);
    return () => window.clearTimeout(t);
  }, [auto, index, modules.length]);

  // Pointer tilt on the detail panel.
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const rx = useSpring(useTransform(my, [-0.5, 0.5], [6, -6]), { stiffness: 140, damping: 16 });
  const ry = useSpring(useTransform(mx, [-0.5, 0.5], [-8, 8]), { stiffness: 140, damping: 16 });

  const pick = (i: number) => {
    setAuto(false);
    setIndex(i);
  };
  const onKey = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = (index + d + modules.length) % modules.length;
    pick(next);
    tabs.current[next]?.focus();
  };

  const m = modules[index];
  const Icon = icons[m.icon] ?? fallback;

  return (
    <div className={styles.explorer}>
      <div className={styles.tabs} role="tablist" aria-label="MatrixIQ modules" aria-orientation="vertical" onKeyDown={onKey}>
        {modules.map((mod, i) => {
          const TabIcon = icons[mod.icon] ?? fallback;
          const on = i === index;
          return (
            <button
              key={mod.title}
              ref={(el) => { tabs.current[i] = el; }}
              type="button"
              role="tab"
              id={`mx-tab-${i}`}
              aria-selected={on}
              aria-controls="mx-panel"
              tabIndex={on ? 0 : -1}
              className={`${styles.tab} ${on ? styles.tabOn : ''}`}
              onClick={() => pick(i)}
            >
              {on && <motion.span layoutId="mx-tab-bg" className={styles.tabBg} transition={{ type: 'spring', stiffness: 380, damping: 32 }} />}
              <span className={styles.tabIcon}><TabIcon size={18} /></span>
              <span className={styles.tabText}>{mod.title}</span>
              {on && auto && (
                <motion.span key={`p-${index}`} className={styles.tabProgress} initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: AUTO_MS / 1000, ease: 'linear' }} />
              )}
            </button>
          );
        })}
      </div>

      <div
        className={styles.stage}
        onPointerMove={(e) => {
          const r = panelRef.current?.getBoundingClientRect();
          if (!r) return;
          mx.set((e.clientX - r.left) / r.width - 0.5);
          my.set((e.clientY - r.top) / r.height - 0.5);
        }}
        onPointerLeave={() => {
          mx.set(0);
          my.set(0);
        }}
      >
        <motion.div ref={panelRef} className={styles.panel} style={{ rotateX: rx, rotateY: ry }} id="mx-panel" role="tabpanel" aria-labelledby={`mx-tab-${index}`}>
          <div className={styles.panelGlow} aria-hidden />
          <AnimatePresence mode="wait">
            <motion.div
              key={m.title}
              className={styles.panelInner}
              initial={{ opacity: 0, y: 22 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -14 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className={styles.panelHead}>
                <motion.span className={`${styles.bigIcon} ${m.icon === 'sparkles' ? styles.bigIconAi : ''}`} initial={{ scale: 0.6, rotate: -12 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 14 }}>
                  <Icon size={30} />
                </motion.span>
                <span className={styles.count}>{String(index + 1).padStart(2, '0')} / {String(modules.length).padStart(2, '0')}</span>
              </div>
              <h3 className={styles.panelTitle}>{m.title}</h3>
              <p className={styles.panelBody}>{m.body}</p>
              <ul className={styles.points}>
                {m.points.map((p, i) => (
                  <motion.li key={p} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.12 + i * 0.08 }}>
                    <span className={styles.check}><Check size={14} /></span>
                    {p}
                  </motion.li>
                ))}
              </ul>
            </motion.div>
          </AnimatePresence>
        </motion.div>
      </div>
    </div>
  );
}
