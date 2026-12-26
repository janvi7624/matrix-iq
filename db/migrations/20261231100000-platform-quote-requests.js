'use strict';

// platform_quote_requests: "Request a quotation" from the public /pricing
// page (lib/platform/quoteRequestStore.ts). A request belongs to no
// organization: the visitor is not a customer yet. Platform → Plans →
// Quotation requests lists them; one can be turned into a quotation
// (platform_quotations), which is linked back here.
//
// selection: what was chosen (plan id, employees, cycle, feature keys,
// storage GB). summary: the rows and estimate priced on the server from the
// catalog when the request arrived (never a price from the browser).
//
// Control plane: stays in the shared database.

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q(`CREATE TABLE IF NOT EXISTS platform_quote_requests (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name varchar(120) NOT NULL,
      company varchar(160) NOT NULL,
      email varchar(160) NOT NULL,
      mobile varchar(30) NOT NULL,
      designation varchar(120) NOT NULL DEFAULT '',
      city varchar(80) NOT NULL DEFAULT '',
      industry varchar(80) NOT NULL DEFAULT '',
      team_size varchar(40) NOT NULL DEFAULT '',
      interests jsonb NOT NULL DEFAULT '[]',
      preferred_date date,
      message text NOT NULL DEFAULT '',
      plan_id varchar(40) NOT NULL,
      selection jsonb NOT NULL,
      summary jsonb NOT NULL,
      estimate_monthly numeric(12,2),
      status varchar(12) NOT NULL DEFAULT 'new',
      quotation_id uuid REFERENCES platform_quotations(id) ON DELETE SET NULL,
      ip varchar(64) NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      handled_by varchar(255),
      handled_at timestamptz,
      CONSTRAINT platform_quote_requests_status_check CHECK (status IN ('new','contacted','quoted','closed'))
    )`);
    await q('CREATE INDEX IF NOT EXISTS platform_quote_requests_status_idx ON platform_quote_requests (status, created_at DESC)');
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS platform_quote_requests');
  }
};
