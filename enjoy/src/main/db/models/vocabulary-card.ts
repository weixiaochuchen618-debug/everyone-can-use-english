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
  modelName: "VocabularyCard",
  tableName: "vocabulary_cards",
  underscored: true,
  timestamps: true,
})
export class VocabularyCard extends Model<VocabularyCard> {
  @IsUUID("all")
  @Default(DataType.UUIDV4)
  @Column({ primaryKey: true, type: DataType.UUID })
  id: string;

  @AllowNull(false)
  @Column(DataType.TEXT)
  word: string;

  @AllowNull(false)
  @Column(DataType.STRING)
  normalizedWord: string;

  @AllowNull(false)
  @Default("en")
  @Column(DataType.STRING)
  language: string;

  @Column(DataType.STRING)
  phonetic: string | null;

  @Column(DataType.STRING)
  pos: string | null;

  @Column(DataType.TEXT)
  translation: string | null;

  @Column(DataType.TEXT)
  definition: string | null;

  @AllowNull(false)
  @Default([])
  @Column(DataType.JSON)
  contexts: any;

  @Column(DataType.JSON)
  details: any;

  @AllowNull(false)
  @Default("new")
  @Column(DataType.STRING)
  status: "new" | "learning" | "review";

  @AllowNull(false)
  @Default(2.5)
  @Column(DataType.FLOAT)
  ease: number;

  @AllowNull(false)
  @Default(0)
  @Column(DataType.FLOAT)
  intervalDays: number;

  @AllowNull(false)
  @Column(DataType.BIGINT)
  dueAt: number;

  @AllowNull(false)
  @Default(0)
  @Column(DataType.INTEGER)
  reps: number;

  @AllowNull(false)
  @Default(0)
  @Column(DataType.INTEGER)
  lapses: number;

  @Column(DataType.STRING)
  lastGrade: "again" | "hard" | "good" | null;

  @Column(DataType.BIGINT)
  lastReviewedAt: number | null;
}
