module.exports = (sequelize, DataTypes) => {
  const Quotation = sequelize.define('Quotation', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true, allowNull: false },
    quotation_number: { type: DataTypes.STRING, allowNull: false, unique: true },
    project_id: { type: DataTypes.UUID },
    created_by: { type: DataTypes.UUID },
    status: { type: DataTypes.ENUM('draft', 'sent', 'approved', 'rejected'), allowNull: false, defaultValue: 'draft' },
    // Set the moment status flips to 'approved'/'rejected', cleared on
    // reopen — see lib/quotationStore.ts. Drives the Quotation list's
    // 90-day auto-hide.
    status_changed_at: { type: DataTypes.DATE },
    prepared_by: { type: DataTypes.STRING },
    prepared_by_phone: { type: DataTypes.STRING },
    prepared_by_email: { type: DataTypes.STRING },
    // Who prepared_by/_phone/_email were snapshotted FROM at creation time —
    // nullable (older quotations, or a manually-typed name that doesn't
    // match a real user, have no linked id; the snapshot columns above are
    // still the source of truth for display either way). Lets Khushi/Maulik
    // create a quotation "on behalf of" someone else while created_by still
    // records who actually did it — see lib/quotationOnBehalf.ts.
    prepared_by_user_id: { type: DataTypes.UUID },
    client_name: { type: DataTypes.STRING },
    client_company: { type: DataTypes.STRING },
    client_email: { type: DataTypes.STRING },
    client_phone: { type: DataTypes.STRING },
    client_address: { type: DataTypes.STRING },
    project_vertical: { type: DataTypes.STRING },
    domain_summary: { type: DataTypes.TEXT },
    products_summary: { type: DataTypes.TEXT },
    // Cached full cart/line-item structure — normalized rows also live in
    // quotation_products; this JSONB column is the raw snapshot.
    products_json: { type: DataTypes.JSONB },
    subtotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    markup_percent: { type: DataTypes.DECIMAL(6, 2), allowNull: false, defaultValue: 0 },
    discount_total: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    gst_amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    total: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    validity_days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // Whether the quoted price already covers delivery, and whether it
    // already covers installation. Independent, because "delivered but
    // installation chargeable" is a real position. false = the long-standing
    // behaviour ("will be extra"), so existing quotations keep the wording
    // they were issued with.
    freight_included: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    installation_included: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // Per-quotation override for the standard "Standard delivery period: ..."
    // / "Warranty will be guided by..." T&C lines (lib/pdf.ts) — '' means use
    // the standard wording from Application Configuration.
    delivery_period: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    warranty_terms: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    // Which standard T&C were un-ticked + the rep's custom terms — see lib/quotationTerms.ts.
    terms_json: { type: DataTypes.JSONB },
    // Project / Tender Proposal — see the 20260929140000 migration and
    // lib/quotationProposal.ts. NULL on a Standard/Custom quotation.
    proposal_kind: { type: DataTypes.STRING(20) },
    proposal_json: { type: DataTypes.JSONB },
    last_follow_up_at: { type: DataTypes.DATE },
    // Self-referential — points at the ROOT quotation for a revision.
    original_quotation_id: { type: DataTypes.UUID },
    revision_number: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    revision_reason: { type: DataTypes.TEXT }
  }, {
    tableName: 'quotations',
    underscored: true,
    paranoid: true
  });

  Quotation.associate = (models) => {
    Quotation.belongsTo(models.Project, { foreignKey: 'project_id', as: 'project' });
    Quotation.belongsTo(models.User, { foreignKey: 'created_by', as: 'creator' });
    Quotation.belongsTo(models.User, { foreignKey: 'prepared_by_user_id', as: 'preparedByUser' });
    Quotation.belongsTo(models.Quotation, { foreignKey: 'original_quotation_id', as: 'originalQuotation' });
    Quotation.hasMany(models.Quotation, { foreignKey: 'original_quotation_id', as: 'revisions' });
    Quotation.hasMany(models.QuotationProduct, { foreignKey: 'quotation_id', as: 'products' });
    Quotation.hasMany(models.QuotationFollowUp, { foreignKey: 'quotation_id', as: 'followUps' });
    Quotation.hasMany(models.DemoSchedule, { foreignKey: 'quotation_id', as: 'demoSchedules' });
  };

  return Quotation;
};
