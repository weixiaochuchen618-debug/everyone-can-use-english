export type VocabularyErrorCode =
  | "INVALID_WORD"
  | "FIELD_TOO_LONG"
  | "INVALID_INPUT"
  | "INVALID_GRADE"
  | "INVALID_ANSWER"
  | "EMPTY_ANSWER"
  | "CONTEXT_LIMIT"
  | "WORD_EXISTS"
  | "CARD_NOT_FOUND"
  | "CONTEXT_NOT_FOUND"
  | "DB_NOT_READY"
  | "DB_ERROR";

export class VocabularyError extends Error {
  code: VocabularyErrorCode;
  field?: string;

  constructor(code: VocabularyErrorCode, message?: string, field?: string) {
    super(message || code);
    this.name = "VocabularyError";
    this.code = code;
    this.field = field;
    Object.setPrototypeOf(this, VocabularyError.prototype);
  }
}

export function isVocabularyError(err: unknown): err is VocabularyError {
  return err instanceof VocabularyError;
}
