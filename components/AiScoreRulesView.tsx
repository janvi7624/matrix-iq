'use client';

import { useEffect, useState } from 'react';
import AppShell from './AppShell';
import AiAdminTabs from './AiAdminTabs';
import { SkeletonRows } from './ui/Skeleton';
import historyStyles from './quotationHistory.module.css';

interface Rule {
  key: string;
  label: string;
  signal: string;
  operator: string;
  comparand: unknown;
  weight: number;
  min_confidence: string | number;
  status?: string;
}

function describeComparand(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object' && Object.keys(value as object).length === 0) return '';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export default function AiScoreRulesView() {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [error, setError] = useState('');
  const [savingKey, setSavingKey] = useState('');

  useEffect(() => {
    fetch('/api/admin/ai/score-rules')
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((data) => setRules(data as Rule[]))
      .catch(() => setError('Could not load scoring rules.'));
  }, []);

  async function saveWeight(rule: Rule, weight: number) {
    setSavingKey(rule.key);
    setError('');
    try {
      const response = await fetch('/api/admin/ai/score-rules', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: rule.key,
          label: rule.label,
          signal: rule.signal,
          operator: rule.operator,
          comparand: rule.comparand,
          weight,
          minConfidence: Number(rule.min_confidence),
          status: rule.status ?? 'active'
        })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || String(response.status));
      }
      setRules((prev) => prev?.map((r) => (r.key === rule.key ? { ...r, weight } : r)) ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the rule.');
    } finally {
      setSavingKey('');
    }
  }

  const content = !rules ? (
    error ? <div className={historyStyles.loginError}>{error}</div> : <SkeletonRows rows={6} />
  ) : (
    <>
      <AiAdminTabs active="/admin/ai/score-rules" />
      {error && <div className={historyStyles.loginError}>{error}</div>}

      <div className={historyStyles.historyCard}>
        <p className={historyStyles.sub}>
          The AI extracts fields; these rules turn fields into points. It does not set the band itself &mdash;
          that separation is what makes a score arguable with rather than asserted. A field below its
          confidence floor contributes nothing, so a guess cannot quietly become a score.
        </p>
        <p className={historyStyles.sub}>
          There is deliberately no rule for message volume. Somebody sending five messages because they are
          confused is not a hotter lead than somebody who stated a budget once.
        </p>
      </div>

      <div className={historyStyles.tableWrap}>
        <table className={historyStyles.table}>
          <thead>
            <tr>
              <th>Rule</th>
              <th>Reads</th>
              <th>Condition</th>
              <th>Weight</th>
              <th>Confidence floor</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((rule) => (
              <tr key={rule.key}>
                <td>
                  {rule.label}
                  <div className={historyStyles.small}>{rule.key}</div>
                </td>
                <td className={historyStyles.truncateCell}>{rule.signal}</td>
                <td>
                  {rule.operator} {describeComparand(rule.comparand)}
                </td>
                <td className={historyStyles.num}>
                  <input
                    type="number"
                    value={rule.weight}
                    disabled={savingKey === rule.key}
                    onChange={(e) =>
                      setRules(
                        (prev) =>
                          prev?.map((r) => (r.key === rule.key ? { ...r, weight: Number(e.target.value) } : r)) ??
                          null
                      )
                    }
                    onBlur={(e) => saveWeight(rule, Number(e.target.value))}
                  />
                </td>
                <td className={historyStyles.num}>{Number(rule.min_confidence).toFixed(3)}</td>
              </tr>
            ))}
            {rules.length === 0 && (
              <tr>
                <td colSpan={5}>
                  No rules seeded yet. Until there are, every lead scores zero and lands in Unqualified.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );

  return (
    <AppShell title="AI Scoring Rules" subtitle="Signal, condition and weight — the band comes from here, not the model">
      {content}
    </AppShell>
  );
}
