'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ProjectRecord } from '@/lib/types';
import { STAGE_LABEL } from '@/lib/projectStages';
import { useProjectQuickCreate } from './ProjectQuickCreateDialog';
import calcStyles from '../calculator.module.css';
import ps from './projectSelect.module.css';
import { ChevronDown } from 'lucide-react';
import { fetchCached, OPTIONS_TTL_MS } from '@/lib/fetchCached';

interface ProjectSelectProps {
  value: string;
  // Called with the full record (not just the id) on both a normal selection
  // and a successful quick-create, so the caller can refresh whatever
  // display-only fields it shows (client name, company, address, ...)
  // directly from the fresh record instead of a second fetch. `project` is
  // null only when the user picks the empty "no project" option.
  onChange: (projectId: string, project: ProjectRecord | null) => void;
  required?: boolean;
  placeholder?: string;
  className?: string;
  // Lets a caller's <label htmlFor="..."> actually associate with the real
  // visible input (see REL-UX-003) — optional so every other existing call
  // site's behavior is unchanged.
  id?: string;
}

function projectLabel(p: ProjectRecord): string {
  return `${p.client_name || ''}${p.company ? ` — ${p.company}` : ''}`;
}

/**
 * The line UNDER the client/company in each option. ProjectRecord has no
 * project name of its own, so one client with two open deals produced two
 * options reading exactly the same — nothing to choose between. Stage, owner
 * and start date are what actually tell those two apart.
 */
function projectHint(p: ProjectRecord): string {
  const started = p.created_at ? new Date(p.created_at) : null;
  return [
    p.stage ? STAGE_LABEL[p.stage] : '',
    p.sales_person_name || '',
    started && !Number.isNaN(started.getTime()) ? started.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : ''
  ]
    .filter(Boolean)
    .join(' · ');
}

// Self-fetching shared project picker with a trailing "+ Add New Project"
// option — replaces every module's own hand-rolled fetch('/api/projects') +
// local native select. Selection only: this never edits an already-selected
// project's fields, that stays exclusive to components/ProjectDetailView.tsx.
//
// A type-to-filter combobox (same inline pattern as
// components/ui/TeamMemberSelect.tsx) rather than a plain native select —
// the project list grows without bound and scrolling a long native select to find
// one client was the actual complaint. A hidden input carries the real
// `value` so a caller passing `required` still gets normal native form
// validation regardless of whatever text happens to be typed in the visible
// search box at submit time.
export default function ProjectSelect({ value, onChange, required, placeholder = '— Select project —', className, id }: ProjectSelectProps) {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // The list lives in a portal, so the combobox needs an explicit
  // aria-controls to stay associated with it for screen readers.
  const listId = useId();
  // Viewport coordinates for the portaled list. null until measured, so the
  // first paint is parked off-screen rather than flashing at 0,0.
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const openQuickCreate = useProjectQuickCreate();

  useEffect(() => {
    fetchCached('/api/projects', OPTIONS_TTL_MS)
      .then(setProjects)
      .catch(() => setProjects([]));
  }, []);

  // The list is portaled to <body> because this picker is routinely used
  // inside a Modal, whose card is `overflow-y: auto` (it has to scroll) — and
  // an absolutely-positioned list inside a scrolling ancestor is CLIPPED by
  // it. On the "New interior design" dialog that cut the project list off at
  // the card's bottom edge with only three rows visible. Same technique, and
  // the same reasoning, as components/ui/Dropdown.tsx.
  const place = useCallback(() => {
    const t = containerRef.current?.getBoundingClientRect();
    const p = panelRef.current;
    if (!t || !p) return;
    const h = p.offsetHeight;
    const below = t.bottom + 4;
    // Flip above the field when there is no room below but there is above.
    const top = below + h > window.innerHeight - 8 && t.top - 4 - h > 8 ? t.top - 4 - h : Math.min(below, window.innerHeight - h - 8);
    setPos({ top: Math.max(8, top), left: t.left, width: t.width });
  }, []);

  // Runs before paint, so a stale position from the previous open is
  // corrected before anything is drawn — no clearing needed on close, and no
  // off-screen flash on reopen.
  useLayoutEffect(() => {
    if (!open) return;
    place();
  }, [open, projects, query, place]);

  useEffect(() => {
    if (!open) return;
    // The panel is no longer a DOM descendant of containerRef, so a click on
    // an option would read as "outside" and close the list before the option's
    // own onClick ran. Both roots are checked.
    function handleClickOutside(e: MouseEvent) {
      const t = e.target as Node;
      if (containerRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    }
    // Re-anchor instead of closing (a modal's own card scrolls under it), and
    // only give up once the field itself has left the viewport.
    function reanchor(e?: Event) {
      if (e && panelRef.current?.contains(e.target as Node)) return; // scrolling the list itself
      const t = containerRef.current?.getBoundingClientRect();
      if (!t || t.bottom < 0 || t.top > window.innerHeight) {
        setOpen(false);
        return;
      }
      place();
    }
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('scroll', reanchor, true);
    window.addEventListener('resize', reanchor);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('scroll', reanchor, true);
      window.removeEventListener('resize', reanchor);
    };
  }, [open, place]);

  const selected = projects.find((p) => p.id === value) || null;
  const q = query.trim().toLowerCase();
  // Searches the hint line too, so typing a sales person or a stage narrows a
  // long list the same way typing a client does.
  const filtered = q
    ? projects.filter(
        (p) =>
          (p.client_name || '').toLowerCase().includes(q) ||
          (p.company || '').toLowerCase().includes(q) ||
          projectHint(p).toLowerCase().includes(q)
      )
    : projects;

  function select(project: ProjectRecord | null) {
    onChange(project ? project.id : '', project);
    setOpen(false);
    setQuery('');
  }

  async function handleAddNew() {
    setOpen(false);
    const created = await openQuickCreate(query.trim() ? { clientName: query.trim() } : undefined);
    setQuery('');
    if (created) {
      setProjects((prev) => [created, ...prev]);
      onChange(created.id, created);
    }
  }

  return (
    <div ref={containerRef} className={`${calcStyles.teamMemberSelect} ${ps.root} ${open ? ps.open : ''}`}>
      {/* Looks and acts like a dropdown (chevron, pointer, opens on click);
          typing still searches the list. */}
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listId}
        className={`${className || calcStyles.formControl} ${ps.trigger}`}
        placeholder={placeholder}
        aria-label={!id ? 'Project' : undefined}
        value={open ? query : (selected ? projectLabel(selected) : '')}
        onFocus={() => { setOpen(true); setQuery(''); }}
        onChange={(e) => setQuery(e.target.value)}
        onClick={() => setOpen(true)}
      />
      <button
        type="button"
        className={ps.chevron}
        tabIndex={-1}
        aria-label={open ? 'Close project list' : 'Open project list'}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (open) setOpen(false);
          else inputRef.current?.focus();
        }}
      >
        <ChevronDown size={16} />
      </button>
      {/* Carries the real selection for native form validation — the visible
          input above is search text, not the value, so it can't be trusted
          to reflect "a project is actually selected" on its own. */}
      <input type="text" value={value} required={required} onChange={() => {}} tabIndex={-1} aria-hidden style={{ position: 'absolute', width: 0, height: 0, opacity: 0, pointerEvents: 'none' }} />
      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={listId}
            role="listbox"
            className={`${calcStyles.teamMemberSelectList} ${ps.panel}`}
            style={pos ? { top: pos.top, left: pos.left, width: pos.width } : { top: -9999, left: -9999 }}
          >
          {!q && (
            <button type="button" className={calcStyles.teamMemberSelectOption} onClick={() => select(null)}>
              {placeholder}
            </button>
          )}
          {filtered.length === 0 ? (
            <div className={calcStyles.teamMemberSelectEmpty}>No matches</div>
          ) : (
            filtered.map((p) => {
              const hint = projectHint(p);
              return (
                <button key={p.id} type="button" className={`${calcStyles.teamMemberSelectOption} ${ps.option}`} onClick={() => select(p)}>
                  <span className={ps.optionName}>{projectLabel(p)}</span>
                  {hint && <span className={ps.optionHint}>{hint}</span>}
                </button>
              );
            })
          )}
            <button type="button" className={calcStyles.teamMemberSelectOption} onClick={handleAddNew}>
              + Add New Project
            </button>
          </div>,
          document.body
        )}
    </div>
  );
}
