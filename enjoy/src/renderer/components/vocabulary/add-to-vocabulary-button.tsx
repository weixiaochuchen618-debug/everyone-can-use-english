import { useContext, useEffect, useMemo, useState } from "react";
import { t } from "i18next";
import { BookmarkCheckIcon, BookmarkPlusIcon, LoaderIcon } from "lucide-react";
import { Button, toast } from "@renderer/components/ui";
import { AppSettingsProviderContext } from "@renderer/context";
import {
  lookupWordLocal,
  normalizeContextText,
  vocabularyErrorText,
} from "@renderer/lib/vocabulary";

export type VocabularyLookupHint = {
  word: string;
  phonetic?: string | null;
  pos?: string | null;
  definition?: string | null;
  translation?: string | null;
};

export function AddToVocabularyButton(props: {
  word: string;
  context?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  language: string;
  lookupHint?: VocabularyLookupHint | null;
}) {
  const { word, context, sourceType, sourceId, language, lookupHint } = props;
  const { EnjoyApp } = useContext(AppSettingsProviderContext);
  const api = EnjoyApp.vocabularyCards;
  const [card, setCard] = useState<VocabularyCardType | null | undefined>(
    undefined
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmedWord = (word || "").trim();

  useEffect(() => {
    let cancelled = false;
    setCard(undefined);
    setError(null);
    if (!trimmedWord) {
      setCard(null);
      return;
    }
    (async () => {
      try {
        const existing = await api.findByWord({
          word: trimmedWord,
          language,
        });
        if (!cancelled) setCard(existing);
      } catch {
        if (!cancelled) setCard(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, trimmedWord, language]);

  const normalizedContext = context ? normalizeContextText(context) : "";
  const hasContext = normalizedContext.length > 0;
  const contextExists =
    !!card &&
    hasContext &&
    card.contexts.some(
      (item) => normalizeContextText(item.text) === normalizedContext
    );

  const state: "loading" | "not-added" | "add-context" | "added" =
    card === undefined
      ? "loading"
      : !card
      ? "not-added"
      : !hasContext || contextExists
      ? "added"
      : "add-context";

  const matchingHint = useMemo(() => {
    if (!lookupHint) return null;
    if (
      (lookupHint.word || "").trim().toLowerCase() !==
      trimmedWord.toLowerCase()
    ) {
      return null;
    }
    return lookupHint;
  }, [lookupHint, trimmedWord]);

  const handleAddWord = async () => {
    if (busy || state !== "not-added") return;
    setBusy(true);
    setError(null);
    try {
      const fields: {
        phonetic: string | null;
        pos: string | null;
        definition: string | null;
        translation: string | null;
      } = {
        phonetic: (matchingHint?.phonetic || "").trim().slice(0, 120) || null,
        pos: (matchingHint?.pos || "").trim().slice(0, 60) || null,
        definition:
          (matchingHint?.definition || "").trim().slice(0, 4000) || null,
        translation:
          (matchingHint?.translation || "").trim().slice(0, 1000) || null,
      };

      let local: VocabularyLocalHint | null = null;
      try {
        local = await lookupWordLocal(EnjoyApp, trimmedWord);
      } catch {
        // Local dictionary is optional; saving still works without it.
      }
      if (local) {
        if (!fields.phonetic && local.phonetic) {
          fields.phonetic = local.phonetic.trim().slice(0, 120) || null;
        }
        if (!fields.pos && local.pos) {
          fields.pos = local.pos.trim().slice(0, 60) || null;
        }
        if (!fields.definition && local.definition) {
          fields.definition = local.definition.trim().slice(0, 4000) || null;
        }
        if (!fields.translation && local.translation) {
          fields.translation = local.translation.trim().slice(0, 1000) || null;
        }
      }
      const details: VocabularyCardDetails = {
        phrases: (local?.phrases || []).slice(0, 20),
        derivatives: (local?.derivatives || []).slice(0, 20),
        synonyms: (local?.synonyms || []).slice(0, 20),
      };

      const contexts: VocabularyContextInput[] = [];
      if (hasContext && context) {
        contexts.push({
          text: context,
          sourceType: sourceType || null,
          sourceId: sourceId || null,
        });
      } else if (local?.example) {
        contexts.push({
          text: local.example.trim().slice(0, 2000),
          translation: local.exampleTranslation?.trim().slice(0, 1000) || null,
        });
      }

      const res = await api.create({
        word: trimmedWord,
        phonetic: fields.phonetic,
        pos: fields.pos,
        definition: fields.definition,
        translation: fields.translation,
        language,
        contexts,
        details,
      });
      setCard(res.card);
      if (res.created) {
        toast.success(t("vocab.toast.added"));
      } else if (res.contextAdded) {
        toast.success(t("vocab.toast.existingContextAdded"));
      } else {
        toast.info(t("vocab.toast.existingContextSame"));
      }
    } catch (err) {
      const message = vocabularyErrorText(err);
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddContext = async () => {
    if (busy || state !== "add-context" || !card || !context) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.addContext(card.id, {
        text: context,
        sourceType: sourceType || null,
        sourceId: sourceId || null,
      });
      setCard(res.card);
      if (res.contextAdded) {
        toast.success(t("vocab.toast.existingContextAdded"));
      } else {
        toast.info(t("vocab.toast.existingContextSame"));
      }
    } catch (err) {
      const message = vocabularyErrorText(err);
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  };

  const handleClick = () => {
    if (state === "added") {
      toast.info(t("vocab.lookup.alreadyAdded"));
      return;
    }
    if (state === "not-added") {
      handleAddWord();
    } else if (state === "add-context") {
      handleAddContext();
    }
  };

  const isAdded = state === "added";
  return (
    <Button
      type="button"
      variant={isAdded ? "secondary" : "default"}
      size="sm"
      className="h-7 px-2 text-xs whitespace-nowrap"
      data-testid="lookup-add-vocabulary-button"
      data-state={state}
      title={error || undefined}
      disabled={busy || state === "loading" || !trimmedWord}
      onClick={handleClick}
    >
      {busy || state === "loading" ? (
        <LoaderIcon className="h-3.5 w-3.5 mr-1 animate-spin" />
      ) : isAdded ? (
        <BookmarkCheckIcon className="h-3.5 w-3.5 mr-1" />
      ) : (
        <BookmarkPlusIcon className="h-3.5 w-3.5 mr-1" />
      )}
      {state === "add-context"
        ? t("vocab.lookup.addContext")
        : isAdded
        ? t("vocab.lookup.added")
        : t("vocab.lookup.add")}
    </Button>
  );
}
