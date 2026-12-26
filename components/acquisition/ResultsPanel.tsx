'use client';

import { useEffect, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { AiSection } from '../ai/AiUi';
import { inrCost } from './ProspectDetail';

// Is the autonomous pipeline paying off? One glance: tier mix → pitches →
// emails → CRM leads → called, and what each lead cost in AI.

interface Results {
  byTier: Record<string, number>;
  pitches: { approved: number; followups: number; rejected: number; waiting: number };
  emailed: { sent: number; dry: number };
  leads: { converted: number; called: number };
  replies: { total: number; interested: number };
  aiCostUsd: number;
  costPerLeadUsd: number | null;
}

const TIERS: [string, string, string][] = [
  ['priority', 'Priority', '#dc2626'],
  ['standard', 'Good fit', '#d97706'],
  ['nurture', 'Nurture', '#2563eb'],
  ['no_fit', 'No fit', '#6b7280'],
  ['unscored', 'Not scored yet', '#9ca3af']
];

export default function ResultsPanel({ inrRate, refreshKey }: { inrRate?: number; refreshKey?: number }) {
  const [r, setR] = useState<Results | null>(null);
  useEffect(() => {
    fetch('/api/acquisition/results').then((x) => (x.ok ? x.json() : null)).then(setR).catch(() => undefined);
  }, [refreshKey]);
  if (!r) return null;

  const total = TIERS.reduce((s, [k]) => s + (r.byTier[k] || 0), 0) || 1;
  const stat = (label: string, value: string | number, hint?: string) => (
    <div style={{ minWidth: 110 }}>
      <div style={{ fontSize: 20, fontWeight: 700 }}>{value}</div>
      <div style={{ fontSize: 12, opacity: 0.75 }}>{label}</div>
      {hint && <div style={{ fontSize: 11, opacity: 0.6 }}>{hint}</div>}
    </div>
  );

  return (
    <AiSection icon={TrendingUp} title="Results" description="What the autonomous pipeline has produced so far.">
      <div style={{ display: 'flex', height: 10, borderRadius: 999, overflow: 'hidden', margin: '4px 0 6px' }}>
        {TIERS.map(([k, , c]) => (r.byTier[k] ? <div key={k} style={{ width: `${(r.byTier[k] / total) * 100}%`, background: c }} /> : null))}
      </div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12, marginBottom: 12 }}>
        {TIERS.map(([k, label, c]) => (
          <span key={k}><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 999, background: c, marginRight: 4 }} />{label} {r.byTier[k] || 0}</span>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
        {stat('Pitches approved', r.pitches.approved, r.pitches.followups ? `${r.pitches.followups} follow-ups` : undefined)}
        {stat('Waiting approval', r.pitches.waiting)}
        {stat('Emailed', r.emailed.sent, r.emailed.dry ? `${r.emailed.dry} dry-run` : undefined)}
        {stat('Replies', r.replies.total, r.replies.interested ? `${r.replies.interested} interested` : undefined)}
        {stat('CRM leads', r.leads.converted)}
        {stat('Leads called', r.leads.called, r.leads.converted ? `${Math.round((r.leads.called / r.leads.converted) * 100)}% of leads` : undefined)}
        {stat('AI cost / lead', r.costPerLeadUsd === null ? '—' : inrCost(r.costPerLeadUsd, inrRate), `total ${inrCost(r.aiCostUsd, inrRate)}`)}
      </div>
    </AiSection>
  );
}
