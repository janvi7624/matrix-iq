module.exports = (sequelize, DataTypes) => {
  const User = sequelize.define('User', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true, allowNull: false },
    username: { type: DataTypes.STRING, allowNull: false, unique: true },
    passwordHash: { type: DataTypes.STRING, allowNull: false },
    name: { type: DataTypes.STRING },
    phone: { type: DataTypes.STRING },
    email: { type: DataTypes.STRING },
    roleId: { type: DataTypes.UUID, allowNull: false },
    employeeId: { type: DataTypes.STRING },
    // Free text per existing UserRecord.department, kept for API compatibility.
    // departmentId (added in the 2026-08-06 migration) is the real FK; the
    // store layer keeps this string in sync with it on every read/write.
    department: { type: DataTypes.STRING },
    departmentId: { type: DataTypes.UUID },
    designation: { type: DataTypes.STRING },
    location: { type: DataTypes.STRING },
    birthday: { type: DataTypes.DATEONLY },
    dateOfJoining: { type: DataTypes.DATEONLY },
    status: { type: DataTypes.ENUM('active', 'inactive'), allowNull: false, defaultValue: 'active' },
    lastLoginAt: { type: DataTypes.DATE },
    // Session-revocation epoch (lib/auth.ts's SessionPayload.sessionEpoch) —
    // its OWN column, not a reuse of lastLoginAt: lastLoginAt is re-stamped
    // on every ordinary login (recordLogin), which would silently sign a
    // user out of every OTHER device each time they logged in a new one.
    // Bumped only by touchSessionEpoch (logout, password change) — never on
    // login, which only READS the current value. See the 20261105100000
    // migration, confirmed applied.
    sessionEpoch: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    // Caps the "Today's Celebrations" popup at a few views per day per
    // viewer — see lib/celebrationStore.ts's shouldShowCelebrationsPopup.
    // Reset (implicitly, by date mismatch) rather than cleared at midnight,
    // same as there being no cron anywhere else in this app.
    celebrationPopupViewDate: { type: DataTypes.DATEONLY },
    celebrationPopupViewCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // Set true only by the bulk employee import (lib/userImportStore.ts) —
    // cleared the moment the employee successfully changes their password.
    mustChangePassword: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // Which external partner company this login belongs to. NULL for every
    // internal employee — that NULL is the discriminator the entire Partner
    // Portal is built on (`partnerId IS NULL` === internal staff). Never
    // defaulted: an account's partner binding is always an explicit decision
    // at creation time. See the 20261020091000 migration.
    partnerId: { type: DataTypes.UUID },
    // Personal reporting line, overriding this person's DEPARTMENT manager
    // for request routing and manager visibility. NULL — the normal case —
    // means 'use the department manager', so the two mechanisms are the
    // same thing until somebody is given a different manager on purpose.
    // See lib/reportingManagers.ts and the 20261112140000 migration.
    reportingManagerId: { type: DataTypes.UUID },
    // "Sync Manager & Assigned Person Approval" — this manager's own switch,
    // set from the Demo Schedule screen. On, a demo they would approve is
    // completed by whichever of the manager or the assigned technical person
    // acts first, instead of needing both in sequence. Off (the default, and
    // every existing row) keeps the two-step flow. Only consulted for people
    // who can actually approve a demo; harmless on everyone else's row.
    // See lib/demoApprovalSync.ts and the 20261217180000 migration.
    demo_approval_sync: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }
  }, {
    tableName: 'users',
    underscored: false,
    paranoid: true
  });

  User.associate = (models) => {
    User.belongsTo(models.Role, { foreignKey: 'roleId', as: 'role' });
    User.belongsTo(models.Department, { foreignKey: 'departmentId', as: 'departmentRef' });
    User.belongsTo(models.Partner, { foreignKey: 'partnerId', as: 'partner' });
    // Self-reference, both directions: 'who is my manager' and 'who reports
    // to me' are both asked, the second on every manager-scope check.
    User.belongsTo(models.User, { foreignKey: 'reportingManagerId', as: 'reportingManager' });
    User.hasMany(models.User, { foreignKey: 'reportingManagerId', as: 'directReports' });
  };

  return User;
};
