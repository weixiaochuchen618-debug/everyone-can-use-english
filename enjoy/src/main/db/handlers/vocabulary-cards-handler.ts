import { ipcMain, IpcMainInvokeEvent } from "electron";
import log from "@main/logger";
import { isVocabularyError } from "@/shared/vocabulary";
import { vocabularyService } from "@main/vocabulary/service";
import { enrichLocalWord } from "@main/vocabulary/enrich";

const logger = log.scope("vocabulary-cards");

type IpcResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

const CHANNELS = [
  "vocabulary-cards-list",
  "vocabulary-cards-find-due",
  "vocabulary-cards-find-by-word",
  "vocabulary-cards-get",
  "vocabulary-cards-create",
  "vocabulary-cards-update",
  "vocabulary-cards-add-context",
  "vocabulary-cards-remove-context",
  "vocabulary-cards-remove",
  "vocabulary-cards-rate",
  "vocabulary-cards-submit-spelling",
  "vocabulary-cards-undo-last-review",
  "vocabulary-cards-stats",
  "vocabulary-cards-lookup-local",
] as const;

class VocabularyCardsHandler {
  private writeQueue: Promise<unknown> = Promise.resolve();

  /**
   * SQLite allows one writer at a time. Serializing mutating IPC routes in the
   * main process avoids SQLITE_BUSY / nested-transaction errors on rapid double
   * clicks and makes attemptId idempotency deterministic.
   */
  private serializeWrite<T>(task: () => Promise<T> | T): Promise<T> {
    const run = this.writeQueue.then(task, task);
    this.writeQueue = run.then(
      (): unknown => undefined,
      (): unknown => undefined
    );
    return run;
  }

  private wrap<T>(fn: (...args: any[]) => Promise<T> | T) {
    return async (_event: IpcMainInvokeEvent, ...args: any[]): Promise<IpcResult<T>> => {
      try {
        const data = await fn(...args);
        return { ok: true, data };
      } catch (err: any) {
        if (isVocabularyError(err)) {
          return {
            ok: false,
            error: { code: err.code, message: err.message },
          };
        }
        logger.error(err);
        return {
          ok: false,
          error: { code: "DB_ERROR", message: "database error" },
        };
      }
    };
  }

  register() {
    const routes: Record<string, (...args: any[]) => any> = {
      "vocabulary-cards-list": (params?: unknown) =>
        vocabularyService.list(params),
      "vocabulary-cards-find-due": (params?: unknown) =>
        vocabularyService.findDue(params),
      "vocabulary-cards-find-by-word": (params: unknown) =>
        vocabularyService.findByWord(params),
      "vocabulary-cards-get": (id: unknown) => vocabularyService.get(id),
      "vocabulary-cards-create": (input: unknown) =>
        this.serializeWrite(() => vocabularyService.create(input)),
      "vocabulary-cards-update": (id: unknown, patch: unknown) =>
        this.serializeWrite(() => vocabularyService.update(id, patch)),
      "vocabulary-cards-add-context": (id: unknown, context: unknown) =>
        this.serializeWrite(() => vocabularyService.addContext(id, context)),
      "vocabulary-cards-remove-context": (id: unknown, contextId: unknown) =>
        this.serializeWrite(() => vocabularyService.removeContext(id, contextId)),
      "vocabulary-cards-remove": (id: unknown) =>
        this.serializeWrite(() => vocabularyService.remove(id)),
      "vocabulary-cards-rate": (
        id: unknown,
        grade: unknown,
        attemptId?: unknown
      ) => this.serializeWrite(() => vocabularyService.rate(id, grade, attemptId)),
      "vocabulary-cards-submit-spelling": (
        id: unknown,
        answer: unknown,
        attemptId?: unknown
      ) =>
        this.serializeWrite(() =>
          vocabularyService.submitSpelling(id, answer, attemptId)
        ),
      "vocabulary-cards-undo-last-review": (id: unknown) =>
        this.serializeWrite(() => vocabularyService.undoLastReview(id)),
      "vocabulary-cards-stats": () => vocabularyService.stats(),
      "vocabulary-cards-lookup-local": (word: unknown) =>
        enrichLocalWord(word),
    };

    for (const channel of CHANNELS) {
      const route = routes[channel];
      ipcMain.handle(channel, this.wrap((...args: any[]) => route(...args)));
    }
  }

  unregister() {
    for (const channel of CHANNELS) {
      ipcMain.removeHandler(channel);
    }
  }
}

export const vocabularyCardsHandler = new VocabularyCardsHandler();
