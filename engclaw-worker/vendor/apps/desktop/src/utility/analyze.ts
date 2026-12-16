import type { InferenceProgress, PronunciationResult } from '@engclaw/ipc-contract'
import {
  align,
  alignByPath,
  alignPhones,
  cleanTranscription,
  compareTranscriptions,
  comparePhones,
  decodeCtc,
  decodeCtcText,
  fastDtw,
  logSoftmax,
  normalizeIndexed,
  paceScore,
  speechFeatures,
  speechScore,
  wordReports,
  type PhoneRecognition,
  type Phonemizer,
  type WordReport,
} from '@engclaw/pronounce'
import { CHART_PITCH_RANGE, extractContour, interpolateF0 } from '@engclaw/prosody'
import { InferenceError } from './errors'
import type { ModelAdapter } from './model-adapter'
import type { PitchTracker } from './pitch'

export interface Control {
  stage(stage: InferenceProgress['stage']): void
  /** Throws CANCELLED once the caller aborted; checked between model runs. */
  check(): void
}

const round = (x: number, digits: number) => Math.round(x * 10 ** digits) / 10 ** digits
const SAMPLE_RATE = 16000

export function recognizePhones(adapter: ModelAdapter, out: ModelOutputLike): PhoneRecognition {
  const logPosteriors = logSoftmax(out.logits, out.frames, out.vocabSize)
  const hits = normalizeIndexed(decodeCtc(logPosteriors, out.frames, adapter.vocab))
  return {
    phones: hits.map((h) => h.phone),
    confidences: hits.map((h) => h.confidence),
    spans: hits.map((h) => [h.start, h.end]),
    logPosteriors,
    frames: out.frames,
    vocab: adapter.vocab.tokens,
  }
}
type ModelOutputLike = Awaited<ReturnType<ModelAdapter['run']>>

/** Mandarin character recognition (wav2vec2 CTC). */
export async function transcribeAudio(
  asr: ModelAdapter,
  audio: Float32Array,
): Promise<{ text: string; out: ModelOutputLike }> {
  const out = await asr.run(audio)
  const text = decodeCtcText(
    logSoftmax(out.logits, out.frames, out.vocabSize),
    out.frames,
    asr.vocab,
  )
  return { text: text.toUpperCase(), out }
}

const codepoints = (parts: readonly string[]) =>
  Float32Array.from([...parts.join(' ')].map((c) => c.codePointAt(0)!))

/**
 * Per-sound reports of one word. `said` also holds when an extra sound came out next to it, and
 * when the recognizer heard the same thing in the reference voice: that is its mistake, not the
 * learner's.
 */
export function soundReports(report: WordReport | undefined, reference: WordReport | undefined) {
  if (!report?.phones.length) return []
  const aligned = align(
    report.phones.map((p) => p.expected),
    report.actual,
  )
  return report.phones.map((p, k) => {
    const model = reference?.phones[k]
    return {
      ...p,
      confidence: round(p.confidence, 3),
      said:
        [...aligned[k]!].some((j) => report.actual[j] === p.expected) ||
        (!!p.heard && model?.expected === p.expected && model.heard === p.heard),
    }
  })
}

/**
 * Every word's sound reports, each with the forced-alignment score of its expected sound. Words
 * said exactly have no reports but still take their place in the alignment.
 */
export function scoredSoundReports(
  rec: PhoneRecognition,
  groups: readonly (readonly string[])[],
  reports: readonly ReturnType<typeof soundReports>[],
) {
  const sounds = groups.map((group, k) =>
    reports[k]?.length ? reports[k]!.map((r) => r.expected) : group,
  )
  // One phone per group, so each gets its own score.
  const scores = alignPhones(
    rec,
    sounds.flat().map((p) => [p]),
  ).words
  let offset = 0
  return sounds.map((list, k) => {
    const first = offset
    offset += list.length
    return (reports[k] ?? []).map((r, i) => {
      const score = scores[first + i]
      return score ? { ...r, alignment: round(score.mean, 2) } : r
    })
  })
}

export interface AnalyzeDeps {
  phone: ModelAdapter
  /** What the transcription model hears; shown to the user, never part of the score. */
  transcribe(audio: Float32Array): Promise<string>
  phonemizer: Phonemizer
  /** Reference-voice audio (16 kHz) for the sentence. */
  reference(text: string): Promise<Float32Array>
  /** The pitch charted with the result. */
  pitch: Pick<PitchTracker, 'track'>
}

/**
 * OpenPronounce `compare_audio_with_text` with the phone model, scored by the trained model of
 * `speechScore` (D34).
 */
export async function analyzeRecording(
  deps: AnalyzeDeps,
  audio: Float32Array,
  text: string,
  language: string,
  ctl: Control,
  /** `soundScores`: also run the alignment that scores every expected sound. */
  options: { soundScores?: boolean } = {},
): Promise<PronunciationResult> {
  const expected = await deps.phonemizer.getPhonemesWithWordMapping(text)
  if (expected.length === 0)
    throw new InferenceError('INVALID_INPUT', 'text has no speakable words')

  ctl.check()
  ctl.stage('synthesizing')
  const referenceAudio = await deps.reference(text)

  ctl.check()
  ctl.stage('recognizing-phones')
  const rec = recognizePhones(deps.phone, await deps.phone.run(audio))
  ctl.check()
  const voice = recognizePhones(deps.phone, await deps.phone.run(referenceAudio))

  ctl.check()
  ctl.stage('transcribing')
  const transcript = await deps.transcribe(audio)

  ctl.check()
  ctl.stage('scoring')
  const cleaned = cleanTranscription(transcript)
  const heard = cleaned ? await deps.phonemizer.getPhonemesWithWordMapping(cleaned) : []
  const tc = compareTranscriptions(transcript, text, expected, heard)
  const words = expected.map((w) => w.word)
  const groups = expected.map((w) => w.phones)
  const pc = comparePhones(rec, words, groups)
  const reports = wordReports(rec, words, groups)
  const referenceReports = wordReports(voice, words, groups)
  const features = speechFeatures({
    said: rec,
    reference: voice,
    groups,
    comparison: pc,
    reports,
  })

  let phonemeDistance = 0
  let expectedVector: number[] = []
  let transcribedVector: number[] = []
  if (tc.expectedPhonemes.length && tc.transcribedPhonemes.length) {
    const x = codepoints(expected.map((w) => w.phones.join('')))
    const y = codepoints(heard.map((w) => w.phones.join('')))
    const d = fastDtw(x, y, 1)
    phonemeDistance = d.distance
    const aligned = alignByPath(x, y, d.path)
    expectedVector = aligned.a
    transcribedVector = aligned.b
  }

  const samplesPerFrame = rec.frames > 0 ? audio.length / rec.frames : 0
  const wordSpans = pc.wordSpans?.map((span): [number, number] | null => {
    if (!span || samplesPerFrame <= 0) return null
    const start = Math.max(0, Math.round(span[0] * samplesPerFrame))
    const end = Math.min(audio.length, Math.round(span[1] * samplesPerFrame))
    return end > start ? [start, end] : null
  })

  const sounds = words.map((_, position) =>
    soundReports(
      reports.find((r) => r.position === position),
      referenceReports.find((r) => r.position === position),
    ),
  )

  const chart = extractContour(audio, SAMPLE_RATE, await deps.pitch.track(audio, CHART_PITCH_RANGE))
  return {
    score: speechScore(features),
    pace: round(paceScore(features.logLength), 1),
    word_audio_spans: wordSpans,
    differences: {
      word_distance: tc.wordDistance,
      phoneme_distance: phonemeDistance,
      word_error_rate: tc.wordErrorRate,
      phoneme_error_rate: pc.phoneErrorRate,
      errors: pc.errors.map((e) => ({
        position: e.position,
        word: e.word,
        expected: e.expected,
        actual: e.actual,
        actual_word: e.actualWord,
        phone_distance: e.phoneDistance,
        confidence: e.confidence,
        phones: e.phones,
      })),
      feedback: {
        code: pc.wordsWithErrors.length ? 'NEEDS_WORK' : 'EXCELLENT',
        words: pc.wordsWithErrors,
      },
      transcribe: transcript,
      expected_vector: expectedVector,
      transcribed_vector: transcribedVector,
      expected_phonemes: expected.map((w) => w.phones.join('')),
      transcribed_phonemes: heard.map((w) => w.phones.join('')),
      words_with_errors: pc.wordsWithErrors,
      expected_phones: pc.expectedPhones,
      heard_phones: pc.heardPhones,
      heard_phones_confidence: pc.heardPhonesConfidence,
      // Also covers words too close to flag, so one sound can be judged on its own (IPA learning
      // and Converse coaching).
      phone_reports: options.soundScores ? scoredSoundReports(rec, groups, sounds) : sounds,
      expected_words: words,
    },
    feedback: {
      code: pc.wordsWithErrors.length ? 'NEEDS_WORK' : 'EXCELLENT',
      words: pc.wordsWithErrors,
    },
    transcribe: transcript,
    language,
    prosody: {
      f0: Array.from(interpolateF0(chart.f0), (v) => round(v, 3)),
      energy: Array.from(chart.energy, (v) => round(v, 3)),
    },
  }
}
