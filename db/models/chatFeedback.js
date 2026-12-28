module.exports = (sequelize, DataTypes) => {
  // Thumbs up/down on one assistant message, by the conversation's owner.
  const ChatFeedback = sequelize.define('ChatFeedback', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true, allowNull: false },
    message_id: { type: DataTypes.UUID, allowNull: false },
    user_id: { type: DataTypes.UUID },
    // -1 | 1
    rating: { type: DataTypes.SMALLINT, allowNull: false },
    reason: { type: DataTypes.STRING(200), allowNull: false, defaultValue: '' }
  }, {
    tableName: 'chat_feedback',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false
  });

  return ChatFeedback;
};
