/** Where each word of a known text is spoken, from the phone model's forced alignment. */
import { splitWords, type PhoneRecognition } from './compare'
import { alignPhones } from './phone-align'
import type { WordPhones } from './phonemizer'

/** The phone model fires a little early: the typical offset against hand-checked timing (ENGC-127). */
const START_OFFSET = 0.04
const END_OFFSET = 0.02

export interface TimedWord {
  text: string
  /** Seconds. */
  start: number
  end: number
}

/**
 * Times the whitespace-separated words of `text`. `phonemes` is the phonemizer's output for the
 * same text; a token such as `well-known` takes all of its words' phones, and punctuation alone
 * gets no time. Returns null when the audio is too short to hold the text.
 */
export function wordTimings(
  recognition: PhoneRecognition,
  text: string,
  phonemes: readonly WordPhones[],
  seconds: number,
): TimedWord[] | null {
  let next = 0
  const tokens = text
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => {
      const count = splitWords(token).length
      const phones = phonemes.slice(next, next + count).flatMap((w) => w.phones)
      next += count
      return { token, phones }
    })
  const alignment = alignPhones(
    recognition,
    tokens.map((t) => t.phones),
  )
  if (!alignment.span) return null
  const aligned = tokens.flatMap(({ token }, i) => {
    const word = alignment.words[i]
    return word ? [{ token, word }] : []
  })
  const frame = seconds / recognition.frames
  const shortest = Math.min(frame, seconds / Math.max(1, aligned.length))
  let previous = 0
  return aligned.map(({ token, word }, i) => {
    // Room is kept for the words that follow.
    const latest = seconds - (aligned.length - i) * shortest
    const start = Math.max(previous, Math.min(latest, word.start * frame + START_OFFSET))
    const end = Math.max(
      start + shortest,
      Math.min(latest + shortest, word.end * frame + END_OFFSET),
    )
    previous = end
    return { text: token, start, end }
  })
}
