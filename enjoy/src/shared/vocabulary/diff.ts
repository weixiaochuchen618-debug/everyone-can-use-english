import { normalizeSpelling } from "./normalize";

export type SpellingDiffOp = {
  type: "equal" | "missing" | "extra" | "wrong";
  expected?: string;
  actual?: string;
};

/**
 * Character-level edit script from the user's input to the expected spelling.
 * - missing: expected has a character the input lacks
 * - extra: input has an extra character
 * - wrong: same position, different character
 */
export function diffSpelling(
  input: string,
  expected: string
): SpellingDiffOp[] {
  const a = normalizeSpelling(input);
  const b = normalizeSpelling(expected);
  const m = a.length;
  const n = b.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0)
  );
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        dp[i][j] = Math.min(
          dp[i - 1][j - 1] + 1, // wrong
          dp[i][j - 1] + 1, // missing expected char
          dp[i - 1][j] + 1 // extra input char
        );
      }
    }
  }

  const ops: SpellingDiffOp[] = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (
      i > 0 &&
      j > 0 &&
      a[i - 1] === b[j - 1] &&
      dp[i][j] === dp[i - 1][j - 1]
    ) {
      ops.push({ type: "equal", expected: b[j - 1], actual: a[i - 1] });
      i--;
      j--;
    } else if (
      i > 0 &&
      j > 0 &&
      dp[i][j] === dp[i - 1][j - 1] + 1
    ) {
      ops.push({ type: "wrong", expected: b[j - 1], actual: a[i - 1] });
      i--;
      j--;
    } else if (j > 0 && dp[i][j] === dp[i][j - 1] + 1) {
      ops.push({ type: "missing", expected: b[j - 1] });
      j--;
    } else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      ops.push({ type: "extra", actual: a[i - 1] });
      i--;
    } else {
      // Should never happen; avoid an infinite loop on unexpected state.
      if (j > 0) {
        ops.push({ type: "missing", expected: b[j - 1] });
        j--;
      } else if (i > 0) {
        ops.push({ type: "extra", actual: a[i - 1] });
        i--;
      }
    }
  }
  ops.reverse();

  const merged: SpellingDiffOp[] = [];
  for (const op of ops) {
    const last = merged[merged.length - 1];
    if (last && last.type === op.type) {
      last.expected = (last.expected || "") + (op.expected || "");
      last.actual = (last.actual || "") + (op.actual || "");
    } else {
      merged.push({ ...op });
    }
  }
  return merged;
}
