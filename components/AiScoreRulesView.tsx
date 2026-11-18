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
  /** null = company-wide. Part of the rule's identity, not decoration. */
  department_id?: string | null;
}

interface Department {
  id: string;
  name: string;
}

/**
 * A rule is identified by key AND department, never by key alone.
 *
 * A company-wide rule and a department override share a key by design, so
 * keying rows on `key` made React reuse one row's state for the other, and
 * saving an override wrote the company-wide rule instead.
 */
function ruleId(rule: Rule): string {
  return `${rule.key}::${rule.department_id ?? 'all'}`;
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
  const [departments, setDepartments] = useState<Department[]>([]);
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
    fetch('/api/departments')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setDepartments(Array.isArray(d) ? (d as Department[]) : []))
      .catch(() => setDepartments([]));
  }, []);

  const deptName = (id: string | null | undefined) =>
    id ? departments.find((d) => d.id === id)?.name ?? id.slice(0, 8) : 'All departments';

  async function saveWeight(rule: Rule, weight: number) {
    setSavingKey(ruleId(rule));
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
          status: rule.status ?? 'active',
          // REQUIRED. Without it upsertScoreRule looks up
          // { key, department_id: null } and writes the company-wide rule,
          // whatever row was actually being edited.
          departmentId: rule.department_id ?? null
        })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || String(response.status));
      }
      setRules((prev) => prev?.map((r) => (ruleId(r) === ruleId(rule) ? { ...r, weight } : r)) ?? null);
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
      <AiAdminTabs active="/admin/ai/score-rules" isAiAdmin />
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
        <p className={historyStyles.sub}>
          A rule marked <em>override</em> applies to one department and sits alongside the company-wide rule of
          the same name. Both can be edited here, and they are separate rows &mdash; a rule is identified by its
          name and its department together.
        </p>
      </div>

      <div className={historyStyles.tableWrap}>
        <table className={historyStyles.table}>
          <thead>
            <tr>
              <th>Rule</th>
              <th>Applies to</th>
              <th>Reads</th>
              <th>Condition</th>
              <th>Weight</th>
              <th>Confidence floor</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((rule) => (
              <tr key={ruleId(rule)}>
                <td>
                  {rule.label}
                  <div className={historyStyles.small}>{rule.key}</div>
                </td>
                <td>
                  {deptName(rule.department_id)}
                  {rule.department_id && <div className={historyStyles.small}>override</div>}
                </td>
                <td className={historyStyles.truncateCell}>{rule.signal}</td>
                <td>
                  {rule.operator} {describeComparand(rule.comparand)}
                </td>
                <td className={historyStyles.num}>
                  <input
                    type="number"
                    value={rule.weight}
                    disabled={savingKey === ruleId(rule)}
                    onChange={(e) =>
                      setRules(
                        (prev) =>
                          prev?.map((r) =>
                            ruleId(r) === ruleId(rule) ? { ...r, weight: Number(e.target.value) } : r
                          ) ?? null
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
                <td colSpan={6}>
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
