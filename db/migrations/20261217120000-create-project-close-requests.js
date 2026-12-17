'use strict';

// Sales Project → Close Project → "Other".
//
// Closing for a reason outside the standard Lost list needs a manager to
// confirm it is valid. Until approved the project stays as it is; once
// approved it closes (status lost, lost_reason 'other_approved: …') and is
// left out of the employee's health score (lib/departmentScoring.ts).
//
// One row per request, kept forever as the audit trail (who asked, why, who
// decided, when, and their remark). Raw-SQL table with no Sequelize model,
// like asset_master: lib/projectCloseRequestStore.ts filters and stamps
// organization_id explicitly on every statement.
//
// Additive only. down() drops exactly what up() created.

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q(`
        CREATE TABLE IF NOT EXISTS project_close_requests (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
          reason text NOT NULL CHECK (length(btrim(reason)) > 0),
          status varchar(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
          requested_by uuid REFERENCES users (id) ON DELETE SET NULL,
          decided_by uuid REFERENCES users (id) ON DELETE SET NULL,
          decided_at timestamptz,
          decision_remark text NOT NULL DEFAULT '',
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          CHECK ((status = 'pending') = (decided_at IS NULL))
        )`);
      await q('CREATE INDEX IF NOT EXISTS project_close_requests_org_project_idx ON project_close_requests (organization_id, project_id)');
      // At most one open request per project.
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS project_close_requests_one_pending_uq
                 ON project_close_requests (project_id) WHERE status = 'pending'`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS project_close_requests');
  }
};
