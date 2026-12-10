// Singleton policy row for the Daily Report module — working days, the
// deadline and reminder clock, the warning threshold, and the two separate
// switches that arm the scheduler and leave dry-run. Always exactly one row
// (see lib/dailyReportConfigStore.ts, which creates it on first read).
module.exports = (sequelize, DataTypes) => {
  const DailyReportConfig = sequelize.define('DailyReportConfig', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true, allowNull: false },
    organization_id: { type: DataTypes.UUID, allowNull: true },
    timezone: { type: DataTypes.STRING, allowNull: false, defaultValue: 'Asia/Kolkata' },
    // Day-of-week numbers, 0 = Sunday. Mon–Sat by default, so Sunday is
    // never a reporting date and never attracts a reminder or a warning.
    working_days: { type: DataTypes.JSONB, allowNull: false, defaultValue: [1, 2, 3, 4, 5, 6] },
    holidays: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    // False by default: public holidays count as working days until a real
    // holiday calendar is curated, so the list above stays inert rather than
    // being half-applied. See the migration for the full reasoning.
    observe_holidays: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // Recurring days off, e.g. [{ nth: 3, weekday: 6 }] — the third Saturday
    // of every month. A rule rather than generated dates, so it never lapses.
    off_nth_weekdays: { type: DataTypes.JSONB, allowNull: false, defaultValue: [{ nth: 3, weekday: 6 }] },
    deadline_time: { type: DataTypes.STRING, allowNull: false, defaultValue: '11:00' },
    evening_reminder_time: { type: DataTypes.STRING, allowNull: false, defaultValue: '21:00' },
    final_reminder_time: { type: DataTypes.STRING, allowNull: false, defaultValue: '10:00' },
    // 'HH:MM' IST, next working day — when the system auto-submits an
    // unsubmitted Sales/GEM-Sales report (any auto-measures template) using
    // whatever was auto-fetched. See lib/salesDailyAutoFetch.ts.
    sales_auto_submit_time: { type: DataTypes.STRING, allowNull: false, defaultValue: '10:30' },
    // 'HH:MM' IST, next working day — when the system submits, on ANY
    // department's behalf, a report already saved as a DRAFT but never
    // submitted. Separate from sales_auto_submit_time: that one stands in
    // with auto-fetched data even for an empty report, this one only ever
    // promotes a draft that already has real, validator-passing content —
    // so it rescues "forgot to press submit", never "never opened it".
    // Blank (the default) means off.
    draft_auto_submit_time: { type: DataTypes.STRING, allowNull: false, defaultValue: '' },
    warning_threshold: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 3 },
    reconcile_window_days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 7 },
    scheduler_enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    dry_run: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    // 'reinstate' | 'waive' — what a rejected leave claim does to the
    // reporting obligation for that date.
    leave_rejection_policy: { type: DataTypes.STRING, allowNull: false, defaultValue: 'reinstate' },
    // User ids excused from filing. They leave the expected set entirely —
    // no form, no reminders, no warnings, and they are not counted in
    // anyone's compliance denominator.
    exempt_employee_ids: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    updated_by: { type: DataTypes.UUID }
  }, {
    tableName: 'daily_report_config',
    underscored: true,
    paranoid: false
  });

  DailyReportConfig.associate = (models) => {
    DailyReportConfig.belongsTo(models.User, { foreignKey: 'updated_by', as: 'updater' });
  };

  return DailyReportConfig;
};
