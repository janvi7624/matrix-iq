module.exports = (sequelize, DataTypes) => {
  // One chatbot conversation (docs/chatbot/step-b-design.md §4). organization_id
  // is added by the tenant scoping layer, same as every tenant table.
  // Owner-only: user mode by user_id, public mode by public_session_hash
  // (sha256 of the signed anonymous session id). No admin reads chat text.
  const ChatConversation = sequelize.define('ChatConversation', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true, allowNull: false },
    // 'public' | 'user'
    mode: { type: DataTypes.STRING(10), allowNull: false },
    user_id: { type: DataTypes.UUID },
    public_session_hash: { type: DataTypes.CHAR(64) },
    title: { type: DataTypes.STRING(120), allowNull: false, defaultValue: '' },
    locale: { type: DataTypes.STRING(5), allowNull: false, defaultValue: 'en' },
    prompt_version: { type: DataTypes.STRING(20), allowNull: false, defaultValue: '' },
    // Role/scope fingerprint; on mismatch, older assistant turns are not replayed to the model.
    scope_fingerprint: { type: DataTypes.CHAR(64), allowNull: false, defaultValue: '' },
    // One running response per conversation; only the holder of active_run_id may clear it.
    active_run_id: { type: DataTypes.UUID },
    active_run_until: { type: DataTypes.DATE },
    last_message_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    // 30 days public / 90 days user after the last message (DB trigger slides it).
    expires_at: { type: DataTypes.DATE, allowNull: false }
  }, {
    tableName: 'chat_conversations',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false
  });

  ChatConversation.associate = (models) => {
    ChatConversation.belongsTo(models.User, { foreignKey: 'user_id', as: 'user' });
    ChatConversation.hasMany(models.ChatMessage, { foreignKey: 'conversation_id', as: 'messages' });
  };

  return ChatConversation;
};
