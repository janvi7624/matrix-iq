'use client';

import { useEffect, useRef, useState } from 'react';
import { ProjectRecord } from '@/lib/types';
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
  const openQuickCreate = useProjectQuickCreate();

  useEffect(() => {
    fetchCached('/api/projects', OPTIONS_TTL_MS)
      .then(setProjects)
      .catch(() => setProjects([]));
  }, []);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const selected = projects.find((p) => p.id === value) || null;
  const q = query.trim().toLowerCase();
  const filtered = q
    ? projects.filter((p) => (p.client_name || '').toLowerCase().includes(q) || (p.company || '').toLowerCase().includes(q))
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
      {open && (
        <div className={calcStyles.teamMemberSelectList}>
          {!q && (
            <button type="button" className={calcStyles.teamMemberSelectOption} onClick={() => select(null)}>
              {placeholder}
            </button>
          )}
          {filtered.length === 0 ? (
            <div className={calcStyles.teamMemberSelectEmpty}>No matches</div>
          ) : (
            filtered.map((p) => (
              <button key={p.id} type="button" className={calcStyles.teamMemberSelectOption} onClick={() => select(p)}>
                {projectLabel(p)}
              </button>
            ))
          )}
          <button type="button" className={calcStyles.teamMemberSelectOption} onClick={handleAddNew}>
            + Add New Project
          </button>
        </div>
      )}
    </div>
  );
}
