import { DataTypes } from "sequelize";

async function up({ context: queryInterface }) {
  await queryInterface.createTable("vocabulary_cards", {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
      allowNull: false,
    },
    word: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    normalized_word: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    language: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: "en",
    },
    phonetic: {
      type: DataTypes.STRING,
    },
    pos: {
      type: DataTypes.STRING,
    },
    translation: {
      type: DataTypes.TEXT,
    },
    definition: {
      type: DataTypes.TEXT,
    },
    contexts: {
      type: DataTypes.JSON,
      allowNull: false,
      defaultValue: "[]",
    },
    status: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: "new",
    },
    ease: {
      type: DataTypes.FLOAT,
      allowNull: false,
      defaultValue: 2.5,
    },
    interval_days: {
      type: DataTypes.FLOAT,
      allowNull: false,
      defaultValue: 0,
    },
    due_at: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },
    reps: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    lapses: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    last_grade: {
      type: DataTypes.STRING,
    },
    last_reviewed_at: {
      type: DataTypes.BIGINT,
    },
    created_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
    updated_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  });

  await queryInterface.addIndex("vocabulary_cards", ["language", "normalized_word"], {
    unique: true,
    name: "vocabulary_cards_language_normalized_word_unique",
  });
  await queryInterface.addIndex("vocabulary_cards", ["status", "due_at"], {
    name: "vocabulary_cards_status_due_at",
  });
  await queryInterface.addIndex("vocabulary_cards", ["due_at"], {
    name: "vocabulary_cards_due_at",
  });

  await queryInterface.createTable("vocabulary_review_logs", {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
      allowNull: false,
    },
    card_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    grade: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    mode: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: "recognize",
    },
    correct: {
      type: DataTypes.INTEGER,
    },
    attempt_id: {
      type: DataTypes.STRING,
    },
    reviewed_at: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },
    previous_state: {
      type: DataTypes.JSON,
      allowNull: false,
    },
    next_state: {
      type: DataTypes.JSON,
      allowNull: false,
    },
    created_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  });

  await queryInterface.addIndex("vocabulary_review_logs", ["card_id", "reviewed_at"], {
    name: "vocabulary_review_logs_card_id_reviewed_at",
  });
  await queryInterface.addIndex("vocabulary_review_logs", ["card_id", "attempt_id"], {
    unique: true,
    name: "vocabulary_review_logs_card_id_attempt_id_unique",
  });
}

async function down({ context: queryInterface }) {
  await queryInterface.dropTable("vocabulary_review_logs");
  await queryInterface.dropTable("vocabulary_cards");
}

export { up, down };
