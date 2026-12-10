module.exports = (sequelize, DataTypes) => {
  const Lead = sequelize.define('Lead', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true, allowNull: false },
    created_by: { type: DataTypes.UUID },
    name: { type: DataTypes.STRING },
    mobile: { type: DataTypes.STRING },
    alt_mobile: { type: DataTypes.STRING },
    email: { type: DataTypes.STRING },
    designation: { type: DataTypes.STRING },
    company: { type: DataTypes.STRING },
    city: { type: DataTypes.STRING },
    // See db/migrations/20261024100000-lead-reference-company-address.js —
    // both optional.
    reference: { type: DataTypes.STRING },
    company_address: { type: DataTypes.TEXT },
    card_image_url: { type: DataTypes.STRING },
    interests: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    sub_interests: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    priority: { type: DataTypes.ENUM('hot', 'warm', 'cool') },
    follow_up_actions: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    budget: { type: DataTypes.STRING },
    notes: { type: DataTypes.TEXT },
    // Set once "Convert to Project" runs.
    project_id: { type: DataTypes.UUID },
    // 'manual' | 'business_card' | 'csv_import' | 'meta_lead_ads'
    source: { type: DataTypes.STRING(30), allowNull: false, defaultValue: 'manual' },
    // Where the lead CAME FROM (event/campaign/channel) — picked by the rep,
    // mandatory on capture. Separate from `source` above, which is the capture
    // method. '' = captured before this field existed. See lib/leadSources.ts.
    lead_source: { type: DataTypes.STRING(40), allowNull: false, defaultValue: '' },
    // Meta (Facebook/Instagram) Lead Ads attribution — see lib/metaLeadIngest.ts.
    // meta_lead_id has a DB-level unique index (migration
    // 20260901120000-add-meta-fields-to-leads.js) so the same Meta lead can
    // never create two rows, even under concurrent webhook delivery.
    meta_lead_id: { type: DataTypes.STRING },
    meta_page_id: { type: DataTypes.STRING },
    meta_form_id: { type: DataTypes.STRING },
    meta_form_name: { type: DataTypes.STRING },
    meta_campaign_id: { type: DataTypes.STRING },
    meta_campaign_name: { type: DataTypes.STRING },
    meta_adset_id: { type: DataTypes.STRING },
    meta_adset_name: { type: DataTypes.STRING },
    meta_ad_id: { type: DataTypes.STRING },
    meta_ad_name: { type: DataTypes.STRING },
    // 'fb' | 'ig'
    meta_platform: { type: DataTypes.STRING(10) },
    meta_created_at: { type: DataTypes.DATE },
    // Every raw field_data entry Meta sent, including custom/unmapped form
    // questions that don't map onto a MatrixIQ column — nothing is discarded.
    meta_raw_field_data: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    // Public "Request a demo" form answers. web_interests holds MatrixIQ
    // MODULE names, which is a different vocabulary from `interests` above
    // (DomainKey) — see db/migrations/20261210150000-lead-website-enquiry-fields.js.
    web_industry: { type: DataTypes.STRING(80), allowNull: false, defaultValue: '' },
    web_team_size: { type: DataTypes.STRING(40), allowNull: false, defaultValue: '' },
    web_interests: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    // Lead assignment — who owns working this lead, who assigned it, and when.
    // Separate from created_by, which stays "who captured it".
    assigned_to_id: { type: DataTypes.UUID },
    assigned_by_id: { type: DataTypes.UUID },
    assigned_at: { type: DataTypes.DATE },
    // Qualification call — the step between "assigned" and "is this worth a
    // project?". '' = not called yet; 'suitable' is the only outcome that
    // creates a project. See lib/leadCall.ts.
    call_outcome: { type: DataTypes.STRING(20), allowNull: false, defaultValue: '' },
    called_at: { type: DataTypes.DATE },
    called_by_id: { type: DataTypes.UUID },
    call_remark: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    callback_at: { type: DataTypes.DATEONLY }
  }, {
    tableName: 'leads',
    underscored: true,
    paranoid: true
  });

  Lead.associate = (models) => {
    Lead.belongsTo(models.Project, { foreignKey: 'project_id', as: 'project' });
    Lead.belongsTo(models.User, { foreignKey: 'created_by', as: 'creator' });
    Lead.belongsTo(models.User, { foreignKey: 'assigned_to_id', as: 'assignee' });
    Lead.belongsTo(models.User, { foreignKey: 'assigned_by_id', as: 'assigner' });
    Lead.belongsTo(models.User, { foreignKey: 'called_by_id', as: 'caller' });
  };

  return Lead;
};
