import { NextRequest, NextResponse } from 'next/server';
import { QueryTypes } from 'sequelize';
import { apiErrorResponse } from '@/lib/apiError';
import { sequelize } from '@/lib/db';
import { acquisitionContext } from '@/lib/acquisition/context';
import { deny } from '@/lib/acquisition/http';

export const dynamic = 'force-dynamic';

// GET /api/acquisition/results — is the autonomous pipeline paying off?
// Tier mix, pitches out, emails, follow-ups, CRM leads, and AI cost per lead.
export async function GET(request: NextRequest) {
  const gate = await acquisitionContext(request, 'view');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { org } = gate.ctx;
  const one = async <T,>(sql: string): Promise<T> =>
    ((await sequelize.query(sql, { replacements: { org }, type: QueryTypes.SELECT })) as T[])[0];
  try {
    const [tiers, pitches, emailed, leads, replies, cost] = await Promise.all([
      sequelize.query(
        `SELECT coalesce(s.payload->>'tier', 'unscored') AS tier, count(*)::int AS n
           FROM acquisition_prospects p
           LEFT JOIN acquisition_insights s ON s.prospect_id = p.id AND s.kind = 'score' AND s.is_current
          WHERE p.organization_id = :org AND p.deleted_at IS NULL AND NOT p.is_sample
          GROUP BY 1`,
        { replacements: { org }, type: QueryTypes.SELECT }
      ) as Promise<{ tier: string; n: number }[]>,
      one<{ approved: number; followups: number; rejected: number; waiting: number }>(
        `SELECT count(*) FILTER (WHERE status IN ('approved','superseded'))::int AS approved,
                count(*) FILTER (WHERE status IN ('approved','superseded') AND version > 1)::int AS followups,
                count(*) FILTER (WHERE status = 'rejected')::int AS rejected,
                count(*) FILTER (WHERE status = 'submitted')::int AS waiting
           FROM acquisition_pitches WHERE organization_id = :org`
      ),
      one<{ sent: number; dry: number }>(
        `SELECT count(*) FILTER (WHERE a.action = 'Approved pitch emailed')::int AS sent,
                count(*) FILTER (WHERE a.action = 'Approved pitch email (dry run)')::int AS dry
           FROM audit_logs a JOIN acquisition_prospects p ON p.id = a.entity_id
          WHERE p.organization_id = :org AND a.entity_type = 'acquisition_prospect'`
      ),
      one<{ converted: number; called: number }>(
        `SELECT count(*)::int AS converted, count(l.called_at)::int AS called
           FROM acquisition_prospects p LEFT JOIN leads l ON l.id = p.converted_lead_id
          WHERE p.organization_id = :org AND p.deleted_at IS NULL AND p.status = 'converted'`
      ),
      one<{ total: number; interested: number }>(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE r.outcome = 'interested')::int AS interested
           FROM (SELECT DISTINCT ON (a.entity_id) a.new_status AS outcome
                   FROM audit_logs a JOIN acquisition_prospects p ON p.id = a.entity_id
                  WHERE p.organization_id = :org AND p.deleted_at IS NULL AND a.entity_type = 'acquisition_prospect' AND a.action = 'Reply logged'
                  ORDER BY a.entity_id, a.at DESC) r`
      ),
      one<{ usd: number }>(
        `SELECT coalesce(sum(cost_usd), 0)::float AS usd FROM ai_runs
          WHERE organization_id = :org AND purpose LIKE 'acq_%'`
      ).catch(() => ({ usd: 0 }))
    ]);
    const byTier = Object.fromEntries(tiers.map((t) => [t.tier, t.n]));
    return NextResponse.json({
      byTier,
      pitches,
      emailed,
      leads,
      replies,
      aiCostUsd: cost.usd,
      costPerLeadUsd: leads.converted ? cost.usd / leads.converted : null
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
