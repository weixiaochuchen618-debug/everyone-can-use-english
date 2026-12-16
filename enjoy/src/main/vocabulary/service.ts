import { randomUUID } from "node:crypto";
import { Op, UniqueConstraintError, literal } from "sequelize";
import { VocabularyCard, VocabularyReviewLog } from "@main/db/models";
import {
  DAY_MS,
  INITIAL_EASE,
  MAX_INTERVAL_DAYS,
  MIN_EASE,
  normalizeContextText,
  normalizeSpelling,
  normalizeWord,
  scheduleNextReview,
  spellingGrade,
  toBaseLanguage,
  buildSpellingPrompt,
  isSpellable,
  VocabularyError,
  type VocabularySrsState,
} from "@/shared/vocabulary";
import {
  assertId,
  normalizeAttemptId,
  validateContextInput,
  validateCreateInput,
  validateFindDueParams,
  validateGrade,
  validateListParams,
  validateSpellingAnswer,
  validateUpdatePatch,
  type NormalizedContextInput,
  type NormalizedCreateInput,
} from "./validate";

type ContextRecord = {
  id: string;
  text: string;
  translation: string | null;
  sourceType: string | null;
  sourceId: string | null;
  createdAt: number;
};

function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function parseContexts(raw: unknown): ContextRecord[] {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item && typeof item === "object" && typeof item.text === "string")
    .map((item: any) => ({
      id: typeof item.id === "string" ? item.id : "",
      text: item.text,
      translation: typeof item.translation === "string" ? item.translation : null,
      sourceType: typeof item.sourceType === "string" ? item.sourceType : null,
      sourceId: typeof item.sourceId === "string" ? item.sourceId : null,
      createdAt: num(item.createdAt, 0),
    }));
}

function parseDetails(raw: unknown): VocabularyCardDetails {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      value = null;
    }
  }
  const empty: VocabularyCardDetails = {
    phrases: [],
    derivatives: [],
    synonyms: [],
  };
  if (!value || typeof value !== "object") return empty;
  for (const key of ["phrases", "derivatives", "synonyms"] as const) {
    const list = (value as any)[key];
    if (!Array.isArray(list)) continue;
    const seen = new Set<string>();
    for (const item of list) {
      if (typeof item !== "string") continue;
      const text = item.trim();
      if (!text) continue;
      const dedupeKey = text.toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      empty[key].push(text);
      if (empty[key].length >= 20) break;
    }
  }
  return empty;
}

function serializeCard(card: VocabularyCard): VocabularyCardType {
  const raw = card.get({ plain: true }) as any;
  const createdAt = raw.createdAt ? new Date(raw.createdAt) : new Date();
  const updatedAt = raw.updatedAt ? new Date(raw.updatedAt) : createdAt;
  return {
    id: raw.id,
    word: raw.word,
    normalizedWord: raw.normalizedWord,
    language: raw.language,
    phonetic: raw.phonetic ?? null,
    pos: raw.pos ?? null,
    translation: raw.translation ?? null,
    definition: raw.definition ?? null,
    contexts: parseContexts(raw.contexts),
    details: parseDetails(raw.details),
    status: raw.status,
    ease: num(raw.ease, INITIAL_EASE),
    intervalDays: num(raw.intervalDays, 0),
    dueAt: num(raw.dueAt, 0),
    reps: num(raw.reps, 0),
    lapses: num(raw.lapses, 0),
    lastGrade: raw.lastGrade ?? null,
    lastReviewedAt:
      raw.lastReviewedAt === null || raw.lastReviewedAt === undefined
        ? null
        : num(raw.lastReviewedAt, 0),
    createdAt: Number.isNaN(createdAt.getTime())
      ? String(raw.createdAt)
      : createdAt.toISOString(),
    updatedAt: Number.isNaN(updatedAt.getTime())
      ? String(raw.updatedAt)
      : updatedAt.toISOString(),
  };
}

function snapshotCard(card: VocabularyCard): VocabularySrsState {
  const raw = card.get({ plain: true }) as any;
  return {
    status: raw.status,
    ease: num(raw.ease, INITIAL_EASE),
    intervalDays: num(raw.intervalDays, 0),
    dueAt: num(raw.dueAt, 0),
    reps: num(raw.reps, 0),
    lapses: num(raw.lapses, 0),
    lastGrade: raw.lastGrade ?? null,
    lastReviewedAt:
      raw.lastReviewedAt === null || raw.lastReviewedAt === undefined
        ? null
        : num(raw.lastReviewedAt, 0),
  };
}

function srsToCardFields(state: VocabularySrsState) {
  return {
    status: state.status,
    ease: state.ease,
    intervalDays: state.intervalDays,
    dueAt: state.dueAt,
    reps: state.reps,
    lapses: state.lapses,
    lastGrade: state.lastGrade,
    lastReviewedAt: state.lastReviewedAt,
  };
}

function restoreFields(previous: any) {
  const prev = previous && typeof previous === "object" ? previous : {};
  return {
    status: ["new", "learning", "review"].includes(prev.status)
      ? prev.status
      : "new",
    ease: Math.min(2.8, Math.max(MIN_EASE, num(prev.ease, INITIAL_EASE))),
    intervalDays: Math.max(0, num(prev.intervalDays, 0)),
    dueAt: num(prev.dueAt, 0),
    reps: Math.max(0, num(prev.reps, 0)),
    lapses: Math.max(0, num(prev.lapses, 0)),
    lastGrade:
      prev.lastGrade === "again" ||
      prev.lastGrade === "hard" ||
      prev.lastGrade === "good"
        ? prev.lastGrade
        : null,
    lastReviewedAt:
      prev.lastReviewedAt === null || prev.lastReviewedAt === undefined
        ? null
        : num(prev.lastReviewedAt, 0),
  };
}

function dedupeContextInputs(
  contexts: NormalizedContextInput[]
): NormalizedContextInput[] {
  const seen = new Set<string>();
  const result: NormalizedContextInput[] = [];
  for (const context of contexts) {
    const key = normalizeContextText(context.text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(context);
  }
  return result;
}

export class VocabularyService {
  private readonly clock: () => number;

  constructor(options?: { clock?: () => number }) {
    this.clock = options?.clock ?? (() => Date.now());
  }

  private now(): number {
    const now = this.clock();
    if (typeof now !== "number" || !Number.isInteger(now) || now < 0) {
      throw new VocabularyError("INVALID_INPUT", "invalid clock value");
    }
    return now;
  }

  private sequelize() {
    const sequelize = VocabularyCard.sequelize;
    if (!sequelize) {
      throw new VocabularyError("DB_NOT_READY", "database is not ready");
    }
    return sequelize;
  }

  private makeContext(
    input: NormalizedContextInput,
    now: number
  ): ContextRecord {
    return {
      id: randomUUID(),
      text: input.text,
      translation: input.translation,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      createdAt: now,
    };
  }

  private async createOrMerge(input: NormalizedCreateInput, now: number) {
    const incoming = dedupeContextInputs(input.contexts);
    return this.sequelize().transaction(async (transaction) => {
      let card = await VocabularyCard.findOne({
        where: { language: input.language, normalizedWord: input.normalizedWord },
        transaction,
      });

      if (!card) {
        const contexts = incoming.map((context) =>
          this.makeContext(context, now)
        );
        card = await VocabularyCard.create(
          {
            word: input.word,
            normalizedWord: input.normalizedWord,
            language: input.language,
            phonetic: input.phonetic,
            pos: input.pos,
            translation: input.translation,
            definition: input.definition,
            contexts,
            details: input.details,
            status: "new",
            ease: INITIAL_EASE,
            intervalDays: 0,
            dueAt: now,
            reps: 0,
            lapses: 0,
            lastGrade: null,
            lastReviewedAt: null,
          } as any,
          { transaction }
        );
        return {
          card: serializeCard(card),
          created: true,
          contextAdded: contexts.length > 0,
        };
      }

      const existingContexts = parseContexts(card.get({ plain: true }).contexts);
      const seen = new Set(
        existingContexts.map((context) => normalizeContextText(context.text))
      );
      const additions: ContextRecord[] = [];
      for (const context of incoming) {
        const key = normalizeContextText(context.text);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        additions.push(this.makeContext(context, now));
      }
      if (
        additions.length > 0 &&
        existingContexts.length + additions.length > 20
      ) {
        throw new VocabularyError("CONTEXT_LIMIT", "too many contexts");
      }

      const updates: Record<string, any> = {};
      for (const field of [
        "phonetic",
        "pos",
        "translation",
        "definition",
      ] as const) {
        const current = (card as any)[field];
        const value = input[field];
        if (
          (current === null || current === undefined || String(current).trim() === "") &&
          value !== null &&
          value !== ""
        ) {
          updates[field] = value;
        }
      }
      if (additions.length > 0) {
        updates.contexts = [...existingContexts, ...additions];
      }
      const existingDetails = parseDetails(
        (card.get({ plain: true }) as any).details
      );
      const mergedDetails: VocabularyCardDetails = { ...existingDetails };
      let detailsChanged = false;
      for (const key of ["phrases", "derivatives", "synonyms"] as const) {
        if (mergedDetails[key].length === 0 && input.details[key].length > 0) {
          mergedDetails[key] = input.details[key];
          detailsChanged = true;
        }
      }
      if (detailsChanged) {
        updates.details = mergedDetails;
      }
      if (Object.keys(updates).length > 0) {
        await card.update(updates, { transaction });
      }
      return {
        card: serializeCard(card),
        created: false,
        contextAdded: additions.length > 0,
      };
    });
  }

  async create(raw: unknown) {
    this.sequelize();
    const input = validateCreateInput(raw);
    const now = this.now();
    try {
      return await this.createOrMerge(input, now);
    } catch (err) {
      if (err instanceof UniqueConstraintError) {
        // A concurrent create inserted the same (language, normalized_word).
        return this.createOrMerge(input, this.now());
      }
      throw err;
    }
  }

  async update(id: unknown, rawPatch: unknown): Promise<VocabularyCardType> {
    this.sequelize();
    const cardId = assertId(id);
    const patch = validateUpdatePatch(rawPatch);
    try {
      return await this.sequelize().transaction(async (transaction) => {
        const card = await VocabularyCard.findByPk(cardId, { transaction });
        if (!card) throw new VocabularyError("CARD_NOT_FOUND", "card not found");

        if (patch.word !== undefined) {
          if (patch.normalizedWord !== card.normalizedWord) {
            const conflict = await VocabularyCard.findOne({
              where: {
                language: card.language,
                normalizedWord: patch.normalizedWord,
                id: { [Op.ne]: card.id },
              },
              transaction,
            });
            if (conflict) {
              throw new VocabularyError("WORD_EXISTS", "word already exists");
            }
          }
        }

        const updates: Record<string, any> = {};
        for (const key of [
          "word",
          "normalizedWord",
          "phonetic",
          "pos",
          "translation",
          "definition",
          "details",
        ] as const) {
          if ((patch as any)[key] !== undefined) {
            updates[key] = (patch as any)[key];
          }
        }
        if (Object.keys(updates).length > 0) {
          await card.update(updates, { transaction });
        }
        return serializeCard(card);
      });
    } catch (err) {
      if (err instanceof UniqueConstraintError) {
        throw new VocabularyError("WORD_EXISTS", "word already exists");
      }
      throw err;
    }
  }

  async addContext(id: unknown, rawContext: unknown) {
    this.sequelize();
    const cardId = assertId(id);
    const input = validateContextInput(rawContext);
    const now = this.now();
    return this.sequelize().transaction(async (transaction) => {
      const card = await VocabularyCard.findByPk(cardId, { transaction });
      if (!card) throw new VocabularyError("CARD_NOT_FOUND", "card not found");

      const existing = parseContexts(card.get({ plain: true }).contexts);
      const key = normalizeContextText(input.text);
      if (
        existing.some((context) => normalizeContextText(context.text) === key)
      ) {
        return { card: serializeCard(card), contextAdded: false };
      }
      if (existing.length >= 20) {
        throw new VocabularyError("CONTEXT_LIMIT", "too many contexts");
      }
      const contexts = [...existing, this.makeContext(input, now)];
      await card.update({ contexts }, { transaction });
      return { card: serializeCard(card), contextAdded: true };
    });
  }

  async removeContext(
    id: unknown,
    rawContextId: unknown
  ): Promise<VocabularyCardType> {
    this.sequelize();
    const cardId = assertId(id);
    const contextId = assertId(rawContextId, "contextId");
    return this.sequelize().transaction(async (transaction) => {
      const card = await VocabularyCard.findByPk(cardId, { transaction });
      if (!card) throw new VocabularyError("CARD_NOT_FOUND", "card not found");
      const existing = parseContexts(card.get({ plain: true }).contexts);
      const contexts = existing.filter((context) => context.id !== contextId);
      if (contexts.length === existing.length) {
        throw new VocabularyError("CONTEXT_NOT_FOUND", "context not found");
      }
      await card.update({ contexts }, { transaction });
      return serializeCard(card);
    });
  }

  async remove(id: unknown): Promise<boolean> {
    this.sequelize();
    const cardId = assertId(id);
    return this.sequelize().transaction(async (transaction) => {
      await VocabularyReviewLog.destroy({
        where: { cardId },
        transaction,
      });
      const deleted = await VocabularyCard.destroy({
        where: { id: cardId },
        transaction,
      });
      return deleted > 0;
    });
  }

  async get(id: unknown): Promise<VocabularyCardType | null> {
    this.sequelize();
    if (typeof id !== "string" || !id) return null;
    const card = await VocabularyCard.findByPk(id);
    return card ? serializeCard(card) : null;
  }

  async findByWord(params: unknown): Promise<VocabularyCardType | null> {
    this.sequelize();
    if (!params || typeof params !== "object" || Array.isArray(params)) {
      return null;
    }
    const raw = params as Record<string, unknown>;
    if (typeof raw.word !== "string") return null;

    let normalizedWord: string;
    try {
      normalizedWord = normalizeWord(raw.word).normalizedWord;
    } catch {
      return null;
    }
    const language =
      raw.language === undefined || raw.language === null || raw.language === ""
        ? "en"
        : toBaseLanguage(raw.language as string);
    const card = await VocabularyCard.findOne({
      where: { language, normalizedWord },
    });
    return card ? serializeCard(card) : null;
  }

  async list(rawParams: unknown) {
    const sequelize = this.sequelize();
    const params = validateListParams(rawParams);
    const where: any = {};
    if (params.status !== "all") where.status = params.status;

    const q = normalizeContextText(params.query).toLowerCase();
    if (q) {
      const matchColumn = (column: string) =>
        sequelize.where(
          sequelize.fn(
            "instr",
            sequelize.fn(
              "lower",
              sequelize.fn("ifnull", sequelize.col(column), "")
            ),
            q
          ),
          { [Op.gt]: 0 }
        );
      where[Op.or] = [
        matchColumn("word"),
        matchColumn("translation"),
        matchColumn("definition"),
      ];
    }

    const { rows, count } = await VocabularyCard.findAndCountAll({
      where,
      limit: params.limit,
      offset: params.offset,
      order: [
        ["updatedAt", "DESC"],
        ["createdAt", "DESC"],
        ["id", "ASC"],
      ],
    });
    return { cards: rows.map(serializeCard), total: count };
  }

  async findDue(rawParams: unknown) {
    this.sequelize();
    const params = validateFindDueParams(rawParams);
    const now = this.now();
    const rows = await VocabularyCard.findAll({
      where: { status: { [Op.in]: ["new", "learning", "review"] } },
      order: [
        ["dueAt", "ASC"],
        ["createdAt", "ASC"],
        ["id", "ASC"],
      ],
    });

    let candidates = rows;
    if (params.mode === "spelling") {
      candidates = rows.filter((card) => {
        const raw = card.get({ plain: true }) as any;
        const prompt = buildSpellingPrompt({
          normalizedWord: raw.normalizedWord,
          translation: raw.translation,
          definition: raw.definition,
          contexts: parseContexts(raw.contexts),
        });
        return isSpellable(prompt);
      });
    }

    const cards = candidates.map(serializeCard);
    const due = cards.filter((card) => card.dueAt <= now);
    const future = cards.find((card) => card.dueAt > now);
    return {
      cards: due.slice(0, params.limit),
      dueCount: due.length,
      nextDueAt: future ? future.dueAt : null,
    };
  }

  async rate(id: unknown, rawGrade: unknown, rawAttemptId?: unknown) {
    this.sequelize();
    const cardId = assertId(id);
    const grade = validateGrade(rawGrade);
    const attemptId = normalizeAttemptId(rawAttemptId);
    const now = this.now();

    try {
      return await this.sequelize().transaction(async (transaction) => {
        const card = await VocabularyCard.findByPk(cardId, { transaction });
        if (!card) throw new VocabularyError("CARD_NOT_FOUND", "card not found");

        if (attemptId) {
          const existing = await VocabularyReviewLog.findOne({
            where: { cardId, attemptId },
            transaction,
          });
          if (existing) {
            return { card: serializeCard(card), canUndo: true };
          }
        }

        const previous = snapshotCard(card);
        const next = scheduleNextReview(previous, grade, now);
        await card.update(srsToCardFields(next), { transaction });
        await VocabularyReviewLog.create(
          {
            cardId,
            grade,
            mode: "recognize",
            correct: null,
            attemptId: attemptId ?? null,
            reviewedAt: now,
            previousState: previous,
            nextState: next,
          } as any,
          { transaction }
        );
        return { card: serializeCard(card), canUndo: true };
      });
    } catch (err) {
      if (err instanceof UniqueConstraintError && attemptId) {
        const existing = await VocabularyReviewLog.findOne({
          where: { cardId, attemptId },
        });
        const card = await VocabularyCard.findByPk(cardId);
        if (existing && card) {
          return { card: serializeCard(card), canUndo: true };
        }
      }
      throw err;
    }
  }

  async submitSpelling(id: unknown, rawAnswer: unknown, rawAttemptId?: unknown) {
    this.sequelize();
    const cardId = assertId(id);
    const answer = validateSpellingAnswer(rawAnswer);
    const attemptId = normalizeAttemptId(rawAttemptId);
    const normalizedAnswer = normalizeSpelling(answer);
    if (!normalizedAnswer) {
      throw new VocabularyError("EMPTY_ANSWER", "answer is empty");
    }
    const now = this.now();

    try {
      return await this.sequelize().transaction(async (transaction) => {
        const card = await VocabularyCard.findByPk(cardId, { transaction });
        if (!card) throw new VocabularyError("CARD_NOT_FOUND", "card not found");

        if (attemptId) {
          const existing = await VocabularyReviewLog.findOne({
            where: { cardId, attemptId },
            transaction,
          });
          if (existing) {
            return {
              card: serializeCard(card),
              correct: existing.correct === 1,
              canUndo: true,
            };
          }
        }

        const raw = card.get({ plain: true }) as any;
        const correct = normalizedAnswer === raw.normalizedWord;
        const grade = spellingGrade(correct);
        const previous = snapshotCard(card);
        const next = scheduleNextReview(previous, grade, now);
        await card.update(srsToCardFields(next), { transaction });
        await VocabularyReviewLog.create(
          {
            cardId,
            grade,
            mode: "spelling",
            correct: correct ? 1 : 0,
            attemptId: attemptId ?? null,
            reviewedAt: now,
            previousState: previous,
            nextState: next,
          } as any,
          { transaction }
        );
        return { card: serializeCard(card), correct, canUndo: true };
      });
    } catch (err) {
      if (err instanceof UniqueConstraintError && attemptId) {
        const existing = await VocabularyReviewLog.findOne({
          where: { cardId, attemptId },
        });
        const card = await VocabularyCard.findByPk(cardId);
        if (existing && card) {
          return {
            card: serializeCard(card),
            correct: existing.correct === 1,
            canUndo: true,
          };
        }
      }
      throw err;
    }
  }

  async undoLastReview(id: unknown) {
    this.sequelize();
    const cardId = assertId(id);
    return this.sequelize().transaction(async (transaction) => {
      const card = await VocabularyCard.findByPk(cardId, { transaction });
      if (!card) throw new VocabularyError("CARD_NOT_FOUND", "card not found");

      const log = await VocabularyReviewLog.findOne({
        where: { cardId },
        order: [
          ["reviewedAt", "DESC"],
          [literal("rowid"), "DESC"],
        ] as any,
        transaction,
      });
      if (!log) return null;

      const previous = (log.get({ plain: true }) as any).previousState;
      const mode = (log.get({ plain: true }) as any).mode as
        | "recognize"
        | "spelling";
      await card.update(restoreFields(previous), { transaction });
      await log.destroy({ transaction });
      return { card: serializeCard(card), undoneMode: mode };
    });
  }

  async stats() {
    this.sequelize();
    const now = this.now();
    const [total, fresh, learning, review, due] = await Promise.all([
      VocabularyCard.count(),
      VocabularyCard.count({ where: { status: "new" } }),
      VocabularyCard.count({ where: { status: "learning" } }),
      VocabularyCard.count({ where: { status: "review" } }),
      VocabularyCard.count({
        where: {
          status: { [Op.in]: ["new", "learning", "review"] },
          dueAt: { [Op.lte]: now },
        },
      }),
    ]);
    return { total, due, new: fresh, learning, review };
  }
}

export const vocabularyService = new VocabularyService();
