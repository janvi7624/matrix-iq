module.exports = (sequelize, DataTypes) => {
  // The user's text and the final answer only. Tool RESULTS are never stored:
  // tools_used = [{name, count, total}] plus one {name:'_scope',
  // fingerprint} (a hash of the scope the answer was produced under), tool_refs = [{type, id}] (access is
  // re-checked whenever a reference is used again).
  const ChatMessage = sequelize.define('ChatMessage', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true, allowNull: false },
    conversation_id: { type: DataTypes.UUID, allowNull: false },
    // 'user' | 'assistant'
    role: { type: DataTypes.STRING(10), allowNull: false },
    content: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    tools_used: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    tool_refs: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    incomplete: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    ai_run_id: { type: DataTypes.UUID }
  }, {
    tableName: 'chat_messages',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false
  });

  ChatMessage.associate = (models) => {
    ChatMessage.belongsTo(models.ChatConversation, { foreignKey: 'conversation_id', as: 'conversation' });
  };

  return ChatMessage;
};
