'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, Link2, Unlink } from 'lucide-react';
import {
  DailyReportFieldDef,
  DailyReportPayloadInput,
  TemplateDefinition,
  DerivedEntryValues,
  computeDerivedValues,
  computeMatrixTotals,
  isFieldVisible
} from '@/lib/dailyReportTemplates';
import { istDate } from '@/lib/dailyReportTime';
import calcStyles from './calculator.module.css';
import styles from './dailyReport.module.css';
import Input from './ui/Input';
import Select from './ui/Select';
import Textarea from './ui/Textarea';
import Button from './ui/Button';
import CommonButton from './ui/CommonButton';
import { useConfirm } from './ui/ConfirmDialog';
import { useSalesAutoDetail } from './useSalesAutoDetail';
import SalesAutoAdjustments from './SalesAutoAdjustments';
import { AUTO_ADJ_KEY, applyAutoAdjustments, sanitizeAutoAdjustments, type AutoAdjustment } from '@/lib/salesAutoAdjustments';
import TmsTaskPicker, { TmsLinkableTask } from './TmsTaskPicker';
import TmsLinkedTaskPanel from './TmsLinkedTaskPanel';
import TmsNewTaskProjectSelect, { TmsProjectOption, SalesProjectOption } from './TmsNewTaskProjectSelect';
import WorkLinkSelect, { type WorkLinkOptions } from './WorkLinkSelect';

interface GemSalesProjectOption extends SalesProjectOption {
  client: string;
  contactPerson: string;
  contact: string;
  address: string;
  projectName: string;
  quoteValue: string;
}
import { buildEntryPatchFromTmsTask, reverseAiPriority, unlinkTmsPatch } from '@/lib/aiTmsStatusMapping';

// The renderer half of the form engine. One component for all eight
// department formats, driven by the TemplateDefinition the server sends —
// the counterpart to validateReportPayload, which checks the same schema on
// the way back in.
//
// Three layouts, matching the three in lib/dailyReportTemplates.ts:
//   'rows'      repeatable entry cards with add / remove / reorder
//   'narrative' one set of fields for the whole day
//   'matrix'    the sales measure × vertical numeric grid, with live totals
//
// Fully controlled: the parent owns the payload and this component only ever
// calls onChange. That is what lets the employee page, the manager's "File
// for Them" dialog and the manager's edit dialog all reuse it without any of
// them needing its own copy of the field logic.

export interface DailyReportFormProps {
  template: TemplateDefinition;
  value: DailyReportPayloadInput;
  onChange: (next: DailyReportPayloadInput) => void;
  /** Server validation issues keyed by path ('entries.0.status'). */
  issues?: Record<string, string>;
  disabled?: boolean;
  /** Needed to compute Task ID and Days Left exactly as the server will. */
  reportDate: string;
  /**
   * Whose auto-filled cells to look behind when one is clicked. Omitted on
   * the employee's own page (the API defaults to the signed-in viewer);
   * TeamDailyReportsView passes the team member's id explicitly, since
   * there the viewer and the report's owner are different people.
   */
  employeeId?: string;
}

const WIDTH_CLASS: Record<NonNullable<DailyReportFieldDef['width']>, string> = {
  sm: styles.fieldSm,
  md: styles.fieldMd,
  lg: styles.fieldLg,
  xl: styles.fieldXl
};

function asString(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

/** A multiple:true 'select' field's current value. A stale SINGLE-STRING
 *  payload (saved before the field became multi-select, as every pre-existing
 *  GEM On Site row's visit_with is) reads as that one selection, so reopening
 *  an old report shows what was actually picked instead of an empty group.
 *  Mirrors lib/dailyReportTemplates.ts's asStringArray — the two must agree
 *  on what counts as chosen or the form and the validator will disagree. */
function asStringArray(value: unknown): string[] {
  if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** Options for a plain or dependent select. Empty when the parent is unset. */
function optionsFor(field: DailyReportFieldDef, row: Record<string, unknown>, employeeOptions: string[] = []): string[] {
  // Fetched list (e.g. staff names) — plus anything already chosen that has
  // since dropped off it, so a saved pick never silently disappears.
  if (field.dynamicOptions === 'employees') {
    const chosen = asStringArray(row[field.key]).filter((v) => !employeeOptions.includes(v));
    return [...employeeOptions, ...chosen];
  }
  // What a PERSON may choose — narrower than what's a valid stored value
  // when selectableOptions is set (see its own doc comment). The row's OWN
  // current value is always included even if selectableOptions excludes
  // it, so a system-set value (e.g. an auto row's gem_team_activity) still
  // displays correctly as the chosen option instead of rendering blank —
  // selectableOptions keeps it from being PICKED, not from being SHOWN.
  if (field.selectableOptions) {
    const current = asString(row[field.key]);
    return current && !field.selectableOptions.includes(current) ? [...field.selectableOptions, current] : field.selectableOptions;
  }
  if (field.dependsOn && field.linkedOptions) {
    const parent = asString(row[field.dependsOn]);
    return parent ? field.linkedOptions[parent] ?? [] : [];
  }
  return field.options ?? [];
}

interface FieldProps {
  field: DailyReportFieldDef;
  row: Record<string, unknown>;
  path: string;
  issues: Record<string, string>;
  disabled: boolean;
  onFieldChange: (key: string, value: string | string[]) => void;
  derived?: DerivedEntryValues;
  employeeOptions?: string[];
}

function FieldControl({ field, row, path, issues, disabled, onFieldChange, derived, employeeOptions }: FieldProps) {
  // Conditional field: not rendered unless the field it depends on holds a
  // listed value (or, for notEmpty, any value at all). validateField applies
  // the identical rule via the same isFieldVisible, so a hidden field is
  // never required — if these two ever disagree the report becomes
  // unsubmittable, complaining about a box that is not on screen.
  if (!isFieldVisible(field, row)) return null;
  // System bookkeeping (e.g. the quotation id an auto-generated GEM row is
  // linked to) — persisted, but nothing to show a person.
  if (field.hidden) return null;

  const error = issues[path];
  const id = `${path}.${field.key}`.replace(/[^a-zA-Z0-9_-]/g, '-');
  const value = asString(row[field.key]);

  // Read-only columns. Rendered as text, not a disabled input, because a
  // disabled input invites the reader to wonder what would happen if it
  // weren't — these are server-computed and never submitted.
  if (field.type === 'computed') {
    // The Days Left cell has three states, because a countdown is only one
    // of them: a finished task shows WHEN it was finished, an open one past
    // its due date reads as overdue, and anything else is a plain countdown.
    //
    // overdue comes from derived, which is the server's own rule rather than
    // a second copy of it here — so what this cell is coloured by can never
    // disagree with what the report records.
    const overdue = field.computed === 'days_left' && derived?.overdue === true;
    // Keyed off the row's own status, not off the stamp, so the cell reads as
    // completed the instant the employee picks Completed. The stamp is
    // written server-side, so an unsaved row has none yet and this would
    // otherwise blank to an em dash until the save round-tripped. The same
    // branch covers rows finished before the stamp existed, which will never
    // have one — hence the bare "Completed" fallback rather than a guess.
    const completed = field.computed === 'days_left' && asString(row.status) === 'Completed';
    const text =
      field.computed === 'entry_code'
        ? derived?.task_code ?? '—'
        : completed
          ? (derived?.completed_on ? `Completed ${derived.completed_on}` : 'Completed')
          : typeof derived?.days_left === 'number'
            ? `${Math.abs(derived.days_left)} day${Math.abs(derived.days_left) === 1 ? '' : 's'}${overdue ? ' overdue' : ''}`
            : '—';
    return (
      <div className={`${calcStyles.field} ${WIDTH_CLASS[field.width ?? 'md']}`}>
        <label className={calcStyles.label} htmlFor={id}>{field.label}</label>
        <div className={`${styles.computedValue} ${overdue ? styles.computedOverdue : ''}`} id={id}>
          {text}
        </div>
        {field.help && <div className={calcStyles.small}>{field.help}</div>}
      </div>
    );
  }

  const control = (() => {
    switch (field.type) {
      case 'textarea':
        return (
          <Textarea
            id={id}
            rows={2}
            value={value}
            maxLength={field.maxLength}
            placeholder={field.placeholder}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(e) => onFieldChange(field.key, e.target.value)}
          />
        );
      case 'select': {
        const options = optionsFor(field, row, employeeOptions);
        const parentUnset = !!field.dependsOn && !asString(row[field.dependsOn]);
        if (field.multiple) {
          const selected = asStringArray(row[field.key]);
          return (
            <div className={styles.pickerBox} role="group" aria-label={field.label} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}>
              {parentUnset ? (
                <div className={calcStyles.small}>{`Choose a ${field.dependsOn?.replace(/_/g, ' ')} first`}</div>
              ) : options.length === 0 ? (
                <div className={calcStyles.small}>No options yet.</div>
              ) : (
                options.map((option) => {
                  const checked = selected.includes(option);
                  return (
                    <label key={option} className={`${styles.pickerRow} ${checked ? styles.pickerRowOn : ''}`}>
                      <input
                        type="checkbox"
                        className={styles.pickerCheckbox}
                        checked={checked}
                        disabled={disabled}
                        onChange={() => onFieldChange(field.key, checked ? selected.filter((v) => v !== option) : [...selected, option])}
                      />
                      <span className={styles.pickerName}>{option}</span>
                    </label>
                  );
                })
              )}
            </div>
          );
        }
        return (
          <Select
            id={id}
            value={value}
            disabled={disabled || parentUnset}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(e) => onFieldChange(field.key, e.target.value)}
          >
            {/* A dependent select says WHY it is empty rather than just
                being an empty dropdown the user has to guess about. */}
            <option value="">{parentUnset ? `Choose a ${field.dependsOn?.replace(/_/g, ' ')} first` : '— Select —'}</option>
            {options.map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </Select>
        );
      }
      case 'number':
        return field.currency ? (
          <div className={styles.currencyField}>
            <span className={styles.currencyPrefix} aria-hidden="true">₹</span>
            <Input
              id={id}
              type="number"
              min={0}
              step={field.integer === false ? '0.01' : '1'}
              value={value}
              disabled={disabled}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-error` : undefined}
              onChange={(e) => onFieldChange(field.key, e.target.value)}
            />
          </div>
        ) : (
          <Input
            id={id}
            type="number"
            min={0}
            step={field.integer === false ? '0.5' : '1'}
            value={value}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(e) => onFieldChange(field.key, e.target.value)}
          />
        );
      case 'date':
        return (
          <Input
            id={id}
            type="date"
            value={value}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(e) => onFieldChange(field.key, e.target.value)}
          />
        );
      case 'time':
        return (
          <Input
            id={id}
            type="time"
            value={value}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(e) => onFieldChange(field.key, e.target.value)}
          />
        );
      default:
        return (
          <Input
            id={id}
            type="text"
            value={value}
            maxLength={field.maxLength}
            placeholder={field.placeholder}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(e) => onFieldChange(field.key, e.target.value)}
          />
        );
    }
  })();

  return (
    <div className={`${calcStyles.field} ${WIDTH_CLASS[field.width ?? 'md']} ${error ? styles.fieldError : ''}`}>
      <label className={calcStyles.label} htmlFor={id}>
        {field.label}
        {field.required && <span aria-hidden="true"> *</span>}
      </label>
      {control}
      {error && <div className={styles.errorText} id={`${id}-error`}>{error}</div>}
      {!error && field.help && <div className={calcStyles.small}>{field.help}</div>}
    </div>
  );
}

export default function DailyReportForm({ template, value, onChange, issues = {}, disabled = false, reportDate, employeeId }: DailyReportFormProps) {
  const confirm = useConfirm();
  // Sales / AV's project-work list always shows one row to fill — it is part
  // of the report, not an optional add-on. An untouched row is dropped on save.
  const entries = value.entries?.length ? value.entries : template.layout !== 'rows' && template.rowFields.length ? [{}] : [];

  // The auto-cell detail popup — which records actually made up a clicked
  // "4". Shared with DailyReportReadView, which needs the identical
  // behaviour on its own measure totals — see useSalesAutoDetail's own
  // comment for why this used to be inline here alone.
  const { openAutoDetail, modal: autoDetailModal } = useSalesAutoDetail(reportDate, employeeId);
  // Days-left is relative to now, not to the date being reported on, so the
  // form needs today as well as reportDate: opening a report filed last week
  // has to show the countdown as it stands now, not as it stood when filed.
  //
  // Deliberately NOT memoized on mount. It is an IST date string, so it is
  // already stable within a day and costs nothing to recompute — whereas
  // freezing it meant a page left open across midnight kept yesterday's
  // countdown, which is the same class of staleness this change exists to
  // remove. Being a per-day string, it still keeps the memos below from
  // thrashing.
  const today = istDate(new Date());
  const totals = useMemo(
    () => (template.layout === 'matrix' ? computeMatrixTotals(template, (value.matrix ?? {}) as Record<string, Record<string, number>>) : null),
    [template, value.matrix]
  );
  // Only meaningful for 'narrative'/'matrix' templates (AV, Sales) — their
  // Task ID lives in headerFields rather than on a row, computed at index 0
  // the same way a 'rows' template's first entry would be.
  const headerDerived = useMemo(() => computeDerivedValues(template, reportDate, value.header ?? {}, 0, today), [template, reportDate, value.header, today]);

  // Fetched once for the whole report, not once per standalone row — see
  // TmsNewTaskProjectSelect's own comment on why this lives up here.
  const [tmsProjects, setTmsProjects] = useState<TmsProjectOption[] | null>(null);
  const [salesProjects, setSalesProjects] = useState<SalesProjectOption[] | null>(null);
  const [tmsProjectsError, setTmsProjectsError] = useState('');
  useEffect(() => {
    if (!template.supportsTmsTaskLink) return;
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams();
        if (employeeId) params.set('employeeId', employeeId);
        const response = await fetch(`/api/daily-reports/tms-projects?${params.toString()}`);
        if (!response.ok) {
          if (!cancelled) setTmsProjectsError('Could not load your TMS projects.');
          return;
        }
        const body: { projects: TmsProjectOption[]; salesProjects: SalesProjectOption[] } = await response.json();
        if (!cancelled) {
          setTmsProjects(body.projects);
          setSalesProjects(body.salesProjects);
        }
      } catch {
        if (!cancelled) setTmsProjectsError('Could not reach the server.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [template.supportsTmsTaskLink, employeeId]);

  // "Which project / request was this for" — options for templates with workLink.
  const workLinkKinds = template.workLink?.kinds.join(',') ?? '';
  const [workLinkOptions, setWorkLinkOptions] = useState<WorkLinkOptions | null>(null);
  useEffect(() => {
    if (!workLinkKinds) return;
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams({ kinds: workLinkKinds });
        if (employeeId) params.set('employeeId', employeeId);
        const response = await fetch(`/api/daily-reports/work-links?${params.toString()}`);
        const body: { options?: WorkLinkOptions } = response.ok ? await response.json() : {};
        if (!cancelled) setWorkLinkOptions(body.options ?? {});
      } catch {
        if (!cancelled) setWorkLinkOptions({});
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workLinkKinds, employeeId]);

  // GEM Sales: Sales Project picker + staff names for "Internal Team" picks.
  const needsGemOptions = !!template.supportsSalesProjectLink || template.rowFields.some((f) => f.dynamicOptions === 'employees');
  const [gemSalesProjects, setGemSalesProjects] = useState<GemSalesProjectOption[] | null>(null);
  const [employeeOptions, setEmployeeOptions] = useState<string[]>([]);
  useEffect(() => {
    if (!needsGemOptions) return;
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams();
        if (employeeId) params.set('employeeId', employeeId);
        const response = await fetch(`/api/daily-reports/gem-options?${params.toString()}`);
        if (!response.ok) return;
        const body: { salesProjects: GemSalesProjectOption[]; employees: string[] } = await response.json();
        if (!cancelled) {
          setGemSalesProjects(body.salesProjects);
          setEmployeeOptions(body.employees);
        }
      } catch {
        /* pickers just stay empty */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [needsGemOptions, employeeId]);

  function setHeader(key: string, next: string | string[]) {
    onChange({ ...value, header: { ...value.header, [key]: next } });
  }

  /**
   * Blanks every field that is now hidden (showWhen no longer matches) or
   * whose dependsOn parent is now unset, repeating until a pass changes
   * nothing. Transitive on purpose: a field can itself govern another (e.g.
   * GEM Sales' follow_up_required gates comm_next_follow_up_date, and
   * follow_up_required is itself only shown for one activity) — clearing
   * only the field that directly named the changed key would leave a
   * now-doubly-hidden field's stale value sitting in the payload, unseen
   * but still submittable. Always correct regardless of WHY a field is
   * hidden, not just as a reaction to this one change.
   */
  function clearHiddenFields(patched: Record<string, unknown>): Record<string, unknown> {
    let changed = true;
    while (changed) {
      changed = false;
      for (const field of template.rowFields) {
        const isMultiSelect = field.type === 'select' && field.multiple;
        const current = patched[field.key];
        const currentlyBlank = isMultiSelect ? asStringArray(current).length === 0 : current === undefined || current === '';
        if (currentlyBlank) continue;
        const dependsOnUnset = field.dependsOn && !asString(patched[field.dependsOn]);
        const hiddenByShowWhen = !isFieldVisible(field, patched);
        if (dependsOnUnset || hiddenByShowWhen) {
          patched[field.key] = isMultiSelect ? [] : '';
          changed = true;
        }
      }
    }
    return patched;
  }

  async function setEntry(index: number, key: string, next: string | string[]) {
    const entry = entries[index] ?? {};
    const governingField = template.rowFields.find((f) => f.key === key);
    if (governingField?.confirmOnChange) {
      const probe = clearHiddenFields({ ...entry, [key]: next });
      const wouldClear = template.rowFields.some((field) => asString(entry[field.key]) !== '' && asString(probe[field.key]) === '');
      if (wouldClear) {
        const ok = await confirm({
          title: `Change ${governingField.label.toLowerCase()}?`,
          message: 'Switching this will clear the details you already entered for it.',
          confirmLabel: 'Switch anyway',
          danger: true
        });
        if (!ok) return;
      }
    }
    const updated = entries.map((entry2, i) => (i === index ? clearHiddenFields({ ...entry2, [key]: next }) : entry2));
    onChange({ ...value, entries: updated });
  }

  function addEntry() {
    onChange({ ...value, entries: [...entries, {}] });
  }

  function removeEntry(index: number) {
    onChange({ ...value, entries: entries.filter((_, i) => i !== index) });
  }

  // Detach a row from its TMS task, turning it back into an ordinary
  // editable row. What that clears and what it keeps is unlinkTmsPatch's
  // contract — kept there so it is testable and stated once.
  function unlinkTmsTask(index: number) {
    patchEntry(index, unlinkTmsPatch());
  }

  // TmsLinkedTaskPanel's write actions (POSTs straight to TMS's own API
  // routes) return the task's new state; this merges every tms_*-prefixed
  // field from that response onto the one row, immediately — not waiting
  // for the next report save's refresh — so the row shows what was just
  // saved. No clearHiddenFields pass: nothing patched here governs another
  // field's showWhen/dependsOn.
  function patchEntry(index: number, patch: Record<string, unknown>) {
    // clearHiddenFields matters here too, not just in setEntry: switching
    // `project` away from 'Other' must blank project_other, the same as it
    // would through a normal single-field edit — patchEntry just applies
    // several fields in one go rather than skipping that rule.
    const updated = entries.map((entry2, i) => (i === index ? clearHiddenFields({ ...entry2, ...patch }) : entry2));
    onChange({ ...value, entries: updated });
  }

  // null = closed. 'new' = picking for a fresh row (the "Link TMS Task"
  // footer button). A number = picking for that existing standalone row's
  // own "Link to TMS task…" action.
  const [tmsPickerTarget, setTmsPickerTarget] = useState<'new' | number | null>(null);

  // Populated straight from the picker's own already-fetched task, so the
  // row shows real context immediately rather than looking blank until the
  // next save round-trips lib/aiTmsTaskLink.ts's refresh — that refresh
  // still runs on save and is the lasting source of truth; this is only a
  // head start on the very first render. priority/status must be set here
  // too, not just the tms_*-prefixed display fields: both are required on
  // submit, and validateReportPayload runs before the server-side refresh
  // ever gets a chance to fill them in — an immediate submit right after
  // linking would otherwise fail validation on fields the employee never
  // had a box to type into.
  function applyTmsTaskToEntry(entry: Record<string, unknown>, task: TmsLinkableTask): Record<string, unknown> {
    return {
      ...entry,
      tms_task_id: task.id,
      ...buildEntryPatchFromTmsTask({
        name: task.name,
        description: task.description,
        dueDate: task.dueDate,
        priority: task.priority,
        status: task.status,
        projectName: task.projectName,
        progressPercent: task.progressPercent
      })
    };
  }

  function handleTmsTaskSelected(task: TmsLinkableTask) {
    if (tmsPickerTarget === 'new') {
      onChange({ ...value, entries: [...entries, applyTmsTaskToEntry({}, task)] });
    } else if (typeof tmsPickerTarget === 'number') {
      const index = tmsPickerTarget;
      onChange({ ...value, entries: entries.map((e, i) => (i === index ? applyTmsTaskToEntry(e, task) : e)) });
    }
    setTmsPickerTarget(null);
  }

  function moveEntry(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= entries.length) return;
    const next = [...entries];
    [next[index], next[target]] = [next[target], next[index]];
    onChange({ ...value, entries: next });
  }

  const autoAdj = sanitizeAutoAdjustments(value.header?.[AUTO_ADJ_KEY], template.autoMeasures ?? [], template.channels ?? []);
  function setAutoAdjustments(next: AutoAdjustment[]) {
    // Swap old additions for new ones in the shown matrix; the server re-derives on save.
    const minus = autoAdj.map((a) => ({ ...a, count: -a.count }));
    const matrix = applyAutoAdjustments(applyAutoAdjustments((value.matrix ?? {}) as Record<string, Record<string, number>>, minus), next);
    onChange({ ...value, matrix, header: { ...(value.header ?? {}), [AUTO_ADJ_KEY]: next } });
  }

  function setMatrixCell(measure: string, channel: string, next: string) {
    const matrix = { ...(value.matrix ?? {}) };
    matrix[measure] = { ...(matrix[measure] ?? {}), [channel]: next };
    onChange({ ...value, matrix });
  }

  // The entry list — every 'rows' template's body, and for Sales / AV the
  // project-work list that belongs to the report (AV shows it first, as the
  // day's project; Sales under its grid).
  const showEntries = template.layout === 'rows' || template.rowFields.length > 0;
  const entriesSection = showEntries ? (
          <>
            {template.layout !== 'rows' && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, margin: '0 0 4px' }}>
                <h3 className={styles.sectionTitle} style={{ margin: 0, fontSize: 15 }}>Project worked on today *</h3>
                {!disabled && (
                  <Button variant="secondary" icon={<Plus size={15} />} onClick={addEntry} disabled={!!template.maxEntries && entries.length >= template.maxEntries}>
                    Add Task
                  </Button>
                )}
              </div>
            )}
            {issues.entries && <div className={styles.errorText} role="alert">{issues.entries}</div>}
            <div className={styles.entryList}>
              {entries.map((entry, index) => {
                const derived = computeDerivedValues(template, reportDate, entry, index, today);
                // A row the system generated (its autoEntryActivity marker —
                // a `hidden` field — is set) is re-derived fresh on every
                // save, so nothing on it is worth hand-editing or reordering:
                // locked, the rows-layout counterpart to the Sales grid's
                // "Auto" cells.
                const isAutoRow = template.rowFields.some((f) => f.hidden && f.locksRowWhenSet !== false && asString(entry[f.key]) !== '');
                // A row locked because the EMPLOYEE linked a TMS task is not
                // the same thing as a row the system generated. Both have
                // read-only fields, but a link is a choice a person made and
                // can get wrong — so it has to be reversible. Previously the
                // entry tools were hidden for every locked row alike, which
                // meant linking the wrong task left that row stuck in the
                // report with no way to unlink, delete or re-link it.
                const isTmsLinked = !!template.supportsTmsTaskLink && asString(entry.tms_task_id) !== '';
                return (
                  <div className={styles.entryCard} key={index}>
                    <div className={styles.entryHead}>
                      <span className={styles.entryIndex}>
                        {template.entryNoun ?? 'Entry'} {index + 1}
                        {derived.task_code && <span className={styles.entryCode}>{derived.task_code}</span>}
                        {isAutoRow && (
                          // "Auto" is wrong for a TMS-linked row: nothing was
                          // automatic about it — the employee chose the task.
                          // Labelling it as though the system produced it is
                          // part of why the row read as untouchable.
                          <span className={styles.autoMeasureBadge} title={template.autoRowHint ?? 'Filled in automatically — not editable.'}>
                            {isTmsLinked ? 'TMS' : 'Auto'}
                          </span>
                        )}
                      </span>
                      {!disabled && (!isAutoRow || isTmsLinked) && (
                        <div className={styles.entryTools}>
                          {template.supportsTmsTaskLink && (
                            <CommonButton
                              variant="ghost"
                              size="sm"
                              iconOnly
                              leadingIcon={<Link2 size={15} />}
                              onClick={() => setTmsPickerTarget(index)}
                              aria-label={
                                isTmsLinked
                                  ? `Link ${template.entryNoun ?? 'entry'} ${index + 1} to a different technical task`
                                  : `Link ${template.entryNoun ?? 'entry'} ${index + 1} to an existing technical task`
                              }
                              title={isTmsLinked ? 'Link to a different technical task' : 'Link to an existing technical task'}
                            />
                          )}
                          {isTmsLinked && (
                            <CommonButton
                              variant="ghost"
                              size="sm"
                              iconOnly
                              leadingIcon={<Unlink size={15} />}
                              onClick={() => unlinkTmsTask(index)}
                              aria-label={`Unlink ${template.entryNoun ?? 'entry'} ${index + 1} from its technical task`}
                              title="Unlink from TMS — keeps the text, makes the row editable again"
                            />
                          )}
                          <CommonButton
                            variant="ghost"
                            size="sm"
                            iconOnly
                            leadingIcon={<ArrowUp size={15} />}
                            onClick={() => moveEntry(index, -1)}
                            disabled={index === 0}
                            aria-label={`Move ${template.entryNoun ?? 'entry'} ${index + 1} up`}
                          />
                          <CommonButton
                            variant="ghost"
                            size="sm"
                            iconOnly
                            leadingIcon={<ArrowDown size={15} />}
                            onClick={() => moveEntry(index, 1)}
                            disabled={index === entries.length - 1}
                            aria-label={`Move ${template.entryNoun ?? 'entry'} ${index + 1} down`}
                          />
                          <CommonButton
                            variant="destructive"
                            size="sm"
                            iconOnly
                            leadingIcon={<Trash2 size={15} />}
                            onClick={() => removeEntry(index)}
                            disabled={template.layout !== 'rows' && entries.length <= 1}
                            aria-label={`Remove ${template.entryNoun ?? 'entry'} ${index + 1}`}
                          />
                        </div>
                      )}
                    </div>
                    <div className={styles.entryGrid}>
                      {template.workLink && (
                        <WorkLinkSelect
                          id={`work-link-${index}`}
                          kinds={template.workLink.kinds}
                          options={workLinkOptions}
                          value={asString(entry.work_link)}
                          savedName={asString(entry.work_link_name)}
                          error={issues[`entries.${index}.work_link`]}
                          disabled={disabled}
                          onChange={(next, name) => {
                            const patch: Record<string, unknown> = { work_link: next, work_link_name: next === 'other' ? '' : name };
                            // A free-text project field left blank takes the picked name.
                            const projectField = template.rowFields.find((f) => f.key === 'project' && !f.hidden);
                            if (projectField && name && !asString(entry.project)) patch.project = name;
                            patchEntry(index, patch);
                          }}
                        />
                      )}
                      {template.rowFields.map((field) => (
                        <Fragment key={field.key}>
                          <FieldControl
                            field={field}
                            row={entry}
                            path={`entries.${index}`}
                            issues={issues}
                            disabled={disabled || (isAutoRow && !field.editableWhenAuto)}
                            derived={derived}
                            employeeOptions={employeeOptions}
                            onFieldChange={(key, next) => setEntry(index, key, next)}
                          />
                          {field.key === 'gem_team_activity' && template.supportsSalesProjectLink && (
                            <div className={`${calcStyles.field} ${WIDTH_CLASS.lg}`}>
                              <label className={calcStyles.label} htmlFor={`gem-sales-project-${index}`}>Sales Project{isAutoRow ? '' : ' *'}</label>
                              <Select
                                id={`gem-sales-project-${index}`}
                                value={asString(entry.sales_project_id)}
                                disabled={disabled || isAutoRow}
                                onChange={(e) => {
                                  const id = e.target.value;
                                  const picked = gemSalesProjects?.find((p) => p.id === id);
                                  const patch: Record<string, unknown> = { sales_project_id: id, sales_project: id === 'other' ? '' : picked?.name ?? '' };
                                  if (id !== 'other') { patch.other_client_name = ''; patch.other_client_contact = ''; }
                                  if (picked) {
                                    // Prefill only fields this activity shows and the employee left blank.
                                    const fill: Record<string, string> = {
                                      client: picked.client,
                                      client_vendor_name: picked.client,
                                      contact_organization_name: picked.contactPerson ? `${picked.contactPerson}${picked.client && picked.client !== picked.contactPerson ? ` (${picked.client})` : ''}` : picked.client,
                                      client_organization: picked.client,
                                      client_project_name: picked.projectName || picked.client,
                                      location: picked.address,
                                      project_value: picked.quoteValue
                                    };
                                    for (const [key, val] of Object.entries(fill)) {
                                      const f = template.rowFields.find((rf) => rf.key === key);
                                      if (val && f && isFieldVisible(f, entry) && !asString(entry[key])) patch[key] = val;
                                    }
                                  }
                                  patchEntry(index, patch);
                                }}
                              >
                                <option value="">{gemSalesProjects === null ? 'Loading projects…' : '— Select sales project —'}</option>
                                <option value="other">Other — client not in a sales project</option>
                                {asString(entry.sales_project_id) && asString(entry.sales_project_id) !== 'other' && !gemSalesProjects?.some((p) => p.id === asString(entry.sales_project_id)) && (
                                  <option value={asString(entry.sales_project_id)}>{asString(entry.sales_project) || 'Linked project'}</option>
                                )}
                                {(gemSalesProjects ?? []).map((p) => (
                                  <option key={p.id} value={p.id}>{p.name}</option>
                                ))}
                              </Select>
                              {issues[`entries.${index}.sales_project_id`] && <div className={calcStyles.error ?? calcStyles.small} style={{ color: 'var(--mx-danger, #b42318)' }}>{issues[`entries.${index}.sales_project_id`]}</div>}
                              <div className={calcStyles.small}>{asString(entry.sales_project_id) === 'other' ? 'Enter the client\'s name and email / contact number below.' : 'Client details fill in from the project, and this activity shows as a task on the project\'s page.'}</div>
                            </div>
                          )}
                          {/* Sits right where "Project / Category" used to
                              render as a plain field — same visual slot, now a
                              bespoke, per-employee-data-backed control instead
                              of a static options list (see its own comment on
                              why: lib/dailyReportTemplates.ts's `project`). */}
                          {field.key === 'task_description' && template.supportsTmsTaskLink && (
                            <TmsNewTaskProjectSelect
                              projects={tmsProjects}
                              salesProjects={salesProjects}
                              error={tmsProjectsError}
                              projectId={asString(entry.tms_project_id)}
                              salesProjectId={asString(entry.sales_project_id)}
                              projectName={asString(entry.project)}
                              locked={disabled || isAutoRow}
                              onChange={({ projectId, salesProjectId, projectName }) =>
                                patchEntry(index, { tms_project_id: projectId, sales_project_id: salesProjectId, project: projectName })
                              }
                            />
                          )}
                        </Fragment>
                      ))}
                      {isTmsLinked && (
                        <a
                          className={styles.tmsLinkOut}
                          href={`/tms/tasks/${asString(entry.tms_task_id)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          View in TMS ↗
                        </a>
                      )}
                      {!disabled && isTmsLinked && (
                        <TmsLinkedTaskPanel
                          // Keyed by the TASK, not the row position. Without
                          // this the panel kept its instance — and its editor
                          // state — when rows were deleted or reordered, so a
                          // "Save to TMS" could write one task's text onto a
                          // different task that had shifted into that index.
                          key={asString(entry.tms_task_id)}
                          taskId={asString(entry.tms_task_id)}
                          taskName={asString(entry.task_description)}
                          description={asString(entry.task_description)}
                          priority={reverseAiPriority(asString(entry.priority))}
                          currentDeadline={asString(entry.due_date)}
                          tmsStatusLabel={asString(entry.tms_status_label)}
                          progressLabel={asString(entry.tms_progress_percent)}
                          onPatch={(patch) => patchEntry(index, patch)}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
  
            {!disabled && (
              <div className={styles.footerActions}>
                <Button
                  variant="secondary"
                  icon={<Plus size={15} />}
                  onClick={addEntry}
                  disabled={!!template.maxEntries && entries.length >= template.maxEntries}
                >
                  {template.layout !== 'rows' ? 'Add Task' : `Add ${template.entryNoun ?? 'Entry'}`}
                </Button>
                {template.supportsTmsTaskLink && (
                  <Button
                    variant="secondary"
                    icon={<Link2 size={15} />}
                    onClick={() => setTmsPickerTarget('new')}
                    disabled={!!template.maxEntries && entries.length >= template.maxEntries}
                  >
                    Link Technical Task
                  </Button>
                )}
                {entries.length === 0 && (
                  <span className={styles.savedHint}>
                    Add at least {template.minEntries ?? 1} {(template.entryNoun ?? 'entry').toLowerCase()} before submitting.
                  </span>
                )}
              </div>
            )}
            {tmsPickerTarget !== null && (
              <TmsTaskPicker
                employeeId={employeeId}
                alreadyLinkedTaskIds={entries.map((e) => asString(e.tms_task_id)).filter(Boolean)}
                onClose={() => setTmsPickerTarget(null)}
                onSelect={handleTmsTaskSelected}
              />
            )}
          </>
  ) : null;

  return (
    <div>
      {/* Sales: the project worked on comes first, above the activity grid. */}
      {template.layout !== 'rows' && entriesSection}

      {template.headerFields.length > 0 && (
        <div className={styles.formGrid}>
          {template.headerFields.map((field) =>
            field.key === 'work_link' && template.workLink ? (
              <WorkLinkSelect
                key={field.key}
                id="header-work-link"
                kinds={template.workLink.kinds}
                options={workLinkOptions}
                value={asString(value.header?.work_link)}
                savedName={asString(value.header?.work_link_name)}
                error={issues['header.work_link']}
                disabled={disabled}
                onChange={(next, name) =>
                  onChange({ ...value, header: { ...value.header, work_link: next, work_link_name: next === 'other' ? '' : name, ...(next === 'other' ? {} : { work_link_other: '' }) } })
                }
              />
            ) : (
            <FieldControl
              key={field.key}
              field={field}
              row={value.header ?? {}}
              path="header"
              issues={issues}
              disabled={disabled}
              onFieldChange={setHeader}
              derived={headerDerived}
            />
            )
          )}
        </div>
      )}

      {template.layout === 'matrix' && totals && (
        <div className={`${styles.matrixWrap} mx-rtable-wrap`}>
          <table className={styles.matrixTable}>
            <caption className="mx-sr-only">
              Today&apos;s activity counts by measure and product vertical, with calculated totals
            </caption>
            <thead>
              <tr>
                <th scope="col">Measure</th>
                {(template.channels ?? []).map((channel) => (
                  <th scope="col" key={channel} className={styles.numCol}>{channel}</th>
                ))}
                <th scope="col" className={styles.numCol}>Total</th>
              </tr>
            </thead>
            <tbody>
              {(template.measures ?? []).map((measure) => {
                const isAuto = template.autoMeasures?.includes(measure);
                return (
                  <tr key={measure}>
                    <th scope="row" className={styles.measureCell}>
                      {measure}
                      {isAuto && (
                        <span className={styles.autoMeasureBadge} title="Filled in automatically from your leads/quotations — not editable.">
                          Auto
                        </span>
                      )}
                    </th>
                    {(template.channels ?? []).map((channel) => {
                      const cellIssue = issues[`matrix.${measure}.${channel}`];
                      const cellCount = Number(value.matrix?.[measure]?.[channel]) || 0;
                      // An auto cell with something in it is clickable — the
                      // records behind that number, not just the number
                      // (this is the whole point: "4" on its own can't be
                      // checked, the leads/quotations it came from can). A
                      // zero cell has nothing to show, so it stays a plain
                      // disabled input same as before.
                      if (isAuto && cellCount > 0) {
                        return (
                          <td key={channel} className={styles.numCol}>
                            <button
                              type="button"
                              className={`${styles.matrixInput} ${styles.matrixInputAuto} ${styles.matrixAutoBtn}`}
                              onClick={() => openAutoDetail(measure, channel)}
                              title="Filled in automatically — click to see the records behind this number."
                              aria-label={`${measure}, ${channel}: ${cellCount}. View the records behind this number.`}
                            >
                              {cellCount}
                            </button>
                          </td>
                        );
                      }
                      return (
                        <td key={channel} className={styles.numCol}>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            inputMode="numeric"
                            className={`${styles.matrixInput} ${isAuto ? styles.matrixInputAuto : ''} ${cellIssue ? styles.matrixInputError : ''}`}
                            value={asString(value.matrix?.[measure]?.[channel])}
                            disabled={disabled || isAuto}
                            placeholder="0"
                            aria-label={`${measure}, ${channel}${isAuto ? ' (automatic)' : ''}`}
                            aria-invalid={cellIssue ? true : undefined}
                            onChange={(e) => setMatrixCell(measure, channel, e.target.value)}
                          />
                        </td>
                      );
                    })}
                    <td className={styles.totalCell}>{totals.byMeasure[measure] ?? 0}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td className={styles.measureCell}>Total</td>
                {(template.channels ?? []).map((channel) => (
                  <td key={channel} className={styles.totalCell}>{totals.byChannel[channel] ?? 0}</td>
                ))}
                <td className={`${styles.totalCell} ${styles.grandTotal}`}>{totals.overall}</td>
              </tr>
            </tfoot>
          </table>
          {!!template.autoMeasures?.length && (
            <SalesAutoAdjustments
              measures={template.autoMeasures}
              channels={template.channels ?? []}
              projects={workLinkOptions ? workLinkOptions.sales_project ?? [] : null}
              items={autoAdj}
              disabled={disabled}
              onChange={setAutoAdjustments}
            />
          )}
        </div>
      )}

      {template.layout === 'rows' && entriesSection}

      {autoDetailModal}
    </div>
  );
}
