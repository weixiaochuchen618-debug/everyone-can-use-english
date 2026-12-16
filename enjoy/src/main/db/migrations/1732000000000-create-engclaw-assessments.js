import { DataTypes } from "sequelize";

async function up({ context: queryInterface }) {
  await queryInterface.createTable("engclaw_assessments", {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
      allowNull: false,
    },
    recording_id: {
      type: DataTypes.UUID,
      allowNull: false,
      unique: true,
    },
    reference_text: {
      type: DataTypes.STRING,
    },
    reference_hash: {
      type: DataTypes.STRING,
    },
    engine: {
      type: DataTypes.STRING,
    },
    engine_version: {
      type: DataTypes.STRING,
    },
    worker_version: {
      type: DataTypes.STRING,
    },
    model_version: {
      type: DataTypes.STRING,
    },
    score: {
      type: DataTypes.FLOAT,
    },
    pace: {
      type: DataTypes.FLOAT,
    },
    word_error_rate: {
      type: DataTypes.FLOAT,
    },
    phoneme_error_rate: {
      type: DataTypes.FLOAT,
    },
    elapsed_ms: {
      type: DataTypes.INTEGER,
    },
    duration_ms: {
      type: DataTypes.INTEGER,
    },
    result: {
      type: DataTypes.JSON,
      allowNull: false,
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
}

async function down({ context: queryInterface }) {
  await queryInterface.dropTable("engclaw_assessments");
}

export { up, down };
