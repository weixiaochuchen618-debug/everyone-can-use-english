import { useEffect, useState, useContext, useRef } from "react";
import { DictProviderContext, ThemeProviderContext } from "@/renderer/context";
import Frame, { useFrame } from "react-frame-component";
import {
  createDictResourceUrl,
  dictMimeType,
  DictDefinitionNormalizer,
} from "@renderer/lib/dict";
import { LoaderSpin } from "@renderer/components";
import { t } from "i18next";
import debounce from "lodash/debounce";

type NormalizedCacheEntry = {
  html: string;
  scripts: string[];
  normalizer: DictDefinitionNormalizer;
};

const NORMALIZE_CACHE_LIMIT = 20;
const normalizeCache = new Map<string, NormalizedCacheEntry>();

const getCachedNormalized = (key: string) => {
  const hit = normalizeCache.get(key);
  if (!hit) return null;
  // Refresh LRU position.
  normalizeCache.delete(key);
  normalizeCache.set(key, hit);
  return hit;
};

const setCachedNormalized = (key: string, entry: NormalizedCacheEntry) => {
  const previous = normalizeCache.get(key);
  if (previous) {
    normalizeCache.delete(key);
    if (previous.normalizer !== entry.normalizer) {
      previous.normalizer.revoke();
    }
  }
  normalizeCache.set(key, entry);

  while (normalizeCache.size > NORMALIZE_CACHE_LIMIT) {
    const oldestKey = normalizeCache.keys().next().value as string | undefined;
    if (oldestKey === undefined) break;
    const oldest = normalizeCache.get(oldestKey);
    normalizeCache.delete(oldestKey);
    oldest?.normalizer.revoke();
  }
};

export function DictLookupResult({
  word,
  autoHeight,
  onJump,
}: {
  word: string;
  autoHeight?: boolean;
  onJump?: (v: string) => void;
}) {
  const { colorScheme } = useContext(ThemeProviderContext);
  const initialContent = `<!DOCTYPE html><html class=${colorScheme}><head></head><body></body></html>`;
  const { currentDict, lookup } = useContext(DictProviderContext);
  const [definition, setDefinition] = useState("");
  const [looking, setLooking] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState(false);
  const [height, setHeight] = useState<number>();

  useEffect(() => {
    if (!currentDict || !word) return;

    let cancelled = false;
    setLooking(true);
    setNotFound(false);
    setError(false);
    setDefinition("");
    if (autoHeight) setHeight(0);

    const _word = word.trim().indexOf(" ") > -1 ? word : word.toLowerCase();

    lookup(_word, currentDict)
      .then((result) => {
        if (cancelled) return;
        if (!result) {
          setNotFound(true);
        } else {
          setDefinition(result);
        }
      })
      .catch(() => {
        if (!cancelled) setError(true);
      })
      .finally(() => {
        if (!cancelled) setLooking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [currentDict, word]);

  function handleResize(h: number) {
    setHeight(h);
  }

  if (looking) {
    return (
      <div className="text-center">
        <LoaderSpin />
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-sm font-serif text-destructive py-2 text-center">
        - {"Lookup Error"} -
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="text-sm font-serif text-muted-foreground py-2 text-center">
        - {t("noResultsFound")} -
      </div>
    );
  }

  return (
    <Frame
      initialContent={initialContent}
      mountTarget="body"
      style={{ minHeight: autoHeight ? `${height}px` : "100%" }}
    >
      <DictLookupResultInner
        text={definition}
        cacheKey={`${currentDict?.value ?? ""}\u0000${word}`}
        onJump={onJump}
        autoHeight={autoHeight}
        onResize={handleResize}
      />
    </Frame>
  );
}

export const DictLookupResultInner = ({
  text,
  cacheKey,
  onJump,
  onResize,
  autoHeight,
}: {
  text: string;
  cacheKey?: string;
  autoHeight: boolean;
  onJump?: (v: string) => void;
  onResize?: (v: number) => void;
}) => {
  const { currentDict, getResource } = useContext(DictProviderContext);
  const { document: innerDocument } = useFrame();
  const [html, setHtml] = useState("");
  const [scripts, setScripts] = useState<string[]>([]);
  const [pendingJump, setPendingJump] = useState<{
    hash: string;
    nonce: number;
  } | null>(null);

  const getResourceRef = useRef(getResource);
  const currentDictRef = useRef(currentDict);
  const onJumpRef = useRef(onJump);
  const onResizeRef = useRef(onResize);
  getResourceRef.current = getResource;
  currentDictRef.current = currentDict;
  onJumpRef.current = onJump;
  onResizeRef.current = onResize;

  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioCleanupRef = useRef<(() => void) | null>(null);

  const stopActiveAudio = () => {
    try {
      activeAudioRef.current?.pause();
    } catch {}
    activeAudioCleanupRef.current?.();
    activeAudioRef.current = null;
    activeAudioCleanupRef.current = null;
  };
  const stopActiveAudioRef = useRef(stopActiveAudio);
  stopActiveAudioRef.current = stopActiveAudio;

  const handlePlayAudio = async (event: Event, audioEl: Element) => {
    event.preventDefault();
    event.stopPropagation();

    const key =
      audioEl.getAttribute("data-source") ||
      audioEl.getAttribute("data-src-mp3") ||
      (() => {
        const href = audioEl.getAttribute("href") || "";
        return href.startsWith("sound://") ? href.substring(8) : "";
      })();
    if (!key) return;

    try {
      const data = await getResourceRef.current(key, currentDictRef.current);
      if (!data) return;

      const url = createDictResourceUrl(data, dictMimeType(key));
      if (!url) return;

      stopActiveAudioRef.current();

      const audio = new Audio(url);
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        audio.removeEventListener("ended", cleanup);
        audio.removeEventListener("error", cleanup);
        URL.revokeObjectURL(url);
        if (activeAudioRef.current === audio) activeAudioRef.current = null;
        if (activeAudioCleanupRef.current === cleanup) {
          activeAudioCleanupRef.current = null;
        }
      };

      activeAudioRef.current = audio;
      activeAudioCleanupRef.current = cleanup;
      audio.addEventListener("ended", cleanup);
      audio.addEventListener("error", cleanup);

      const playResult = await audio.play().catch(() => false);
      if (playResult === false) cleanup();
    } catch {}
  };

  const handleJump = (event: Event, jumpEl: Element) => {
    event.preventDefault();
    event.stopPropagation();
    const word = jumpEl.getAttribute("data-word");
    if (!word) return;
    onJumpRef.current?.(word);
    setPendingJump({
      hash: jumpEl.getAttribute("data-hash") || "",
      nonce: Date.now(),
    });
  };

  const handlersRef = useRef<{
    play: (event: Event, el: Element) => void;
    jump: (event: Event, el: Element) => void;
  }>({ play: () => {}, jump: () => {} });
  handlersRef.current = {
    play: (event, el) => {
      void handlePlayAudio(event, el);
    },
    jump: handleJump,
  };

  // Normalize entry HTML (cached per dict + word). Normalizer lives inside the
  // effect, and its blob URLs are owned by the cache entry.
  const effectiveCacheKey = cacheKey ?? text;
  useEffect(() => {
    if (!text || !currentDict) {
      setHtml("");
      setScripts([]);
      return;
    }

    const cached = getCachedNormalized(effectiveCacheKey);
    if (cached) {
      setHtml(cached.html);
      setScripts(cached.scripts);
      return;
    }

    let cancelled = false;
    const normalizer = new DictDefinitionNormalizer({
      onReadResource: (key: string) =>
        getResourceRef.current(key, currentDictRef.current),
    });

    normalizer
      .normalize(text)
      .then((result) => {
        if (cancelled) {
          normalizer.revoke();
          return;
        }
        setCachedNormalized(effectiveCacheKey, {
          html: result.html,
          scripts: result.scripts,
          normalizer,
        });
        setHtml(result.html);
        setScripts(result.scripts);
      })
      .catch(() => {
        normalizer.revoke();
        if (!cancelled) {
          setHtml("");
          setScripts([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [text, effectiveCacheKey, currentDict]);

  // Inject dictionary scripts only after the normalized HTML has been
  // committed to the iframe (so styles are already applied and the DOM exists).
  useEffect(() => {
    if (!innerDocument || !html || scripts.length === 0) return;

    let cancelled = false;
    const run = async () => {
      for (const url of scripts) {
        if (cancelled) return;
        await new Promise<void>((resolve) => {
          if (cancelled) {
            resolve();
            return;
          }
          const script = innerDocument.createElement("script");
          script.src = url;
          script.async = true;

          let settled = false;
          let timer: ReturnType<typeof setTimeout> | undefined;
          const finish = () => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            script.onload = null;
            script.onerror = null;
            script.remove();
            resolve();
          };
          timer = setTimeout(finish, 5000);
          script.onload = finish;
          script.onerror = finish;
          (innerDocument.body || innerDocument.head).appendChild(script);
        });
      }
    };
    void run();

    return () => {
      cancelled = true;
    };
  }, [innerDocument, html, scripts]);

  // Delegated click handling survives dictionary scripts mutating the DOM.
  useEffect(() => {
    if (!innerDocument) return;

    const onClick = (event: Event) => {
      const target = event.target as Element | null;
      if (!target || typeof target.closest !== "function") return;

      const audioEl = target.closest("[data-type='audio']");
      if (audioEl) {
        handlersRef.current.play(event, audioEl);
        return;
      }

      const jumpEl = target.closest("[data-type='jump']");
      if (jumpEl) handlersRef.current.jump(event, jumpEl);
    };

    innerDocument.addEventListener("click", onClick);
    return () => {
      innerDocument.removeEventListener("click", onClick);
    };
  }, [innerDocument]);

  // Scroll to the jump target hash after the new entry HTML is mounted.
  useEffect(() => {
    if (!pendingJump || !html || !innerDocument) return;
    const { hash, nonce } = pendingJump;
    const timer = setTimeout(() => {
      if (hash) {
        const anchors = innerDocument.querySelectorAll("a[name]");
        const target = Array.from(anchors).find(
          (anchor) => anchor.getAttribute("name") === hash
        );
        target?.scrollIntoView();
      }
      setPendingJump((current) =>
        current && current.nonce === nonce ? null : current
      );
    }, 200);
    return () => clearTimeout(timer);
  }, [pendingJump, html, innerDocument]);

  // Auto-height observer.
  useEffect(() => {
    if (!autoHeight || !innerDocument) return;
    const root = innerDocument.getElementById("inner-dict");
    if (!root) return;

    const update = debounce((h: number) => {
      onResizeRef.current?.(h);
    }, 100);
    let rafId = 0;
    const resizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const htmlEl = innerDocument.getElementsByTagName("html")[0];
        update(htmlEl ? htmlEl.scrollHeight : root.scrollHeight);
      });
    });
    resizeObserver.observe(root);
    const htmlEl = innerDocument.getElementsByTagName("html")[0];
    if (htmlEl) update(htmlEl.scrollHeight);

    return () => {
      resizeObserver.disconnect();
      cancelAnimationFrame(rafId);
      update.cancel();
    };
  }, [autoHeight, innerDocument, html]);

  useEffect(() => {
    return () => {
      stopActiveAudioRef.current();
    };
  }, []);

  return <div id="inner-dict" dangerouslySetInnerHTML={{ __html: html }} />;
};
