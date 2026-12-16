import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { t } from "i18next";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Input,
  ScrollArea,
  toast,
} from "@renderer/components/ui";
import { AppSettingsProviderContext } from "@renderer/context";
import {
  buildSpellingPrompt,
  formatDueAt,
  isSpellable,
  statusLabel,
  vocabularyErrorText,
} from "@renderer/lib/vocabulary";
import { PencilIcon, Trash2Icon } from "lucide-react";

const STATUS_FILTERS: Array<"all" | VocabularyCardStatus> = [
  "all",
  "new",
  "learning",
  "review",
];

export function VocabularyCardList(props: {
  refreshKey: number;
  onEdit: (card: VocabularyCardType) => void;
  onDeleted?: (card: VocabularyCardType) => void;
}) {
  const { refreshKey, onEdit, onDeleted } = props;
  const { EnjoyApp } = useContext(AppSettingsProviderContext);
  const api = EnjoyApp.vocabularyCards;
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | VocabularyCardStatus>("all");
  const [cards, setCards] = useState<VocabularyCardType[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VocabularyCardType | null>(
    null
  );
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(searchInput.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(
    async (append: boolean) => {
      const seq = ++seqRef.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const res = await api.list({
          query,
          status,
          limit: 50,
          offset: 0,
        });
        if (seq !== seqRef.current) return;
        const rows = Array.isArray(res?.cards) ? res.cards : [];
        setCards(rows);
        setTotal(Number(res?.total) || 0);
        setError(null);
      } catch (err) {
        if (seq === seqRef.current) setError(vocabularyErrorText(err));
      } finally {
        if (seq === seqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [api, query, status]
  );

  useEffect(() => {
    load(false);
  }, [load, refreshKey]);

  const loadMore = async () => {
    if (loading || loadingMore || cards.length >= total) return;
    const seq = ++seqRef.current;
    setLoadingMore(true);
    try {
      const res = await api.list({
        query,
        status,
        limit: 50,
        offset: cards.length,
      });
      if (seq !== seqRef.current) return;
      const rows = Array.isArray(res?.cards) ? res.cards : [];
      setCards((prev) => {
        const seen = new Set(prev.map((card) => card.id));
        return [...prev, ...rows.filter((card) => !seen.has(card.id))];
      });
      setTotal(Number(res?.total) || 0);
      setError(null);
    } catch (err) {
      if (seq === seqRef.current) setError(vocabularyErrorText(err));
    } finally {
      if (seq === seqRef.current) setLoadingMore(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.remove(deleteTarget.id);
      const deleted = deleteTarget;
      setCards((prev) => prev.filter((card) => card.id !== deleted.id));
      setTotal((prev) => Math.max(0, prev - 1));
      setDeleteTarget(null);
      onDeleted?.(deleted);
      toast.success(t("vocab.toast.deleted"));
    } catch (err) {
      setDeleteError(vocabularyErrorText(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div data-testid="vocabulary-list-wrapper" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          data-testid="vocabulary-search"
          className="max-w-xs"
          value={searchInput}
          placeholder={t("vocab.list.searchPlaceholder")}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        <div className="flex items-center gap-1 flex-wrap">
          {STATUS_FILTERS.map((item) => (
            <Button
              key={item}
              type="button"
              size="sm"
              variant={status === item ? "default" : "secondary"}
              data-testid="vocabulary-status-filter"
              data-status={item}
              aria-pressed={status === item}
              onClick={() => setStatus(item)}
            >
              {item === "all" ? t("vocab.list.filterAll") : statusLabel(item)}
            </Button>
          ))}
        </div>
        <div className="ml-auto text-xs text-muted-foreground">
          {t("vocab.list.totalCount", { count: total })}
        </div>
      </div>

      {error && (
        <div
          data-testid="vocabulary-list-error"
          role="alert"
          className="text-sm text-destructive flex items-center gap-2"
        >
          {error}
          <Button size="sm" variant="secondary" onClick={() => load(false)}>
            {t("vocab.actions.retry")}
          </Button>
        </div>
      )}

      {loading ? (
        <div className="text-sm text-muted-foreground py-8 text-center">
          {t("vocab.loading")}
        </div>
      ) : cards.length === 0 ? (
        <div
          data-testid="vocabulary-list-empty"
          className="text-sm text-muted-foreground py-8 text-center"
        >
          {query || status !== "all"
            ? t("vocab.list.noMatch")
            : t("vocab.list.empty")}
        </div>
      ) : (
        <ScrollArea className="max-h-[calc(100vh-16rem)]">
          <div data-testid="vocabulary-list" className="space-y-2 pr-2">
            {cards.map((card) => {
              const prompt = buildSpellingPrompt(card);
              const spellable = isSpellable(prompt);
              return (
                <div
                  key={card.id}
                  data-testid="vocabulary-row"
                  data-id={card.id}
                  data-word={card.normalizedWord}
                  className="border rounded-lg p-3 flex items-start gap-3"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-base break-all">
                        {card.word}
                      </span>
                      <span
                        data-testid="vocabulary-row-status"
                        className="text-xs px-1.5 py-0.5 rounded bg-secondary text-secondary-foreground"
                      >
                        {statusLabel(card.status)}
                      </span>
                      {card.phonetic && (
                        <span className="text-xs text-muted-foreground font-code">
                          /{card.phonetic.replaceAll("/", "")}/
                        </span>
                      )}
                    </div>
                    {card.translation && (
                      <div
                        data-testid="vocabulary-row-translation"
                        className="text-sm text-muted-foreground mt-1 truncate"
                      >
                        {card.translation}
                      </div>
                    )}
                    <div className="text-xs text-muted-foreground mt-1 flex items-center gap-3 flex-wrap">
                      <span data-testid="vocabulary-row-context-count">
                        {t("vocab.list.contextCount", {
                          count: card.contexts.length,
                        })}
                      </span>
                      <span data-testid="vocabulary-row-due">
                        {formatDueAt(card.dueAt)}
                      </span>
                      {!spellable && (
                        <span
                          data-testid="vocabulary-row-spellable-hint"
                          className="text-amber-600"
                        >
                          {t("vocab.list.spellableHint")}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8"
                      data-testid="vocabulary-row-edit"
                      title={t("vocab.list.edit")}
                      onClick={() => onEdit(card)}
                    >
                      <PencilIcon className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8"
                      data-testid="vocabulary-row-delete"
                      title={t("vocab.list.delete")}
                      onClick={() => {
                        setDeleteError(null);
                        setDeleteTarget(card);
                      }}
                    >
                      <Trash2Icon className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              );
            })}
            {cards.length < total && (
              <div className="py-2 text-center">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid="vocabulary-load-more"
                  disabled={loadingMore}
                  onClick={loadMore}
                >
                  {loadingMore ? t("vocab.loading") : t("vocab.list.loadMore")}
                </Button>
              </div>
            )}
          </div>
        </ScrollArea>
      )}

      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("vocab.delete.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("vocab.delete.description", {
                word: deleteTarget?.word || "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && (
            <div className="text-sm text-destructive" role="alert">
              {deleteError}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel
              data-testid="vocabulary-delete-cancel"
              disabled={deleting}
            >
              {t("vocab.delete.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              data-testid="vocabulary-delete-confirm"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                confirmDelete();
              }}
            >
              {deleting ? t("vocab.delete.deleting") : t("vocab.delete.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
