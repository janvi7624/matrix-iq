// Always exactly one row.
module.exports = (sequelize, DataTypes) => {
  const AppConfig = sequelize.define('AppConfig', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true, allowNull: false },
    // One row per organization — lib/appConfigStore.ts always filters by it.
    organization_id: { type: DataTypes.UUID, allowNull: true },
    companyName: { type: DataTypes.STRING },
    companyLegalName: { type: DataTypes.STRING },
    gstNumber: { type: DataTypes.STRING },
    panNumber: { type: DataTypes.STRING },
    addressLine1: { type: DataTypes.STRING },
    addressLine2: { type: DataTypes.STRING },
    addressLine3: { type: DataTypes.STRING },
    contactPhone: { type: DataTypes.STRING },
    contactEmail: { type: DataTypes.STRING },
    website: { type: DataTypes.STRING },
    bankAccountName: { type: DataTypes.STRING },
    bankAccountNumber: { type: DataTypes.STRING },
    bankIfsc: { type: DataTypes.STRING },
    bankName: { type: DataTypes.STRING },
    bankBranch: { type: DataTypes.STRING },
    currencyCode: { type: DataTypes.STRING },
    currencySymbol: { type: DataTypes.STRING },
    defaultTaxPercent: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },
    taxLabel: { type: DataTypes.STRING },
    quotationTerms: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    dcNumberPrefix: { type: DataTypes.STRING },
    // Prefixes changed from their defaults, by series — see lib/numberSeries.ts.
    numberSeries: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    notificationTemplates: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    // The default person new Marketing Requests route to — distinct from
    // the role-level "approve" capability (lib/permissions.ts), which
    // governs who CAN review a ticket, not who it lands on by default.
    marketingOwnerId: { type: DataTypes.UUID },
    // Who approves the Finance stage of a TMS BOM Request, after Technical
    // Manager approval and before the Accounts payment stage — a single
    // configurable person, same reasoning as marketingOwnerId (settable in
    // Application Settings rather than hardcoded, so it survives the person
    // changing).
    bomFinanceApproverId: { type: DataTypes.UUID },
    // Staff who may create partner accounts, by user id — a per-USER list
    // because module permissions are per-role and the sales people who do
    // this share the generic 'user' role with a dozen other accounts.
    //
    // Must be declared here, not only in the migration and the store:
    // Sequelize silently ignores an attribute a model does not know, so
    // without this line row.update() dropped the value on every save and
    // reads came back undefined — the settings checkboxes appeared to
    // untick themselves the moment the page reloaded.
    partnerCreatorIds: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    // The ai.* settings slice (migration 20261118120000). JSONB rather than a
    // column per field because this table is underscored:false — every column
    // is camelCase and each new one costs a migration, a model edit and a line
    // in modelRegistration's expectations — and this slice will keep gaining
    // fields. Shape is validated in TypeScript (AiSettings in lib/ai/types.ts);
    // same trade quotationTerms and notificationTemplates already make here.
    //
    // Stored defaults are deliberately {} — the real defaults are
    // AI_SETTINGS_DEFAULTS and the store merges this over them, so there is one
    // source of truth and `enabled: false` cannot be baked into a database.
    aiSettings: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    // Day-of-month by which a Reimbursement sheet must be submitted — null
    // means no deadline enforced. See db/models/reimbursementDeadlineExtension.js
    // for the per-month override that can push a specific period's cutoff
    // past this default without changing it.
    reimbursementDeadlineDay: { type: DataTypes.INTEGER },
    updatedBy: { type: DataTypes.UUID }
  }, {
    tableName: 'app_config',
    underscored: false,
    paranoid: false
  });

  AppConfig.associate = (models) => {
    AppConfig.belongsTo(models.User, { foreignKey: 'updatedBy', as: 'updater' });
    AppConfig.belongsTo(models.User, { foreignKey: 'marketingOwnerId', as: 'marketingOwner' });
    AppConfig.belongsTo(models.User, { foreignKey: 'bomFinanceApproverId', as: 'bomFinanceApprover' });
  };

  return AppConfig;
};
