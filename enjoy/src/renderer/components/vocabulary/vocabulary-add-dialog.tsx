import { useContext, useEffect, useRef, useState } from "react";
import { t } from "i18next";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Textarea,
  toast,
} from "@renderer/components/ui";
import { AppSettingsProviderContext } from "@renderer/context";
import {
  fillEmptyFields,
  lookupWordLocal,
  splitDetailLines,
  vocabularyErrorText,
} from "@renderer/lib/vocabulary";
import { Trash2Icon } from "lucide-react";

type Fields = {
  word: string;
  phonetic: string;
  pos: string;
  translation: string;
  definition: string;
  newContext: string;
  newContextTranslation: string;
  phrases: string;
  derivatives: string;
  synonyms: string;
};

function emptyFields(): Fields {
  return {
    word: "",
    phonetic: "",
    pos: "",
    translation: "",
    definition: "",
    newContext: "",
    newContextTranslation: "",
    phrases: "",
    derivatives: "",
    synonyms: "",
  };
}

export function VocabularyAddDialog(props: {
  open: boolean;
  mode: "create" | "edit";
  card?: VocabularyCardType | null;
  language: string;
  onOpenChange: (open: boolean) => void;
  onSaved: (card: VocabularyCardType) => void;
}) {
  const { open, mode, card, language, onOpenChange, onSaved } = props;
  const { EnjoyApp } = useContext(AppSettingsProviderContext);
  const api = EnjoyApp.vocabularyCards;
  const [fields, setFields] = useState<Fields>(emptyFields());
  const [contexts, setContexts] = useState<VocabularyContextType[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [prefillHint, setPrefillHint] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const lookupSeq = useRef(0);
  const fieldsRef = useRef(fields);
  const autoFilledRef = useRef<Partial<Record<keyof Fields, string>>>({});
  fieldsRef.current = fields;

  useEffect(() => {
    if (!open) return;
    lookupSeq.current++;
    autoFilledRef.current = {};
    setFields({
      word: card?.word || "",
      phonetic: card?.phonetic || "",
      pos: card?.pos || "",
      translation: card?.translation || "",
      definition: card?.definition || "",
      newContext: "",
      newContextTranslation: "",
      phrases: (card?.details?.phrases || []).join("\n"),
      derivatives: (card?.details?.derivatives || []).join("\n"),
      synonyms: (card?.details?.synonyms || []).join("\n"),
    });
    setContexts(Array.isArray(card?.contexts) ? card.contexts : []);
    setError(null);
    setPrefillHint(false);
    setRemovingId(null);
  }, [open, mode, card?.id]);

  useEffect(() => {
    if (!open) return;
    // When the word changes, remove values that were auto-filled for the
    // previous word and never edited by the user, so they cannot go stale.
    const previousAuto = autoFilledRef.current;
    if (Object.keys(previousAuto).length > 0) {
      setFields((prev) => {
        const next = { ...prev };
        for (const key of Object.keys(previousAuto) as Array<keyof Fields>) {
          if (key !== "word" && next[key] === previousAuto[key]) {
            next[key] = "";
          }
        }
        return next;
      });
      autoFilledRef.current = {};
    }

    const trimmed = fields.word.trim();
    const initialWord = (card?.normalizedWord || "").toLowerCase();
    const shouldLookup =
      !!trimmed &&
      (mode === "create" || trimmed.toLowerCase() !== initialWord);
    if (!shouldLookup) {
      lookupSeq.current++;
      setPrefillHint(false);
      return;
    }
    const seq = ++lookupSeq.current;
    setPrefillHint(false);
    const timer = setTimeout(async () => {
      try {
        const hint = await lookupWordLocal(EnjoyApp, trimmed);
        if (seq !== lookupSeq.current || !hint) return;
        const includeContext = mode === "create" || contexts.length === 0;
        const previousAuto = autoFilledRef.current;
        const base = { ...fieldsRef.current };
        for (const key of Object.keys(previousAuto) as Array<keyof Fields>) {
          if (key !== "word" && base[key] === previousAuto[key]) {
            base[key] = "";
          }
        }
        const updates = fillEmptyFields(base, hint, { includeContext });
        if (Object.keys(updates).length === 0) return;
        autoFilledRef.current = {
          ...previousAuto,
          ...(updates as Partial<Record<keyof Fields, string>>),
        };
        setFields((prev) => {
          const next = { ...prev };
          for (const key of Object.keys(previousAuto) as Array<keyof Fields>) {
            if (key !== "word" && next[key] === previousAuto[key]) {
              next[key] = "";
            }
          }
          return {
            ...next,
            ...fillEmptyFields(next, hint, { includeContext }),
          };
        });
        setPrefillHint(true);
      } catch {
        // Local dictionary is best-effort; never blocks saving.
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [open, fields.word, mode, card?.normalizedWord, EnjoyApp]);

  const updateField = (key: keyof Fields, value: string) => {
    setFields((prev) => ({ ...prev, [key]: value }));
  };

  const handleRemoveContext = async (contextId: string) => {
    if (!card || removingId) return;
    setRemovingId(contextId);
    setError(null);
    try {
      const updated = await api.removeContext(card.id, contextId);
      setContexts(updated.contexts || []);
      onSaved(updated);
    } catch (err) {
      setError(vocabularyErrorText(err));
    } finally {
      setRemovingId(null);
    }
  };

  const handleSave = async () => {
    if (saving) return;
    setError(null);
    const word = fields.word.trim();
    if (!word) {
      setError(t("vocab.errors.INVALID_WORD"));
      return;
    }

    const payload = {
      word,
      phonetic: fields.phonetic.trim() || null,
      pos: fields.pos.trim() || null,
      translation: fields.translation.trim() || null,
      definition: fields.definition.trim() || null,
      details: {
        phrases: splitDetailLines(fields.phrases),
        derivatives: splitDetailLines(fields.derivatives),
        synonyms: splitDetailLines(fields.synonyms),
      },
    };
    const newContext = fields.newContext.trim();
    const newContextTranslation = fields.newContextTranslation.trim() || null;

    setSaving(true);
    try {
      if (mode === "create" || !card) {
        const res = await api.create({
          ...payload,
          language,
          contexts: newContext
            ? [{ text: newContext, translation: newContextTranslation }]
            : [],
        });
        if (res.created) {
          toast.success(t("vocab.toast.added"));
        } else if (res.contextAdded) {
          toast.success(t("vocab.toast.existingContextAdded"));
        } else {
          toast.success(t("vocab.toast.existingContextSame"));
        }
        onSaved(res.card);
        onOpenChange(false);
      } else {
        let updated = await api.update(card.id, payload);
        let contextAdded = false;
        if (newContext) {
          try {
            const added = await api.addContext(card.id, {
              text: newContext,
              translation: newContextTranslation,
            });
            updated = added.card;
            contextAdded = added.contextAdded;
          } catch (err) {
            onSaved(updated);
            throw err;
          }
        }
        toast.success(
          contextAdded
            ? t("vocab.toast.savedContextAdded")
            : t("vocab.toast.saved")
        );
        onSaved(updated);
        onOpenChange(false);
      }
    } catch (err) {
      setError(vocabularyErrorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving && !removingId) onOpenChange(next);
      }}
    >
      <DialogContent
        className="max-w-lg max-h-[90vh] overflow-y-auto"
        container={document.body}
      >
        <div data-testid="vocabulary-add-dialog" className="space-y-4">
          <DialogHeader>
            <DialogTitle>
              {mode === "create" ? t("vocab.dialog.addTitle") : t("vocab.dialog.editTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("vocab.dialog.description")}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div>
              <label className="text-sm font-medium">{t("vocab.dialog.word")} *</label>
              <Input
                data-testid="vocabulary-field-word"
                value={fields.word}
                maxLength={80}
                disabled={saving}
                placeholder={t("vocab.dialog.wordPlaceholder")}
                onChange={(e) => updateField("word", e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium">{t("vocab.dialog.phonetic")}</label>
                <Input
                  data-testid="vocabulary-field-phonetic"
                  value={fields.phonetic}
                  maxLength={120}
                  disabled={saving}
                  onChange={(e) => updateField("phonetic", e.target.value)}
                />
              </div>
              <div>
                <label className="text-sm font-medium">{t("vocab.dialog.pos")}</label>
                <Input
                  data-testid="vocabulary-field-pos"
                  value={fields.pos}
                  maxLength={60}
                  disabled={saving}
                  onChange={(e) => updateField("pos", e.target.value)}
                />
              </div>
            </div>
            <div>
              <label className="text-sm font-medium">{t("vocab.dialog.translation")}</label>
              <Textarea
                data-testid="vocabulary-field-translation"
                value={fields.translation}
                maxLength={1000}
                rows={2}
                disabled={saving}
                onChange={(e) => updateField("translation", e.target.value)}
              />
            </div>
            <div>
              <label className="text-sm font-medium">{t("vocab.dialog.definition")}</label>
              <Textarea
                data-testid="vocabulary-field-definition"
                value={fields.definition}
                maxLength={4000}
                rows={3}
                disabled={saving}
                onChange={(e) => updateField("definition", e.target.value)}
              />
            </div>
            <div>
              <label className="text-sm font-medium">{t("vocab.dialog.phrases")}</label>
              <Textarea
                data-testid="vocabulary-field-phrases"
                value={fields.phrases}
                maxLength={4000}
                rows={3}
                disabled={saving}
                placeholder={t("vocab.dialog.phrasesPlaceholder")}
                onChange={(e) => updateField("phrases", e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium">{t("vocab.dialog.derivatives")}</label>
                <Textarea
                  data-testid="vocabulary-field-derivatives"
                  value={fields.derivatives}
                  maxLength={4000}
                  rows={3}
                  disabled={saving}
                  placeholder={t("vocab.dialog.derivativesPlaceholder")}
                  onChange={(e) => updateField("derivatives", e.target.value)}
                />
              </div>
              <div>
                <label className="text-sm font-medium">{t("vocab.dialog.synonyms")}</label>
                <Textarea
                  data-testid="vocabulary-field-synonyms"
                  value={fields.synonyms}
                  maxLength={4000}
                  rows={3}
                  disabled={saving}
                  placeholder={t("vocab.dialog.synonymsPlaceholder")}
                  onChange={(e) => updateField("synonyms", e.target.value)}
                />
              </div>
            </div>
            {prefillHint && (
              <div
                data-testid="vocabulary-prefill-hint"
                className="text-xs text-muted-foreground"
              >
                {t("vocab.dialog.prefillDone")}
              </div>
            )}

            {mode === "edit" && card && (
              <div className="space-y-1">
                <div className="text-sm font-medium">{t("vocab.dialog.contexts")}</div>
                {contexts.length === 0 ? (
                  <div className="text-xs text-muted-foreground">
                    {t("vocab.dialog.noContexts")}
                  </div>
                ) : (
                  <div className="max-h-28 overflow-y-auto space-y-1 border rounded-md p-2">
                    {contexts.map((context) => (
                      <div
                        key={context.id}
                        data-testid="vocabulary-context-item"
                        data-context-id={context.id}
                        className="flex items-start gap-2 text-xs"
                      >
                        <span className="flex-1 break-words">{context.text}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 shrink-0"
                          data-testid="vocabulary-context-remove"
                          disabled={!!removingId || saving}
                          onClick={() => handleRemoveContext(context.id)}
                        >
                          <Trash2Icon className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="text-sm font-medium">
                {mode === "edit"
                  ? t("vocab.dialog.addContext")
                  : t("vocab.dialog.context")}
              </label>
              <Textarea
                data-testid="vocabulary-field-context"
                value={fields.newContext}
                maxLength={2000}
                rows={2}
                disabled={saving}
                placeholder={t("vocab.dialog.contextPlaceholder")}
                onChange={(e) => updateField("newContext", e.target.value)}
              />
            </div>
            <div>
              <label className="text-sm font-medium">
                {t("vocab.dialog.contextTranslation")}
              </label>
              <Textarea
                data-testid="vocabulary-field-context-translation"
                value={fields.newContextTranslation}
                maxLength={1000}
                rows={2}
                disabled={saving}
                onChange={(e) =>
                  updateField("newContextTranslation", e.target.value)
                }
              />
            </div>

            {error && (
              <div
                data-testid="vocabulary-form-error"
                role="alert"
                className="text-sm text-destructive"
              >
                {error}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              data-testid="vocabulary-cancel-button"
              disabled={saving || !!removingId}
              onClick={() => onOpenChange(false)}
            >
              {t("vocab.dialog.cancel")}
            </Button>
            <Button
              type="button"
              data-testid="vocabulary-save-button"
              disabled={saving || !!removingId}
              onClick={handleSave}
            >
              {saving ? t("vocab.dialog.saving") : t("vocab.dialog.save")}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
