'use strict';

// HR → Hiring: AI-assisted recruitment (jobs, website connector, careers
// applications, AI resume analysis, pipeline, interviews, notifications).
//
// Additive only: twelve new tables, nothing existing is altered.
//
// Before running: print host, port and database name and STOP unless the
// database is the one you mean to change (see 20270104100000-chatbot-foundation.js).
//
// Isolation: every table carries organization_id, and child tables reference
// their parents with COMPOSITE (organization_id, id) foreign keys, so a row
// of one organization can never point at another organization's job,
// candidate or application.
//
// Privacy:
//   - Resume BYTES are not stored here — only the storage key (lib/fileStorage.ts,
//     reserved hiring/ folder, never served by /api/uploads/file).
//   - resume_text is the extracted text the AI analysis reads; it is candidate
//     personal data and is only returned to authorized Hiring viewers.
//   - The connector API key is stored only as its SHA-256 (api_key_hash);
//     the raw key is shown once, when generated.
//   - The applicant's IP is stored only as a salted SHA-256 (ip_hash), for
//     abuse investigation, never the address itself.
//
// AI is advisory by construction: hiring_analyses holds what the model said;
// the decision columns (stage, hr_recommendation, decided_by_id) are written
// only by HR actions, never by the analysis job.

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });

      // One row per organization: thresholds, weights and switches.
      await q(`
        CREATE TABLE IF NOT EXISTS hiring_settings (
          organization_id uuid PRIMARY KEY REFERENCES organizations (id),
          strong_threshold smallint NOT NULL DEFAULT 80 CHECK (strong_threshold BETWEEN 1 AND 100),
          potential_threshold smallint NOT NULL DEFAULT 60 CHECK (potential_threshold BETWEEN 0 AND 99),
          weight_skills smallint NOT NULL DEFAULT 50 CHECK (weight_skills BETWEEN 0 AND 100),
          weight_experience smallint NOT NULL DEFAULT 30 CHECK (weight_experience BETWEEN 0 AND 100),
          weight_qualification smallint NOT NULL DEFAULT 20 CHECK (weight_qualification BETWEEN 0 AND 100),
          auto_analyze boolean NOT NULL DEFAULT true,
          send_application_confirmation boolean NOT NULL DEFAULT true,
          careers_enabled boolean NOT NULL DEFAULT true,
          careers_headline varchar(160) NOT NULL DEFAULT '',
          careers_intro text NOT NULL DEFAULT '',
          -- Providers cleared to receive candidate resumes. EMPTY by default:
          -- no resume leaves the server until an admin approves a provider.
          ai_approved_providers jsonb NOT NULL DEFAULT '[]'::jsonb,
          updated_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
          updated_at timestamptz NOT NULL DEFAULT now(),
          CHECK (potential_threshold < strong_threshold)
        )`);

      await q(`
        CREATE TABLE IF NOT EXISTS hiring_jobs (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          job_seq integer NOT NULL,
          job_code varchar(20) NOT NULL,
          slug varchar(120) NOT NULL,
          title varchar(160) NOT NULL,
          department_id uuid REFERENCES departments (id) ON DELETE SET NULL,
          department_name varchar(120) NOT NULL DEFAULT '',
          employment_type varchar(20) NOT NULL DEFAULT 'full_time'
            CHECK (employment_type IN ('full_time','part_time','contract','internship','temporary')),
          work_mode varchar(10) NOT NULL DEFAULT 'onsite' CHECK (work_mode IN ('onsite','remote','hybrid')),
          location varchar(160) NOT NULL DEFAULT '',
          summary varchar(400) NOT NULL DEFAULT '',
          description text NOT NULL DEFAULT '',
          responsibilities text NOT NULL DEFAULT '',
          required_skills jsonb NOT NULL DEFAULT '[]'::jsonb,
          preferred_skills jsonb NOT NULL DEFAULT '[]'::jsonb,
          min_experience numeric(4,1) NOT NULL DEFAULT 0 CHECK (min_experience >= 0),
          max_experience numeric(4,1) CHECK (max_experience IS NULL OR max_experience >= min_experience),
          qualifications text NOT NULL DEFAULT '',
          salary_min numeric(14,2) CHECK (salary_min IS NULL OR salary_min >= 0),
          salary_max numeric(14,2) CHECK (salary_max IS NULL OR salary_min IS NULL OR salary_max >= salary_min),
          salary_currency varchar(3) NOT NULL DEFAULT 'INR',
          salary_period varchar(10) NOT NULL DEFAULT 'year' CHECK (salary_period IN ('year','month','hour')),
          salary_visible boolean NOT NULL DEFAULT false,
          vacancies integer NOT NULL DEFAULT 1 CHECK (vacancies BETWEEN 1 AND 1000),
          deadline date,
          -- draft -> active (published) -> paused / closed; paused/closed -> active (re-activated).
          status varchar(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused','closed')),
          hiring_manager_id uuid REFERENCES users (id) ON DELETE SET NULL,
          published_at timestamptz,
          closed_at timestamptz,
          created_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
          updated_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz,
          UNIQUE (organization_id, id)
        )`);
      await q('CREATE UNIQUE INDEX IF NOT EXISTS hiring_jobs_seq_uq ON hiring_jobs (organization_id, job_seq)');
      await q('CREATE UNIQUE INDEX IF NOT EXISTS hiring_jobs_slug_uq ON hiring_jobs (organization_id, slug)');
      await q('CREATE INDEX IF NOT EXISTS hiring_jobs_status_idx ON hiring_jobs (organization_id, status) WHERE deleted_at IS NULL');

      // Where applications come from. Only 'website' is implemented today;
      // the other types are listed so a future connector is a code change in
      // lib/hiring/connectors.ts, not a schema change.
      await q(`
        CREATE TABLE IF NOT EXISTS hiring_connectors (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          type varchar(20) NOT NULL CHECK (type IN ('website','linkedin','naukri','indeed','monster','glassdoor','other')),
          name varchar(120) NOT NULL,
          status varchar(15) NOT NULL DEFAULT 'connected' CHECK (status IN ('connected','disconnected')),
          -- Not secret: identifies the connector in widget/feed URLs and source attribution.
          public_id varchar(24) NOT NULL,
          -- SHA-256 of the server-to-server API key; the raw key is shown once.
          api_key_hash char(64),
          api_key_prefix varchar(12) NOT NULL DEFAULT '',
          api_key_created_at timestamptz,
          -- { website_url, allowed_origins: [] }
          settings jsonb NOT NULL DEFAULT '{}'::jsonb,
          last_feed_at timestamptz,
          last_application_at timestamptz,
          applications_count integer NOT NULL DEFAULT 0,
          created_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz,
          UNIQUE (organization_id, id)
        )`);
      await q('CREATE UNIQUE INDEX IF NOT EXISTS hiring_connectors_public_uq ON hiring_connectors (public_id)');
      await q('CREATE UNIQUE INDEX IF NOT EXISTS hiring_connectors_key_uq ON hiring_connectors (api_key_hash) WHERE api_key_hash IS NOT NULL');

      // One person, however many jobs they apply for. Deduplicated by email.
      await q(`
        CREATE TABLE IF NOT EXISTS hiring_candidates (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          first_name varchar(80) NOT NULL,
          last_name varchar(80) NOT NULL DEFAULT '',
          email varchar(160) NOT NULL,
          phone varchar(30) NOT NULL DEFAULT '',
          location varchar(160) NOT NULL DEFAULT '',
          current_company varchar(160) NOT NULL DEFAULT '',
          current_title varchar(160) NOT NULL DEFAULT '',
          total_experience numeric(4,1) CHECK (total_experience IS NULL OR total_experience >= 0),
          skills jsonb NOT NULL DEFAULT '[]'::jsonb,
          highest_qualification varchar(200) NOT NULL DEFAULT '',
          linkedin_url varchar(300) NOT NULL DEFAULT '',
          portfolio_url varchar(300) NOT NULL DEFAULT '',
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz,
          UNIQUE (organization_id, id)
        )`);
      await q('CREATE UNIQUE INDEX IF NOT EXISTS hiring_candidates_email_uq ON hiring_candidates (organization_id, lower(email)) WHERE deleted_at IS NULL');

      await q(`
        CREATE TABLE IF NOT EXISTS hiring_applications (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          job_id uuid NOT NULL,
          candidate_id uuid NOT NULL,
          source varchar(20) NOT NULL DEFAULT 'careers_page'
            CHECK (source IN ('careers_page','website','manual','linkedin','naukri','indeed','monster','glassdoor','referral','other')),
          connector_id uuid,
          stage varchar(15) NOT NULL DEFAULT 'received'
            CHECK (stage IN ('received','ai_analysis','hr_review','shortlisted','interview','selected','hired','rejected','on_hold','withdrawn')),
          stage_changed_at timestamptz NOT NULL DEFAULT now(),
          resume_path varchar(400) NOT NULL,
          resume_name varchar(200) NOT NULL DEFAULT '',
          resume_mime varchar(80) NOT NULL DEFAULT '',
          resume_size integer NOT NULL DEFAULT 0,
          resume_text text NOT NULL DEFAULT '',
          cover_letter text NOT NULL DEFAULT '',
          expected_salary varchar(60) NOT NULL DEFAULT '',
          notice_period varchar(60) NOT NULL DEFAULT '',
          -- Snapshot of what the applicant typed, as submitted (experience, skills, qualifications).
          answers jsonb NOT NULL DEFAULT '{}'::jsonb,
          consent boolean NOT NULL DEFAULT false,
          ip_hash char(64),
          ai_status varchar(12) NOT NULL DEFAULT 'pending'
            CHECK (ai_status IN ('pending','processing','completed','failed','skipped')),
          ai_error text NOT NULL DEFAULT '',
          ai_started_at timestamptz,
          ai_score smallint CHECK (ai_score IS NULL OR ai_score BETWEEN 0 AND 100),
          ai_band varchar(10) CHECK (ai_band IS NULL OR ai_band IN ('strong','potential','low')),
          current_analysis_id uuid,
          -- HR's own call when it differs from the AI's ('' = no override).
          hr_recommendation varchar(10) NOT NULL DEFAULT '' CHECK (hr_recommendation IN ('','strong','potential','low')),
          hr_override_reason text NOT NULL DEFAULT '',
          hr_override_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
          hr_override_at timestamptz,
          decided_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
          decided_at timestamptz,
          applied_at timestamptz NOT NULL DEFAULT now(),
          created_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz,
          UNIQUE (organization_id, id),
          FOREIGN KEY (organization_id, job_id) REFERENCES hiring_jobs (organization_id, id),
          FOREIGN KEY (organization_id, candidate_id) REFERENCES hiring_candidates (organization_id, id),
          FOREIGN KEY (organization_id, connector_id) REFERENCES hiring_connectors (organization_id, id)
        )`);
      // The duplicate guard: one live application per person per job. A
      // withdrawn application does not block applying again.
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS hiring_applications_once_uq
                 ON hiring_applications (organization_id, job_id, candidate_id)
              WHERE deleted_at IS NULL AND stage <> 'withdrawn'`);
      await q('CREATE INDEX IF NOT EXISTS hiring_applications_job_idx ON hiring_applications (organization_id, job_id, stage) WHERE deleted_at IS NULL');
      await q('CREATE INDEX IF NOT EXISTS hiring_applications_applied_idx ON hiring_applications (organization_id, applied_at DESC) WHERE deleted_at IS NULL');
      await q("CREATE INDEX IF NOT EXISTS hiring_applications_ai_queue_idx ON hiring_applications (ai_status, applied_at) WHERE ai_status IN ('pending','processing')");

      await q(`
        CREATE TABLE IF NOT EXISTS hiring_analyses (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          application_id uuid NOT NULL,
          -- SET NULL: ai_runs is purged on its retention policy; the analysis stays.
          ai_run_id uuid REFERENCES ai_runs (id) ON DELETE SET NULL,
          overall_score smallint NOT NULL CHECK (overall_score BETWEEN 0 AND 100),
          skills_score smallint NOT NULL CHECK (skills_score BETWEEN 0 AND 100),
          experience_score smallint NOT NULL CHECK (experience_score BETWEEN 0 AND 100),
          qualification_score smallint NOT NULL CHECK (qualification_score BETWEEN 0 AND 100),
          band varchar(10) NOT NULL CHECK (band IN ('strong','potential','low')),
          -- Thresholds/weights in force when this was scored, so a later settings change does not rewrite history.
          scoring jsonb NOT NULL DEFAULT '{}'::jsonb,
          matched_skills jsonb NOT NULL DEFAULT '[]'::jsonb,
          missing_skills jsonb NOT NULL DEFAULT '[]'::jsonb,
          strengths jsonb NOT NULL DEFAULT '[]'::jsonb,
          experience_gaps jsonb NOT NULL DEFAULT '[]'::jsonb,
          concerns jsonb NOT NULL DEFAULT '[]'::jsonb,
          summary text NOT NULL DEFAULT '',
          recommendation text NOT NULL DEFAULT '',
          extracted jsonb NOT NULL DEFAULT '{}'::jsonb,
          provider varchar(20) NOT NULL DEFAULT '',
          model varchar(80) NOT NULL DEFAULT '',
          prompt_version varchar(20) NOT NULL DEFAULT '',
          is_current boolean NOT NULL DEFAULT true,
          triggered_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (organization_id, id),
          FOREIGN KEY (organization_id, application_id) REFERENCES hiring_applications (organization_id, id) ON DELETE CASCADE
        )`);
      await q('CREATE UNIQUE INDEX IF NOT EXISTS hiring_analyses_current_uq ON hiring_analyses (application_id) WHERE is_current');

      await q(`
        CREATE TABLE IF NOT EXISTS hiring_stage_history (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          application_id uuid NOT NULL,
          from_stage varchar(15) NOT NULL DEFAULT '',
          to_stage varchar(15) NOT NULL,
          note text NOT NULL DEFAULT '',
          -- NULL = the system (submission, AI analysis), never a person.
          changed_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          FOREIGN KEY (organization_id, application_id) REFERENCES hiring_applications (organization_id, id) ON DELETE CASCADE
        )`);
      await q('CREATE INDEX IF NOT EXISTS hiring_stage_history_app_idx ON hiring_stage_history (application_id, created_at)');

      await q(`
        CREATE TABLE IF NOT EXISTS hiring_notes (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          application_id uuid NOT NULL,
          body text NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
          author_id uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz,
          FOREIGN KEY (organization_id, application_id) REFERENCES hiring_applications (organization_id, id) ON DELETE CASCADE
        )`);
      await q('CREATE INDEX IF NOT EXISTS hiring_notes_app_idx ON hiring_notes (application_id, created_at)');

      await q(`
        CREATE TABLE IF NOT EXISTS hiring_interviews (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          application_id uuid NOT NULL,
          round_name varchar(120) NOT NULL,
          mode varchar(10) NOT NULL DEFAULT 'video' CHECK (mode IN ('in_person','video','phone')),
          scheduled_at timestamptz NOT NULL,
          duration_minutes smallint NOT NULL DEFAULT 45 CHECK (duration_minutes BETWEEN 10 AND 480),
          location varchar(400) NOT NULL DEFAULT '',
          instructions text NOT NULL DEFAULT '',
          status varchar(10) NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled','no_show')),
          invite_sent_at timestamptz,
          created_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (organization_id, id),
          FOREIGN KEY (organization_id, application_id) REFERENCES hiring_applications (organization_id, id) ON DELETE CASCADE
        )`);
      await q('CREATE INDEX IF NOT EXISTS hiring_interviews_app_idx ON hiring_interviews (application_id)');
      await q('CREATE INDEX IF NOT EXISTS hiring_interviews_when_idx ON hiring_interviews (organization_id, scheduled_at)');

      // Who interviews, and what they concluded.
      await q(`
        CREATE TABLE IF NOT EXISTS hiring_interviewers (
          organization_id uuid NOT NULL REFERENCES organizations (id),
          interview_id uuid NOT NULL,
          user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
          rating smallint CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
          recommendation varchar(15) NOT NULL DEFAULT ''
            CHECK (recommendation IN ('','strong_hire','hire','no_hire','strong_no_hire')),
          feedback text NOT NULL DEFAULT '',
          submitted_at timestamptz,
          PRIMARY KEY (interview_id, user_id),
          FOREIGN KEY (organization_id, interview_id) REFERENCES hiring_interviews (organization_id, id) ON DELETE CASCADE
        )`);
      await q('CREATE INDEX IF NOT EXISTS hiring_interviewers_user_idx ON hiring_interviewers (organization_id, user_id)');

      // Activity timeline: submissions, analysis, notes, emails, interviews, overrides.
      await q(`
        CREATE TABLE IF NOT EXISTS hiring_activities (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          application_id uuid NOT NULL,
          kind varchar(30) NOT NULL,
          title varchar(200) NOT NULL,
          detail text NOT NULL DEFAULT '',
          actor_id uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          FOREIGN KEY (organization_id, application_id) REFERENCES hiring_applications (organization_id, id) ON DELETE CASCADE
        )`);
      await q('CREATE INDEX IF NOT EXISTS hiring_activities_app_idx ON hiring_activities (application_id, created_at)');

      // Every candidate email, sent or not, and why.
      await q(`
        CREATE TABLE IF NOT EXISTS hiring_emails (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          application_id uuid NOT NULL,
          kind varchar(25) NOT NULL CHECK (kind IN ('application_received','shortlisted','interview_invitation','selected','rejected')),
          to_email varchar(160) NOT NULL,
          subject varchar(250) NOT NULL DEFAULT '',
          status varchar(10) NOT NULL CHECK (status IN ('sent','skipped','failed')),
          error text NOT NULL DEFAULT '',
          sent_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          FOREIGN KEY (organization_id, application_id) REFERENCES hiring_applications (organization_id, id) ON DELETE CASCADE
        )`);
      await q('CREATE INDEX IF NOT EXISTS hiring_emails_app_idx ON hiring_emails (application_id, created_at)');
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      for (const table of [
        'hiring_emails', 'hiring_activities', 'hiring_interviewers', 'hiring_interviews', 'hiring_notes',
        'hiring_stage_history', 'hiring_analyses', 'hiring_applications', 'hiring_candidates',
        'hiring_connectors', 'hiring_jobs', 'hiring_settings'
      ]) {
        await q(`DROP TABLE IF EXISTS ${table}`);
      }
    });
  }
};
