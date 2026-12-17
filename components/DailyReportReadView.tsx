'use client';

import { DailyReportRecord } from '@/lib/types';
import {
  DailyReportFieldDef,
  TemplateDefinition,
  computeDerivedValues,
  computeMatrixTotals
} from '@/lib/dailyReportTemplates';
import { formatIstClock, formatIstDate } from '@/lib/dailyReportTime';
import { useSalesAutoDetail } from './useSalesAutoDetail';
import styles from './dailyReport.module.css';
import SalesAutoAdjustments from './SalesAutoAdjustments';
import { AUTO_ADJ_KEY, sanitizeAutoAdjustments } from '@/lib/salesAutoAdjustments';

// Reading somebody else's report, as opposed to filling one in.
//
// A manager used to be shown DailyReportForm with `disabled` — the data-entry
// form, greyed out. That is a bad way to read anything, and on the Sales
// template it was close to unreadable: twenty-one disabled number inputs in a
// grid, most of them containing "0", with the handful of figures that actually
// meant something buried among them.
//
// So this is a separate component rather than another flag on the form. The
// two have genuinely different jobs: the form gives every field equal weight
// because any of them might be the one you are about to type in, whereas
// reading wants the opposite — the few things that happened, stated plainly,
// and the silence left silent. Nothing here is editable and nothing here
// writes; the form is still what edits, and the full grid is one click away
// underneath for anyone who wants every cell.

function asText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join(', ');
  return String(value).trim();
}

// Derived values arrive as DerivedEntryValues — a concrete shape, not an
// index signature — but a template addresses them by field key, so the lookup
// needs one cast. Kept here, once, rather than loosening the types of
// everything that touches them.
function pickDerived(source: object | undefined, key: string): unknown {
  return source ? (source as Record<string, unknown>)[key] : undefined;
}

/**
 * A stored value as a reader should see it.
 *
 * Dates and times are stored in the machine forms their inputs produce —
 * '2026-11-02' and '18:58' — and this view used to print them exactly as
 * stored. On the row templates that is most of the page: a GEM Sales report
 * reviewed in a day listed "Communication Date 2026-11-02", "Due Date
 * 2026-11-14", "From 09:30". Reading a filed report is not reading a form,
 * so they are rendered the way the rest of the module renders a date.
 */
function displayText(field: DailyReportFieldDef, value: unknown): string {
  const text = asText(value);
  if (!text) return '';
  if (field.type === 'date') return formatIstDate(text);
  if (field.type === 'time') return formatIstClock(text);
  return text;
}

/** Fields worth showing: not hidden, and with something in them. */
function readableFields(
  fields: DailyReportFieldDef[],
  values: Record<string, unknown>,
  derived: object = {}
): { field: DailyReportFieldDef; text: string }[] {
  return fields
    .filter((field) => !field.hidden)
    .map((field) => ({
      field,
      // A computed field's value never comes from the payload — it is derived
      // server-side, which is why it is looked up separately here.
      text: displayText(field, field.type === 'computed' ? pickDerived(derived, field.key) ?? values[field.key] : values[field.key])
    }))
    .filter((entry) => entry.text !== '');
}

/** A long answer reads as prose; a short one reads as a value. */
function FieldBlock({ field, text }: { field: DailyReportFieldDef; text: string }) {
  const isProse = field.type === 'textarea' || text.length > 80 || text.includes('\n');
  return (
    <div className={isProse ? styles.readProseField : styles.readField}>
      <dt className={styles.readLabel}>{field.label}</dt>
      <dd className={isProse ? styles.readProse : styles.readValue}>{text}</dd>
    </div>
  );
}


/** The entries of a report, one card each — shared by every layout that has them. */
function EntryList({ report, template, today, noun }: { report: DailyReportRecord; template: TemplateDefinition; today: string; noun: string }) {
  return (
    <div className={styles.readEntryList}>
      {report.entries.map((entry, index) => {
        const data = (entry.data ?? {}) as Record<string, unknown>;
        // The STORED derived values, not a fresh computation. Days Left
        // and Overdue are both relative to "today", so re-deriving them
        // would make a report from last week read differently now than
        // it did when it was filed — and this view's whole job is to
        // show what was filed. Recomputed only as a fallback for a row
        // saved before derived values were stored.
        const derived = {
          ...computeDerivedValues(template, report.report_date, data, index, today),
          ...((entry.derived ?? {}) as Record<string, unknown>)
        };
        const fields = readableFields(template.rowFields, data, derived);
        const code = asText(derived.task_code);
        // The link's name is a hidden field — shown here, once, as the
        // entry's "for" rather than as a row in the field list.
        const linked = asText(data.work_link) && asText(data.work_link) !== 'other' ? asText(data.work_link_name) || 'Linked record' : '';
        return (
          <article key={entry.id ?? index} className={styles.readEntry}>
            <header className={styles.readEntryHead}>
              <span className={styles.readEntryIndex}>
                {noun} {index + 1}
              </span>
              {code && <span className={styles.readEntryCode}>{code}</span>}
              {linked && <span className={styles.readEntryCode} title="Linked to">↳ {linked}</span>}
            </header>
            <dl className={styles.readFieldList}>
              {fields
                // The code is already in the header above; repeating it
                // as a field is noise.
                .filter(({ field }) => field.key !== 'task_code')
                .map(({ field, text }) => (
                  <FieldBlock key={field.key} field={field} text={text} />
                ))}
            </dl>
          </article>
        );
      })}
    </div>
  );
}

export default function DailyReportReadView({
  report,
  template,
  today,
  employeeId
}: {
  report: DailyReportRecord;
  template: TemplateDefinition;
  today: string;
  employeeId?: string;
}) {
  // Same records-behind-the-number popup as the full grid's auto cells —
  // see useSalesAutoDetail's own comment for why this view needs it too.
  const { openAutoDetail, modal: autoDetailModal } = useSalesAutoDetail(report.report_date, employeeId);
  const headerFields = readableFields(template.headerFields, report.payload, report.header_derived);
  // A header-level project link (AV) — its name is a hidden field, shown first.
  const headerLink = asText(report.payload?.work_link) && asText(report.payload?.work_link) !== 'other' ? asText(report.payload?.work_link_name) : '';
  if (headerLink) headerFields.unshift({ field: { key: 'work_link_name', label: 'Project', type: 'text' }, text: headerLink });

  // ---------------------------------------------------------------- matrix
  if (template.layout === 'matrix') {
    const totals = computeMatrixTotals(template, report.matrix ?? {});
    const channels = template.channels ?? [];
    const measures = template.measures ?? [];
    const active = measures.filter((m) => (totals.byMeasure[m] ?? 0) > 0);
    const quiet = measures.filter((m) => (totals.byMeasure[m] ?? 0) === 0);

    return (
      <div className={styles.readView}>
        {/* The one number a manager is actually after, and where it came
            from — rather than making them add up a grid themselves. */}
        <div className={styles.readHeadline}>
          <div>
            <span className={styles.readHeadlineNumber}>{totals.overall}</span>
            <span className={styles.readHeadlineUnit}>
              {totals.overall === 1 ? 'activity logged' : 'activities logged'}
            </span>
          </div>
          {totals.overall > 0 && (
            <div className={styles.readChannelSplit}>
              {channels
                .filter((c) => (totals.byChannel[c] ?? 0) > 0)
                .map((c) => (
                  <span key={c} className={styles.readChannelChip}>
                    {c} <strong>{totals.byChannel[c]}</strong>
                  </span>
                ))}
            </div>
          )}
        </div>

        {active.length > 0 ? (
          // Template order, not biggest-first: these measures are a funnel
          // (leads -> calls -> quotations -> orders), and reading them in
          // order is how you see where somebody's day actually went.
          <dl className={styles.readMeasureList}>
            {active.map((measure) => {
              const isAuto = template.autoMeasures?.includes(measure);
              const contributing = channels.filter((c) => (Number(report.matrix?.[measure]?.[c]) || 0) > 0);
              return (
                <div key={measure} className={styles.readMeasureRow}>
                  <dt className={styles.readMeasureName}>{measure}</dt>
                  <dd className={styles.readMeasureValue}>
                    <span className={styles.readMeasureTotal}>{totals.byMeasure[measure]}</span>
                    {/* Only the verticals that contributed. "AI 2 · AV 3" says
                        the same as a row of 2, 3, 0 without the reader having
                        to map columns to headings. An auto measure's figures
                        are clickable here too — same records popup as the
                        full grid's own auto cells below, reached without
                        opening the grid first. */}
                    <span className={styles.readMeasureBreakdown}>
                      {contributing.map((c, index) => {
                        const count = Number(report.matrix?.[measure]?.[c]) || 0;
                        return (
                          <span key={c}>
                            {index > 0 && ' · '}
                            {isAuto ? (
                              <button
                                type="button"
                                className={styles.readMeasureAutoBtn}
                                onClick={() => openAutoDetail(measure, c)}
                                title="Filled in automatically — click to see the records behind this number."
                              >
                                {c} {count}
                              </button>
                            ) : (
                              `${c} ${count}`
                            )}
                          </span>
                        );
                      })}
                    </span>
                  </dd>
                </div>
              );
            })}
          </dl>
        ) : (
          <p className={styles.readEmptyNote}>
            No activity was logged against any measure for this day.
          </p>
        )}
        {template.autoMeasures?.length ? (
          <SalesAutoAdjustments
            measures={template.autoMeasures}
            channels={channels}
            projects={[]}
            items={sanitizeAutoAdjustments(report.payload?.[AUTO_ADJ_KEY], template.autoMeasures, channels)}
            disabled
            onChange={() => {}}
          />
        ) : null}

        {quiet.length > 0 && active.length > 0 && (
          // Stated once, quietly, instead of as a dozen zeros competing with
          // the real figures — but still stated, because "nothing on
          // meetings" is itself worth knowing.
          <p className={styles.readQuietNote}>
            Nothing logged for {quiet.join(', ')}.
          </p>
        )}

        {headerFields.length > 0 && (
          <dl className={styles.readFieldList}>
            {headerFields.map(({ field, text }) => (
              <FieldBlock key={field.key} field={field} text={text} />
            ))}
          </dl>
        )}

        {report.entries.length > 0 && <EntryList report={report} template={template} today={today} noun={template.entryNoun ?? 'Entry'} />}

        {autoDetailModal}
      </div>
    );
  }

  // ------------------------------------------------------------------ rows
  // A report filed before its template became rows-based (AV used to be one
  // narrative per day) has its fields in the payload and no entries — shown
  // as its single entry so it still reads in full.
  if (template.layout === 'rows' && !report.entries.length && !template.headerFields.length && Object.keys(report.payload ?? {}).length) {
    report = { ...report, entries: [{ id: report.id, data: report.payload, derived: report.header_derived } as (typeof report.entries)[number]] };
  }
  if (template.layout === 'rows') {
    const noun = template.entryNoun ?? 'Entry';
    return (
      <div className={styles.readView}>
        <div className={styles.readHeadline}>
          <div>
            <span className={styles.readHeadlineNumber}>{report.entries.length}</span>
            <span className={styles.readHeadlineUnit}>
              {report.entries.length === 1 ? noun.toLowerCase() : `${noun.toLowerCase()}s`}
            </span>
          </div>
        </div>

        {headerFields.length > 0 && (
          <dl className={styles.readFieldList}>
            {headerFields.map(({ field, text }) => (
              <FieldBlock key={field.key} field={field} text={text} />
            ))}
          </dl>
        )}

        {report.entries.length === 0 ? (
          <p className={styles.readEmptyNote}>No {noun.toLowerCase()}s were recorded for this day.</p>
        ) : (
          <EntryList report={report} template={template} today={today} noun={noun} />
        )}
      </div>
    );
  }

  // ------------------------------------------------------------- narrative
  return (
    <div className={styles.readView}>
      {headerFields.length === 0 ? (
        <p className={styles.readEmptyNote}>This report was filed with nothing written in it.</p>
      ) : (
        <dl className={styles.readFieldList}>
          {headerFields.map(({ field, text }) => (
            <FieldBlock key={field.key} field={field} text={text} />
          ))}
        </dl>
      )}
      {report.entries.length > 0 && <EntryList report={report} template={template} today={today} noun={template.entryNoun ?? 'Entry'} />}
    </div>
  );
}
