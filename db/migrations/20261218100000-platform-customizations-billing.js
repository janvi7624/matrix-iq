'use strict';

// Phase 3 — customization management and billing (docs/enterprise-saas-audit.md §5.2).
// Global, control-plane tables: every row names its organization explicitly;
// they are read and written only by the Platform (lib/platform/*) and by the
// organization-side customization routes, which pass the signed-in
// organization themselves.
//
// customization_requests     a client's request for NANTA-built functionality:
//                            scope, spec, status, one-time fee, optional
//                            recurring fees (0 unless agreed), discount, GST.
// customization_milestones   optional staged payments of the one-time fee.
// customization_events       one timeline: status changes, comments
//                            (internal or client-visible), attachments,
//                            proposals and client decisions.
// platform_module_releases   versioned deployments of a module (custom ones
//                            included) — no uploaded code, only a record of
//                            the reviewed release that shipped.
// platform_invoices          + kind, discount, CGST/SGST/IGST split, seller
//                            and buyer snapshots, amount paid,
//                            partially_paid status; period now optional
//                            (one-time invoices have none).
// platform_invoice_lines     what an invoice is made of. A one-time line
//                            (customization, milestone) can never be marked
//                            recurring — enforced by a CHECK.
// platform_payments          offline payments (bank / UPI / cheque / cash),
//                            recorded then verified; receipts numbered on
//                            verification.
//
// Existing invoices get one line each and, when already paid, one verified
// payment — both marked with source 'migration:20261218100000' so `down`
// removes exactly those.

const MARK = 'migration:20261218100000';

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);

    await q(`CREATE TABLE IF NOT EXISTS customization_requests (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      number varchar(20) NOT NULL UNIQUE,
      organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
      title varchar(160) NOT NULL,
      category varchar(60) NOT NULL DEFAULT '',
      scope text NOT NULL DEFAULT '',
      spec text NOT NULL DEFAULT '',
      priority varchar(10) NOT NULL DEFAULT 'normal',
      status varchar(20) NOT NULL DEFAULT 'REQUESTED',
      requested_via varchar(12) NOT NULL DEFAULT 'platform',
      requested_by varchar(255) NOT NULL DEFAULT '',
      estimate_hours numeric(8,1),
      estimated_cost numeric(12,2),
      one_time_fee numeric(12,2),
      discount numeric(12,2) NOT NULL DEFAULT 0,
      gst_rate numeric(5,2) NOT NULL DEFAULT 18,
      recurring_fee numeric(12,2) NOT NULL DEFAULT 0,
      maintenance_fee numeric(12,2) NOT NULL DEFAULT 0,
      eta date,
      assignees jsonb NOT NULL DEFAULT '[]'::jsonb,
      module_key varchar(60) REFERENCES platform_modules(key) ON DELETE SET NULL,
      proposal_sent_at timestamptz,
      approved_at timestamptz,
      approved_by varchar(255),
      delivered_at timestamptz,
      created_by varchar(255) NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      CONSTRAINT customization_requests_status_check CHECK (status IN (
        'REQUESTED','UNDER_REVIEW','ESTIMATION','PROPOSAL_SENT','APPROVED','IN_DEVELOPMENT',
        'TESTING','CLIENT_APPROVAL','DEPLOYED','COMPLETED','REJECTED','CANCELLED')),
      CONSTRAINT customization_requests_priority_check CHECK (priority IN ('low','normal','high','urgent')),
      CONSTRAINT customization_requests_via_check CHECK (requested_via IN ('platform','organization')),
      CONSTRAINT customization_requests_money_check CHECK (
        (one_time_fee IS NULL OR one_time_fee >= 0) AND discount >= 0 AND recurring_fee >= 0 AND maintenance_fee >= 0
        AND (one_time_fee IS NULL OR discount <= one_time_fee) AND gst_rate >= 0 AND gst_rate <= 28)
    )`);
    await q('CREATE INDEX IF NOT EXISTS customization_requests_org_idx ON customization_requests (organization_id, created_at DESC)');
    await q('CREATE INDEX IF NOT EXISTS customization_requests_status_idx ON customization_requests (status)');

    await q(`CREATE TABLE IF NOT EXISTS customization_milestones (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      request_id uuid NOT NULL REFERENCES customization_requests(id) ON DELETE CASCADE,
      title varchar(160) NOT NULL,
      amount numeric(12,2) NOT NULL CHECK (amount > 0),
      due_date date,
      sort integer NOT NULL DEFAULT 0,
      invoice_id uuid REFERENCES platform_invoices(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT NOW()
    )`);
    await q('CREATE INDEX IF NOT EXISTS customization_milestones_request_idx ON customization_milestones (request_id, sort)');

    await q(`CREATE TABLE IF NOT EXISTS customization_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      request_id uuid NOT NULL REFERENCES customization_requests(id) ON DELETE CASCADE,
      kind varchar(12) NOT NULL,
      visibility varchar(10) NOT NULL DEFAULT 'internal',
      body text NOT NULL DEFAULT '',
      from_status varchar(20),
      to_status varchar(20),
      attachment jsonb,
      actor_type varchar(12) NOT NULL,
      actor varchar(255) NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT NOW(),
      CONSTRAINT customization_events_kind_check CHECK (kind IN ('status','comment','attachment','proposal','decision','pricing','invoice','release')),
      CONSTRAINT customization_events_visibility_check CHECK (visibility IN ('internal','client')),
      CONSTRAINT customization_events_actor_check CHECK (actor_type IN ('platform','organization','system'))
    )`);
    await q('CREATE INDEX IF NOT EXISTS customization_events_request_idx ON customization_events (request_id, created_at)');

    await q(`CREATE TABLE IF NOT EXISTS platform_module_releases (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      module_key varchar(60) NOT NULL REFERENCES platform_modules(key) ON DELETE CASCADE,
      version varchar(20) NOT NULL,
      notes text NOT NULL DEFAULT '',
      customization_id uuid REFERENCES customization_requests(id) ON DELETE SET NULL,
      released_by varchar(255) NOT NULL DEFAULT '',
      released_at timestamptz NOT NULL DEFAULT NOW(),
      CONSTRAINT platform_module_releases_unique UNIQUE (module_key, version)
    )`);

    // ---- invoices ----
    await q(`ALTER TABLE platform_invoices
      ADD COLUMN IF NOT EXISTS kind varchar(20) NOT NULL DEFAULT 'subscription',
      ADD COLUMN IF NOT EXISTS customization_id uuid REFERENCES customization_requests(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS invoice_date date,
      ADD COLUMN IF NOT EXISTS discount numeric(12,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS cgst_amount numeric(12,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS sgst_amount numeric(12,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS igst_amount numeric(12,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS seller jsonb NOT NULL DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS buyer jsonb NOT NULL DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS amount_paid numeric(12,2) NOT NULL DEFAULT 0`);
    await q(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_invoices_kind_check') THEN
        ALTER TABLE platform_invoices ADD CONSTRAINT platform_invoices_kind_check
          CHECK (kind IN ('subscription','addon','customization','infrastructure','maintenance','other'));
      END IF;
    END $$`);
    await q('ALTER TABLE platform_invoices DROP CONSTRAINT IF EXISTS platform_invoices_status_check');
    await q(`ALTER TABLE platform_invoices ADD CONSTRAINT platform_invoices_status_check
      CHECK (status IN ('draft','issued','partially_paid','paid','void'))`);
    await q('ALTER TABLE platform_invoices ALTER COLUMN period_start DROP NOT NULL');
    await q('ALTER TABLE platform_invoices ALTER COLUMN period_end DROP NOT NULL');
    await q('CREATE INDEX IF NOT EXISTS platform_invoices_customization_idx ON platform_invoices (customization_id) WHERE customization_id IS NOT NULL');
    await q(`UPDATE platform_invoices SET invoice_date = COALESCE(issued_at, created_at)::date WHERE invoice_date IS NULL`);
    await q(`UPDATE platform_invoices SET amount_paid = total WHERE status = 'paid' AND amount_paid = 0`);

    await q(`CREATE TABLE IF NOT EXISTS platform_invoice_lines (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      invoice_id uuid NOT NULL REFERENCES platform_invoices(id) ON DELETE CASCADE,
      kind varchar(20) NOT NULL,
      description text NOT NULL,
      quantity numeric(12,2) NOT NULL DEFAULT 1,
      unit_price numeric(12,2) NOT NULL,
      amount numeric(12,2) NOT NULL,
      recurring boolean NOT NULL,
      source_ref varchar(120) NOT NULL DEFAULT '',
      sort integer NOT NULL DEFAULT 0,
      CONSTRAINT platform_invoice_lines_kind_check CHECK (kind IN (
        'plan','extra_employees','addon','module','custom_module','customization','milestone','maintenance','infrastructure','other')),
      CONSTRAINT platform_invoice_lines_one_time_check CHECK (kind NOT IN ('customization','milestone') OR recurring = false)
    )`);
    await q('CREATE INDEX IF NOT EXISTS platform_invoice_lines_invoice_idx ON platform_invoice_lines (invoice_id, sort)');
    await q(`INSERT INTO platform_invoice_lines (invoice_id, kind, description, quantity, unit_price, amount, recurring, source_ref)
      SELECT i.id, 'other', CASE WHEN i.notes <> '' THEN i.notes ELSE 'Services' END, 1, i.amount, i.amount, false, '${MARK}'
      FROM platform_invoices i WHERE NOT EXISTS (SELECT 1 FROM platform_invoice_lines l WHERE l.invoice_id = i.id)`);

    await q(`CREATE TABLE IF NOT EXISTS platform_payments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      invoice_id uuid NOT NULL REFERENCES platform_invoices(id) ON DELETE RESTRICT,
      organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
      amount numeric(12,2) NOT NULL CHECK (amount > 0),
      method varchar(10) NOT NULL,
      reference varchar(120) NOT NULL DEFAULT '',
      paid_on date NOT NULL,
      proof jsonb,
      status varchar(10) NOT NULL DEFAULT 'pending',
      notes text NOT NULL DEFAULT '',
      receipt_number varchar(40) UNIQUE,
      recorded_by varchar(255) NOT NULL DEFAULT '',
      recorded_at timestamptz NOT NULL DEFAULT NOW(),
      verified_by varchar(255),
      verified_at timestamptz,
      rejected_reason text NOT NULL DEFAULT '',
      CONSTRAINT platform_payments_method_check CHECK (method IN ('bank','upi','cheque','cash','other')),
      CONSTRAINT platform_payments_status_check CHECK (status IN ('pending','verified','rejected'))
    )`);
    await q('CREATE INDEX IF NOT EXISTS platform_payments_invoice_idx ON platform_payments (invoice_id)');
    await q('CREATE INDEX IF NOT EXISTS platform_payments_status_idx ON platform_payments (status)');
    await q(`INSERT INTO platform_payments (invoice_id, organization_id, amount, method, reference, paid_on, status, recorded_by, verified_by, verified_at, notes)
      SELECT i.id, i.organization_id, i.total, 'other', i.payment_ref, COALESCE(i.paid_at, i.updated_at)::date, 'verified', '${MARK}', '${MARK}', COALESCE(i.paid_at, i.updated_at), 'Recorded before payment tracking'
      FROM platform_invoices i
      WHERE i.status = 'paid' AND i.total > 0 AND NOT EXISTS (SELECT 1 FROM platform_payments p WHERE p.invoice_id = i.id)`);
  },

  async down(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q('DROP TABLE IF EXISTS platform_payments');
    await q('DROP TABLE IF EXISTS platform_invoice_lines');
    // Invoices created after this migration may be one-time (no period) or partially paid.
    await q(`UPDATE platform_invoices SET period_start = COALESCE(invoice_date, created_at::date) WHERE period_start IS NULL`);
    await q(`UPDATE platform_invoices SET period_end = COALESCE(invoice_date, created_at::date) WHERE period_end IS NULL`);
    await q(`UPDATE platform_invoices SET status = 'issued' WHERE status = 'partially_paid'`);
    await q('ALTER TABLE platform_invoices DROP CONSTRAINT IF EXISTS platform_invoices_status_check');
    await q(`ALTER TABLE platform_invoices ADD CONSTRAINT platform_invoices_status_check CHECK (status IN ('draft','issued','paid','void'))`);
    await q('ALTER TABLE platform_invoices ALTER COLUMN period_start SET NOT NULL');
    await q('ALTER TABLE platform_invoices ALTER COLUMN period_end SET NOT NULL');
    await q('ALTER TABLE platform_invoices DROP CONSTRAINT IF EXISTS platform_invoices_kind_check');
    await q('DROP INDEX IF EXISTS platform_invoices_customization_idx');
    await q(`ALTER TABLE platform_invoices
      DROP COLUMN IF EXISTS kind, DROP COLUMN IF EXISTS customization_id, DROP COLUMN IF EXISTS invoice_date,
      DROP COLUMN IF EXISTS discount, DROP COLUMN IF EXISTS cgst_amount, DROP COLUMN IF EXISTS sgst_amount,
      DROP COLUMN IF EXISTS igst_amount, DROP COLUMN IF EXISTS seller, DROP COLUMN IF EXISTS buyer, DROP COLUMN IF EXISTS amount_paid`);
    await q('DROP TABLE IF EXISTS platform_module_releases');
    await q('DROP TABLE IF EXISTS customization_events');
    await q('DROP TABLE IF EXISTS customization_milestones');
    await q('DROP TABLE IF EXISTS customization_requests');
  }
};
