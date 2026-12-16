import { useContext, useEffect, useRef } from "react";
import Mark from "mark.js";
import { AppSettingsProviderContext } from "@renderer/context";

const WORD_PATTERN = /[\p{L}]+(?:['’\-][\p{L}]+)*/gu;

type Token =
  | { type: "text"; value: string }
  | { type: "word"; value: string };

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let lastIndex = 0;
  const regex = new RegExp(WORD_PATTERN.source, WORD_PATTERN.flags);
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }
    tokens.push({ type: "word", value: match[0] });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    tokens.push({ type: "text", value: text.slice(lastIndex) });
  }
  return tokens;
}

/**
 * Renders text with every word clickable: clicking a word opens the global
 * lookup popup (with its Add to vocabulary button). Used in review card
 * examples and English definitions so unknown words can be collected while
 * reviewing.
 */
export function LookupText(props: {
  text: string;
  highlightWord?: string | null;
  context?: string | null;
  className?: string;
}) {
  const { text, highlightWord, context, className } = props;
  const { EnjoyApp } = useContext(AppSettingsProviderContext);
  const containerRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !highlightWord || !highlightWord.trim()) return;
    const mark = new Mark(container);
    try {
      mark.mark([highlightWord], {
        separateWordSearch: false,
        caseSensitive: false,
        acrossElements: true,
      });
    } catch {}
    return () => {
      try {
        mark.unmark();
      } catch {}
    };
  }, [text, highlightWord]);

  const handleClick = (event: React.MouseEvent<HTMLSpanElement>) => {
    const target = (event.target as Element | null)?.closest?.(
      "[data-lookup-word]"
    ) as HTMLElement | null;
    if (!target) return;
    const word = (target.getAttribute("data-lookup-word") || "").trim();
    if (!word) return;
    event.stopPropagation();
    const lookupContext = String(context ?? text ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 2000);
    const rect = target.getBoundingClientRect();
    EnjoyApp.lookup(word, lookupContext, {
      x: rect.left,
      y: rect.bottom,
    });
  };

  const tokens = tokenize(String(text || ""));
  return (
    <span
      ref={containerRef}
      data-testid="vocabulary-lookup-text"
      className={className}
      onClick={handleClick}
    >
      {tokens.map((token, index) =>
        token.type === "word" ? (
          <span
            key={index}
            data-lookup-word={token.value}
            className="cursor-pointer hover:underline decoration-dotted underline-offset-2"
          >
            {token.value}
          </span>
        ) : (
          token.value
        )
      )}
    </span>
  );
}
