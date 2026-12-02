'use client';

import { useEffect, useState } from 'react';
import { Info, ListChecks } from 'lucide-react';
import AppShell from './AppShell';
import AiAdminTabs from './AiAdminTabs';
import { SkeletonRows } from './ui/Skeleton';
import Input from './ui/Input';
import { useToast } from './ui/ToastProvider';
import { AiNotice, AiPill, AiSection, aiStyles } from './ai/AiUi';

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
  const toast = useToast();
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loadError, setLoadError] = useState('');
  const [savingKey, setSavingKey] = useState('');

  useEffect(() => {
    fetch('/api/admin/ai/score-rules')
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((data) => setRules(data as Rule[]))
      .catch(() => setLoadError('Could not load scoring rules.'));
    fetch('/api/departments')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setDepartments(Array.isArray(d) ? (d as Department[]) : []))
      .catch(() => setDepartments([]));
  }, []);

  const deptName = (id: string | null | undefined) =>
    id ? departments.find((d) => d.id === id)?.name ?? id.slice(0, 8) : 'All departments';

  async function saveWeight(rule: Rule, weight: number) {
    setSavingKey(ruleId(rule));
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
      toast.success(`Saved — ${rule.label} is now ${weight > 0 ? '+' : ''}${weight} points.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save the rule.');
    } finally {
      setSavingKey('');
    }
  }

  const content = !rules ? (
    loadError ? <AiNotice tone="error">{loadError}</AiNotice> : <SkeletonRows rows={6} />
  ) : (
    <div className={aiStyles.stack}>
      <AiAdminTabs active="/admin/ai/score-rules" isAiAdmin />

      <AiSection icon={Info} title="How scoring works" padded>
        <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6, fontSize: 13, lineHeight: 1.5, color: 'var(--mx-ink-muted)' }}>
          <li>The AI only <strong>extracts</strong> facts from the lead; these rules turn facts into <strong>points</strong>. The band comes from the total — never from the model.</li>
          <li>A fact below its <strong>confidence floor</strong> adds nothing, so a guess can never quietly become a score.</li>
          <li>There is deliberately no rule for message volume — five confused messages are not a hotter lead than one stated budget.</li>
          <li>An <strong>override</strong> applies to one department and sits beside the company-wide rule of the same name; edit each separately.</li>
        </ul>
      </AiSection>

      <AiSection icon={ListChecks} title="Rules" description="Change a weight and click away (or press Enter) to save." aside={<AiPill tone="off">{rules.length} rules</AiPill>}>
        <div className={aiStyles.tableWrap} style={{ margin: '0 -20px' }}>
          <table className={aiStyles.table}>
            <thead>
              <tr>
                <th>Rule</th>
                <th>Applies to</th>
                <th>Reads</th>
                <th>Condition</th>
                <th className={aiStyles.num}>Weight</th>
                <th className={aiStyles.num}>Confidence floor</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => (
                <tr key={ruleId(rule)}>
                  <td>
                    <strong>{rule.label}</strong>
                    <div className={`${aiStyles.muted} ${aiStyles.mono}`}>{rule.key}</div>
                  </td>
                  <td>
                    {deptName(rule.department_id)}
                    {rule.department_id && (
                      <div style={{ marginTop: 4 }}>
                        <AiPill tone="warn">Override</AiPill>
                      </div>
                    )}
                  </td>
                  <td className={aiStyles.mono}>{rule.signal}</td>
                  <td>
                    <span className={aiStyles.mono}>{rule.operator}</span> {describeComparand(rule.comparand)}
                  </td>
                  <td className={aiStyles.num}>
                    <Input
                      type="number"
                      value={rule.weight}
                      disabled={savingKey === ruleId(rule)}
                      style={{ width: 90, textAlign: 'right', marginLeft: 'auto' }}
                      onChange={(e) =>
                        setRules((prev) => prev?.map((r) => (ruleId(r) === ruleId(rule) ? { ...r, weight: Number(e.target.value) } : r)) ?? null)
                      }
                      onBlur={(e) => saveWeight(rule, Number(e.target.value))}
                      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                      aria-label={`Weight for ${rule.label}`}
                    />
                  </td>
                  <td className={aiStyles.num}>{Number(rule.min_confidence).toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rules.length === 0 && (
          <div style={{ padding: '14px 0' }}>
            <AiNotice tone="warn">No rules seeded yet. Until there are, every lead scores zero and lands in Unqualified.</AiNotice>
          </div>
        )}
      </AiSection>
    </div>
  );

  return (
    <AppShell title="AI Scoring Rules" subtitle="Signal, condition and weight — the band comes from here, not the model">
      {content}
    </AppShell>
  );
}
