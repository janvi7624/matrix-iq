'use strict';

// Which Product Manager products a Sales project is about, per department —
// e.g. { "ai": { "products": [{ "id": "…", "name": "NTRA Retail – Plus" }],
// "other": true, "otherText": "Smart podium" } }. See
// lib/projectDepartmentProducts.ts.
//
// Additive JSONB column beside projects.departments / department_amounts,
// same reasoning as 20260930120000-project-department-amounts.js: nothing
// existing is reshaped, every older project simply has {} (no products
// picked), and the consistency rule (picks only for departments the project
// has) lives in one place, parseDepartmentProducts.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('projects', 'department_products', {
      type: Sequelize.JSONB,
      allowNull: false,
      defaultValue: {}
    });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn('projects', 'department_products');
  }
};
