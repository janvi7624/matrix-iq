'use strict';

// Static requires instead of sequelize-cli's default fs.readdirSync +
// dynamic require(path.join(__dirname, file)) — Next.js/Turbopack bundles
// this file for every route/page that touches the store layer (via
// lib/db.ts) and can't statically follow a dynamic require of sibling files
// in the same directory ("server relative imports are not implemented yet").
// sequelize-cli itself (npm run db:migrate) doesn't go through a bundler, so
// this only needed to change for the app's own runtime, not migrations.
const Sequelize = require('sequelize');
const config = require('../config/config.js')[process.env.NODE_ENV || 'development'];

const modelDefiners = [
  require('./role.js'),
  require('./user.js'),
  require('./department.js'),
  // Partner Portal — the tenancy root. Listed near User because User
  // belongsTo it; every definer runs before any associate() does (see the
  // two loops below), so the order here is for readability, not correctness.
  require('./partner.js'),
  // Onboarding documents (Agreement, NDA, Payment Agreement). Must be listed
  // here: this index uses STATIC requires, not a directory scan, so a model
  // file that is not named here simply does not exist at runtime — db.X is
  // undefined and every call through it throws.
  require('./partnerDocument.js'),
  require('./partnerQuotationShare.js'),
  require('./partnerQuotationRequest.js'),
  require('./materialAccessLog.js'),
  require('./supportSlaPolicy.js'),
  require('./festival.js'),
  require('./festivalCampaign.js'),
  require('./festivalCampaignSend.js'),
  require('./emailUnsubscribe.js'),
  require('./productManagerNote.js'),
  require('./productFeedbackForm.js'),
  require('./productFeedbackResponse.js'),
  require('./manualClient.js'),
  require('./companyCelebration.js'),
  require('./companyCelebrationCategory.js'),
  require('./feedbackResponse.js'),
  require('./supportTicket.js'),
  require('./supportTicketComment.js'),
  require('./supportTicketStatusHistory.js'),
  require('./project.js'),
  require('./projectNote.js'),
  require('./projectTimelineEvent.js'),
  require('./projectDeadlineExtension.js'),
  require('./lead.js'),
  // AI Sales Agent (Phase 1). Listed here because this index uses STATIC
  // requires, not a directory scan — a model file not named here does not
  // exist at runtime and every db.X call through it throws. aiRun is listed
  // before leadAiAssessment for readability only; every definer runs before
  // any associate() does.
  require('./leadInteraction.js'),
  require('./knowledgeEntry.js'),
  require('./aiRun.js'),
  require('./leadAiAssessment.js'),
  require('./leadScoreRule.js'),
  require('./siteVisit.js'),
  require('./siteVisitUpdate.js'),
  require('./quotation.js'),
  require('./quotationProduct.js'),
  require('./quotationFollowUp.js'),
  require('./demoSchedule.js'),
  require('./demoProductLine.js'),
  require('./customerResponse.js'),
  require('./negotiation.js'),
  require('./purchaseOrder.js'),
  require('./installation.js'),
  require('./deliveryChallan.js'),
  require('./deliveryChallanItem.js'),
  require('./productCategory.js'),
  require('./product.js'),
  require('./productPricing.js'),
  require('./productCatalogOverride.js'),
  require('./travelSchedule.js'),
  require('./marketingRequest.js'),
  require('./marketingRequestComment.js'),
  require('./materialFolder.js'),
  require('./material.js'),
  require('./tmsProject.js'),
  require('./tmsTask.js'),
  require('./tmsBomRequest.js'),
  require('./tmsProcurement.js'),
  require('./tmsProjectDeadlineExtension.js'),
  require('./tmsTaskDeadlineExtension.js'),
  require('./tmsProjectPhase.js'),
  require('./tmsProjectDepartment.js'),
  require('./tmsTaskUpdate.js'),
  require('./auditLog.js'),
  require('./loginHistory.js'),
  require('./moduleConfig.js'),
  require('./customModule.js'),
  require('./customModuleField.js'),
  require('./customModuleRecord.js'),
  require('./appConfig.js'),
  require('./officeExpenseOptionSet.js'),
  require('./attachment.js'),
  require('./notification.js'),
  require('./projectHandoverRequest.js'),
  require('./projectTechnicalRequest.js'),
  require('./projectTechnicalAssignment.js'),
  require('./reimbursement.js'),
  require('./reimbursementSheet.js'),
  require('./reimbursementDeadlineExtension.js'),
  require('./officeOperationExpense.js'),
  require('./metaIntegrationConfig.js'),
  require('./metaWebhookEvent.js'),
  require('./salesTarget.js'),
  require('./generalTask.js'),
  require('./generalTaskUpdate.js'),
  require('./generalTaskDeadlineChange.js'),
  require('./attendanceRecord.js'),
  require('./leaveRequest.js'),
  require('./paymentHold.js'),
  // Daily Report Management. Order matters only in that dailyReport.js's
  // associate() references DailyReportEntry/DailyReportRevision, and
  // associate() runs after every definer below has been loaded.
  require('./dailyReportConfig.js'),
  require('./dailyReportTemplate.js'),
  require('./dailyReport.js'),
  require('./dailyReportEntry.js'),
  require('./dailyReportRevision.js'),
  require('./dailyReportLeaveClaim.js'),
  require('./dailyReportEditRequest.js'),
  require('./dailyReportWarning.js'),
  require('./dailyReportEscalation.js'),
  require('./dailyReportNotificationEvent.js'),
  require('./dailyReportSchedulerRun.js'),
  require('./backOfficeMonthlySummaryRun.js'),
  require('./monthlySummaryRun.js')
];

const db = {};

let sequelize;
if (config.use_env_variable) {
  sequelize = new Sequelize(process.env[config.use_env_variable], config);
} else if (config.url) {
  sequelize = new Sequelize(config.url, config);
} else {
  sequelize = new Sequelize(config.database, config.username, config.password, config);
}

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

module.exports = db;
