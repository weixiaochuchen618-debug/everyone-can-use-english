import { DataTypes } from "sequelize";

async function up({ context: queryInterface }) {
  const table = await queryInterface.describeTable("vocabulary_cards");
  if (!table.details) {
    await queryInterface.addColumn("vocabulary_cards", "details", {
      type: DataTypes.JSON,
      allowNull: true,
    });
  }
}

async function down({ context: queryInterface }) {
  const table = await queryInterface.describeTable("vocabulary_cards");
  if (table.details) {
    await queryInterface.removeColumn("vocabulary_cards", "details");
  }
}

export { up, down };
