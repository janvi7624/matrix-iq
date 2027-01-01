'use client';

import calcStyles from './calculator.module.css';
import Select from './ui/Select';
import { WORK_LINK_KIND_LABEL, WORK_LINK_OTHER, type WorkLinkKind } from '@/lib/dailyReportTemplates';

export interface WorkLinkOption {
  id: string;
  name: string;
  hint?: string;
  mine?: boolean;
}

export type WorkLinkOptions = Partial<Record<WorkLinkKind, WorkLinkOption[]>>;

const PLURAL: Record<WorkLinkKind, string> = {
  sales_project: 'Sales Projects',
  tms_task: 'Technical Tasks',
  marketing_request: 'Marketing Requests'
};

/**
 * "Which project / request was this for?" — the mandatory first choice on a
 * daily-report entry for templates with `workLink`. Value is 'other' or
 * '<kind>:<id>'; the server derives the kind-specific id field from it
 * (lib/dailyReportTemplates.ts normalizeWorkLink), and the linked record's
 * page lists the entry in its daily-report log.
 */
export default function WorkLinkSelect({
  id,
  kinds,
  options,
  value,
  savedName,
  error,
  disabled,
  onChange
}: {
  id: string;
  kinds: WorkLinkKind[];
  options: WorkLinkOptions | null;
  value: string;
  savedName: string;
  error?: string;
  disabled?: boolean;
  onChange: (value: string, name: string) => void;
}) {
  const label = kinds.length === 1 ? WORK_LINK_KIND_LABEL[kinds[0]] : 'Project / Task';
  const all = kinds.flatMap((k) => (options?.[k] ?? []).map((o) => ({ ...o, value: `${k}:${o.id}` })));
  // A saved link the list no longer offers (closed project, reassigned
  // request) still has to show as selected rather than silently blank.
  const stale = value && value !== WORK_LINK_OTHER && !all.some((o) => o.value === value);
  const noneAvailable = options !== null && all.length === 0;

  return (
    <div className={calcStyles.field} style={{ gridColumn: '1 / -1' }}>
      <label className={calcStyles.label} htmlFor={id}>
        {label} *
      </label>
      <Select
        id={id}
        value={value}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        onChange={(e) => {
          const next = e.target.value;
          const picked = all.find((o) => o.value === next);
          onChange(next, picked?.name ?? '');
        }}
      >
        <option value="">{options === null ? 'Loading…' : `— Select ${label.toLowerCase()} —`}</option>
        <option value={WORK_LINK_OTHER}>Other — not linked to a {kinds.length === 1 ? label.toLowerCase() : 'project'}</option>
        {stale && <option value={value}>{savedName || 'Linked record'}</option>}
        {kinds.map((k) => {
          const list = (options?.[k] ?? []).slice().sort((a, b) => Number(!!b.mine) - Number(!!a.mine));
          if (!list.length) return null;
          return (
            <optgroup key={k} label={PLURAL[k]}>
              {list.map((o) => (
                <option key={o.id} value={`${k}:${o.id}`}>
                  {o.name}
                  {o.hint ? ` — ${o.hint}` : ''}
                </option>
              ))}
            </optgroup>
          );
        })}
      </Select>
      {error && (
        <div className={calcStyles.small} style={{ color: 'var(--mx-danger, #b42318)' }} role="alert">
          {error}
        </div>
      )}
      <div className={calcStyles.small}>
        {value === WORK_LINK_OTHER
          ? 'Describe what this was for below.'
          : noneAvailable
            ? `No ${PLURAL[kinds[0]].toLowerCase()} are assigned to you yet — choose Other and describe it.`
            : `This entry will show in the ${kinds.length === 1 ? label.toLowerCase() : 'project'}’s daily report log.`}
      </div>
    </div>
  );
}
