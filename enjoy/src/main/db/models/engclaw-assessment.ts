import {
  AllowNull,
  Column,
  DataType,
  Default,
  IsUUID,
  Model,
  Table,
} from "sequelize-typescript";

/**
 * Local Engclaw pronunciation result for one recording.
 *
 * Deliberately separate from `pronunciation_assessments`:
 *  - no `syncedAt` / `sync()` / `@AfterCreate autoSync`;
 *  - no cloud upload of local results;
 *  - one local result per recording (independent from an Azure result).
 */
@Table({
  modelName: "EngclawAssessment",
  tableName: "engclaw_assessments",
  underscored: true,
  timestamps: true,
})
export class EngclawAssessment extends Model<EngclawAssessment> {
  @IsUUID("all")
  @Default(DataType.UUIDV4)
  @Column({ primaryKey: true, type: DataType.UUID })
  id: string;

  @AllowNull(false)
  @Column(DataType.UUID)
  recordingId: string;

  @Column(DataType.STRING)
  referenceText: string;

  @Column(DataType.STRING)
  referenceHash: string;

  @Column(DataType.STRING)
  engine: string;

  @Column(DataType.STRING)
  engineVersion: string;

  @Column(DataType.STRING)
  workerVersion: string;

  @Column(DataType.STRING)
  modelVersion: string;

  @Column(DataType.FLOAT)
  score: number;

  @Column(DataType.FLOAT)
  pace: number;

  @Column(DataType.FLOAT)
  wordErrorRate: number;

  @Column(DataType.FLOAT)
  phonemeErrorRate: number;

  @Column(DataType.INTEGER)
  elapsedMs: number;

  @Column(DataType.INTEGER)
  durationMs: number;

  @AllowNull(false)
  @Column(DataType.JSON)
  result: any;
}
