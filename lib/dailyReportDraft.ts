import type { DailyReportPayloadInput, TemplateDefinition } from './dailyReportTemplates';
import { AUTO_ADJ_KEY, sanitizeAutoAdjustments } from './salesAutoAdjustments';

// The daily report's auto-saved copy (lib/formDraft.ts). One shape for every
// department: the form is drawn from the template, and the payload holds it all.

export const DAILY_REPORT_DRAFT_FORM = 'daily-report';
export const TEAM_REPORT_DRAFT_FORM = 'team-daily-report';
export const DAILY_REPORT_DRAFT_DAYS = 14;

export interface DailyReportDraft {
  /** The department format it was typed into; another one has other fields. */
  template: string;
  /** savedVersion() of the server's copy it was typed over. */
  base: string;
  payload: DailyReportPayloadInput;
}

/**
 * Which save of the report is on the server, '' if none. Its newest history row,
 * because updated_at does not move when only the rows of a report change.
 */
export function savedVersion(revisions: { id: string }[] | null | undefined): string {
  return revisions?.[0]?.id ?? '';
}

/**
 * The typed copy, with everything the system fills in itself taken from the
 * server's fresh answer: the Sales auto cells (plus this copy's own manual
 * additions to them) and GEM's Proposal Creation rows.
 */
export function restoreDailyReportPayload(
  typed: DailyReportPayloadInput,
  fresh: DailyReportPayloadInput,
  template: Pick<TemplateDefinition, 'autoMeasures' | 'channels'>
): DailyReportPayloadInput {
  const measures = template.autoMeasures ?? [];
  const channels = template.channels ?? [];
  const matrix = { ...typed.matrix };
  const added = (payload: DailyReportPayloadInput, measure: string, channel: string) =>
    sanitizeAutoAdjustments(payload.header?.[AUTO_ADJ_KEY], measures, channels)
      .filter((a) => a.measure === measure && a.channel === channel)
      .reduce((sum, a) => sum + a.count, 0);
  for (const measure of measures) {
    const row = fresh.matrix?.[measure];
    if (!row) continue;
    matrix[measure] = Object.fromEntries(
      Object.entries(row).map(([channel, value]) => [
        channel,
        (Number(value) || 0) - added(fresh, measure, channel) + added(typed, measure, channel)
      ])
    );
  }

  const autoRows = new Map(
    (fresh.entries ?? []).filter((e) => e.proposal_quotation_id).map((e) => [String(e.proposal_quotation_id), e])
  );
  const entries = (typed.entries ?? []).map((entry) => {
    const id = entry.proposal_quotation_id ? String(entry.proposal_quotation_id) : '';
    const auto = autoRows.get(id);
    if (auto) autoRows.delete(id);
    return auto ?? entry;
  });
  return { header: typed.header ?? {}, matrix, entries: [...entries, ...autoRows.values()] };
}
