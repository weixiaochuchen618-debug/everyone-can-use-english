/**
 * Coaching findings of one spoken sentence: the single sounds clearly enough off to be worth
 * working on in conversation. Rules and levels are D70; the sentence score and the word flag
 * (`comparePhones`) do not use them.
 */
import { opcodes } from './levenshtein'

export type FindingLevel = 'light' | 'balanced' | 'detailed'

/** A sound counts when the scorer did not accept it and both measures reach the level's limit. */
export const FINDING_RULES: Record<FindingLevel, { confidence: number; alignment: number }> = {
  light: { confidence: 0.9, alignment: -8 },
  balanced: { confidence: 0.5, alignment: -6 },
  detailed: { confidence: 0.5, alignment: -4 },
}
export const MAX_FINDINGS = 3

/** What `splitWords` counts as a word, keeping the original letters. */
const WORD = /\b[\w']+\b/g

const FUNCTION_WORDS = new Set(
  (
    'a an the to of and for you are was that can have or is it in on at as be he she we they his ' +
    'her my your do does did am were been has had will would could should with from but if so not no'
  ).split(' '),
)
/** Reduced vowels: people accept nearly anything the scorer hears there. */
const REDUCED = new Set(['ə', 'ɚ', 'ɝ', 'ʌ'])

/** One expected sound as the analysis reports it (`differences.phone_reports`). */
export interface SoundEvidence {
  expected: string
  heard: string
  confidence: number
  said?: boolean
  /** Forced-alignment score of the expected sound, 0 (fits best) down to -12. */
  alignment?: number
}

export interface SentenceEvidence {
  words: readonly string[]
  /** Per word, the expected sounds. */
  phones?: readonly (readonly string[])[]
  /** Per word; empty when the word came out exactly. */
  reports: readonly (readonly SoundEvidence[])[]
}

export interface Finding {
  /** Index of the word in the analyzed text. */
  position: number
  word: string
  /** How the word should sound. */
  ipa: string
  /** The sound to work on; '' when none stood out. */
  target: string
  at: 'start' | 'middle' | 'end'
  /** What came out in its place; '' when it was missing. */
  heard: string
  confidence: number
  alignment: number
  /**
   * Only on a corrected word that did not pass the level's rule: its sound is a weaker guess, or
   * no sound differed at all.
   */
  certainty?: 'possible' | 'none'
}

const excluded = (s: SoundEvidence): boolean =>
  REDUCED.has(s.expected) || ((s.expected === 'i' || s.expected === 'ɪ') && s.heard === 'eɪ')

/** Whether a sound counts as off under `rule`. */
const passes = (s: SoundEvidence, rule: { confidence: number; alignment: number }): boolean =>
  s.said === false &&
  s.alignment !== undefined &&
  s.alignment <= rule.alignment &&
  s.confidence >= rule.confidence &&
  !excluded(s)

/** The worst sound of one word that passes `rule`, as a finding. */
function worstSound(
  word: string,
  position: number,
  sounds: readonly SoundEvidence[],
  rule: { confidence: number; alignment: number },
): Finding | undefined {
  const worst = sounds
    .map((s, k) => ({ s, k }))
    .filter(({ s }) => passes(s, rule))
    .sort((a, b) => a.s.alignment! - b.s.alignment!)[0]
  if (!worst) return undefined
  const { s, k } = worst
  return {
    position,
    word,
    ipa: sounds.map((x) => x.expected).join(''),
    target: s.expected,
    at: k === 0 ? 'start' : k === sounds.length - 1 ? 'end' : 'middle',
    heard: s.heard,
    confidence: s.confidence,
    alignment: s.alignment!,
  }
}

const isFunctionWord = (word: string): boolean => FUNCTION_WORDS.has(word.toLowerCase())
const worstFirst = (a: Finding, b: Finding): number =>
  a.alignment - b.alignment || a.position - b.position

const levelFindings = (evidence: SentenceEvidence, level: FindingLevel): Finding[] =>
  evidence.words
    .flatMap((word, position) => {
      if (isFunctionWord(word)) return []
      return (
        worstSound(word, position, evidence.reports[position] ?? [], FINDING_RULES[level]) ?? []
      )
    })
    .sort(worstFirst)

/** The worst sound of each content word that passes the level's rule, worst first. */
export const pronunciationFindings = (evidence: SentenceEvidence, level: FindingLevel): Finding[] =>
  levelFindings(evidence, level).slice(0, MAX_FINDINGS)

/** The looser rule for a word the learner corrected: enough to suggest a sound, not to assert it. */
const POSSIBLE_RULE = { confidence: 0, alignment: -4 }
const CERTAINTY_ORDER = { passed: 0, possible: 1, none: 2 }

/**
 * A try whose sounds fit the audio worse than this on average is not the word (silence, noise,
 * something else). The phone error rate cannot tell: on its own a short word said well is often
 * heard with most of its sounds changed.
 */
const NOT_THE_WORD = -3.3

/**
 * Whether a second try at a marked word came through, judged by the rule that marked it: the same
 * sound must not pass it again. With no `target`, no sound of the word may. `reports` is the
 * analysis of the try; a word that came out exactly has none.
 */
export function cameThrough(
  reports: SentenceEvidence['reports'],
  { target, certainty }: Pick<Finding, 'target' | 'certainty'>,
  level: FindingLevel,
): boolean {
  const sounds = reports.flat()
  const fit = sounds.reduce((sum, s) => sum + (s.alignment ?? 0), 0) / (sounds.length || 1)
  if (fit < NOT_THE_WORD) return false
  const rule = certainty === 'possible' ? POSSIBLE_RULE : FINDING_RULES[level]
  return !sounds.some((s) => (!target || s.expected === target) && passes(s, rule))
}

/**
 * Findings for a text the learner typed over the transcript. Every word they changed gets one,
 * whether or not a sound passes the level's rule, because they have told us the recognizer heard
 * something else there. Changed words come first, then what the level's rule finds elsewhere.
 */
export function correctedFindings(
  evidence: SentenceEvidence,
  transcript: readonly string[],
  level: FindingLevel,
): Finding[] {
  const changed = changedWords(transcript, evidence.words)
  const content = changed.filter((p) => !isFunctionWord(evidence.words[p]!))
  const corrected = (content.length ? content : changed)
    .flatMap((position): Finding[] => {
      const word = evidence.words[position]!
      const sounds = evidence.reports[position] ?? []
      const passed = worstSound(word, position, sounds, FINDING_RULES[level])
      if (passed) return [passed]
      const possible = worstSound(word, position, sounds, POSSIBLE_RULE)
      if (possible) return [{ ...possible, certainty: 'possible' }]
      const ipa = (
        sounds.length ? sounds.map((s) => s.expected) : evidence.phones?.[position]
      )?.join('')
      if (!ipa) return []
      return [
        {
          position,
          word,
          ipa,
          target: '',
          at: 'start',
          heard: '',
          confidence: 0,
          alignment: 0,
          certainty: 'none',
        },
      ]
    })
    .sort(
      (a, b) =>
        CERTAINTY_ORDER[a.certainty ?? 'passed'] - CERTAINTY_ORDER[b.certainty ?? 'passed'] ||
        worstFirst(a, b),
    )
  const elsewhere = levelFindings(evidence, level).filter((f) => !changed.includes(f.position))
  return [...corrected, ...elsewhere].slice(0, MAX_FINDINGS)
}

/** Positions in `corrected` whose word the transcript did not have there. */
function changedWords(transcript: readonly string[], corrected: readonly string[]): number[] {
  const lower = (words: readonly string[]) => words.map((w) => w.toLowerCase())
  return opcodes(lower(transcript), lower(corrected)).flatMap(([tag, , , j1, j2]) =>
    tag === 'replace' || tag === 'insert' ? Array.from({ length: j2 - j1 }, (_, k) => j1 + k) : [],
  )
}

const MISMATCH_RATE = 0.7
const MISMATCH_MARGIN = 0.2

/**
 * Whether a text the learner typed over the transcript can be what was recorded. Both rates are
 * phone error rates of the same recording; without the transcript's, only the first limit applies.
 */
export const textMatchesAudio = (rate: number, transcriptRate = 0): boolean =>
  !(rate > MISMATCH_RATE && rate > transcriptRate + MISMATCH_MARGIN)

/** For each word of `corrected` that stands where the transcript had something else: what that was. */
export function replacedWords(
  transcript: readonly string[],
  corrected: readonly string[],
): Map<number, string> {
  const replaced = new Map<number, string>()
  for (const [tag, i1, i2, j1, j2] of opcodes([...transcript], [...corrected])) {
    if (tag !== 'replace') continue
    // Word for word where the counts match; otherwise the whole stretch stood for each word.
    for (let k = 0; k < j2 - j1; k++)
      replaced.set(
        j1 + k,
        i2 - i1 === j2 - j1 ? transcript[i1 + k]! : transcript.slice(i1, i2).join(' '),
      )
  }
  return replaced
}

/** The words of `text` the analysis counts, with where each sits, in `position` order. */
export const wordSpans = (text: string): { word: string; start: number; end: number }[] =>
  [...text.matchAll(WORD)].map((m) => ({
    word: m[0],
    start: m.index,
    end: m.index + m[0].length,
  }))
