import {
  AllowNull,
  Column,
  DataType,
  Default,
  IsUUID,
  Model,
  Table,
} from "sequelize-typescript";

@Table({
  modelName: "VocabularyReviewLog",
  tableName: "vocabulary_review_logs",
  underscored: true,
  timestamps: true,
  updatedAt: false,
})
export class VocabularyReviewLog extends Model<VocabularyReviewLog> {
  @IsUUID("all")
  @Default(DataType.UUIDV4)
  @Column({ primaryKey: true, type: DataType.UUID })
  id: string;

  @AllowNull(false)
  @Column(DataType.UUID)
  cardId: string;

  @AllowNull(false)
  @Column(DataType.STRING)
  grade: "again" | "hard" | "good";

  @AllowNull(false)
  @Default("recognize")
  @Column(DataType.STRING)
  mode: "recognize" | "spelling";

  @Column(DataType.INTEGER)
  correct: number | null;

  @Column(DataType.STRING)
  attemptId: string | null;

  @AllowNull(false)
  @Column(DataType.BIGINT)
  reviewedAt: number;

  @AllowNull(false)
  @Column(DataType.JSON)
  previousState: any;

  @AllowNull(false)
  @Column(DataType.JSON)
  nextState: any;
}
