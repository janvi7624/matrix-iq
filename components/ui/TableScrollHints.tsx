'use client';

import { useEffect } from 'react';
import { scrollEdges } from '@/lib/scrollEdges';

const WRAP = '.mx-rtable-wrap';
/** Rows a table always keeps visible before it may scroll inside. */
const MIN_ROWS = 5;

/**
 * Marks every table scroll wrapper (.mx-rtable-wrap) with data-more-left /
 * data-more-right while it has columns hidden off that side, so the CSS in
 * app/globals.css ("Horizontal-scroll cues") can show a "scroll for more"
 * hint, fade the hidden edge and give a pinned Actions column its shadow.
 * Renders nothing; does no work for tables that fit.
 */
export default function TableScrollHints() {
  useEffect(() => {
    const tracked = new WeakSet<Element>();
    // Same breakpoint as the table viewport rules in globals.css (phones use cards).
    const desktop = window.matchMedia('(min-width: 641px)');
    const resizeObserver = new ResizeObserver((entries) => entries.forEach((e) => update(e.target as HTMLElement)));

    function update(el: HTMLElement) {
      const { left, right } = scrollEdges(el.scrollLeft, el.scrollWidth, el.clientWidth);
      if (left) el.setAttribute('data-more-left', '');
      else el.removeAttribute('data-more-left');
      if (right) el.setAttribute('data-more-right', '');
      else el.removeAttribute('data-more-right');
      fitMinRows(el);
    }

    /**
     * A table shows at least its header + first MIN_ROWS rows (globals.css
     * reads --mx-table-min-h). On a fill-the-screen page that's too short for
     * that, the page is made taller (--mx-fill-extra) and simply scrolls.
     */
    function fitMinRows(el: HTMLElement) {
      if (!desktop.matches || el.parentElement?.closest(WRAP)) return;
      const table = el.querySelector('table');
      if (!table) return;
      const rows = table.tBodies[0]?.rows;
      const last = rows && rows.length ? rows[Math.min(MIN_ROWS, rows.length) - 1] : null;
      const tableTop = table.getBoundingClientRect().top;
      const contentH = last ? last.getBoundingClientRect().bottom - tableTop : table.getBoundingClientRect().height;
      // + the wrapper's own borders / horizontal scrollbar.
      const minH = Math.ceil(contentH + (el.offsetHeight - el.clientHeight));
      setPx(el, '--mx-table-min-h', minH);

      const page = el.closest<HTMLElement>('.mx-fill-page');
      if (!page) return;
      const extra = parseFloat(page.style.getPropertyValue('--mx-fill-extra')) || 0;
      let delta: number;
      if (el.scrollHeight > el.clientHeight + 1) {
        // Table is scrolling inside: it should be exactly its minimum when
        // squeezed — grow the page by the shortfall, or give back the surplus.
        delta = minH - el.offsetHeight;
      } else {
        // Table shows all its rows: give back any empty space at the bottom.
        const pageBottom = page.getBoundingClientRect().bottom;
        const lastChild = page.lastElementChild as HTMLElement | null;
        const slack = lastChild ? pageBottom - lastChild.getBoundingClientRect().bottom : 0;
        delta = -Math.max(0, slack);
      }
      setPx(page, '--mx-fill-extra', Math.max(0, Math.round(extra + delta)));
    }

    function setPx(el: HTMLElement, prop: string, value: number) {
      const current = parseFloat(el.style.getPropertyValue(prop));
      if (current === value || (Number.isNaN(current) && value === 0 && prop === '--mx-fill-extra')) return;
      el.style.setProperty(prop, `${value}px`);
    }

    function onScroll(e: Event) {
      update(e.currentTarget as HTMLElement);
    }

    function track() {
      document.querySelectorAll<HTMLElement>(WRAP).forEach((el) => {
        if (tracked.has(el)) {
          update(el); // rows may have arrived
          return;
        }
        tracked.add(el);
        el.addEventListener('scroll', onScroll, { passive: true });
        resizeObserver.observe(el);
        // The table inside grows when data loads — watch it too.
        const table = el.querySelector('table');
        if (table) resizeObserver.observe(table);
        update(el);
      });
    }

    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        track();
      });
    };
    track();
    const mutationObserver = new MutationObserver(schedule);
    mutationObserver.observe(document.body, { childList: true, subtree: true });

    return () => {
      mutationObserver.disconnect();
      resizeObserver.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
      document.querySelectorAll<HTMLElement>(WRAP).forEach((el) => el.removeEventListener('scroll', onScroll));
    };
  }, []);

  return null;
}
