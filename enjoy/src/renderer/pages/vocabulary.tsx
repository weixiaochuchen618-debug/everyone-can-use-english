import { useCallback, useEffect, useState } from "react";
import { t } from "i18next";
import {
  BookmarkCheckIcon,
  BookOpenIcon,
  ListIcon,
  PlusIcon,
  Undo2Icon,
} from "lucide-react";
import { Button } from "@renderer/components/ui";
import {
  VocabularyAddDialog,
  VocabularyCardList,
  VocabularyReviewCard,
  VocabularySpellingCard,
} from "@renderer/components/vocabulary";
import { useVocabularyCards } from "@renderer/hooks/use-vocabulary-cards";
import { formatDueAt } from "@renderer/lib/vocabulary";

function isTypingElement(element: Element | null): boolean {
  if (!element) return false;
  const el = element as HTMLElement;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    return !(el as HTMLInputElement).readOnly;
  }
  return false;
}

function hasOpenDialog(): boolean {
  return !!document.querySelector('[role="dialog"]');
}

export default function VocabularyPage() {
  const {
    mode,
    view,
    stats,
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
  } = useVocabularyCards();

  const [addDialog, setAddDialog] = useState<null | {
    mode: "create" | "edit";
    card?: VocabularyCardType | null;
  }>(null);
  const [spellingAnswer, setSpellingAnswer] = useState("");
  const [listRefreshKey, setListRefreshKey] = useState(0);

  useEffect(() => {
    if (spellingPhase === "input") setSpellingAnswer("");
  }, [currentCard?.id, spellingPhase, mode]);

  const openCreateDialog = useCallback(() => {
    setAddDialog({ mode: "create", card: null });
  }, []);

  const handleSaved = useCallback(() => {
    setListRefreshKey((key) => key + 1);
    refreshStats();
    reloadDue();
  }, [refreshStats, reloadDue]);

  const handleDeleted = useCallback(
    (card: VocabularyCardType) => {
      clearLastRatingForDeleted(card.id);
      setListRefreshKey((key) => key + 1);
      refreshStats();
      reloadDue();
    },
    [clearLastRatingForDeleted, refreshStats, reloadDue]
  );

  const canUndo = !!lastRating && !submitting;

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      ) {
        return;
      }
      if (view !== "review" || addDialog || hasOpenDialog()) return;
      if (
        isTypingElement(event.target as Element | null) ||
        isTypingElement(document.activeElement)
      ) {
        return;
      }

      const key = event.key;
      const lower = key.toLowerCase();

      if (!currentCard) {
        if (lower === "u" && canUndo) {
          event.preventDefault();
          undoLastReview();
        }
        return;
      }

      if (mode === "recognize") {
        if (event.code === "Space" || key === " ") {
          event.preventDefault();
          flipRecognize();
          return;
        }
        if (key === "1" || key === "2" || key === "3") {
          if (recognizeSide !== "back" || submitting) return;
          event.preventDefault();
          rate(key === "1" ? "again" : key === "2" ? "hard" : "good");
          return;
        }
        if (lower === "u" && canUndo) {
          event.preventDefault();
          undoLastReview();
        }
        return;
      }

      if (spellingPhase === "result") {
        if (key === "Enter") {
          event.preventDefault();
          nextSpelling();
          return;
        }
        if (lower === "u" && canUndo) {
          event.preventDefault();
          undoLastReview();
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [
    addDialog,
    canUndo,
    currentCard,
    flipRecognize,
    mode,
    nextSpelling,
    rate,
    recognizeSide,
    spellingPhase,
    submitting,
    undoLastReview,
    view,
  ]);

  return (
    <div data-testid="vocabulary-page" className="h-[100vh] overflow-hidden">
      <div className="max-w-screen-lg mx-auto p-4 h-full flex flex-col gap-3">
        <header className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 mr-2">
            <BookOpenIcon className="h-5 w-5 text-muted-foreground" />
            <h1 className="text-xl font-semibold">{t("vocab.title")}</h1>
          </div>

          <div
            className="flex items-center rounded-md border p-0.5"
            role="group"
            aria-label={t("vocab.modes.label")}
          >
            <Button
              type="button"
              size="sm"
              variant={mode === "recognize" ? "default" : "ghost"}
              data-testid="vocabulary-mode-recognize"
              aria-pressed={mode === "recognize"}
              disabled={initializing || loading || submitting}
              onClick={() => switchMode("recognize")}
            >
              {t("vocab.modes.recognize")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={mode === "spelling" ? "default" : "ghost"}
              data-testid="vocabulary-mode-spelling"
              aria-pressed={mode === "spelling"}
              disabled={initializing || loading || submitting}
              onClick={() => switchMode("spelling")}
            >
              {t("vocab.modes.spelling")}
            </Button>
          </div>

          <div className="flex items-center gap-1.5 text-xs flex-wrap">
            <span
              data-testid="vocabulary-stat-total"
              className="px-2 py-1 rounded bg-secondary text-secondary-foreground"
            >
              {t("vocab.stats.total")} {stats.total}
            </span>
            <span
              data-testid="vocabulary-stat-new"
              className="px-2 py-1 rounded bg-secondary text-secondary-foreground"
            >
              {t("vocab.stats.new")} {stats.new}
            </span>
            <span
              data-testid="vocabulary-stat-learning"
              className="px-2 py-1 rounded bg-secondary text-secondary-foreground"
            >
              {t("vocab.stats.learning")} {stats.learning}
            </span>
            <span
              data-testid="vocabulary-stat-review"
              className="px-2 py-1 rounded bg-secondary text-secondary-foreground"
            >
              {t("vocab.stats.review")} {stats.review}
            </span>
            <span
              data-testid="vocabulary-stat-due"
              className="px-2 py-1 rounded bg-secondary text-secondary-foreground"
            >
              {t("vocab.stats.due")} {dueCount}
            </span>
          </div>

          <div className="ml-auto flex items-center gap-2 flex-wrap">
            {canUndo && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                data-testid="vocabulary-undo-button"
                disabled={submitting}
                onClick={() => undoLastReview()}
              >
                <Undo2Icon className="h-4 w-4 mr-1" />
                {t("vocab.actions.undo")}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-testid="vocabulary-start-review"
              disabled={initializing || loading || submitting}
              onClick={() => setView("review")}
            >
              {t("vocab.actions.startReview", { count: dueCount })}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-testid="vocabulary-add-button"
              disabled={initializing}
              onClick={openCreateDialog}
            >
              <PlusIcon className="h-4 w-4 mr-1" />
              {t("vocab.actions.addWord")}
            </Button>
            {view === "review" ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                data-testid="vocabulary-view-list"
                disabled={initializing}
                onClick={() => setView("list")}
              >
                <ListIcon className="h-4 w-4 mr-1" />
                {t("vocab.actions.viewAll")}
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                data-testid="vocabulary-view-review"
                onClick={() => setView("review")}
              >
                <BookOpenIcon className="h-4 w-4 mr-1" />
                {t("vocab.actions.backToReview")}
              </Button>
            )}
          </div>
        </header>

        {error && (
          <div
            data-testid="vocabulary-error"
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive flex items-center justify-between gap-2"
          >
            <span>{error}</span>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                refreshStats();
                reloadDue();
              }}
            >
              {t("vocab.actions.retry")}
            </Button>
          </div>
        )}

        <main className="flex-1 min-h-0 flex flex-col">
          {view === "list" ? (
            <VocabularyCardList
              refreshKey={listRefreshKey}
              onEdit={(card) => setAddDialog({ mode: "edit", card })}
              onDeleted={handleDeleted}
            />
          ) : (
            <div className="flex-1 min-h-0 flex flex-col">
              {initializing || (loading && !currentCard) ? (
                <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
                  {t("vocab.loading")}
                </div>
              ) : currentCard ? (
                <>
                  <div className="flex items-center justify-between mb-2 text-sm text-muted-foreground">
                    <span data-testid="vocabulary-review-progress">
                      {mode === "spelling"
                        ? t("vocab.review.progressSpelling", {
                            count: dueCount,
                          })
                        : t("vocab.review.progress", { count: dueCount })}
                    </span>
                  </div>
                  <div className="bg-background flex-1 min-h-0 border p-6 rounded-xl shadow-xl overflow-hidden">
                    {mode === "recognize" ? (
                      <VocabularyReviewCard
                        card={currentCard}
                        side={recognizeSide}
                        disabled={submitting}
                        onFlip={flipRecognize}
                        onRate={rate}
                      />
                    ) : (
                      <VocabularySpellingCard
                        card={currentCard}
                        phase={spellingPhase}
                        result={spellingResult}
                        answer={spellingAnswer}
                        disabled={submitting}
                        submitting={submitting}
                        onAnswerChange={setSpellingAnswer}
                        onSubmit={submitSpelling}
                        onNext={nextSpelling}
                        canUndo={canUndo}
                        onUndo={undoLastReview}
                      />
                    )}
                  </div>
                </>
              ) : stats.total === 0 ? (
                <div
                  data-testid="vocabulary-review-empty"
                  className="flex-1 flex flex-col items-center justify-center text-center gap-3 border rounded-xl p-8"
                >
                  <BookmarkCheckIcon className="h-10 w-10 text-muted-foreground" />
                  <div className="text-lg font-medium">
                    {t("vocab.empty.title")}
                  </div>
                  <div className="text-sm text-muted-foreground max-w-md">
                    {t("vocab.empty.description")}
                  </div>
                  <Button
                    type="button"
                    data-testid="vocabulary-empty-add-button"
                    onClick={openCreateDialog}
                  >
                    <PlusIcon className="h-4 w-4 mr-1" />
                    {t("vocab.actions.addWord")}
                  </Button>
                  <div className="text-xs text-muted-foreground">
                    {t("vocab.empty.lookupHint")}
                  </div>
                </div>
              ) : mode === "spelling" && stats.due > 0 ? (
                <div
                  data-testid="vocabulary-spelling-unspellable"
                  className="flex-1 flex flex-col items-center justify-center text-center gap-3 border rounded-xl p-8"
                >
                  <div className="text-lg font-medium">
                    {t("vocab.spelling.noSpellableTitle")}
                  </div>
                  <div className="text-sm text-muted-foreground max-w-md">
                    {t("vocab.spelling.noSpellableDescription")}
                  </div>
                  {nextDueAt !== null && (
                    <div
                      data-testid="vocabulary-next-due"
                      data-next-due-at={nextDueAt}
                      className="text-sm text-muted-foreground"
                    >
                      {t("vocab.done.nextDue", {
                        when: formatDueAt(nextDueAt),
                      })}
                    </div>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    data-testid="vocabulary-switch-recognize"
                    onClick={() => switchMode("recognize")}
                  >
                    {t("vocab.actions.switchToRecognize")}
                  </Button>
                </div>
              ) : (
                <div
                  data-testid="vocabulary-review-done"
                  className="flex-1 flex flex-col items-center justify-center text-center gap-3 border rounded-xl p-8"
                >
                  <BookmarkCheckIcon className="h-10 w-10 text-muted-foreground" />
                  <div className="text-lg font-medium">
                    {t("vocab.done.title")}
                  </div>
                  {nextDueAt !== null ? (
                    <div
                      data-testid="vocabulary-next-due"
                      data-next-due-at={nextDueAt}
                      className="text-sm text-muted-foreground"
                    >
                      {t("vocab.done.nextDue", {
                        when: formatDueAt(nextDueAt),
                      })}
                    </div>
                  ) : (
                    <div className="text-sm text-muted-foreground">
                      {t("vocab.done.noMore")}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {addDialog && (
        <VocabularyAddDialog
          open={!!addDialog}
          mode={addDialog.mode}
          card={addDialog.card}
          language={baseLanguage}
          onOpenChange={(open) => {
            if (!open) setAddDialog(null);
          }}
          onSaved={handleSaved}
        />
      )}
    </div>
  );
}
