import { VocabularyError } from "./errors";

export const INITIAL_EASE = 2.5;
export const MIN_EASE = 1.3;
export const MAX_EASE = 2.8;
export const RELEARN_MS = 10 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_INTERVAL_DAYS = 365;

export type VocabularySrsState = {
  status: "new" | "learning" | "review";
  ease: number;
  intervalDays: number;
  dueAt: number;
  reps: number;
  lapses: number;
  lastGrade: "again" | "hard" | "good" | null;
  lastReviewedAt: number | null;
};

export function clampEase(value: number): number {
  return Math.min(MAX_EASE, Math.max(MIN_EASE, value));
}

export function spellingGrade(correct: boolean): "good" | "again" {
  return correct ? "good" : "again";
}

export function scheduleNextReview(
  current: VocabularySrsState,
  grade: "again" | "hard" | "good",
  now: number
): VocabularySrsState {
  if (typeof now !== "number" || !Number.isInteger(now) || now < 0) {
    throw new VocabularyError("INVALID_INPUT", "invalid review time");
  }
  if (!["again", "hard", "good"].includes(grade)) {
    throw new VocabularyError("INVALID_GRADE", "invalid grade");
  }
  if (!current || !["new", "learning", "review"].includes(current.status)) {
    throw new VocabularyError("INVALID_INPUT", "invalid card status");
  }

  const ef = clampEase(Number.isFinite(current.ease) ? current.ease : INITIAL_EASE);
  const fresh = current.status === "new" || current.status === "learning";
  const reps = (Number.isFinite(current.reps) ? current.reps : 0) + 1;
  let lapses = Number.isFinite(current.lapses) ? current.lapses : 0;
  const interval = Number.isFinite(current.intervalDays)
    ? current.intervalDays
    : 0;

  let status: VocabularySrsState["status"];
  let intervalDays: number;
  let dueAt: number;
  let ease = ef;

  if (grade === "again") {
    status = "learning";
    intervalDays = 0;
    ease = Math.max(MIN_EASE, ef - 0.2);
    lapses += 1;
    dueAt = now + RELEARN_MS;
  } else if (grade === "hard") {
    status = "review";
    intervalDays = fresh ? 1 : Math.max(1, Math.round(interval * 1.2));
    intervalDays = Math.min(MAX_INTERVAL_DAYS, intervalDays);
    ease = Math.max(MIN_EASE, ef - 0.15);
    dueAt = now + intervalDays * DAY_MS;
  } else {
    status = "review";
    intervalDays = fresh
      ? 3
      : Math.min(
          MAX_INTERVAL_DAYS,
          Math.max(1, Math.round(interval * ef))
        );
    dueAt = now + intervalDays * DAY_MS;
  }

  return {
    status,
    ease: clampEase(ease),
    intervalDays,
    dueAt,
    reps,
    lapses,
    lastGrade: grade,
    lastReviewedAt: now,
  };
}
