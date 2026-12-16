import { mandarinReadings, mandarinResult } from './mandarin'
import { freemem } from 'node:os'
import type { InferenceProgress, PhonemizeResult } from '@engclaw/ipc-contract'
import { getLanguage, wordTimings, type Phonemizer } from '@engclaw/pronounce'
import { analyzeSegmentProsody, SPEECH_PITCH_RANGE, type SegmentProsody } from '@engclaw/prosody'
import { analyzeRecording, recognizePhones, transcribeAudio, type Control } from './analyze'
import { InferenceError } from './errors'
import type { KokoroLocation } from '../shared/practice-voice'
import type { ModelAdapter } from './model-adapter'
import type { Transcriber } from './moonshine'
import type { PitchTracker } from './pitch'
import type { SileroVad } from './vad'

export type Kind = 'phone' | 'asr'

export interface ServiceDeps {
  /** Loads a wav2vec2 model folder as an adapter (onnxruntime-backed in production). */
  loadAdapter(dir: string): Promise<ModelAdapter>
  /** Loads the English transcription model folder. */
  loadTranscriber(dir: string): Promise<Transcriber>
  /** The speech detector shipped with the app, which splits audio for transcription. */
  speechDetector(path: string): Promise<Pick<SileroVad, 'probabilities'>>
  /** The pitch model shipped with the app. */
  pitchTracker(path: string): Promise<Pick<PitchTracker, 'track'>>
  phonemizer: Phonemizer
  /** Reference-voice audio (16 kHz mono) for a sentence, from the Kokoro speech service. */
  speak(text: string, voice?: KokoroLocation): Promise<Float32Array>
  /** Models stay warm this long after the last request, then are released (default 5 min). */
  idleMs?: number
  /** Free system memory in bytes (defaults to `os.freemem`); injectable for tests. */
  freeMemoryBytes?: () => number
}

/** Below this much free memory, models the current request does not need are unloaded first. */
const LOW_MEMORY_BYTES = 2 ** 30

export interface ModelDirs {
  phone?: string
  /** The language's transcription model. */
  asr?: string
  /** Speech detector model file (used with the English transcription model). */
  vad?: string
  /** Pitch model file. */
  pitch?: string
}

export interface CallOptions {
  signal: AbortSignal
  onStage(stage: InferenceProgress['stage']): void
  /** The reference voice of this request, which may wait in the queue behind another voice's. */
  voice?: KokoroLocation
  /** `analyze` only: see `AnalyzeRequest.soundScores`. */
  soundScores?: boolean
}

type Model = ModelAdapter | Transcriber

interface Slot {
  dir: string
  model: Promise<Model>
}

/** Longest recording `analyze` / `transcribe` accept (seconds of 16 kHz audio). */
export const MAX_CLIP_SECONDS = 900

const assertClipLength = (audio: Float32Array) => {
  if (audio.length > MAX_CLIP_SECONDS * 16000)
    throw new InferenceError('CLIP_TOO_LONG', `recordings are limited to ${MAX_CLIP_SECONDS} s`)
}

const STAGE_FOR: Record<Kind, InferenceProgress['stage']> = {
  phone: 'loading-phone-model',
  asr: 'loading-asr-model',
}

/**
 * Orchestrates the fixed models behind `analyze / transcribe / phonemize`. Models load lazily on
 * first use, are shared between requests, and are released after an idle period. Requests run one
 * at a time so two large models are never executing (or loading) concurrently.
 */
export class InferenceService {
  private readonly slots = new Map<Kind, Slot>()
  private queue: Promise<unknown> = Promise.resolve()
  private idleTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly deps: ServiceDeps) {}

  analyze(
    audio: Float32Array,
    text: string,
    languageCode: string | undefined,
    dirs: ModelDirs,
    opts: CallOptions,
  ) {
    return this.exclusive(opts, async (ctl) => {
      assertClipLength(audio)
      const lang = this.language(languageCode)
      if (lang.code === 'zh') {
        const asr = await this.adapter('asr', dirs.asr, lang.asrModelId, ctl, ['asr'])
        ctl.stage('transcribing')
        const transcript = await transcribeAudio(asr, audio)
        ctl.check()
        ctl.stage('scoring')
        return mandarinResult(text, transcript.text)
      }
      const needed = ['phone', 'asr'] as const
      const phone = await this.adapter('phone', dirs.phone, lang.phoneModelId, ctl, needed)
      const transcriber = await this.transcriber(dirs, lang.asrModelId, ctl, needed)
      const detector = await this.detector(dirs)
      const pitch = await this.pitch(dirs)
      return analyzeRecording(
        {
          phone,
          transcribe: async (a) => (await transcriber.transcribe(a, detector, ctl.check)).text,
          phonemizer: this.deps.phonemizer,
          reference: (t) => this.deps.speak(t, opts.voice),
          pitch,
        },
        audio,
        text,
        lang.code,
        ctl,
        { soundScores: opts.soundScores },
      )
    })
  }

  transcribe(
    audio: Float32Array,
    languageCode: string | undefined,
    dirs: ModelDirs,
    opts: CallOptions,
  ) {
    return this.exclusive(opts, async (ctl) => {
      assertClipLength(audio)
      const lang = this.language(languageCode)
      if (lang.code === 'zh') {
        const asr = await this.adapter('asr', dirs.asr, lang.asrModelId, ctl, ['asr'])
        ctl.stage('transcribing')
        return { text: (await transcribeAudio(asr, audio)).text, language: lang.code }
      }
      const transcriber = await this.transcriber(dirs, lang.asrModelId, ctl, ['asr'])
      const detector = await this.detector(dirs)
      ctl.stage('transcribing')
      const transcript = await transcriber.transcribe(audio, detector, ctl.check)
      return { ...transcript, language: lang.code }
    })
  }

  /** Word timings from the phone model's forced alignment, then pause/stress/pitch analysis. */
  prosody(
    audio: Float32Array,
    text: string,
    languageCode: string | undefined,
    dirs: ModelDirs,
    opts: CallOptions,
  ): Promise<SegmentProsody> {
    return this.exclusive(opts, async (ctl) => {
      const lang = this.language(languageCode)
      // The phone model and its alignment are English only.
      if (lang.code !== 'en')
        throw new InferenceError('UNSUPPORTED_LANGUAGE', `no word timing for ${lang.code}`)
      const pitch = await this.pitch(dirs)
      const phone = await this.adapter('phone', dirs.phone, lang.phoneModelId, ctl, ['phone'])
      ctl.stage('recognizing-phones')
      const recognition = recognizePhones(phone, await phone.run(audio))
      const phonemes = await this.deps.phonemizer.getPhonemesWithWordMapping(text)
      const timed = wordTimings(recognition, text, phonemes, audio.length / 16000)
      if (!timed)
        throw new InferenceError('INVALID_INPUT', 'the audio is too short for the transcript')
      return analyzeSegmentProsody(
        audio,
        16000,
        timed,
        await pitch.track(audio, SPEECH_PITCH_RANGE),
      )
    })
  }

  async phonemize(text: string, languageCode: string | undefined): Promise<PhonemizeResult> {
    const lang = this.language(languageCode)
    return {
      words:
        lang.code === 'zh'
          ? mandarinReadings(text)
          : await this.deps.phonemizer.getPhonemesWithWordMapping(text),
      language: lang.code,
    }
  }

  /** Releases every loaded model (idle timeout, model update, shutdown). */
  async unloadAll(): Promise<void> {
    clearTimeout(this.idleTimer)
    const slots = [...this.slots.values()]
    this.slots.clear()
    await Promise.allSettled(slots.map((s) => s.model.then((m) => m.dispose())))
  }

  private language(code: string | undefined) {
    const lang = getLanguage(code)
    if (!lang) throw new InferenceError('UNSUPPORTED_LANGUAGE', `unsupported language: ${code}`)
    return lang
  }

  private adapter(
    kind: Kind,
    dir: string | undefined,
    modelId: string,
    ctl: Control,
    needed: readonly Kind[],
  ): Promise<ModelAdapter> {
    return this.model(kind, dir, modelId, ctl, needed, (d) => this.deps.loadAdapter(d))
  }

  private transcriber(
    dirs: ModelDirs,
    modelId: string,
    ctl: Control,
    needed: readonly Kind[],
  ): Promise<Transcriber> {
    return this.model('asr', dirs.asr, modelId, ctl, needed, (d) => this.deps.loadTranscriber(d))
  }

  private detector(dirs: ModelDirs) {
    if (!dirs.vad) throw new InferenceError('FAILED', 'the speech detector model is missing')
    return this.deps.speechDetector(dirs.vad)
  }

  private pitch(dirs: ModelDirs) {
    if (!dirs.pitch) throw new InferenceError('FAILED', 'the pitch model is missing')
    return this.deps.pitchTracker(dirs.pitch)
  }

  /** The model in `kind`'s slot, loading it from `dir` when the slot holds none or another one. */
  private async model<T extends Model>(
    kind: Kind,
    dir: string | undefined,
    modelId: string,
    ctl: Control,
    needed: readonly Kind[],
    load: (dir: string) => Promise<T>,
  ): Promise<T> {
    if (!dir) throw new InferenceError('MODEL_MISSING', `model not installed: ${modelId}`, modelId)
    await this.relieveMemoryPressure(needed)
    let slot = this.slots.get(kind)
    if (slot && slot.dir !== dir) {
      // Another language or a new revision: drop the old model before loading the next.
      this.slots.delete(kind)
      await slot.model.then(
        (m) => m.dispose(),
        () => undefined,
      )
      slot = undefined
    }
    if (!slot) {
      ctl.stage(STAGE_FOR[kind])
      const created: Slot = { dir, model: load(dir) }
      // A failed load must not poison the slot: the next request retries.
      created.model.catch(() => this.slots.get(kind) === created && this.slots.delete(kind))
      this.slots.set(kind, created)
      slot = created
    }
    // A folder belongs to one catalog model, so it always holds the same kind of model.
    const model = (await slot.model) as T
    ctl.check()
    return model
  }

  private async relieveMemoryPressure(needed: readonly Kind[]): Promise<void> {
    if ((this.deps.freeMemoryBytes ?? freemem)() >= LOW_MEMORY_BYTES) return
    for (const [kind, slot] of [...this.slots]) {
      if (needed.includes(kind)) continue
      this.slots.delete(kind)
      await slot.model.then(
        (m) => m.dispose(),
        () => undefined,
      )
    }
  }

  private exclusive<T>(opts: CallOptions, fn: (ctl: Control) => Promise<T>): Promise<T> {
    const ctl: Control = {
      stage: opts.onStage,
      check: () => {
        if (opts.signal.aborted) throw new InferenceError('CANCELLED', 'cancelled')
      },
    }
    const run = async () => {
      clearTimeout(this.idleTimer)
      try {
        ctl.check()
        return await fn(ctl)
      } finally {
        this.idleTimer = setTimeout(() => void this.unloadAll(), this.deps.idleMs ?? 300_000)
        this.idleTimer.unref?.()
      }
    }
    const result = this.queue.then(run, run)
    this.queue = result.catch(() => undefined)
    return result
  }
}
