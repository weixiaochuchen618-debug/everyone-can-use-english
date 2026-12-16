import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "i18next";
import { Button, ScrollArea } from "@renderer/components/ui";
import { buildSpellingPrompt, diffSpelling } from "@renderer/lib/vocabulary";

export function VocabularySpellingCard(props: {
  card: VocabularyCardType;
  phase: "input" | "result";
  result: { correct: boolean; card: VocabularyCardType; answer: string } | null;
  answer: string;
  disabled?: boolean;
  submitting?: boolean;
  onAnswerChange: (value: string) => void;
  onSubmit: (answer: string) => void | Promise<unknown>;
  onNext: () => void;
  canUndo?: boolean;
  onUndo?: () => void;
}) {
  const {
    card,
    phase,
    result,
    answer,
    disabled,
    submitting,
    onAnswerChange,
    onSubmit,
    onNext,
    canUndo,
    onUndo,
  } = props;
  const prompt = useMemo(() => buildSpellingPrompt(card), [card]);
  const inputRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const [emptyError, setEmptyError] = useState(false);

  useEffect(() => {
    setEmptyError(false);
  }, [card.id, phase]);

  useEffect(() => {
    if (phase === "input") {
      const timer = setTimeout(() => inputRef.current?.focus(), 0);
      return () => clearTimeout(timer);
    }
    inputRef.current?.blur();
  }, [card.id, phase]);

  const submit = () => {
    if (disabled || submitting) return;
    if (!answer.trim()) {
      setEmptyError(true);
      return;
    }
    setEmptyError(false);
    try {
      const maybe = onSubmit(answer);
      if (maybe && typeof (maybe as Promise<unknown>).catch === "function") {
        (maybe as Promise<unknown>).catch(() => {});
      }
    } catch {}
  };

  const resultCard = result?.card || card;
  const ops =
    phase === "result" && result && !result.correct
      ? diffSpelling(result.answer, result.card.word)
      : [];

  return (
    <div
      data-testid="vocabulary-spelling-card"
      className="h-full flex flex-col"
    >
      <ScrollArea className="flex-1">
        <div data-testid="vocabulary-spelling-prompt" className="px-2 py-2">
          {prompt.translation && (
            <div
              data-testid="vocabulary-spelling-translation"
              className="text-2xl font-serif text-center py-4 whitespace-pre-line"
            >
              {prompt.translation}
            </div>
          )}
          {prompt.definition && (
            <div
              data-testid="vocabulary-spelling-definition"
              className="text-base text-muted-foreground mb-3"
            >
              {prompt.definition}
            </div>
          )}
          {prompt.examples.length > 0 && (
            <div
              data-testid="vocabulary-spelling-examples"
              className="text-base font-serif space-y-2"
            >
              {prompt.examples.map((example, index) => (
                <p key={index} data-testid={`vocabulary-spelling-example-${index}`}>
                  {example}
                </p>
              ))}
            </div>
          )}
        </div>

        <div className="mt-4 px-2 space-y-2">
          <input
            ref={inputRef}
            data-testid="vocabulary-spelling-input"
            className="flex h-10 w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            type="text"
            value={answer}
            readOnly={phase !== "input"}
            disabled={disabled || submitting}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={80}
            placeholder={t("vocab.spelling.placeholder")}
            onChange={(e) => {
              setEmptyError(false);
              onAnswerChange(e.target.value);
            }}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
            onKeyDown={(e) => {
              if (
                composingRef.current ||
                e.nativeEvent.isComposing ||
                (e.nativeEvent as any).keyCode === 229
              ) {
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                if (phase === "input") submit();
              }
            }}
          />

          {emptyError && phase === "input" && (
            <div
              data-testid="vocabulary-spelling-empty-error"
              role="alert"
              className="text-sm text-destructive"
            >
              {t("vocab.spelling.emptyAnswer")}
            </div>
          )}

          {phase === "input" ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {t("vocab.spelling.enterHint")}
              </span>
              <Button
                data-testid="vocabulary-spelling-submit"
                variant="default"
                disabled={disabled || submitting || !answer.trim()}
                onClick={(e) => {
                  (e.currentTarget as HTMLButtonElement).blur();
                  submit();
                }}
              >
                {t("vocab.spelling.check")}
              </Button>
            </div>
          ) : (
            result && (
              <div
                data-testid="vocabulary-spelling-result"
                className="space-y-3 pt-2"
                aria-live="polite"
              >
                <div
                  data-testid="vocabulary-spelling-feedback"
                  data-result={result.correct ? "correct" : "wrong"}
                  className={`text-lg font-semibold ${
                    result.correct ? "text-green-600" : "text-destructive"
                  }`}
                  role="status"
                >
                  {result.correct
                    ? t("vocab.spelling.correct")
                    : t("vocab.spelling.wrong")}
                </div>
                <div
                  data-testid="vocabulary-spelling-expected"
                  className="flex items-center gap-2 flex-wrap"
                >
                  <span className="font-mono text-xl break-all">
                    {resultCard.word}
                  </span>
                  {resultCard.phonetic && (
                    <span className="text-sm text-muted-foreground font-code">
                      /{resultCard.phonetic.replaceAll("/", "")}/
                    </span>
                  )}
                </div>
                {!result.correct && (
                  <div
                    data-testid="vocabulary-spelling-diff"
                    className="space-y-1 rounded-md border p-2 bg-muted/40"
                  >
                    <div className="font-mono text-base break-all">
                      {ops.map((op, index) => (
                        <span
                          key={index}
                          data-op={op.type}
                          className={
                            op.type === "equal"
                              ? ""
                              : op.type === "missing"
                              ? "text-destructive underline"
                              : op.type === "extra"
                              ? "text-amber-600 line-through"
                              : "text-destructive underline"
                          }
                        >
                          {op.type === "extra" ? op.actual : op.expected}
                        </span>
                      ))}
                    </div>
                    <div className="text-xs text-muted-foreground space-x-3">
                      {ops
                        .filter((op) => op.type !== "equal")
                        .map((op, index) => (
                          <span key={index}>
                            {op.type === "missing"
                              ? t("vocab.spelling.diffMissing", {
                                  char: op.expected,
                                })
                              : op.type === "extra"
                              ? t("vocab.spelling.diffExtra", { char: op.actual })
                              : t("vocab.spelling.diffWrong", {
                                  actual: op.actual,
                                  expected: op.expected,
                                })}
                          </span>
                        ))}
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">
                    {t("vocab.spelling.nextHint")}
                  </span>
                  <Button
                    data-testid="vocabulary-spelling-next"
                    variant="default"
                    disabled={disabled || submitting}
                    onClick={(e) => {
                      (e.currentTarget as HTMLButtonElement).blur();
                      onNext();
                    }}
                  >
                    {t("vocab.actions.nextCard")}
                  </Button>
                </div>
                {canUndo && onUndo && (
                  <div className="text-xs text-muted-foreground">
                    {t("vocab.spelling.undoHint")}
                  </div>
                )}
              </div>
            )
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
