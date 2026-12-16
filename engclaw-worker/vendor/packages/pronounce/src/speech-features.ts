/**
 * The inputs of the trained score (D34): what the phone model says about a recording, on its own
 * and next to the reference voice. Everything that depends on length or on DTW is measured from
 * the first to the last aligned phone, so silence around the speech changes nothing.
 */
import type { PhoneComparison, PhoneRecognition, WordReport } from './compare'
import { alignPhones, type PhoneAlignment } from './phone-align'
import { sequenceDistance } from './score'

/** Frames kept on each side of the speech for the distance (0.1 s). */
const MARGIN = 5

export interface SpeechFeatures {
  phoneErrorRate: number
  /** Alignment scores of the expected phones, averaged over words (0 = every phone fits). */
  alignmentMean: number
  alignmentMin: number
  /** Share of each word's expected phones counted as wrong, averaged over words. */
  editMean: number
  flaggedShare: number
  /** DTW distance between the posteriors of the recording and of the reference voice. */
  posteriorDistance: number
  /** The same on square-rooted posteriors, which gives unlikely phones more say. */
  posteriorDistanceRoot: number
  /** Log of the speech's length against the reference's: above 0 means slower. */
  logLength: number
}

export interface SpeechFeatureInput {
  said: PhoneRecognition
  reference: PhoneRecognition
  groups: readonly (readonly string[])[]
  comparison: PhoneComparison
  reports: readonly WordReport[]
}

const average = (v: readonly number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0)

/** Posteriors of the speech (with a margin), each probability raised to `power`. */
function speechPosteriors(
  rec: PhoneRecognition,
  alignment: PhoneAlignment,
  power: number,
): Float32Array {
  const size = rec.vocab.length
  const [start, end] = alignment.span ?? [0, rec.frames]
  const from = Math.max(0, start - MARGIN)
  const to = Math.min(rec.frames, end + MARGIN)
  return Float32Array.from(rec.logPosteriors.subarray(from * size, to * size), (v) =>
    Math.exp(v * power),
  )
}

export function speechFeatures(
  input: SpeechFeatureInput,
  aligned: PhoneAlignment = alignPhones(input.said, input.groups),
): SpeechFeatures {
  const { said, reference, groups, comparison, reports } = input
  const model = alignPhones(reference, groups)
  const words = aligned.words.flatMap((w) => (w ? [w] : []))
  const distance = (power: number) =>
    sequenceDistance(
      speechPosteriors(said, aligned, power),
      speechPosteriors(reference, model, power),
      said.vocab.length,
    ).distance
  const length = (rec: PhoneRecognition, a: PhoneAlignment) =>
    a.span ? a.span[1] - a.span[0] : rec.frames
  return {
    phoneErrorRate: comparison.phoneErrorRate,
    alignmentMean: average(words.map((w) => w.mean)),
    alignmentMin: average(words.map((w) => w.min)),
    editMean: average(
      reports.map((r) => (r.distance ? Math.min(1, r.weightedEdits / r.expected.length) : 0)),
    ),
    flaggedShare: reports.length ? comparison.errors.length / reports.length : 0,
    posteriorDistance: distance(1),
    posteriorDistanceRoot: distance(0.5),
    logLength: Math.log(Math.max(1, length(said, aligned)) / Math.max(1, length(reference, model))),
  }
}
