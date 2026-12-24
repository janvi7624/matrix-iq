'use strict';

// Enterprise SaaS Phase 2 — dynamic module engine (docs/enterprise-saas-audit.md §5.1).
//
// platform_modules: the Module Master. One row per sellable module. The app
//   seeds any missing default module on first read (lib/entitlements.ts,
//   the same pattern as platform_plans), so a release can add a module
//   without a data migration while Platform edits to existing rows are kept.
//   nav_keys / route_prefixes tie a module to the existing per-org
//   module_config tiles and to the URLs it guards.
//
// organization_module_entitlements: per-organization grants and restrictions
//   on top of the plan (an assigned module, a promotion, a custom module, or
//   a restriction that removes a module the plan includes). Revoked rows are
//   kept (revoked_at) for the audit trail, never deleted.
//
// platform_plans.archived_at: archived plans stay readable (organizations may
//   still be on them) but are hidden from new assignment and the pricing page.
//
// NANTA: organizations.profile.plan was never set for organization #1 (the
//   tenancy migration created it with an empty profile). Entitlements start
//   from the plan, so it is set to 'enterprise' (every module) when missing,
//   with a marker so `down` only undoes what this migration did.
//
// All global (control-plane) tables: no organization scoping hooks apply.

const NANTA_ORG_ID = '00000000-0000-4000-8000-000000000001';
const MARKER = 'planSetBy';
const MARKER_VALUE = '20261217100000-platform-module-master';

module.exports = {
  async up(queryInterface) {
    const q = (sql, options) => queryInterface.sequelize.query(sql, options);

    await q(`CREATE TABLE IF NOT EXISTS platform_modules (
      key varchar(60) PRIMARY KEY,
      name varchar(120) NOT NULL,
      description text NOT NULL DEFAULT '',
      category varchar(60) NOT NULL DEFAULT 'General',
      version varchar(20) NOT NULL DEFAULT '1.0.0',
      status varchar(12) NOT NULL DEFAULT 'active',
      tier varchar(12) NOT NULL DEFAULT 'standard',
      availability varchar(16) NOT NULL DEFAULT 'platform',
      owner_organization_id uuid REFERENCES organizations(id) ON DELETE RESTRICT,
      price_monthly numeric(12,2),
      depends_on jsonb NOT NULL DEFAULT '[]'::jsonb,
      nav_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
      route_prefixes jsonb NOT NULL DEFAULT '[]'::jsonb,
      sort integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      updated_by varchar(255) NOT NULL DEFAULT '',
      CONSTRAINT platform_modules_key_check CHECK (key ~ '^[a-z][a-zA-Z0-9-]{1,59}$'),
      CONSTRAINT platform_modules_status_check CHECK (status IN ('draft','active','deprecated','archived')),
      CONSTRAINT platform_modules_tier_check CHECK (tier IN ('standard','premium','custom')),
      CONSTRAINT platform_modules_availability_check CHECK (availability IN ('platform','shared','org_specific')),
      CONSTRAINT platform_modules_owner_check CHECK (availability <> 'org_specific' OR owner_organization_id IS NOT NULL)
    )`);

    await q(`CREATE TABLE IF NOT EXISTS organization_module_entitlements (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      module_key varchar(60) NOT NULL REFERENCES platform_modules(key) ON UPDATE CASCADE ON DELETE RESTRICT,
      source varchar(16) NOT NULL,
      effect varchar(8) NOT NULL DEFAULT 'grant',
      starts_at timestamptz NOT NULL DEFAULT NOW(),
      expires_at timestamptz,
      price_monthly numeric(12,2),
      reason text NOT NULL DEFAULT '',
      created_by varchar(255) NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT NOW(),
      revoked_at timestamptz,
      revoked_by varchar(255),
      CONSTRAINT org_module_ent_source_check CHECK (source IN ('assigned','promo','custom','restriction')),
      CONSTRAINT org_module_ent_effect_check CHECK (effect IN ('grant','deny')),
      CONSTRAINT org_module_ent_effect_source_check CHECK ((source = 'restriction') = (effect = 'deny')),
      CONSTRAINT org_module_ent_window_check CHECK (expires_at IS NULL OR expires_at > starts_at)
    )`);
    await q(`CREATE INDEX IF NOT EXISTS org_module_ent_live_idx
               ON organization_module_entitlements (organization_id, module_key)
            WHERE revoked_at IS NULL`);

    await q('ALTER TABLE platform_plans ADD COLUMN IF NOT EXISTS archived_at timestamptz');

    await q(
      `UPDATE organizations
          SET profile = COALESCE(profile, '{}'::jsonb) || jsonb_build_object('plan', 'enterprise', :marker, :markerValue),
              updated_at = NOW()
        WHERE id = :id AND NOT (COALESCE(profile, '{}'::jsonb) ? 'plan')`,
      { replacements: { id: NANTA_ORG_ID, marker: MARKER, markerValue: MARKER_VALUE } }
    );
  },

  async down(queryInterface) {
    const q = (sql, options) => queryInterface.sequelize.query(sql, options);
    await q(
      `UPDATE organizations SET profile = profile - 'plan' - :marker, updated_at = NOW()
        WHERE id = :id AND profile->>:marker = :markerValue`,
      { replacements: { id: NANTA_ORG_ID, marker: MARKER, markerValue: MARKER_VALUE } }
    );
    await q('ALTER TABLE platform_plans DROP COLUMN IF EXISTS archived_at');
    await q('DROP TABLE IF EXISTS organization_module_entitlements');
    await q('DROP TABLE IF EXISTS platform_modules');
  }
};
