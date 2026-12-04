'use client';

import { useEffect, useState } from 'react';
import { Activity, AlertTriangle, IndianRupee, HelpCircle, ListOrdered, Lock } from 'lucide-react';
import AppShell from './AppShell';
import AiAdminTabs from './AiAdminTabs';
import { SkeletonRows } from './ui/Skeleton';
import Select from './ui/Select';
import StatTile from './ui/StatTile';
import EmptyState from './ui/EmptyState';
import { AiNotice, AiPill, AiSection, aiStyles } from './ai/AiUi';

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

const STATUSES = ['ok', 'pending', 'timeout', 'provider_error', 'internal_error', 'schema_invalid', 'refused', 'no_key'] as const;
const STATUS_LABEL: Record<string, string> = {
  ok: 'OK',
  pending: 'Pending',
  timeout: 'Timed out',
  provider_error: 'Provider error',
  internal_error: 'Internal error',
  schema_invalid: 'Invalid answer',
  refused: 'Refused',
  no_key: 'No API key'
};
const STATUS_TONE: Record<string, 'on' | 'off' | 'warn' | 'bad'> = {
  ok: 'on',
  pending: 'off',
  timeout: 'warn',
  schema_invalid: 'warn',
  provider_error: 'bad',
  internal_error: 'bad',
  refused: 'off',
  no_key: 'off'
};

function when(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso.slice(0, 16).replace('T', ' ')
    : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function AiRunLogView() {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  // Rupees per dollar, from AI Settings (display only; cost_usd is stored).
  const [inrRate, setInrRate] = useState(95);
  useEffect(() => {
    fetch('/api/admin/ai/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => { if (s && Number(s.usdToInrRate) > 0) setInrRate(Number(s.usdToInrRate)); })
      .catch(() => {});
  }, []);
  const inr = (usd: number) => `₹${(usd * inrRate).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  useEffect(() => {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    fetch(`/api/admin/ai/runs${query}`)
      .then(async (r) => {
        if (!r.ok) {
          // Say WHY — a bare "Could not load" gave nobody anything to act on.
          const body = await r.json().catch(() => null);
          const reason =
            r.status === 401 ? 'your session has expired, sign in again'
            : r.status === 403 ? 'only admins can view the AI run log'
            : body?.error || `server error ${r.status}`;
          throw new Error(reason);
        }
        return r.json();
      })
      .then((data) => {
        setRuns(data as Run[]);
        setError('');
      })
      .catch((e: unknown) => setError(`Could not load the run log: ${e instanceof Error ? e.message : 'could not reach the server'}.`));
  }, [status]);

  const totalCost = (runs ?? []).reduce((sum, r) => sum + toNumber(r.cost_usd), 0);
  const unknownSpend = (runs ?? []).filter((r) => r.usage_unknown).length;
  const failures = (runs ?? []).filter((r) => r.status !== 'ok' && r.status !== 'pending').length;
  const uncosted = (runs ?? []).filter((r) => r.status === 'ok' && toNumber(r.cost_usd) === 0).length;

  const content = !runs ? (
    error ? <AiNotice tone="error">{error}</AiNotice> : <SkeletonRows rows={8} />
  ) : (
    <div className={aiStyles.stack}>
      <AiAdminTabs active="/admin/ai/runs" isAiAdmin />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <StatTile label="Runs shown" value={runs.length} icon={<Activity size={18} />} tone="info" />
        <StatTile label={`Cost (INR) · US$ ${totalCost.toFixed(4)} @ ₹${inrRate}`} value={inr(totalCost)} icon={<IndianRupee size={18} />} tone="brand" />
        <StatTile label="Failures" value={failures} icon={<AlertTriangle size={18} />} tone={failures ? 'danger' : 'success'} />
        <StatTile label="Billed, amount unknown" value={unknownSpend} icon={<HelpCircle size={18} />} tone={unknownSpend ? 'warning' : 'default'} />
      </div>

      {unknownSpend > 0 && (
        <AiNotice tone="warn">
          {unknownSpend} run{unknownSpend === 1 ? ' was' : 's were'} aborted mid-call. The provider billed tokens that never reached us, so the cost above is too low — reconcile against the provider&rsquo;s own invoice.
        </AiNotice>
      )}
      {uncosted > 0 && (
        <AiNotice tone="info">
          {uncosted} successful run{uncosted === 1 ? '' : 's'} cost 0 — usually that provider has no pricing configured, not that the call was free.
        </AiNotice>
      )}

      <AiSection
        icon={ListOrdered}
        title="Runs"
        description="Every provider call: outcome, tokens, cost and latency."
        aside={
          <div style={{ minWidth: 190 }}>
            <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
              <option value="">All statuses</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </Select>
          </div>
        }
      >
        {runs.length === 0 ? (
          <div style={{ padding: '12px 0' }}>
            <EmptyState icon={Activity} title={status ? 'No runs with this status' : 'No runs yet'} message="Runs appear here as soon as AI analyses a lead." />
          </div>
        ) : (
          <div className={aiStyles.tableWrap} style={{ margin: '0 -20px' }}>
            <table className={aiStyles.table}>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Status</th>
                  <th>Provider</th>
                  <th className={aiStyles.num}>Tokens</th>
                  <th className={aiStyles.num}>Cost</th>
                  <th className={aiStyles.num}>Latency</th>
                  <th className={aiStyles.num}>Tries</th>
                  <th>Retrieval</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{when(run.created_at)}</td>
                    <td>
                      <AiPill tone={STATUS_TONE[run.status] ?? 'off'}>{STATUS_LABEL[run.status] ?? run.status}</AiPill>
                    </td>
                    <td>
                      <strong style={{ textTransform: 'capitalize' }}>{run.provider}</strong>
                      <div className={`${aiStyles.muted} ${aiStyles.mono}`}>{run.model}</div>
                    </td>
                    <td className={aiStyles.num}>{run.usage_unknown ? <span className={aiStyles.muted}>unknown</span> : run.total_tokens.toLocaleString('en-IN')}</td>
                    <td className={aiStyles.num} title={`US$ ${toNumber(run.cost_usd).toFixed(6)}`}>{inr(toNumber(run.cost_usd))}</td>
                    <td className={aiStyles.num}>{(run.latency_ms / 1000).toFixed(1)} s</td>
                    <td className={aiStyles.num}>{run.attempts}</td>
                    <td>{run.retrieval_mode}</td>
                    <td style={{ maxWidth: 280 }}>
                      {run.redacted ? <span className={aiStyles.muted}>{run.redacted}</span> : <span style={{ color: run.error_message ? '#991b1b' : undefined }}>{run.error_message || '—'}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AiSection>

      <AiNotice tone="info">
        <Lock size={14} style={{ flex: 'none', marginTop: 2 }} />
        <span>The full prompt is never shown here, to anyone. It contains the customer&rsquo;s message verbatim, and the log does not read that column at all.</span>
      </AiNotice>
    </div>
  );

  return (
    <AppShell title="AI Run Log" subtitle="Every provider call: outcome, tokens, cost and latency">
      {content}
    </AppShell>
  );
}
