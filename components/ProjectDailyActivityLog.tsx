'use client';

import { useEffect, useState } from 'react';
import calcStyles from './calculator.module.css';
import historyStyles from './quotationHistory.module.css';
import StatusBadge from './ui/StatusBadge';

interface ActivityEntry {
  entry_id: string;
  report_id: string;
  report_date: string;
  submission_status: string;
  template_key: string;
  employee_name: string | null;
  data: Record<string, unknown>;
}

const str = (v: unknown) => (Array.isArray(v) ? v.join(', ') : typeof v === 'string' ? v.trim() : v == null ? '' : String(v));

// The first descriptive text a row carries — differs by activity.
const SUMMARY_KEYS = ['work_done', 'completed_work', 'task_details', 'work_progress', 'work_link_other', 'purpose_brief', 'activity_brief', 'task_description', 'comm_outcome_next_action', 'onsite_outcome_feedback', 'documents_required', 'inoffice_outcome_action_items'];
const STATUS_KEYS = ['current_status', 'submission_status', 'document_preparation_status', 'status'];
const WHO_KEYS = ['client_vendor_name', 'client', 'contact_organization_name', 'client_organization', 'vendor_name'];
const TEAM_KEYS = ['communication_team_members', 'participant_team_members', 'visit_team_members'];

// Which department's report an entry came from, for the Activity column.
const TEMPLATE_LABEL: Record<string, string> = { sales: 'Sales', gem_sales: 'GeM Sales', av: 'AV', rnd: 'R&D', robotics: 'Robotics', ai: 'AI', marketing: 'Marketing' };

function firstOf(data: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = str(data[k]);
    if (v) return v;
  }
  return '';
}

function formatDate(iso: string): string {
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/**
 * Daily-report rows (GEM Sales activity, etc.) that their authors linked to
 * this Sales Project — listed as the project's task log, newest first.
 */
export default function ProjectDailyActivityLog({
  projectId,
  endpoint,
  emptyText
}: {
  projectId?: string;
  /** Defaults to the Sales Project log; TMS projects and marketing requests pass their own. */
  endpoint?: string;
  emptyText?: string;
}) {
  const url = endpoint ?? `/api/projects/${projectId}/daily-activity`;
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(url);
        const body = await res.json();
        if (cancelled) return;
        if (!res.ok) setError(body.error || 'Could not load daily report tasks.');
        else setEntries(body.entries);
      } catch {
        if (!cancelled) setError('Could not reach the server.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (error) return <div className={historyStyles.detailPanel}><div className={calcStyles.small}>{error}</div></div>;
  if (entries === null) return <div className={historyStyles.detailPanel}><div className={calcStyles.small}>Loading…</div></div>;
  if (entries.length === 0) {
    return (
      <div className={historyStyles.detailPanel}>
        <div className={calcStyles.small}>{emptyText ?? 'No daily report activity is linked to this project yet. When someone picks this project on an entry of their daily report, it appears here.'}</div>
      </div>
    );
  }

  return (
    <div className={`${historyStyles.detailPanel} ${historyStyles.detailPanelFlush}`}>
      <div className={historyStyles.tableWrap}>
        <table className={historyStyles.table}>
          <thead>
            <tr>
              <th>Date</th>
              <th>Task ID</th>
              <th>By</th>
              <th>Activity</th>
              <th>Details</th>
              <th>Status</th>
              <th>Report</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => {
              const activity = str(e.data.gem_team_activity) || [TEMPLATE_LABEL[e.template_key] ?? '', str(e.data.project)].filter(Boolean).join(' · ') || '—';
              const who = firstOf(e.data, WHO_KEYS);
              const team = firstOf(e.data, TEAM_KEYS);
              const summary = firstOf(e.data, SUMMARY_KEYS);
              const status = firstOf(e.data, STATUS_KEYS);
              return (
                <tr key={e.entry_id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDate(e.report_date)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{str(e.data.task_code) || '—'}</td>
                  <td>{e.employee_name || '—'}</td>
                  <td>{activity}</td>
                  <td style={{ maxWidth: 420 }}>
                    {who && <div><strong>{who}</strong></div>}
                    {summary && <div className={calcStyles.small} style={{ whiteSpace: 'pre-wrap' }}>{summary.length > 240 ? `${summary.slice(0, 240)}…` : summary}</div>}
                    {team && <div className={calcStyles.small}>Team: {team}</div>}
                  </td>
                  <td>{status || '—'}</td>
                  <td>
                    <StatusBadge tone={e.submission_status === 'SUBMITTED' ? 'done' : 'pending'} label={e.submission_status === 'SUBMITTED' ? 'Submitted' : 'Draft'} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
