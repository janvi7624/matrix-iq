'use strict';

// AI Client Acquisition — internal-only MVP (design Rev 3.6 §24, tasks T-0 … T-8).
//
// NOT EXECUTED. Awaiting explicit approval (project rule: migrations need user
// approval; db:migrate is a production deploy on this project).
//
// Scope decisions this migration encodes:
//   - D-50: public schema, `acquisition_` prefix, existing app login.
//   - D-51: COMPANY-LEVEL data only. No contact person, email or phone column
//     exists anywhere below, on purpose.
//   - D-44: nothing here can send anything. There is no outbound table.
//
// Isolation: every table carries organization_id. The new tables reference
// each other with COMPOSITE foreign keys (organization_id, id), so a row of
// one organisation can never point at another organisation's prospect. Links
// to existing tables (users, leads, ai_runs) are plain id FKs; the app checks
// the organisation for those (adding UNIQUE (organization_id, id) to existing
// tables is design item MVP-1, deferred — it needs CONCURRENTLY index builds
// on live tables and its own approval).
//
// Additive only: four new tables, one trigger function. No existing table,
// column or row is changed. down() drops exactly what up() created.

module.exports = {
  async up(queryInterface) {
    // One transaction: a failure part-way leaves nothing behind.
    await queryInterface.sequelize.transaction(async (transaction) => {
    const q = (sql) => queryInterface.sequelize.query(sql, { transaction });

    await q(`
      CREATE TABLE IF NOT EXISTS acquisition_import_batches (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NOT NULL REFERENCES organizations (id),
        filename varchar(200) NOT NULL DEFAULT '',
        total_rows integer NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
        created_count integer NOT NULL DEFAULT 0 CHECK (created_count >= 0),
        duplicate_count integer NOT NULL DEFAULT 0 CHECK (duplicate_count >= 0),
        invalid_count integer NOT NULL DEFAULT 0 CHECK (invalid_count >= 0),
        created_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (organization_id, id)
      )`);

    await q(`
      CREATE TABLE IF NOT EXISTS acquisition_prospects (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NOT NULL REFERENCES organizations (id),
        company_name varchar(200) NOT NULL CHECK (length(btrim(company_name)) > 0),
        company_key varchar(200) NOT NULL CHECK (length(company_key) > 0),   -- normalised name, duplicate detection
        website varchar(300) NOT NULL DEFAULT '',
        website_domain varchar(200) NOT NULL DEFAULT '',                       -- normalised host, duplicate detection
        industry varchar(120) NOT NULL DEFAULT '',
        city varchar(120) NOT NULL DEFAULT '',
        country varchar(120) NOT NULL DEFAULT '',
        company_size varchar(40) NOT NULL DEFAULT '',
        notes text NOT NULL DEFAULT '',                                        -- known needs / staff notes; company-level only
        source varchar(10) NOT NULL CHECK (source IN ('manual','csv','sample')),
        is_sample boolean NOT NULL DEFAULT false,                             -- fictional demo company
        import_batch_id uuid,
        status varchar(20) NOT NULL DEFAULT 'new'
          CHECK (status IN ('new','researched','qualified','disqualified','matched','pitch_approved','converted')),
        converted_lead_id uuid REFERENCES leads (id) ON DELETE SET NULL,
        converted_at timestamptz,
        converted_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
        ai_lock_until timestamptz,                                             -- one AI run per prospect at a time
        created_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (organization_id, id),
        FOREIGN KEY (organization_id, import_batch_id)
          REFERENCES acquisition_import_batches (organization_id, id),   -- batches are never deleted
        CHECK (is_sample = (source = 'sample')),
        CHECK ((status = 'converted') = (converted_at IS NOT NULL))
      )`);
    await q(`CREATE UNIQUE INDEX IF NOT EXISTS acquisition_prospects_org_key_uq
               ON acquisition_prospects (organization_id, company_key)`);
    await q(`CREATE UNIQUE INDEX IF NOT EXISTS acquisition_prospects_org_domain_uq
               ON acquisition_prospects (organization_id, website_domain) WHERE website_domain <> ''`);
    await q(`CREATE INDEX IF NOT EXISTS acquisition_prospects_org_status_idx
               ON acquisition_prospects (organization_id, status, created_at DESC)`);

    // research | score | match — one current row per kind per prospect; older rows kept as history.
    await q(`
      CREATE TABLE IF NOT EXISTS acquisition_insights (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NOT NULL,
        prospect_id uuid NOT NULL,
        kind varchar(10) NOT NULL CHECK (kind IN ('research','score','match')),
        ai_run_id uuid REFERENCES ai_runs (id) ON DELETE SET NULL,
        data_class varchar(10) NOT NULL CHECK (data_class IN ('fixture','real_lead')),
        payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
        review jsonb,                                                          -- human corrections (match accept/reject/add)
        reviewed_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
        reviewed_at timestamptz,
        is_current boolean NOT NULL DEFAULT true,
        created_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        FOREIGN KEY (organization_id, prospect_id)
          REFERENCES acquisition_prospects (organization_id, id) ON DELETE CASCADE,
        CHECK ((review IS NULL) = (reviewed_at IS NULL))
      )`);
    await q(`CREATE UNIQUE INDEX IF NOT EXISTS acquisition_insights_current_uq
               ON acquisition_insights (prospect_id, kind) WHERE is_current`);

    await q(`
      CREATE TABLE IF NOT EXISTS acquisition_pitches (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NOT NULL,
        prospect_id uuid NOT NULL,
        version integer NOT NULL CHECK (version >= 1),
        subject varchar(200) NOT NULL DEFAULT '',
        body text NOT NULL CHECK (length(btrim(body)) > 0),
        origin varchar(10) NOT NULL CHECK (origin IN ('ai','manual')),
        ai_run_id uuid REFERENCES ai_runs (id) ON DELETE SET NULL,
        status varchar(12) NOT NULL DEFAULT 'draft'
          CHECK (status IN ('draft','submitted','approved','rejected','superseded')),
        created_by_id uuid NOT NULL REFERENCES users (id),
        submitted_at timestamptz,
        decided_by_id uuid REFERENCES users (id),
        decided_at timestamptz,
        decision_note text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (prospect_id, version),
        FOREIGN KEY (organization_id, prospect_id)
          REFERENCES acquisition_prospects (organization_id, id) ON DELETE CASCADE,
        -- the author can never be the approver (design §24.4 T-6)
        CHECK (decided_by_id IS NULL OR decided_by_id <> created_by_id),
        CHECK (status NOT IN ('approved','rejected') OR (decided_by_id IS NOT NULL AND decided_at IS NOT NULL))
      )`);

    // An approved pitch is immutable: the only change allowed afterwards is
    // approved -> superseded (a later version was approved). Enforced in the
    // database so no code path can rewrite approved text.
    await q(`
      CREATE OR REPLACE FUNCTION acquisition_pitch_guard() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD.status = 'approved' THEN
          IF NEW.status <> 'superseded'
             OR (NEW.subject, NEW.body, NEW.version, NEW.created_by_id, NEW.decided_by_id, NEW.decided_at, NEW.prospect_id, NEW.organization_id)
                IS DISTINCT FROM
                (OLD.subject, OLD.body, OLD.version, OLD.created_by_id, OLD.decided_by_id, OLD.decided_at, OLD.prospect_id, OLD.organization_id) THEN
            RAISE EXCEPTION 'approved pitch is immutable' USING ERRCODE = '42501';
          END IF;
        ELSIF OLD.status IN ('rejected','superseded') THEN
          RAISE EXCEPTION 'pitch % is closed', OLD.status USING ERRCODE = '42501';
        ELSIF OLD.status = 'submitted' AND NEW.status = 'submitted'
              AND (NEW.subject, NEW.body) IS DISTINCT FROM (OLD.subject, OLD.body) THEN
          RAISE EXCEPTION 'a submitted pitch cannot be edited; withdraw or create a new version' USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
      END $$`);
    await q(`DROP TRIGGER IF EXISTS acquisition_pitch_guard ON acquisition_pitches`);
    await q(`CREATE TRIGGER acquisition_pitch_guard BEFORE UPDATE ON acquisition_pitches
               FOR EACH ROW EXECUTE FUNCTION acquisition_pitch_guard()`);
    await q(`CREATE INDEX IF NOT EXISTS acquisition_pitches_org_status_idx
               ON acquisition_pitches (organization_id, status, created_at DESC)`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
    const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
    await q('DROP TABLE IF EXISTS acquisition_pitches');
    await q('DROP FUNCTION IF EXISTS acquisition_pitch_guard()');
    await q('DROP TABLE IF EXISTS acquisition_insights');
    await q('DROP TABLE IF EXISTS acquisition_prospects');
    await q('DROP TABLE IF EXISTS acquisition_import_batches');
    });
  }
};
