import type { EngclawAssessmentType } from "@renderer/hooks";

export type EngclawErrorType = "mispronunciation" | "omission" | "insertion";

export type EngclawViewPhone = {
  symbol: string;
  ok: boolean;
  heard?: string;
};

export type EngclawViewWord = {
  key: string;
  word: string;
  phones: EngclawViewPhone[];
  errorType: EngclawErrorType | null;
  startSample?: number;
  endSample?: number;
  occurrence: number;
  rawError?: any;
};

export type EngclawViewIssue = {
  word: string;
  type: EngclawErrorType;
  text: string;
};

export type EngclawViewModel = {
  words: EngclawViewWord[];
  counts: Record<EngclawErrorType, number>;
  total: number;
  accuracy: number;
  fluency: number;
  completeness: number;
  issues: EngclawViewIssue[];
};

type RawPhone = {
  expected?: string;
  heard?: string;
  confidence?: number;
  said?: boolean;
};

const clamp = (n: number, lo = 0, hi = 100) =>
  Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : 0));

const round1 = (n: number) => Math.round(n * 10) / 10;

const normToken = (word: string) =>
  (word || "")
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[^a-z' ]+/g, "")
    .trim();

const tokenize = (text: string) => normToken(text).split(/\s+/).filter(Boolean);

// ASR often expands contractions ("I'm" -> "I am"), while the phonemizer keeps
// them contracted. Canonicalize both sides so this is not misreported as an
// omission plus extra words.
const CONTRACTIONS: Record<string, string> = {
  "i am": "i'm",
  "you are": "you're",
  "we are": "we're",
  "they are": "they're",
  "i will": "i'll",
  "you will": "you'll",
  "we will": "we'll",
  "they will": "they'll",
  "it will": "it'll",
  "i have": "i've",
  "you have": "you've",
  "we have": "we've",
  "they have": "they've",
  "i would": "i'd",
  "you would": "you'd",
  "we would": "we'd",
  "they would": "they'd",
  "i had": "i'd",
  "you had": "you'd",
  "we had": "we'd",
  "they had": "they'd",
  "do not": "don't",
  "does not": "doesn't",
  "did not": "didn't",
  "is not": "isn't",
  "are not": "aren't",
  "was not": "wasn't",
  "were not": "weren't",
  "have not": "haven't",
  "has not": "hasn't",
  "had not": "hadn't",
  "will not": "won't",
  "would not": "wouldn't",
  "cannot": "can't",
  "can not": "can't",
  "could not": "couldn't",
  "should not": "shouldn't",
  "must not": "mustn't",
  "it is": "it's",
  "that is": "that's",
  "there is": "there's",
  "he is": "he's",
  "she is": "she's",
  "what is": "what's",
  "let us": "let's",
};

const canonicalizeTokens = (tokens: string[]) => {
  const result: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const pair = tokens[i + 1] ? `${tokens[i]} ${tokens[i + 1]}` : "";
    if (pair && CONTRACTIONS[pair]) {
      result.push(CONTRACTIONS[pair]);
      i++;
    } else {
      result.push(tokens[i]);
    }
  }
  return result;
};

const PHONE_HINTS: Record<string, string> = {
  "θ": "舌尖轻放在上下齿之间送气",
  "ð": "舌尖轻放在上下齿之间，声带振动",
  "ɪɹ": "卷舌音 /ɹ/ 不要省略",
  "ɹ": "舌尖向上腭后部卷起",
  "j": "/j/ 要从 /i/ 滑向后一个元音",
  "u": "圆唇发 /u/，不要读成鼻音",
  "w": "双唇收圆，再滑向后面的元音",
  "v": "上齿轻咬下唇",
  "æ": "嘴张大，舌位靠前",
  "ŋ": "舌根抵住软腭发鼻音",
  "ɚ": "儿化音要卷舌",
  "ɝ": "重读儿化音要卷舌",
  "l": "舌尖抵住上齿龈",
  "n": "舌尖抵住上齿龈，气流从鼻腔出",
};

const buildPhones = (
  symbols: string[],
  reports: RawPhone[],
  options: { forceMismatch?: boolean } = {}
): EngclawViewPhone[] => {
  const phones: EngclawViewPhone[] = symbols.map((symbol) => ({
    symbol,
    ok: true,
  }));
  let cursor = 0;
  for (const rep of reports || []) {
    const expected = rep?.expected || "";
    if (!expected) continue;
    let idx = -1;
    for (let j = cursor; j < phones.length; j++) {
      if (phones[j].symbol === expected) {
        idx = j;
        break;
      }
    }
    if (idx < 0) {
      for (let j = 0; j < cursor && j < phones.length; j++) {
        if (phones[j].symbol === expected) {
          idx = j;
          break;
        }
      }
    }
    if (idx < 0) continue;
    cursor = idx + 1;
    const heard = rep.heard ?? "";
    const mismatched =
      rep.said === false ||
      (rep.said === undefined && rep.heard !== undefined && heard !== expected);
    if (mismatched) {
      phones[idx].ok = false;
      phones[idx].heard = heard;
    }
  }
  if (options.forceMismatch && phones.length && phones.every((p) => p.ok)) {
    // An error was reported for the word but there is no per-phone report.
    phones[0].ok = false;
    phones[0].heard = "";
  }
  return phones;
};

/**
 * Word-level diff between reference words and the display transcript.
 * Returns operations in reading order:
 *   { op: "keep", refIndex } | { op: "omit", refIndex } | { op: "insert", token }
 */
const diffWords = (ref: string[], hyp: string[]) => {
  const n = ref.length;
  const m = hyp.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0)
  );
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] =
        ref[i] === hyp[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops: Array<
    { op: "keep"; refIndex: number } | { op: "omit"; refIndex: number } | { op: "insert"; token: string }
  > = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && ref[i] === hyp[j]) {
      ops.push({ op: "keep", refIndex: i });
      i++;
      j++;
    } else if (j < m && (i === n || dp[i][j + 1] >= dp[i + 1][j])) {
      ops.push({ op: "insert", token: hyp[j] });
      j++;
    } else {
      ops.push({ op: "omit", refIndex: i });
      i++;
    }
  }
  return ops;
};

const describeIssues = (words: EngclawViewWord[]): EngclawViewIssue[] => {
  const issues: EngclawViewIssue[] = [];
  for (const item of words) {
    if (!item.errorType) continue;
    if (item.errorType === "insertion") {
      issues.push({ word: item.word, type: "insertion", text: "多读了这个词" });
      continue;
    }
    if (item.errorType === "omission") {
      issues.push({ word: item.word, type: "omission", text: "漏读了这个词" });
      continue;
    }
    const bad = item.phones.filter((p) => !p.ok);
    if (bad.length === 0 && item.rawError) {
      const expected = item.rawError.expected || "";
      const actual = item.rawError.actual || item.rawError.actual_word || "";
      const text =
        expected || actual
          ? `/${expected}/ 读成了 ${actual ? `/${actual}/` : "（未读出）"}`
          : "发音不准确";
      issues.push({ word: item.word, type: "mispronunciation", text });
      continue;
    }
    if (bad.length === 0) {
      issues.push({ word: item.word, type: "mispronunciation", text: "发音不准确" });
      continue;
    }
    const parts: string[] = [];
    const hints: string[] = [];
    for (const phone of bad) {
      if (!phone.heard) {
        parts.push(`/${phone.symbol}/ 漏读了`);
      } else {
        parts.push(`/${phone.symbol}/ 读成了 /${phone.heard}/`);
        const hint = PHONE_HINTS[phone.symbol];
        if (hint && !hints.includes(hint)) hints.push(hint);
      }
    }
    const text =
      parts.join("，") + (hints.length ? `（${hints.join("；")}）` : "");
    issues.push({ word: item.word, type: "mispronunciation", text });
  }
  return issues;
};

export const buildEngclawViewModel = (
  assessment: EngclawAssessmentType
): EngclawViewModel => {
  const result: any = assessment.result || {};
  const diff: any = result.differences || {};
  const refWords: string[] = Array.isArray(diff.expected_words)
    ? diff.expected_words
    : [];
  const expectedPhones: string[][] = Array.isArray(diff.expected_phones)
    ? diff.expected_phones
    : [];
  const phoneReports: RawPhone[][] = Array.isArray(diff.phone_reports)
    ? diff.phone_reports
    : [];
  const errors: any[] = Array.isArray(diff.errors) ? diff.errors : [];
  const spans: any[] = Array.isArray(result.word_audio_spans)
    ? result.word_audio_spans
    : [];
  const transcript: string =
    result.transcribe || diff.transcribe || (assessment as any).transcribe || "";

  const errorByPosition = new Map<number, any>();
  const errorByWord = new Map<string, any>();
  for (const err of errors) {
    if (typeof err?.position === "number" && !errorByPosition.has(err.position)) {
      errorByPosition.set(err.position, err);
    }
    const key = normToken(err?.word || "");
    if (key && !errorByWord.has(key)) errorByWord.set(key, err);
  }

  const refModel = refWords.map((word, index) => {
    const reports = phoneReports[index] || [];
    const symbols = Array.isArray(expectedPhones[index])
      ? expectedPhones[index]
      : reports.map((r) => r.expected || "").filter(Boolean);
    const err = errorByPosition.get(index) || errorByWord.get(normToken(word));
    const badFromReports = reports.some((r) => r.said === false);
    const phoneMismatch = reports.some((r) => r.said === false);
    const phones = buildPhones(symbols, reports, {
      forceMismatch: Boolean(err) && !phoneMismatch,
    });
    const hasPhoneError = Boolean(err) || badFromReports;
    return {
      word,
      phones,
      hasPhoneError,
      rawError: err,
    };
  });

  const refTokens = canonicalizeTokens(refWords.map((w) => normToken(w)));
  const hypTokens = canonicalizeTokens(tokenize(transcript));
  const ops = refTokens.length
    ? diffWords(refTokens, hypTokens)
    : refTokens.length === 0 && hypTokens.length
      ? hypTokens.map((token) => ({ op: "insert" as const, token }))
      : [];

  const occurrenceCount = new Map<string, number>();
  const words: EngclawViewWord[] = [];
  const consumeWord = (index: number, omitted: boolean) => {
    const base = refModel[index];
    const key = normToken(base.word) || base.word;
    const occurrence = occurrenceCount.get(key) || 0;
    occurrenceCount.set(key, occurrence + 1);
    let errorType: EngclawErrorType | null = null;
    if (base.hasPhoneError) errorType = "mispronunciation";
    else if (omitted) errorType = "omission";
    const span = spans[index];
    const startSample =
      Array.isArray(span) && typeof span[0] === "number" ? span[0] : undefined;
    const endSample =
      Array.isArray(span) && typeof span[1] === "number" ? span[1] : undefined;
    words.push({
      key: `word-${index}`,
      word: base.word,
      phones: base.phones,
      errorType,
      startSample,
      endSample,
      occurrence,
      rawError: base.rawError,
    });
  };

  let refIndex = 0;
  for (const op of ops) {
    if (op.op === "insert") {
      const token = op.token;
      if (!token) continue;
      words.push({
        key: `insert-${words.length}`,
        word: token,
        phones: [],
        errorType: "insertion",
        occurrence: 0,
      });
      continue;
    }
    consumeWord(op.refIndex, op.op === "omit");
    refIndex = op.refIndex + 1;
  }
  // Include any trailing reference words if diff skipped them (defensive).
  while (refIndex < refModel.length) {
    consumeWord(refIndex, false);
    refIndex++;
  }

  const counts: Record<EngclawErrorType, number> = {
    mispronunciation: 0,
    omission: 0,
    insertion: 0,
  };
  for (const w of words) {
    if (w.errorType) counts[w.errorType]++;
  }

  const total = round1(clamp(Number(assessment.score) || 0));
  const rawPer = Number((assessment as any).phonemeErrorRate);
  const per = Number.isFinite(rawPer) ? (rawPer > 1 ? rawPer / 100 : rawPer) : 0;
  const accuracy = round1(clamp((1 - per) * 100));
  // Completeness reflects reference words that were actually spoken. Using
  // the word alignment above avoids ASR contraction/spelling noise in the
  // engine's raw WER (e.g. "I'm" transcribed as "I am").
  const completeness = round1(
    clamp(
      (1 - counts.omission / Math.max(1, refModel.length)) * 100
    )
  );
  const fluency = round1(clamp(Number((assessment as any).pace) || 0));

  return {
    words,
    counts,
    total,
    accuracy,
    fluency,
    completeness,
    issues: describeIssues(words),
  };
};
