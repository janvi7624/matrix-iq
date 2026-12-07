'use strict';

// Platform panel — announcements and feature flags (global tables, no
// organization_id; they sit above every organization and are read with
// runUnscoped). See lib/platform/announcements.ts and
// lib/platform/featureFlags.ts.
//
// platform_announcements — a message the platform team shows inside the
// organization app (components/AnnouncementBanner.tsx). audience says who
// sees it: 'all', 'plans' (audience_ids = plan ids, matched against
// organizations.profile.plan) or 'organizations' (audience_ids = org ids).
// Shown while active and starts_at <= now < ends_at (ends_at null = open).
//
// platform_feature_flags — key → default on/off plus per-organization
// overrides ({ "<orgId>": true|false }); an org without an override inherits
// enabled_default.
//
// RLS: same idempotent vps_all policy block the other new tables use, a no-op
// on a database without the matrixiq_vps role.

const TABLES = ['platform_announcements', 'platform_feature_flags'];

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);

    await q(`CREATE TABLE IF NOT EXISTS platform_announcements (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      title varchar(200) NOT NULL,
      body text NOT NULL DEFAULT '',
      level varchar(16) NOT NULL DEFAULT 'info',
      audience varchar(20) NOT NULL DEFAULT 'all',
      audience_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
      starts_at timestamptz NOT NULL DEFAULT NOW(),
      ends_at timestamptz,
      active boolean NOT NULL DEFAULT true,
      created_by varchar(255) NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      CONSTRAINT platform_announcements_level_check CHECK (level IN ('info','warning','critical')),
      CONSTRAINT platform_announcements_audience_check CHECK (audience IN ('all','plans','organizations')),
      CONSTRAINT platform_announcements_window_check CHECK (ends_at IS NULL OR ends_at > starts_at)
    )`);
    await q('CREATE INDEX IF NOT EXISTS platform_announcements_active_idx ON platform_announcements (active, starts_at)');

    await q(`CREATE TABLE IF NOT EXISTS platform_feature_flags (
      key varchar(80) PRIMARY KEY,
      description text NOT NULL DEFAULT '',
      enabled_default boolean NOT NULL DEFAULT false,
      org_overrides jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      updated_by varchar(255) NOT NULL DEFAULT '',
      CONSTRAINT platform_feature_flags_key_check CHECK (key ~ '^[a-z0-9_.-]+$')
    )`);

    await q(`
      DO $$
      DECLARE t text;
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matrixiq_vps') THEN
          RETURN;
        END IF;
        FOREACH t IN ARRAY ARRAY[${TABLES.map((t) => `'${t}'`).join(', ')}]
        LOOP
          IF NOT EXISTS (
            SELECT 1 FROM pg_policies p
            WHERE p.schemaname = 'public' AND p.tablename = t AND p.policyname = 'vps_all'
          ) THEN
            EXECUTE format('CREATE POLICY vps_all ON public.%I FOR ALL TO matrixiq_vps USING (true) WITH CHECK (true)', t);
          END IF;
        END LOOP;
      END $$;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS platform_feature_flags');
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS platform_announcements');
  }
};
