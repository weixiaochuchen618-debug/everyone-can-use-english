import { t } from "i18next";
import { Button, ScrollArea } from "@renderer/components/ui";
import { LookupText } from "./lookup-text";

export function VocabularyReviewCard(props: {
  card: VocabularyCardType;
  side: "front" | "back";
  disabled?: boolean;
  onFlip: () => void;
  onRate: (grade: VocabularyGrade) => void;
}) {
  const { card, side, disabled, onFlip, onRate } = props;

  if (side === "front") {
    return (
      <div
        data-testid="vocabulary-review-card"
        className="h-full flex flex-col"
      >
        <div data-testid="vocabulary-review-front" className="h-full flex flex-col">
          <ScrollArea className="flex-1">
            <h2 className="py-8 text-4xl font-bold font-serif text-center break-words">
              {card.word}
            </h2>
            <div className="px-6 mb-4 italic text-sm text-muted-foreground">
              {t("vocab.review.context")}
            </div>
            <div className="px-6 text-lg font-serif">
              {card.contexts.length === 0 ? (
                <p className="text-muted-foreground text-base">
                  {t("vocab.review.noContext")}
                </p>
              ) : (
                card.contexts.map((context) => (
                  <div key={context.id} className="mb-6" data-testid="vocabulary-review-context">
                    <p>
                      <LookupText
                        text={context.text}
                        highlightWord={card.word}
                        context={context.text}
                      />
                    </p>
                    {context.translation && (
                      <div
                        className="text-base mt-1 text-muted-foreground"
                        data-testid="vocabulary-review-context-translation"
                      >
                        {context.translation}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </ScrollArea>
          <div className="mt-4 flex items-center justify-center">
            <Button
              id="vocabulary-flip-button"
              data-testid="vocabulary-flip-button"
              variant="default"
              disabled={disabled}
              onClick={(e) => {
                (e.currentTarget as HTMLButtonElement).blur();
                onFlip();
              }}
            >
              {t("vocab.actions.flip")}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="vocabulary-review-card"
      className="h-full flex flex-col"
    >
      <div data-testid="vocabulary-review-back" className="h-full flex flex-col">
        <ScrollArea className="flex-1">
          <h2 className="py-6 text-3xl font-bold font-serif text-center break-words">
            {card.word}
          </h2>
          <div className="px-6">
            <div className="mb-2 flex items-center flex-wrap gap-2">
              {card.pos && (
                <span className="italic text-sm text-muted-foreground">
                  {card.pos}
                </span>
              )}
              {card.phonetic && (
                <span className="text-sm font-code" data-testid="vocabulary-review-phonetic">
                  /{card.phonetic.replaceAll("/", "")}/
                </span>
              )}
            </div>
            {card.translation && (
              <div
                className="mb-2 text-lg whitespace-pre-line"
                data-testid="vocabulary-review-translation"
              >
                {card.translation}
              </div>
            )}
            {card.definition && (
              <div
                className="mb-2 text-base"
                data-testid="vocabulary-review-definition"
              >
                <LookupText
                  text={card.definition}
                  context={card.definition}
                />
              </div>
            )}
            <div className="mt-6 mb-3 italic text-sm text-muted-foreground">
              {t("vocab.review.context")}
            </div>
          </div>
          <div className="px-6 pb-4 text-lg font-serif">
            {card.contexts.map((context) => (
              <div key={context.id} className="mb-6">
                <p>
                  <LookupText
                    text={context.text}
                    highlightWord={card.word}
                    context={context.text}
                  />
                </p>
                {context.translation && (
                  <div
                    className="text-base mt-2 text-muted-foreground"
                    data-testid="vocabulary-review-context-translation"
                  >
                    {context.translation}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="px-6 pb-6 space-y-4" data-testid="vocabulary-review-details">
            <ReviewDetailList
              testId="vocabulary-review-phrases"
              title={t("vocab.review.phrases")}
              items={card.details?.phrases || []}
            />
            <ReviewDetailList
              testId="vocabulary-review-derivatives"
              title={t("vocab.review.derivatives")}
              items={card.details?.derivatives || []}
            />
            <ReviewDetailList
              testId="vocabulary-review-synonyms"
              title={t("vocab.review.synonyms")}
              items={card.details?.synonyms || []}
            />
          </div>
        </ScrollArea>

        <div className="mt-4 flex items-center justify-center gap-3 flex-wrap">
          <Button
            data-testid="vocabulary-grade-again"
            variant="destructive"
            disabled={disabled}
            onClick={(e) => {
              (e.currentTarget as HTMLButtonElement).blur();
              onRate("again");
            }}
          >
            {t("vocab.grades.again")} <kbd className="ml-2 text-xs opacity-80">1</kbd>
          </Button>
          <Button
            data-testid="vocabulary-grade-hard"
            variant="secondary"
            disabled={disabled}
            onClick={(e) => {
              (e.currentTarget as HTMLButtonElement).blur();
              onRate("hard");
            }}
          >
            {t("vocab.grades.hard")} <kbd className="ml-2 text-xs opacity-80">2</kbd>
          </Button>
          <Button
            data-testid="vocabulary-grade-good"
            variant="default"
            disabled={disabled}
            onClick={(e) => {
              (e.currentTarget as HTMLButtonElement).blur();
              onRate("good");
            }}
          >
            {t("vocab.grades.good")} <kbd className="ml-2 text-xs opacity-80">3</kbd>
          </Button>
        </div>
      </div>
    </div>
  );
}

function ReviewDetailList(props: {
  testId: string;
  title: string;
  items: string[];
}) {
  const { testId, title, items } = props;
  if (!items || items.length === 0) return null;
  return (
    <section data-testid={testId}>
      <h4 className="text-sm font-medium text-muted-foreground mb-2">
        {title}
      </h4>
      <ul className="space-y-1 text-base">
        {items.map((item, index) => (
          <li key={`${item}-${index}`} className="break-words">
            {item}
          </li>
        ))}
      </ul>
    </section>
  );
}
