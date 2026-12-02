'use client';

import { useEffect, useState } from 'react';
import AppShell from './AppShell';
import AiAdminTabs from './AiAdminTabs';
import { SkeletonRows } from './ui/Skeleton';
import historyStyles from './quotationHistory.module.css';

interface Run {
  id: string;
  lead_id: string | null;
  department_id: string | null;
  purpose: string;
  provider: string;
  model: string;
  status: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_usd: string | number;
  latency_ms: number;
  attempts: number;
  retrieval_mode: string;
  usage_unknown?: boolean;
  error_message: string;
  created_at: string;
  output_json?: unknown;
  redacted?: string;
}

/** DECIMAL arrives from Postgres as a string; never add these raw. */
function toNumber(value: string | number | null | undefined): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value !== 'string' || !value.trim()) return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const STATUS_CLASS: Record<string, string> = {
  ok: historyStyles.statusConfirmed,
  pending: historyStyles.statusPending,
  timeout: historyStyles.statusAtRisk,
  provider_error: historyStyles.statusRejected,
  internal_error: historyStyles.statusRejected,
  schema_invalid: historyStyles.statusAtRisk,
  refused: historyStyles.statusCancelled,
  no_key: historyStyles.statusNotStarted
};

export default function AiRunLogView() {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    setRuns(null);
    fetch(`/api/admin/ai/runs${query}`)
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((data) => setRuns(data as Run[]))
      .catch(() => setError('Could not load the run log.'));
  }, [status]);

  const totalCost = (runs ?? []).reduce((sum, r) => sum + toNumber(r.cost_usd), 0);
  const unknownSpend = (runs ?? []).filter((r) => r.usage_unknown).length;
  const failures = (runs ?? []).filter((r) => r.status !== 'ok' && r.status !== 'pending').length;
  const uncosted = (runs ?? []).filter((r) => r.status === 'ok' && toNumber(r.cost_usd) === 0).length;

  const content = !runs ? (
    error ? <div className={historyStyles.loginError}>{error}</div> : <SkeletonRows rows={8} />
  ) : (
    <>
      <AiAdminTabs active="/admin/ai/runs" isAiAdmin />
      {error && <div className={historyStyles.loginError}>{error}</div>}

      <div className={historyStyles.summaryCardGrid}>
        <div className={historyStyles.summaryCard}>
          <div className={historyStyles.summaryCardLabel}>Runs shown</div>
          <div className={historyStyles.summaryCardValue}>{runs.length}</div>
        </div>
        <div className={historyStyles.summaryCard}>
          <div className={historyStyles.summaryCardLabel}>Cost (USD)</div>
          <div className={historyStyles.summaryCardValue}>{totalCost.toFixed(4)}</div>
        </div>
        <div className={historyStyles.summaryCard}>
          <div className={historyStyles.summaryCardLabel}>Failures</div>
          <div className={historyStyles.summaryCardValue}>{failures}</div>
        </div>
        <div className={historyStyles.summaryCard}>
          <div className={historyStyles.summaryCardLabel}>Billed, amount unknown</div>
          <div className={historyStyles.summaryCardValue}>{unknownSpend}</div>
        </div>
      </div>

      {unknownSpend > 0 && (
        <div className={historyStyles.historyCard}>
          <p className={historyStyles.sub}>
            {unknownSpend} run{unknownSpend === 1 ? '' : 's'} were aborted mid-call. The provider generated and
            billed tokens that never reached us, so the cost above understates the real figure &mdash; reconcile
            against the provider&rsquo;s own invoice rather than this total.
          </p>
        </div>
      )}

      {uncosted > 0 && (
        <div className={historyStyles.historyCard}>
          <p className={historyStyles.sub}>
            {uncosted} successful run{uncosted === 1 ? '' : 's'} cost 0, which usually means that provider has
            no pricing configured rather than that the call was free.
          </p>
        </div>
      )}

      <div className={historyStyles.toolbar}>
        <label className={historyStyles.loginField}>
          Status
          <select className={historyStyles.plainSelect} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {['ok', 'pending', 'timeout', 'provider_error', 'internal_error', 'schema_invalid', 'refused', 'no_key'].map(
              (s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              )
            )}
          </select>
        </label>
      </div>

      <div className={historyStyles.tableWrap}>
        <table className={historyStyles.table}>
          <thead>
            <tr>
              <th>When</th>
              <th>Status</th>
              <th>Provider</th>
              <th>Tokens</th>
              <th>Cost</th>
              <th>Latency</th>
              <th>Tries</th>
              <th>Retrieval</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => (
              <tr key={run.id}>
                <td className={historyStyles.cellDate}>{run.created_at.slice(0, 16).replace('T', ' ')}</td>
                <td>
                  <span className={`${historyStyles.statusBadge} ${STATUS_CLASS[run.status] ?? ''}`}>
                    {run.status}
                  </span>
                </td>
                <td className={historyStyles.truncateCell}>
                  {run.provider}
                  <div className={historyStyles.small}>{run.model}</div>
                </td>
                <td className={historyStyles.num}>
                  {run.usage_unknown ? 'unknown' : run.total_tokens}
                </td>
                <td className={historyStyles.amount}>{toNumber(run.cost_usd).toFixed(4)}</td>
                <td className={historyStyles.num}>{run.latency_ms} ms</td>
                <td className={historyStyles.num}>{run.attempts}</td>
                <td>{run.retrieval_mode}</td>
                <td className={historyStyles.remarkClamp}>
                  {run.redacted ? (
                    <span className={historyStyles.mutedInline}>{run.redacted}</span>
                  ) : (
                    run.error_message || ''
                  )}
                </td>
              </tr>
            ))}
            {runs.length === 0 && (
              <tr>
                <td colSpan={9}>No runs yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className={historyStyles.historyCard}>
        <p className={historyStyles.sub}>
          The full prompt is never shown here, to anyone. It contains the customer&rsquo;s message verbatim, and
          the log does not select that column at all.
        </p>
      </div>
    </>
  );

  return (
    <AppShell title="AI Run Log" subtitle="Every provider call: outcome, tokens, cost and latency">
      {content}
    </AppShell>
  );
}
