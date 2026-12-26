'use strict';

// MatrixIQ Chatbot — Step C commit 3 (docs/chatbot/step-b-design.md §4).
//
// NOT EXECUTED. Awaiting explicit approval. Before running: print host, port
// and database name and STOP unless the database is `matrixiq_dev`.
//
// Additive only:
//   - 4 new tables: chat_conversations, chat_messages, chat_feedback,
//     chat_usage_daily (+ chat_cost_reservations for the atomic daily cap).
//   - 3 new nullable/defaulted columns on knowledge_entries.
// No existing column, constraint or row is changed. department_id on
// knowledge_entries stays NOT NULL (decision 3). leads needs NO change:
// `source` is varchar(30) with no CHECK constraint (db/models/lead.js:26),
// so 'website_chatbot' fits as-is.
//
// Privacy by construction:
//   - chat_messages stores the user's text and the final answer only. Tool
//     RESULTS are never stored — tool_refs holds {type, id} references (to
//     re-check access on use) and tools_used holds names + counts.
//   - No raw prompt column anywhere.
//
// Retention: public conversations 30 days, user conversations 90 days after
// the LAST message (trigger below slides expires_at); the cleanup cron
// hard-deletes expired conversations and settled reservations older than 7 days.
//
// Isolation: every table carries organization_id; chat tables reference each
// other with COMPOSITE (organization_id, id) foreign keys so a row of one
// organisation can never point at another's conversation.

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });

      await q(`
        CREATE TABLE IF NOT EXISTS chat_conversations (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          mode varchar(10) NOT NULL CHECK (mode IN ('public','user')),
          user_id uuid REFERENCES users (id) ON DELETE CASCADE,
          -- sha256 of the signed anonymous session id (public mode); never the raw cookie.
          public_session_hash char(64),
          title varchar(120) NOT NULL DEFAULT '',
          locale varchar(5) NOT NULL DEFAULT 'en',
          prompt_version varchar(20) NOT NULL DEFAULT '',
          -- Role + scope fingerprint when the conversation's history was last
          -- valid. If the user's role/scope changes, older assistant turns are
          -- not replayed to the model (design §1.4 / change F).
          scope_fingerprint char(64) NOT NULL DEFAULT '',
          -- One running response per conversation. A run takes the lock by
          -- setting both columns (only if free or expired) and may clear it
          -- only WHERE active_run_id = its own id, so an expired run can never
          -- release a newer run's lock.
          active_run_id uuid,
          active_run_until timestamptz,
          created_at timestamptz NOT NULL DEFAULT now(),
          last_message_at timestamptz NOT NULL DEFAULT now(),
          expires_at timestamptz NOT NULL,
          UNIQUE (organization_id, id),
          CHECK ((mode = 'user' AND user_id IS NOT NULL AND public_session_hash IS NULL)
              OR (mode = 'public' AND user_id IS NULL AND public_session_hash IS NOT NULL))
        )`);
      await q('CREATE INDEX IF NOT EXISTS chat_conversations_owner_idx ON chat_conversations (organization_id, user_id, last_message_at DESC)');
      await q('CREATE INDEX IF NOT EXISTS chat_conversations_public_idx ON chat_conversations (organization_id, public_session_hash)');
      await q('CREATE INDEX IF NOT EXISTS chat_conversations_expiry_idx ON chat_conversations (expires_at)');

      await q(`
        CREATE TABLE IF NOT EXISTS chat_messages (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL,
          conversation_id uuid NOT NULL,
          role varchar(10) NOT NULL CHECK (role IN ('user','assistant')),
          -- User text <= 2000, assistant answer <= 12000 characters. The app
          -- clips before saving and marks a clipped answer incomplete.
          content text NOT NULL DEFAULT '',
          -- [{name, count, total}] — names and counts only, never results.
          tools_used jsonb NOT NULL DEFAULT '[]'::jsonb,
          -- [{type, id}] record references for "open the second one"; access re-checked on use.
          tool_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
          incomplete boolean NOT NULL DEFAULT false,
          ai_run_id uuid REFERENCES ai_runs (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (organization_id, id),
          CHECK ((role = 'user' AND length(content) <= 2000) OR (role = 'assistant' AND length(content) <= 12000)),
          FOREIGN KEY (organization_id, conversation_id) REFERENCES chat_conversations (organization_id, id) ON DELETE CASCADE
        )`);
      await q('CREATE INDEX IF NOT EXISTS chat_messages_conversation_idx ON chat_messages (conversation_id, created_at)');

      // Retention slides with activity: every new message moves the
      // conversation's expiry to now() + 30 days (public) / 90 days (user).
      await q(`
        CREATE OR REPLACE FUNCTION chat_messages_touch_conversation() RETURNS trigger AS $$
        BEGIN
          UPDATE chat_conversations
             SET last_message_at = now(),
                 expires_at = now() + CASE WHEN mode = 'public' THEN interval '30 days' ELSE interval '90 days' END
           WHERE organization_id = NEW.organization_id AND id = NEW.conversation_id;
          RETURN NEW;
        END $$ LANGUAGE plpgsql`);
      await q('DROP TRIGGER IF EXISTS chat_messages_touch_conversation_trg ON chat_messages');
      await q(`CREATE TRIGGER chat_messages_touch_conversation_trg
        AFTER INSERT ON chat_messages
        FOR EACH ROW EXECUTE FUNCTION chat_messages_touch_conversation()`);

      await q(`
        CREATE TABLE IF NOT EXISTS chat_feedback (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL,
          message_id uuid NOT NULL,
          user_id uuid REFERENCES users (id) ON DELETE SET NULL,
          rating smallint NOT NULL CHECK (rating IN (-1, 1)),
          reason varchar(200) NOT NULL DEFAULT '',
          created_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (message_id),
          FOREIGN KEY (organization_id, message_id) REFERENCES chat_messages (organization_id, id) ON DELETE CASCADE
        )`);

      // Daily cap ledger: one row per (org, IST day, mode). reserve() is a
      // single conditional UPDATE (spent + reserved + amount <= cap), so
      // parallel requests cannot all pass a cap only one fits under.
      await q(`
        CREATE TABLE IF NOT EXISTS chat_usage_daily (
          organization_id uuid NOT NULL REFERENCES organizations (id),
          day date NOT NULL,
          mode varchar(10) NOT NULL CHECK (mode IN ('public','user')),
          spent_usd numeric(12,6) NOT NULL DEFAULT 0 CHECK (spent_usd >= 0),
          reserved_usd numeric(12,6) NOT NULL DEFAULT 0 CHECK (reserved_usd >= 0),
          messages integer NOT NULL DEFAULT 0,
          refusals integer NOT NULL DEFAULT 0,
          PRIMARY KEY (organization_id, day, mode)
        )`);

      await q(`
        CREATE TABLE IF NOT EXISTS chat_cost_reservations (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          day date NOT NULL,
          mode varchar(10) NOT NULL CHECK (mode IN ('public','user')),
          amount_usd numeric(12,6) NOT NULL CHECK (amount_usd >= 0),
          created_at timestamptz NOT NULL DEFAULT now(),
          settled_at timestamptz
        )`);
      await q('CREATE INDEX IF NOT EXISTS chat_cost_reservations_open_idx ON chat_cost_reservations (created_at) WHERE settled_at IS NULL');
      await q('CREATE INDEX IF NOT EXISTS chat_cost_reservations_settled_idx ON chat_cost_reservations (settled_at) WHERE settled_at IS NOT NULL');

      // Public knowledge (decision 3). department_id stays NOT NULL.
      await q("ALTER TABLE knowledge_entries ADD COLUMN IF NOT EXISTS visibility varchar(10) NOT NULL DEFAULT 'internal'");
      await q('ALTER TABLE knowledge_entries ADD COLUMN IF NOT EXISTS public_approved_by_id uuid REFERENCES users (id) ON DELETE SET NULL');
      await q('ALTER TABLE knowledge_entries ADD COLUMN IF NOT EXISTS public_approved_at timestamptz');
      await q(`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'knowledge_entries_visibility_check') THEN
          ALTER TABLE knowledge_entries ADD CONSTRAINT knowledge_entries_visibility_check CHECK (visibility IN ('internal','public'));
        END IF;
      END $$`);
      // Any edit to a public entry clears its public approval — in the DB, so
      // no code path (store, script, admin SQL) can edit a public entry and
      // leave it live in public chat.
      await q(`
        CREATE OR REPLACE FUNCTION knowledge_entries_clear_public_approval() RETURNS trigger AS $$
        BEGIN
          IF OLD.public_approved_at IS NOT NULL
             AND NEW.public_approved_at IS NOT DISTINCT FROM OLD.public_approved_at
             AND (NEW.title, NEW.body, NEW.kind, NEW.status, NEW.version, NEW.visibility, NEW.department_id, NEW.effective_from, NEW.review_by, NEW.attributes, NEW.attachment_id, NEW.owner_id, NEW.deleted_at)
                 IS DISTINCT FROM
                 (OLD.title, OLD.body, OLD.kind, OLD.status, OLD.version, OLD.visibility, OLD.department_id, OLD.effective_from, OLD.review_by, OLD.attributes, OLD.attachment_id, OLD.owner_id, OLD.deleted_at)
          THEN
            NEW.public_approved_at := NULL;
            NEW.public_approved_by_id := NULL;
          END IF;
          RETURN NEW;
        END $$ LANGUAGE plpgsql`);
      await q('DROP TRIGGER IF EXISTS knowledge_entries_clear_public_approval_trg ON knowledge_entries');
      await q(`CREATE TRIGGER knowledge_entries_clear_public_approval_trg
        BEFORE UPDATE ON knowledge_entries
        FOR EACH ROW EXECUTE FUNCTION knowledge_entries_clear_public_approval()`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q('DROP TRIGGER IF EXISTS knowledge_entries_clear_public_approval_trg ON knowledge_entries');
      await q('DROP FUNCTION IF EXISTS knowledge_entries_clear_public_approval()');
      await q('ALTER TABLE knowledge_entries DROP CONSTRAINT IF EXISTS knowledge_entries_visibility_check');
      await q('ALTER TABLE knowledge_entries DROP COLUMN IF EXISTS public_approved_at');
      await q('ALTER TABLE knowledge_entries DROP COLUMN IF EXISTS public_approved_by_id');
      await q('ALTER TABLE knowledge_entries DROP COLUMN IF EXISTS visibility');
      await q('DROP TABLE IF EXISTS chat_cost_reservations');
      await q('DROP TABLE IF EXISTS chat_usage_daily');
      await q('DROP TABLE IF EXISTS chat_feedback');
      await q('DROP TRIGGER IF EXISTS chat_messages_touch_conversation_trg ON chat_messages');
      await q('DROP FUNCTION IF EXISTS chat_messages_touch_conversation()');
      await q('DROP TABLE IF EXISTS chat_messages');
      await q('DROP TABLE IF EXISTS chat_conversations');
    });
  }
};
