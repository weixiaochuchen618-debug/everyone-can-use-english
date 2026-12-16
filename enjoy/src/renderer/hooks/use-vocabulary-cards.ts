import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppSettingsProviderContext } from "@renderer/context";
import { UserSettingKeyEnum } from "@/types/enums";
import {
  createAttemptId,
  toBaseLanguage,
  vocabularyErrorText,
} from "@renderer/lib/vocabulary";

export type VocabularyView = "review" | "list";

const EMPTY_STATS: VocabularyStats = {
  total: 0,
  due: 0,
  new: 0,
  learning: 0,
  review: 0,
};

export function useVocabularyCards() {
  const { EnjoyApp, learningLanguage } = useContext(
    AppSettingsProviderContext
  );
  const api = EnjoyApp.vocabularyCards;

  const [mode, setModeState] = useState<VocabularyReviewMode>("recognize");
  const [view, setViewState] = useState<VocabularyView>("review");
  const [stats, setStats] = useState<VocabularyStats>(EMPTY_STATS);
  const [queue, setQueue] = useState<VocabularyCardType[]>([]);
  const [dueCount, setDueCount] = useState(0);
  const [nextDueAt, setNextDueAt] = useState<number | null>(null);
  const [currentCardId, setCurrentCardId] = useState<string | null>(null);
  const [recognizeSide, setRecognizeSide] = useState<"front" | "back">("front");
  const [spellingPhase, setSpellingPhase] = useState<"input" | "result">(
    "input"
  );
  const [spellingResult, setSpellingResult] = useState<{
    correct: boolean;
    card: VocabularyCardType;
    answer: string;
  } | null>(null);
  const [lastRating, setLastRating] = useState<{
    cardId: string;
    mode: VocabularyReviewMode;
  } | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reqSeqRef = useRef(0);
  const submittingRef = useRef(false);
  const modeRef = useRef<VocabularyReviewMode>("recognize");
  modeRef.current = mode;
  const baseLanguage = useMemo(
    () => toBaseLanguage(learningLanguage || "en"),
    [learningLanguage]
  );

  const applyStats = useCallback((data: VocabularyStats) => {
    if (!data) return;
    setStats({
      total: Number(data.total) || 0,
      due: Number(data.due) || 0,
      new: Number(data.new) || 0,
      learning: Number(data.learning) || 0,
      review: Number(data.review) || 0,
    });
  }, []);

  const refreshStats = useCallback(async () => {
    try {
      const data = await api.stats();
      applyStats(data);
      return data;
    } catch (err) {
      setError(vocabularyErrorText(err));
      return null;
    }
  }, [api, applyStats]);

  const loadDue = useCallback(
    async (
      targetMode: VocabularyReviewMode,
      preferredCardId: string | null = null
    ): Promise<{
      cards: VocabularyCardType[];
      dueCount: number;
      nextDueAt: number | null;
    } | null> => {
      const seq = ++reqSeqRef.current;
      try {
        const data = await api.findDue({ mode: targetMode, limit: 50 });
        if (seq !== reqSeqRef.current) return null;
        const cards = Array.isArray(data?.cards) ? data.cards : [];
        setQueue(cards);
        setDueCount(Number(data?.dueCount) || 0);
        setNextDueAt(
          data?.nextDueAt === null || data?.nextDueAt === undefined
            ? null
            : Number(data.nextDueAt)
        );
        const preferred =
          preferredCardId && cards.find((c) => c.id === preferredCardId)
            ? preferredCardId
            : null;
        setCurrentCardId(preferred ?? (cards[0]?.id ?? null));
        return data;
      } catch (err) {
        if (seq === reqSeqRef.current) {
          setError(vocabularyErrorText(err));
        }
        return null;
      }
    },
    [api]
  );

  const resetCardInteraction = useCallback(() => {
    setRecognizeSide("front");
    setSpellingPhase("input");
    setSpellingResult(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let saved: any = null;
        try {
          saved = await EnjoyApp.userSettings.get(
            UserSettingKeyEnum.VOCABULARY_REVIEW_MODE
          );
        } catch {}
        const initialMode: VocabularyReviewMode =
          saved === "spelling" ? "spelling" : "recognize";
        if (cancelled) return;
        setModeState(initialMode);
        const statsPromise = api.stats();
        const duePromise = api.findDue({ mode: initialMode, limit: 50 });
        const [statsData, dueData] = await Promise.all([
          statsPromise,
          duePromise,
        ]);
        if (cancelled) return;
        applyStats(statsData);
        const cards = Array.isArray(dueData?.cards) ? dueData.cards : [];
        setQueue(cards);
        setDueCount(Number(dueData?.dueCount) || 0);
        setNextDueAt(
          dueData?.nextDueAt === null || dueData?.nextDueAt === undefined
            ? null
            : Number(dueData.nextDueAt)
        );
        setCurrentCardId(cards[0]?.id ?? null);
      } catch (err) {
        if (!cancelled) setError(vocabularyErrorText(err));
      } finally {
        if (!cancelled) setInitializing(false);
      }
    })();
    return () => {
      cancelled = true;
      reqSeqRef.current++;
    };
  }, [api, applyStats, EnjoyApp]);

  const currentCard = useMemo(
    () => queue.find((card) => card.id === currentCardId) || null,
    [queue, currentCardId]
  );

  const switchMode = useCallback(
    async (nextMode: VocabularyReviewMode) => {
      if (nextMode === modeRef.current || submittingRef.current) return;
      setError(null);
      setModeState(nextMode);
      modeRef.current = nextMode;
      setLastRating(null);
      setCurrentCardId(null);
      setQueue([]);
      setDueCount(0);
      setNextDueAt(null);
      resetCardInteraction();
      setLoading(true);
      try {
        try {
          await EnjoyApp.userSettings.set(
            UserSettingKeyEnum.VOCABULARY_REVIEW_MODE,
            nextMode
          );
        } catch {}
        const [statsData, dueData] = await Promise.all([
          api.stats(),
          loadDue(nextMode, null),
        ]);
        applyStats(statsData);
        if (!dueData) {
          // loadDue already set an error message if the request failed
        }
      } catch (err) {
        setError(vocabularyErrorText(err));
      } finally {
        setLoading(false);
      }
    },
    [api, applyStats, EnjoyApp, loadDue, resetCardInteraction]
  );

  const setView = useCallback(
    (nextView: VocabularyView) => {
      setViewState(nextView);
      if (nextView === "review") {
        refreshStats();
        loadDue(modeRef.current, null);
      }
    },
    [loadDue, refreshStats]
  );

  const reloadDue = useCallback(
    async () => loadDue(modeRef.current, null),
    [loadDue]
  );

  const flipRecognize = useCallback(() => {
    if (submittingRef.current) return;
    setRecognizeSide((side) => (side === "front" ? "back" : "front"));
  }, []);

  const rate = useCallback(
    async (grade: VocabularyGrade) => {
      if (submittingRef.current || !currentCard) return;
      if (recognizeSide !== "back") return;
      submittingRef.current = true;
      setSubmitting(true);
      setError(null);
      const cardId = currentCard.id;
      try {
        const res = await api.rate(cardId, grade, createAttemptId());
        setLastRating({ cardId, mode: "recognize" });
        setRecognizeSide("front");
        const [statsData] = await Promise.all([
          api.stats(),
          loadDue("recognize", null),
        ]);
        applyStats(statsData);
      } catch (err) {
        setError(vocabularyErrorText(err));
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [api, applyStats, currentCard, loadDue, recognizeSide]
  );

  const submitSpelling = useCallback(
    async (answer: string) => {
      if (submittingRef.current || !currentCard || spellingPhase !== "input") {
        return;
      }
      if (!String(answer || "").trim()) return;
      submittingRef.current = true;
      setSubmitting(true);
      setError(null);
      const cardId = currentCard.id;
      try {
        const res = await api.submitSpelling(
          cardId,
          answer,
          createAttemptId()
        );
        setLastRating({ cardId, mode: "spelling" });
        setSpellingResult({
          correct: res.correct,
          card: res.card,
          answer,
        });
        setSpellingPhase("result");
        // Result is usable immediately: do not keep the single-flight lock
        // while the header stats refresh; Enter/Undo must work right away.
        submittingRef.current = false;
        setSubmitting(false);
        api.stats().then(applyStats).catch(() => {});
        return res;
      } catch (err) {
        setError(vocabularyErrorText(err));
        throw err;
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [api, applyStats, currentCard, spellingPhase]
  );

  const nextSpelling = useCallback(async () => {
    if (submittingRef.current) return;
    resetCardInteraction();
    setLoading(true);
    try {
      await loadDue("spelling", null);
    } finally {
      setLoading(false);
    }
  }, [loadDue, resetCardInteraction]);

  const undoLastReview = useCallback(async () => {
    if (submittingRef.current || !lastRating) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    const target = lastRating;
    try {
      const res = await api.undoLastReview(target.cardId);
      setLastRating(null);
      if (!res) {
        await Promise.all([
          refreshStats(),
          loadDue(modeRef.current, null),
        ]);
        return;
      }
      const nextMode = res.undoneMode;
      if (nextMode !== modeRef.current) {
        setModeState(nextMode);
        modeRef.current = nextMode;
        try {
          await EnjoyApp.userSettings.set(
            UserSettingKeyEnum.VOCABULARY_REVIEW_MODE,
            nextMode
          );
        } catch {}
      }
      resetCardInteraction();
      const data = await loadDue(nextMode, res.card.id);
      const hasCard = !!data?.cards?.some((c) => c.id === res.card.id);
      if (!hasCard) {
        setQueue((prev) => [
          res.card,
          ...prev.filter((c) => c.id !== res.card.id),
        ]);
        setCurrentCardId(res.card.id);
      }
      await refreshStats();
    } catch (err) {
      setError(vocabularyErrorText(err));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [api, EnjoyApp, lastRating, loadDue, refreshStats, resetCardInteraction]);

  const clearLastRatingForDeleted = useCallback((cardId: string) => {
    setLastRating((prev) => (prev?.cardId === cardId ? null : prev));
  }, []);

  return {
    mode,
    view,
    stats,
    queue,
    dueCount,
    nextDueAt,
    currentCard,
    recognizeSide,
    spellingPhase,
    spellingResult,
    lastRating,
    initializing,
    loading,
    submitting,
    error,
    baseLanguage,
    setError,
    clearError: () => setError(null),
    switchMode,
    setView,
    flipRecognize,
    rate,
    submitSpelling,
    nextSpelling,
    undoLastReview,
    refreshStats,
    reloadDue,
    clearLastRatingForDeleted,
  };
}
