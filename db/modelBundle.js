'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS, shared with sequelize-cli and plain Node scripts */

// Every model of the application, as a factory: createModelBundle(sequelize)
// defines them all on that connection and wires their associations.
//
// db/models/index.js builds the SHARED bundle with it (unchanged behaviour);
// lib/infrastructure/poolRegistry.ts builds one per dedicated organization
// database (docs/enterprise-saas-audit.md §4). Same definitions, same
// associations — only the connection differs.
//
// Static requires instead of sequelize-cli's default fs.readdirSync +
// dynamic require(path.join(__dirname, file)) — Next.js/Turbopack bundles
// this file for every route/page that touches the store layer (via
// lib/db.ts) and can't statically follow a dynamic require of sibling files
// in the same directory ("server relative imports are not implemented yet").
// sequelize-cli itself (npm run db:migrate) doesn't go through a bundler, so
// this only needed to change for the app's own runtime, not migrations.
const modelDefiners = [
  require('./models/role.js'),
  require('./models/user.js'),
  require('./models/department.js'),
  // Partner Portal — the tenancy root. Listed near User because User
  // belongsTo it; every definer runs before any associate() does (see the
  // two loops below), so the order here is for readability, not correctness.
  require('./models/partner.js'),
  // Onboarding documents (Agreement, NDA, GST, PAN). Must be listed
  // here: this index uses STATIC requires, not a directory scan, so a model
  // file that is not named here simply does not exist at runtime — db.X is
  // undefined and every call through it throws.
  require('./models/partnerDocument.js'),
  require('./models/partnerQuotationShare.js'),
  require('./models/partnerQuotationRequest.js'),
  require('./models/materialAccessLog.js'),
  require('./models/supportSlaPolicy.js'),
  require('./models/festival.js'),
  require('./models/festivalCampaign.js'),
  require('./models/festivalCampaignSend.js'),
  require('./models/emailUnsubscribe.js'),
  require('./models/productManagerNote.js'),
  require('./models/productFeedbackForm.js'),
  require('./models/productFeedbackResponse.js'),
  require('./models/manualClient.js'),
  require('./models/companyCelebration.js'),
  require('./models/companyCelebrationCategory.js'),
  require('./models/feedbackResponse.js'),
  require('./models/supportTicket.js'),
  require('./models/supportTicketComment.js'),
  require('./models/supportTicketStatusHistory.js'),
  require('./models/project.js'),
  require('./models/projectNote.js'),
  require('./models/projectTimelineEvent.js'),
  require('./models/projectDeadlineExtension.js'),
  require('./models/lead.js'),
  // AI Sales Agent (Phase 1). Listed here because this index uses STATIC
  // requires, not a directory scan — a model file not named here does not
  // exist at runtime and every db.X call through it throws. aiRun is listed
  // before leadAiAssessment for readability only; every definer runs before
  // any associate() does.
  require('./models/leadInteraction.js'),
  require('./models/knowledgeEntry.js'),
  require('./models/aiRun.js'),
  require('./models/chatConversation.js'),
  require('./models/chatMessage.js'),
  require('./models/chatFeedback.js'),
  require('./models/leadAiAssessment.js'),
  require('./models/leadScoreRule.js'),
  require('./models/siteVisit.js'),
  require('./models/siteVisitUpdate.js'),
  require('./models/quotation.js'),
  require('./models/quotationProduct.js'),
  require('./models/quotationFollowUp.js'),
  require('./models/demoSchedule.js'),
  require('./models/demoProductLine.js'),
  require('./models/customerResponse.js'),
  require('./models/negotiation.js'),
  require('./models/purchaseOrder.js'),
  require('./models/installation.js'),
  require('./models/deliveryChallan.js'),
  require('./models/deliveryChallanItem.js'),
  require('./models/productCategory.js'),
  require('./models/product.js'),
  require('./models/productPricing.js'),
  require('./models/productCatalogOverride.js'),
  require('./models/travelSchedule.js'),
  require('./models/marketingRequest.js'),
  require('./models/marketingRequestComment.js'),
  require('./models/materialFolder.js'),
  require('./models/material.js'),
  require('./models/tmsProject.js'),
  require('./models/tmsTask.js'),
  require('./models/tmsBomRequest.js'),
  require('./models/tmsProcurement.js'),
  require('./models/tmsProjectDeadlineExtension.js'),
  require('./models/tmsTaskDeadlineExtension.js'),
  require('./models/tmsProjectPhase.js'),
  require('./models/tmsProjectDepartment.js'),
  require('./models/tmsTaskUpdate.js'),
  require('./models/auditLog.js'),
  require('./models/loginHistory.js'),
  require('./models/moduleConfig.js'),
  require('./models/customModule.js'),
  require('./models/customModuleField.js'),
  require('./models/customModuleRecord.js'),
  require('./models/appConfig.js'),
  require('./models/officeExpenseOptionSet.js'),
  require('./models/attachment.js'),
  require('./models/notification.js'),
  require('./models/projectHandoverRequest.js'),
  require('./models/projectTechnicalRequest.js'),
  require('./models/projectTechnicalAssignment.js'),
  require('./models/reimbursement.js'),
  require('./models/reimbursementSheet.js'),
  require('./models/reimbursementDeadlineExtension.js'),
  require('./models/officeOperationExpense.js'),
  require('./models/metaIntegrationConfig.js'),
  require('./models/metaWebhookEvent.js'),
  require('./models/salesTarget.js'),
  require('./models/generalTask.js'),
  require('./models/generalTaskUpdate.js'),
  require('./models/generalTaskDeadlineChange.js'),
  require('./models/attendanceRecord.js'),
  require('./models/leaveRequest.js'),
  require('./models/paymentHold.js'),
  // Daily Report Management. Order matters only in that dailyReport.js's
  // associate() references DailyReportEntry/DailyReportRevision, and
  // associate() runs after every definer below has been loaded.
  require('./models/dailyReportConfig.js'),
  require('./models/dailyReportTemplate.js'),
  require('./models/dailyReport.js'),
  require('./models/dailyReportEntry.js'),
  require('./models/dailyReportRevision.js'),
  require('./models/dailyReportLeaveClaim.js'),
  require('./models/dailyReportEditRequest.js'),
  require('./models/dailyReportWarning.js'),
  require('./models/dailyReportEscalation.js'),
  require('./models/dailyReportNotificationEvent.js'),
  require('./models/dailyReportSchedulerRun.js'),
  require('./models/backOfficeMonthlySummaryRun.js'),
  require('./models/monthlySummaryRun.js')
];

/** Defines every model on `sequelize` and wires associations. Returns { [ModelName]: Model, sequelize, Sequelize }. */
function createModelBundle(sequelize, Sequelize) {
  const db = {};
  for (const define of modelDefiners) {
    const model = define(sequelize, Sequelize.DataTypes);
    db[model.name] = model;
  }
  Object.keys(db).forEach((modelName) => {
    if (db[modelName].associate) {
      db[modelName].associate(db);
    }
  });
  db.sequelize = sequelize;
  db.Sequelize = Sequelize;
  return db;
}

module.exports = { createModelBundle, MODEL_COUNT: modelDefiners.length };
