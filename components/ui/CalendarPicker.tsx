'use client';

import { KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import styles from './calendarPicker.module.css';

// One calendar for every <input type="date"> — and <input type="month">,
// which opens straight on the month grid and writes yyyy-mm — in the app.
//
// Mounted once from AppProviders, like ResponsiveTables / AutoGrowTextareas:
// it listens for clicks on ANY date input and opens this calendar under it,
// instead of the browser's own picker. Nothing at the call sites changes —
// the input stays the source of truth (typing a date still works), min/max
// are honoured, and a pick is written back through the native value setter
// plus an `input` event, which is exactly what React's onChange listens to.
//
// Touch devices keep the native picker (it is the better phone UI), and any
// input can opt out with data-native-picker.

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PANEL_W = 320;
const PANEL_H = 420;

const pad = (n: number) => String(n).padStart(2, '0');
const toIso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
function todayIso(): string {
  const t = new Date();
  return toIso(t.getFullYear(), t.getMonth(), t.getDate());
}
function parseIso(v: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || '');
  return m ? { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) } : null;
}

const MONTH_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function monthIndex(word: string): number {
  const w = word.slice(0, 3).toLowerCase();
  return MONTH_KEYS.indexOf(w);
}

function fromDate(d: Date): string {
  return toIso(d.getFullYear(), d.getMonth(), d.getDate());
}

function validIso(y: number, m: number, d: number): string | null {
  const dt = new Date(y, m, d);
  return dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d ? toIso(y, m, d) : null;
}

/**
 * Turns what someone types into a date. Understands:
 *   today · tomorrow · yesterday · tmr · tod
 *   +3 · -2 · +2w · -1m · in 5 days · 3 days ago · 2 weeks ago
 *   mon / next friday / last tue
 *   15 · 15 jan · jan 15 · 15 jan 2027 · 15/01 · 15/01/2026 · 15-1-26 · 2026-01-15
 *   end of month · start of month · eom · som
 */
export function parseTypedDate(raw: string, base: Date = new Date()): string | null {
  const q = raw.trim().toLowerCase().replace(/\s+/g, ' ').replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/,/g, ' ').trim();
  if (!q) return null;
  const y0 = base.getFullYear();
  const m0 = base.getMonth();
  const d0 = base.getDate();
  const add = (days: number) => fromDate(new Date(y0, m0, d0 + days));

  if (/^(today|tod|now)$/.test(q)) return add(0);
  if (/^(tomorrow|tmr|tmrw|tom)$/.test(q)) return add(1);
  if (/^(yesterday|yday|yest)$/.test(q)) return add(-1);
  if (/^(eom|end of (the )?month)$/.test(q)) return fromDate(new Date(y0, m0 + 1, 0));
  if (/^(som|start of (the )?month)$/.test(q)) return fromDate(new Date(y0, m0, 1));
  if (/^(next month)$/.test(q)) return fromDate(new Date(y0, m0 + 1, 1));
  if (/^(next week)$/.test(q)) return add(7);

  // Relative: +3, -2w, in 5 days, 3 weeks ago
  let m = /^([+-])\s*(\d{1,3})\s*([dwmy])?$/.exec(q);
  if (m) {
    const n = Number(m[2]) * (m[1] === '-' ? -1 : 1);
    const unit = m[3] || 'd';
    if (unit === 'd') return add(n);
    if (unit === 'w') return add(n * 7);
    if (unit === 'm') return fromDate(new Date(y0, m0 + n, d0));
    return fromDate(new Date(y0 + n, m0, d0));
  }
  m = /^(?:in )?(\d{1,3}) ?(day|days|d|week|weeks|w|month|months|year|years)( ago| later| from now)?$/.exec(q);
  if (m && (q.startsWith('in ') || m[3])) {
    const n = Number(m[1]) * (m[3] === ' ago' ? -1 : 1);
    const u = m[2][0];
    if (u === 'd') return add(n);
    if (u === 'w') return add(n * 7);
    if (u === 'm') return fromDate(new Date(y0, m0 + n, d0));
    return fromDate(new Date(y0 + n, m0, d0));
  }

  // Weekdays: mon, next fri, last tue, this wed
  m = /^(next |last |this )?(sun|mon|tue|wed|thu|fri|sat)[a-z]*$/.exec(q);
  if (m) {
    const target = DAY_KEYS.indexOf(m[2]);
    const cur = base.getDay();
    if (m[1] === 'last ') {
      let back = (cur - target + 7) % 7;
      if (back === 0) back = 7;
      return add(-back);
    }
    let fwd = (target - cur + 7) % 7;
    if (m[1] === 'next ' && fwd === 0) fwd = 7;
    if (!m[1] && fwd === 0) fwd = 0;
    return add(fwd);
  }

  // ISO 2026-01-15
  m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(q);
  if (m) return validIso(Number(m[1]), Number(m[2]) - 1, Number(m[3]));

  // Numeric day-first: 15/01, 15-1-26, 15.01.2026
  m = /^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?$/.exec(q);
  if (m) {
    let y = m[3] ? Number(m[3]) : y0;
    if (y < 100) y += 2000;
    return validIso(y, Number(m[2]) - 1, Number(m[1]));
  }

  // 15 jan [2027] / 15 january
  m = /^(\d{1,2}) ([a-z]+)(?: (\d{2,4}))?$/.exec(q);
  if (m && monthIndex(m[2]) >= 0) {
    let y = m[3] ? Number(m[3]) : y0;
    if (y < 100) y += 2000;
    return validIso(y, monthIndex(m[2]), Number(m[1]));
  }
  // jan 15 [2027]
  m = /^([a-z]+) (\d{1,2})(?: (\d{2,4}))?$/.exec(q);
  if (m && monthIndex(m[1]) >= 0) {
    let y = m[3] ? Number(m[3]) : y0;
    if (y < 100) y += 2000;
    return validIso(y, monthIndex(m[1]), Number(m[2]));
  }
  // "march" / "march 2027" → the 1st of that month
  m = /^([a-z]{3,})(?: (\d{4}))?$/.exec(q);
  if (m && monthIndex(m[1]) >= 0) return validIso(m[2] ? Number(m[2]) : y0, monthIndex(m[1]), 1);

  // A bare day number → that day of the current month
  m = /^(\d{1,2})$/.exec(q);
  if (m) return validIso(y0, m0, Number(m[1]));

  return null;
}

function longLabel(iso: string): string {
  const p = parseIso(iso);
  if (!p) return iso;
  return new Date(p.y, p.m, p.d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

function isDateInput(el: EventTarget | null): el is HTMLInputElement {
  return el instanceof HTMLInputElement && (el.type === 'date' || el.type === 'month') && !el.hasAttribute('data-native-picker');
}

/** Writes through React's tracked value so controlled inputs see the change. */
function setNativeValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

export default function CalendarPicker() {
  const [target, setTarget] = useState<HTMLInputElement | null>(null);
  const [view, setView] = useState<{ y: number; m: number }>({ y: 2026, m: 0 });
  const [mode, setMode] = useState<'days' | 'months'>('days');
  const [focusIso, setFocusIso] = useState('');
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setTarget(null);
    setPos(null);
  }, []);

  const open = useCallback((el: HTMLInputElement) => {
    if (el.disabled || el.readOnly) return;
    const monthField = el.type === 'month';
    const start = parseIso(monthField && el.value ? `${el.value}-01` : el.value) || parseIso(todayIso())!;
    setView({ y: start.y, m: start.m });
    setFocusIso(el.value || todayIso());
    setMode(monthField ? 'months' : 'days');
    setTarget(el);
  }, []);

  // Open on click (any date input, desktop pointers only).
  useEffect(() => {
    const fine = typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches;
    if (!fine) return;
    const onClick = (e: MouseEvent) => {
      if (!isDateInput(e.target)) return;
      // Stops Firefox opening its own popup; Chrome's is reached only from the
      // (now hidden) indicator, so this is the one way in.
      e.preventDefault();
      open(e.target);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!isDateInput(e.target)) return;
      if ((e.altKey && e.key === 'ArrowDown') || e.key === 'F4') {
        e.preventDefault();
        open(e.target);
      }
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  // Position under the input; flip above, then CLAMP into the viewport.
  //
  // The height is measured from the rendered panel rather than assumed:
  // PANEL_H is only a first-paint estimate, and the real panel is routinely
  // taller — the quick-pick chips wrap to two rows, and a month that spans
  // six weeks adds another row. Using the constant, a calendar opened near
  // the top of a short window satisfied neither branch below (no room under
  // it, no room above it) and was simply left to run off the bottom of the
  // screen, with the last week unreachable.
  const place = useCallback(() => {
    if (!target) return;
    if (!target.isConnected) return close();
    const r = target.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const h = panelRef.current?.offsetHeight || PANEL_H;
    const below = r.bottom + 6;
    const above = r.top - h - 6;
    // Prefer below; flip above only when that genuinely fits; otherwise sit
    // as low as the viewport allows. Math.max(8, …) wins the final say, so a
    // panel taller than the window starts at the top edge and scrolls
    // internally (max-height on .panel) instead of overflowing off-screen.
    const top = below + h <= vh - 8 ? below : above > 8 ? above : Math.max(8, Math.min(below, vh - h - 8));
    const left = Math.max(8, Math.min(r.left, vw - PANEL_W - 8));
    setPos({ top, left });
  }, [target, close]);

  useLayoutEffect(() => {
    if (!target) return;
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
    // view/mode are dependencies because both change the panel's HEIGHT — a
    // six-week month is a whole row taller than a five-week one, and the
    // month grid is shorter than the day grid — and place() measures that
    // height to decide whether the calendar still fits below the input.
  }, [target, place, view.y, view.m, mode]);

  // Typing a date straight into the field moves the calendar to it.
  useEffect(() => {
    if (!target) return;
    const sync = () => {
      const monthField = target.type === 'month';
      const p = parseIso(monthField ? `${target.value}-01` : target.value);
      if (!p) return;
      setView({ y: p.y, m: p.m });
      setFocusIso(target.value);
      setMode(monthField ? 'months' : 'days');
    };
    target.addEventListener('input', sync);
    return () => target.removeEventListener('input', sync);
  }, [target]);

  // Close on outside press / Escape / the input losing focus to elsewhere.
  useEffect(() => {
    if (!target) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || t === target) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
        target.focus();
      }
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [target, close]);

  // Rendered as soon as there is a target, not once `pos` exists: the layout
  // effect above measures panelRef to place the panel, so the panel has to be
  // in the DOM before it runs. Parked off-screen for the single frame before
  // that happens — same arrangement as components/ui/Dropdown.tsx.
  if (!target) return null;

  const min = target.min || '';
  const max = target.max || '';
  const selected = target.value;
  const today = todayIso();
  const outOfRange = (iso: string) => (min && iso < min) || (max && iso > max);
  // A month field (yyyy-mm): month grid only, a pick writes yyyy-mm.
  const monthField = target.type === 'month';
  const ym = (y: number, m: number) => `${y}-${pad(m + 1)}`;
  const thisMonth = today.slice(0, 7);

  function pick(iso: string) {
    if (!target || outOfRange(iso)) return;
    setNativeValue(target, iso);
    close();
    target.focus();
  }

  function shiftMonth(delta: number) {
    setView((v) => {
      const d = new Date(v.y, v.m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });
  }

  // 6x7 grid starting on Monday.
  const first = new Date(view.y, view.m, 1);
  const lead = (first.getDay() + 6) % 7;
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(view.y, view.m, 1 - lead + i);
    return { iso: toIso(d.getFullYear(), d.getMonth(), d.getDate()), day: d.getDate(), inMonth: d.getMonth() === view.m, weekend: d.getDay() === 0 || d.getDay() === 6 };
  });

  function onGridKey(e: ReactKeyboardEvent) {
    const cur = parseIso(focusIso) || parseIso(today)!;
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (e.key in step) {
      e.preventDefault();
      const d = new Date(cur.y, cur.m, cur.d + step[e.key]);
      const iso = toIso(d.getFullYear(), d.getMonth(), d.getDate());
      setFocusIso(iso);
      if (d.getMonth() !== view.m || d.getFullYear() !== view.y) setView({ y: d.getFullYear(), m: d.getMonth() });
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick(focusIso);
    }
  }

  const todayDisabled = monthField ? !!outOfRange(thisMonth) : !!outOfRange(today);

  const quick = [
    { label: 'Today', q: 'today' },
    { label: 'Tomorrow', q: 'tomorrow' },
    { label: 'Yesterday', q: 'yesterday' },
    { label: 'Next Mon', q: 'next mon' },
    { label: '+1 week', q: '+1w' },
    { label: 'End of month', q: 'eom' }
  ]
    .map((x) => ({ ...x, iso: parseTypedDate(x.q)! }))
    .filter((x) => x.iso && !outOfRange(x.iso) && !monthField);
  const shifted = (delta: number) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + delta); return ym(d.getFullYear(), d.getMonth()); };
  const monthQuick = monthField
    ? [
        { label: 'This month', v: thisMonth },
        { label: 'Last month', v: shifted(-1) },
        { label: 'Next month', v: shifted(1) }
      ].filter((x) => !outOfRange(x.v))
    : [];

  return createPortal(
    <div
      ref={panelRef}
      className={styles.panel}
      style={pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }}
      role="dialog"
      aria-label={monthField ? 'Choose a month' : 'Choose a date'}
      // Keep focus in the input while clicking around the calendar, so the
      // date can still be typed into the field itself.
      onMouseDown={(e) => e.preventDefault()}
    >
      {monthQuick.length > 0 && (
        <div className={styles.quick}>
          {monthQuick.map((x) => (
            <button key={x.label} type="button" className={`${styles.quickChip} ${x.v === selected ? styles.quickChipOn : ''}`} onClick={() => pick(x.v)}>
              {x.label}
            </button>
          ))}
        </div>
      )}
      {quick.length > 0 && (
        <div className={styles.quick}>
          {quick.map((x) => (
            <button key={x.label} type="button" className={`${styles.quickChip} ${x.iso === selected ? styles.quickChipOn : ''}`} onClick={() => pick(x.iso)} title={longLabel(x.iso)}>
              {x.label}
            </button>
          ))}
        </div>
      )}

      <div className={styles.head}>
        <button type="button" className={styles.navBtn} aria-label={mode === 'days' ? 'Previous month' : 'Previous year'} onClick={() => (mode === 'days' ? shiftMonth(-1) : setView((v) => ({ ...v, y: v.y - 1 })))}>
          <ChevronLeft size={16} />
        </button>
        <button type="button" className={styles.title} onClick={() => !monthField && setMode((m) => (m === 'days' ? 'months' : 'days'))} aria-label={monthField ? `Year ${view.y}` : 'Choose month and year'}>
          {mode === 'days' ? `${MONTHS[view.m]} ${view.y}` : view.y}
        </button>
        <button type="button" className={styles.navBtn} aria-label={mode === 'days' ? 'Next month' : 'Next year'} onClick={() => (mode === 'days' ? shiftMonth(1) : setView((v) => ({ ...v, y: v.y + 1 })))}>
          <ChevronRight size={16} />
        </button>
      </div>

      {mode === 'days' ? (
        <>
          <div className={styles.weekdays} aria-hidden="true">
            {WEEKDAYS.map((w, i) => (
              <span key={w} className={i >= 5 ? styles.weekendHead : undefined}>{w}</span>
            ))}
          </div>
          <div className={styles.grid} role="grid" tabIndex={0} onKeyDown={onGridKey} aria-label={`${MONTHS[view.m]} ${view.y}`}>
            {cells.map((c) => {
              const disabled = !!outOfRange(c.iso);
              const cls = [
                styles.day,
                !c.inMonth && styles.dayOut,
                c.weekend && styles.dayWeekend,
                c.iso === today && styles.dayToday,
                c.iso === selected && styles.daySelected,
                c.iso === focusIso && styles.dayFocus
              ].filter(Boolean).join(' ');
              return (
                <button
                  key={c.iso}
                  type="button"
                  className={cls}
                  disabled={disabled}
                  aria-pressed={c.iso === selected}
                  aria-label={c.iso}
                  tabIndex={-1}
                  onClick={() => pick(c.iso)}
                >
                  {c.day}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <div className={styles.months}>
          {MONTHS.map((name, i) => {
            const lastIso = toIso(view.y, i, new Date(view.y, i + 1, 0).getDate());
            const firstIso = toIso(view.y, i, 1);
            const disabled = monthField ? !!outOfRange(ym(view.y, i)) : (min && lastIso < min) || (max && firstIso > max);
            const active = monthField ? ym(view.y, i) === selected : i === view.m;
            return (
              <button
                key={name}
                type="button"
                disabled={!!disabled}
                className={`${styles.month} ${active ? styles.monthActive : ''} ${monthField && ym(view.y, i) === thisMonth ? styles.dayToday : ''}`}
                aria-pressed={monthField ? active : undefined}
                onClick={() => {
                  if (monthField) return pick(ym(view.y, i));
                  setView((v) => ({ ...v, m: i }));
                  setMode('days');
                }}
              >
                {name.slice(0, 3)}
              </button>
            );
          })}
        </div>
      )}

      <div className={styles.foot}>
        {!target.required && selected ? (
          <button type="button" className={styles.footLink} onClick={() => { setNativeValue(target, ''); close(); target.focus(); }}>
            Clear
          </button>
        ) : <span />}
        <button type="button" className={styles.todayBtn} disabled={todayDisabled} onClick={() => pick(monthField ? thisMonth : today)}>
          {monthField ? 'This month' : 'Today'}
        </button>
      </div>
    </div>,
    document.body
  );
}
