import { z } from 'zod'

/** Re-exported so the main process validates tool arguments with the same zod instance. */
export { z }

export const PingRequest = z.object({ message: z.string().max(200) }).strict()
export const PingResponse = z.object({ echo: z.string(), platform: z.string() })

export type PingRequest = z.infer<typeof PingRequest>
export type PingResponse = z.infer<typeof PingResponse>

export const YouTubeErrorCode = z.enum([
  'NOT_FOUND',
  'NO_CAPTIONS',
  'RATE_LIMITED',
  'EXTRACTOR_BROKEN',
  'NETWORK',
])
export const VideoRef = z.object({ videoId: z.string().min(1).max(200) }).strict()
export const TranscriptRequest = VideoRef.extend({ lang: z.string().min(2).max(16) })
export const AudioRangeRequest = VideoRef.extend({
  start: z.number().min(0),
  end: z.number().min(0),
}).refine((r) => r.end > r.start && r.end - r.start <= 120, 'invalid range')
export const VideoMeta = z.object({
  videoId: z.string(),
  title: z.string(),
  durationSec: z.number(),
  captionTracks: z.array(z.object({ lang: z.string(), auto: z.boolean() })),
})
export const TranscriptCue = z.object({ start: z.number(), dur: z.number(), text: z.string() })
export type TranscriptCue = z.infer<typeof TranscriptCue>
export const GeneratedTranscriptSave = VideoRef.extend({
  language: z.enum(['en', 'zh']),
  cues: z
    .array(
      TranscriptCue.extend({
        start: z.number().min(0),
        dur: z.number().positive(),
        text: z.string().min(1).max(1000),
      }),
    )
    .min(1)
    .max(5000),
}).strict()

export const AudioRangeResponse = z.object({
  bytes: z.custom<Uint8Array>((v) => v instanceof Uint8Array),
  mime: z.string(),
  offsetSec: z.number(),
})
export const RecentVideo = z.object({
  videoId: z.string(),
  title: z.string(),
  durationSec: z.number(),
  lastOpenedAt: z.number(),
})
export type RecentVideo = z.infer<typeof RecentVideo>

/** Practice settings remembered per video: playback speed, plays per sentence, auto-continue %. */
export const SentenceSettings = z
  .object({
    speed: z.number().min(0.5).max(1.5),
    repeat: z.number().int().min(1).max(10),
    autoContinuePct: z.number().int().min(0).max(200),
  })
  .strict()
export type SentenceSettings = z.infer<typeof SentenceSettings>
export const SentenceSettingsSave = VideoRef.extend({ settings: SentenceSettings })

/** Where the player view sits, in the main window's content coordinates (CSS pixels). */
export const PlayerBounds = z
  .object({
    x: z.number().int().min(0).max(20000),
    y: z.number().int().min(0).max(20000),
    width: z.number().int().min(0).max(20000),
    height: z.number().int().min(0).max(20000),
  })
  .strict()
export type PlayerBounds = z.infer<typeof PlayerBounds>

export const PlayerCommand = z.discriminatedUnion('type', [
  z.object({ type: z.literal('play') }).strict(),
  z.object({ type: z.literal('pause') }).strict(),
  z.object({ type: z.literal('seek'), seconds: z.number().min(0).max(86_400) }).strict(),
  z.object({ type: z.literal('rate'), rate: z.number().min(0.25).max(2) }).strict(),
])
export type PlayerCommand = z.infer<typeof PlayerCommand>

export const PlayerState = z.enum(['playing', 'paused', 'ended', 'buffering', 'cued'])
export type PlayerState = z.infer<typeof PlayerState>

/** Pushed by the main process from the sandboxed player view. */
export const PlayerEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), duration: z.number() }),
  z.object({ type: z.literal('state'), state: PlayerState }),
  z.object({ type: z.literal('time'), seconds: z.number(), duration: z.number() }),
  z.object({
    type: z.literal('error'),
    /** UNAVAILABLE: private, removed, embed-blocked or any player error. NETWORK: YouTube unreachable. */
    code: z.enum(['UNAVAILABLE', 'NETWORK']),
    detail: z.number().optional(),
  }),
])
export type PlayerEvent = z.infer<typeof PlayerEvent>

export type YouTubeResult<T> =
  { ok: true; value: T } | { ok: false; code: z.infer<typeof YouTubeErrorCode>; message: string }

const youtubeResult = <T extends z.ZodTypeAny>(value: T) =>
  z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), value }),
    z.object({ ok: z.literal(false), code: YouTubeErrorCode, message: z.string() }),
  ])

export const LearningLanguage = z.enum(['en', 'zh'])
export type LearningLanguage = z.infer<typeof LearningLanguage>
/** A BCP 47 language tag such as `vi`, `pt-BR` or `zh-Hant`; the app checks it against its locale registry. */
export const LocaleTag = z
  .string()
  .max(35)
  .regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/)
export const SpeakRequest = z
  .object({
    text: z.string().min(1).max(3000),
    language: LearningLanguage.optional(),
    pinyin: z.boolean().optional(),
    ipa: z.boolean().optional(),
    ipaExample: z.string().min(1).max(2).optional(),
    segmented: z.boolean().optional(),
  })
  .strict()
  .refine(({ pinyin, text }) => pinyin || text.length <= 1000, { path: ['text'] })
  .refine(
    ({ ipa, language, pinyin, text }) =>
      !ipa || (language === 'en' && !pinyin && /^[a-zæɑɒɔəɛɜɚɝɡɪɹʊʌʃʒŋθð]{1,2}$/u.test(text)),
    { path: ['text'] },
  )
  .refine(
    ({ ipaExample, language, ipa, pinyin, segmented, text }) =>
      !ipaExample ||
      (language === 'en' && !ipa && !pinyin && !segmented && /^[a-z]{1,40}$/iu.test(text)),
    { path: ['ipaExample'] },
  )
export const SpeakErrorCode = z.enum(['MODEL_MISSING', 'FAILED'])
export const SpeakResponse = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    /** Mono float32 PCM. */
    samples: z.custom<Float32Array>((v) => v instanceof Float32Array),
    sampleRate: z.number(),
    cached: z.boolean(),
    pinyinFallback: z.literal(true).optional(),
    /** Main-process wall time for this request: cache read or synthesis, excluding IPC to the renderer. */
    ms: z.number(),
  }),
  z.object({ ok: z.literal(false), code: SpeakErrorCode, message: z.string() }),
])
export type SpeakResponse = z.infer<typeof SpeakResponse>

export const LanguageInfo = z.object({
  code: z.string(),
  name: z.string(),
  /** Experimental languages are not calibrated; only English is in the PoC. */
  experimental: z.boolean(),
})
export type LanguageInfo = z.infer<typeof LanguageInfo>

/** 16 kHz mono float32 PCM, at most 15 min. */
const Pcm16k = z.custom<Float32Array>((v) => v instanceof Float32Array && v.length <= 16000 * 60)
const RequestId = z.string().min(1).max(64)
const LanguageCode = z.string().min(2).max(16)

export const AnalyzeRequest = z
  .object({
    requestId: RequestId,
    audio: Pcm16k,
    text: z.string().min(1).max(1000),
    language: LanguageCode.optional(),
    /** English: also score every expected sound (`phone_reports[].alignment`), for coaching. */
    soundScores: z.boolean().optional(),
  })
  .strict()
export const TranscribeRequest = z
  .object({ requestId: RequestId, audio: Pcm16k, language: LanguageCode.optional() })
  .strict()
export const PhonemizeRequest = z
  .object({ text: z.string().min(1).max(1000), language: LanguageCode.optional() })
  .strict()
export const CancelRequest = z.object({ requestId: RequestId }).strict()

/** Whole 512-sample frames of 16 kHz audio from a live recording, at most 64 of them (about 2 s). */
export const VadRequest = z
  .object({
    frames: z.custom<Float32Array>(
      (v) =>
        v instanceof Float32Array && v.length > 0 && v.length <= 512 * 64 && v.length % 512 === 0,
    ),
    /** What the model remembers of this recording, from the previous answer. */
    state: z.custom<Float32Array>((v) => v instanceof Float32Array && v.length === 320).optional(),
  })
  .strict()
export const VadResult = z.object({
  /** One speech probability per frame. */
  probs: z.array(z.number()),
  state: z.custom<Float32Array>((v) => v instanceof Float32Array),
})

/** Per-frame pitch (Hz, 0 = unvoiced) and energy of a speech clip. */
export interface ContourData {
  f0: number[]
  energy: number[]
  frameSec: number
}
/** Segment time range of a YouTube video, the key of its cached reference contour. */
export const SegmentRange = VideoRef.extend({ start: z.number().min(0), end: z.number().min(0) })
export const IntonationRequest = z
  .object({
    requestId: RequestId,
    audio: Pcm16k,
    /** Reference speech to extract a contour from, or `cached` to use the one stored under `cacheKey`. */
    reference: z.union([
      z.object({ audio: Pcm16k }).strict(),
      z.object({ cached: z.literal(true) }).strict(),
    ]),
    /** Required for `cached`; when given with reference audio, the extracted contour is stored under it. */
    cacheKey: SegmentRange.optional(),
  })
  .strict()
export const IntonationResult = z.object({
  /** Fluency 0-100. */
  score: z.number(),
  correlation: z.number(),
  rangeRatio: z.number(),
  rhythm: z.number(),
  pause: z.number(),
  chart: z.object({
    frameSec: z.number(),
    reference: z.array(z.number().nullable()),
    user: z.array(z.number().nullable()),
  }),
})
export type IntonationResult = z.infer<typeof IntonationResult>

/** Staged loading messages the UI maps to `pronounce.stage.<stage>`. */
export const InferenceStage = z.enum([
  'loading-phone-model',
  'loading-asr-model',
  'loading-voice',
  'synthesizing',
  'recognizing-phones',
  'transcribing',
  'scoring',
])
export const InferenceProgress = z.object({ requestId: z.string(), stage: InferenceStage })
export type InferenceProgress = z.infer<typeof InferenceProgress>

export const InferenceErrorCode = z.enum([
  'MODEL_MISSING',
  'INVALID_INPUT',
  'CLIP_TOO_LONG',
  'UNSUPPORTED_LANGUAGE',
  'CANCELLED',
  'PROCESS_CRASHED',
  'FAILED',
])
export type InferenceErrorCode = z.infer<typeof InferenceErrorCode>

const inferenceResult = <T extends z.ZodTypeAny>(value: T) =>
  z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), value }),
    z.object({
      ok: z.literal(false),
      code: InferenceErrorCode,
      message: z.string(),
      /** Catalog id of the model to download, for MODEL_MISSING. */
      modelId: z.string().optional(),
    }),
  ])
export type InferenceResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: InferenceErrorCode; message: string; modelId?: string }

const PhoneReport = z.object({ expected: z.string(), heard: z.string(), confidence: z.number() })
/** OpenPronounce `/pronunciation` body (snake_case, as the Python reference emits it). */
export const PronunciationResult = z.object({
  /** Mandarin currently reports ASR character accuracy, not phone or tone assessment. */
  assessment: z.enum(['character-accuracy', 'syllable-accuracy']).optional(),
  score: z.number(),
  /** Mandarin: edits between the characters said and expected. */
  distance: z.number().optional(),
  /** English: the reference voice the recording was scored against, e.g. `af_heart`. */
  voice: z.string().max(40).optional(),
  /** English: speaking pace against the reference voice, 0-100 (100: as fast or faster). */
  pace: z.number().optional(),
  /** Bounds in the analyzed 16 kHz recording, indexed by reference word and end-exclusive. */
  word_audio_spans: z
    .array(z.tuple([z.int().nonnegative(), z.int().nonnegative()]).nullable())
    .optional(),
  differences: z.object({
    word_distance: z.number(),
    phoneme_distance: z.number(),
    word_error_rate: z.number(),
    phoneme_error_rate: z.number(),
    errors: z.array(
      z.object({
        position: z.number(),
        word: z.string(),
        expected: z.string(),
        actual: z.string(),
        actual_word: z.string(),
        phone_distance: z.number(),
        confidence: z.number(),
        phones: z.array(PhoneReport),
      }),
    ),
    /** Locale-neutral (the UI renders `pronounce.feedback.<code>`); upstream sends English prose. */
    feedback: z.object({ code: z.enum(['EXCELLENT', 'NEEDS_WORK']), words: z.array(z.string()) }),
    transcribe: z.string(),
    expected_vector: z.array(z.number()),
    transcribed_vector: z.array(z.number()),
    expected_phonemes: z.array(z.string()),
    transcribed_phonemes: z.array(z.string()),
    words_with_errors: z.array(z.string()),
    expected_phones: z.array(z.array(z.string())),
    heard_phones: z.array(z.string()),
    heard_phones_confidence: z.array(z.number()),
    /** English: how each word's sounds were heard; empty for a word said exactly. */
    phone_reports: z
      .array(
        z.array(
          PhoneReport.extend({
            said: z.boolean(),
            /** Forced-alignment score of the expected sound, 0 (fits best) down to -12. */
            alignment: z.number().optional(),
          }),
        ),
      )
      .optional(),
    /** English: the words of the analyzed text, in the order of `phone_reports`. */
    expected_words: z.array(z.string()).optional(),
  }),
  feedback: z.object({ code: z.enum(['EXCELLENT', 'NEEDS_WORK']), words: z.array(z.string()) }),
  transcribe: z.string(),
  language: z.string(),
  prosody: z.object({ f0: z.array(z.number()), energy: z.array(z.number()) }),
})
export type PronunciationResult = z.infer<typeof PronunciationResult>
export const TranscribeResult = z.object({
  text: z.string(),
  language: z.string(),
  /** Stretches of speech with their times in seconds, when the recognizer finds them. */
  segments: z.array(z.object({ start: z.number(), end: z.number(), text: z.string() })).optional(),
})
export const PhonemizeResult = z.object({
  words: z.array(z.object({ word: z.string(), phones: z.array(z.string()) })),
  language: z.string(),
})
export type PhonemizeResult = z.infer<typeof PhonemizeResult>

export const IpaWord = z.object({ word: z.string(), ipa: z.string() })
export type IpaWord = z.infer<typeof IpaWord>
/** IPA for the sentences of a video's transcript; results are cached per video. */
export const TranscriptIpaRequest = VideoRef.extend({
  language: LearningLanguage.optional(),
  texts: z.array(z.string().min(1).max(1000)).min(1).max(5000),
  /** Only read the cache: resolves to [] unless every sentence is already cached. */
  cachedOnly: z.boolean().optional(),
}).strict()

export const PitchDirection = z.enum(['rising', 'falling', 'flat'])
/** Prosody of one shadowing segment; times are seconds from the segment's start. */
export const SegmentProsody = z.object({
  words: z.array(
    z.object({
      text: z.string(),
      start: z.number(),
      end: z.number(),
      stressed: z.boolean(),
      pitch: z.object({
        direction: PitchDirection,
        /** Semitones from the speaker's median at evenly spaced points; empty when the word is unvoiced. */
        contour: z.array(z.number()),
      }),
    }),
  ),
  pauses: z.array(z.object({ afterWordIndex: z.number().int().min(0), duration: z.number() })),
})
export type SegmentProsody = z.infer<typeof SegmentProsody>
/**
 * Prosody of a video segment from its own audio. Results are cached per video, segment and
 * algorithm version: `audio` is only needed on a cache miss, and `cachedOnly` resolves to null
 * instead of failing when there is nothing cached.
 */
export const SegmentProsodyRequest = VideoRef.extend({
  language: LearningLanguage.optional(),
  start: z.number().min(0),
  end: z.number().min(0),
  text: z.string().min(1).max(1000),
  /** 16 kHz mono PCM of exactly the segment. */
  audio: Pcm16k.optional(),
  cachedOnly: z.boolean().optional(),
})
  .strict()
  .refine((r) => r.end > r.start, 'invalid range')

export const LanguageRequest = z.object({ language: z.string().min(2).max(16) }).strict()

export const ModelErrorCode = z.enum([
  'UNKNOWN_MODEL',
  'BUSY',
  'DISK_SPACE',
  'NETWORK',
  'CHECKSUM',
  'CANCELLED',
])
export const ModelRef = z.object({ id: z.string().min(1).max(64) }).strict()
export const ModelStatus = z.object({
  id: z.string(),
  name: z.string(),
  license: z.string(),
  revision: z.string(),
  sizeBytes: z.number(),
  state: z.enum(['not-installed', 'downloading', 'ready']),
  installedRevision: z.string().nullable(),
  updateAvailable: z.boolean(),
  replacesInstalled: z.boolean(),
  freedBytes: z.number(),
  path: z.string().nullable(),
})
export const ModelRefs = z.object({ ids: z.array(ModelRef.shape.id).min(1).max(20) }).strict()
export const ModelsUnused = z.object({ bytes: z.number() })
export const ModelProgress = z.object({
  id: z.string(),
  phase: z.enum(['downloading', 'verifying', 'ready', 'error', 'cancelled']),
  receivedBytes: z.number(),
  totalBytes: z.number(),
  error: ModelErrorCode.optional(),
})
export const ModelOpResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), code: ModelErrorCode, message: z.string() }),
])
/** Where models are stored and whether that folder is usable. */
export const ModelsDiskInfo = z.object({
  dir: z.string(),
  writable: z.boolean(),
  freeBytes: z.number(),
})
/** Outcome of the "choose models folder" dialog; a rejected folder is not saved. */
export const ModelsDirChoice = z.discriminatedUnion('status', [
  z.object({ status: z.literal('cancelled') }),
  z.object({ status: z.literal('chosen'), info: ModelsDiskInfo }),
  z.object({
    status: z.literal('rejected'),
    reason: z.enum(['NOT_WRITABLE', 'DISK_SPACE']),
    info: ModelsDiskInfo,
    /** Bytes still to download; the folder has less than this free. */
    neededBytes: z.number(),
  }),
])
export type ModelStatus = z.infer<typeof ModelStatus>
export type ModelsDiskInfo = z.infer<typeof ModelsDiskInfo>
export type ModelsDirChoice = z.infer<typeof ModelsDirChoice>
export type ModelProgress = z.infer<typeof ModelProgress>
export type ModelOpResult = z.infer<typeof ModelOpResult>

export const HistoryError = z.object({
  word: z.string(),
  expected: z.string(),
  actual: z.string(),
  confidence: z.number(),
})
export const HistoryAttempt = z.object({
  id: z.string().min(1).max(64),
  createdAt: z.number().int().nonnegative(),
  mode: z.enum(['sentence', 'free']),
  text: z.string().max(1000),
  language: z.string().min(2).max(16),
  score: z.number(),
  errors: z.array(HistoryError).max(500),
  hasAudio: z.boolean(),
  /** The reference voice the score was measured against; absent on older attempts. */
  voice: z.string().max(40).nullish(),
  /** Set for shadowing attempts: the YouTube video and the sentence's index in its transcript. */
  videoId: z.string().min(1).max(32).nullish(),
  segmentIndex: z.number().int().nonnegative().nullish(),
  /** Set for attempts in a flashcard set's game (ENGC-275). */
  setId: z.number().int().positive().nullish(),
})
export type HistoryAttempt = z.infer<typeof HistoryAttempt>
export const HistorySaveRequest = HistoryAttempt.omit({ id: true, createdAt: true, hasAudio: true })
  .extend({ audio: Pcm16k.optional() })
  .strict()
export type HistorySaveRequest = z.infer<typeof HistorySaveRequest>
export const HistoryListRequest = z
  .object({
    language: LearningLanguage.optional(),
    limit: z.number().int().min(1).max(500).optional(),
    offset: z.number().int().min(0).optional(),
    videoId: z.string().min(1).max(32).optional(),
  })
  .strict()
export const HistoryIdRequest = z.object({ id: z.string().min(1).max(64) }).strict()
export const GameProgressEntry = z.object({
  order: z.number().int().min(1),
  stars: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  avgScore: z.number().min(0).max(100),
  bestScore: z.number().min(0).max(100),
  attempts: z.number().int().min(1),
  firstPassedAt: z.number().int().nonnegative(),
  lastPassedAt: z.number().int().nonnegative(),
})
export type GameProgressEntry = z.infer<typeof GameProgressEntry>
/** IPA learning progress for one passed sound. */
export const SoundProgressEntry = GameProgressEntry.omit({ order: true }).extend({
  sound: z.string().min(1).max(24),
})
export type SoundProgressEntry = z.infer<typeof SoundProgressEntry>
/** The on-disk export format. `audio` is a base64 16 kHz mono WAV, or null. */
export const HistoryExport = z.object({
  format: z.literal('engclaw-history'),
  version: z.literal(1),
  exportedAt: z.number(),
  attempts: z.array(
    HistoryAttempt.omit({ hasAudio: true }).extend({ audio: z.string().nullable() }),
  ),
  /** Pronunciation game progress; absent in files exported before the game existed. */
  gameProgress: z.array(GameProgressEntry).optional(),
  /** IPA learning progress; absent in files exported before it existed. */
  soundProgress: z.array(SoundProgressEntry).optional(),
})
export type HistoryExportFile = z.infer<typeof HistoryExport>
export const HistoryFileResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('cancelled') }),
  z.object({ status: z.literal('error'), message: z.string() }),
  z.object({ status: z.literal('exported'), count: z.number(), path: z.string() }),
  z.object({ status: z.literal('imported'), imported: z.number(), skipped: z.number() }),
])
export type HistoryFileResult = z.infer<typeof HistoryFileResult>

const RootSummarySchema = z.object({
  id: z.number().int(),
  root: z.string(),
  forms: z.array(z.string()),
  meaning: z.string(),
  origins: z.array(z.string()),
})
export const DictionarySearchRequest = z
  .object({
    language: LearningLanguage.optional(),
    query: z.string().max(100),
    limit: z.number().int().min(1).max(50).optional(),
    /** Also look through the installed dictionaries in use. */
    installed: z.boolean().optional(),
  })
  .strict()
export const GameChapterRequest = z.object({ order: z.number().int().min(1) }).strict()
export const GameChapter = z.object({
  chapter: z
    .object({
      id: z.string(),
      text: z.string(),
      type: z.enum(['word', 'phrase', 'idiom']),
      ipa: z.string(),
      meaning: z.string(),
      examples: z.array(z.string()),
      order: z.number().int(),
      world: z.number().int(),
    })
    .nullable(),
  total: z.number().int(),
  /** False while the previous chapter is not passed; locked chapters are not playable. */
  unlocked: z.boolean(),
  /** Stored best for this chapter, or null when it has not been passed yet. */
  best: GameProgressEntry.nullable(),
})
export type GameChapter = z.infer<typeof GameChapter>
export const GameWorldRequest = z.object({ world: z.number().int().min(1) }).strict()
/** Everything the level map needs to draw one world, without the heavy chapter fields. */
export const GameWorld = z.object({
  world: z.number().int(),
  chapters: z.array(
    z.object({
      order: z.number().int(),
      text: z.string(),
      type: z.enum(['word', 'phrase', 'idiom']),
    }),
  ),
})
export type GameWorld = z.infer<typeof GameWorld>
export const GameWorldSummary = z.object({
  world: z.number().int(),
  first: z.number().int(),
  count: z.number().int(),
})
export const GameMap = z.object({
  worlds: z.array(GameWorldSummary),
  total: z.number().int(),
  progress: z.array(GameProgressEntry),
})
export type GameMap = z.infer<typeof GameMap>
export const GameRecordRequest = z
  .object({
    order: z.number().int().min(1),
    stars: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    avgScore: z.number().min(0).max(100),
    bestScore: z.number().min(0).max(100),
    attempts: z.number().int().min(1),
  })
  .strict()
export const SoundProgressList = z.object({ progress: z.array(SoundProgressEntry) })
export const SoundRecordRequest = SoundProgressEntry.pick({
  sound: true,
  stars: true,
  avgScore: true,
  bestScore: true,
  attempts: true,
}).strict()
export const SoundRecordResult = z.object({
  progress: SoundProgressEntry,
  /** The stored best before this run, or null on the first pass. */
  previous: SoundProgressEntry.nullable(),
  improved: z.boolean(),
})
/** Request headers are token-named and single-line; names that would override transport or auth are rejected. */
export const LlmHeader = z
  .object({
    name: z
      .string()
      .regex(/^[A-Za-z0-9-]{1,64}$/)
      .refine(
        (n) =>
          ![
            'authorization',
            'host',
            'content-length',
            'content-type',
            'cookie',
            'connection',
          ].includes(n.toLowerCase()),
        'reserved header',
      ),
    value: z
      .string()
      .max(1000)
      .regex(/^[^\r\n\0]*$/),
  })
  .strict()
export type LlmHeader = z.infer<typeof LlmHeader>

/** What the renderer may know about the configured provider: never the key or header values. */
export const LlmSource = z.enum(['engclaw', 'custom'])
export type LlmSource = z.infer<typeof LlmSource>

export const LlmProviderStatus = z
  .object({
    /** The saved custom provider; the Engclaw account is not part of it. */
    kind: z.enum(['none', 'openai-compatible']),
    baseUrl: z.string().nullable(),
    model: z.string().nullable(),
    hasApiKey: z.boolean(),
    headerNames: z.array(z.string()),
    /** False when the OS cannot encrypt secrets; saving a key is then refused. */
    secureStorage: z.boolean(),
    /** What the AI features use right now: Engclaw (signed in, switch on), the saved provider, or nothing. */
    active: z.enum(['none', 'custom', 'engclaw']),
  })
  .strict()
export type LlmProviderStatus = z.infer<typeof LlmProviderStatus>

const llmDraft = {
  baseUrl: z.string().min(1).max(500),
  /** Omitted = keep the stored key (only reused for the same origin); empty string = no key. */
  apiKey: z.string().max(2000).optional(),
  /** Omitted = keep the stored headers; an empty list clears them. */
  headers: z.array(LlmHeader).max(10).optional(),
}
export const LlmProviderSaveRequest = z
  .object({ ...llmDraft, model: z.string().trim().min(1).max(200) })
  .strict()
export type LlmProviderSaveRequest = z.infer<typeof LlmProviderSaveRequest>
export const LlmProviderTestRequest = z
  .object({ ...llmDraft, model: z.string().trim().max(200).optional() })
  .strict()
export type LlmProviderTestRequest = z.infer<typeof LlmProviderTestRequest>

/** On-disk shape of the encrypted provider config (main only; never sent over IPC). */
export const LlmStoredConfig = z.object({
  baseUrl: z.string(),
  model: z.string(),
  apiKey: z.string(),
  headers: z.array(LlmHeader),
})

export const LlmErrorCode = z.enum([
  'INVALID_URL',
  'INSECURE_URL',
  'NETWORK',
  'TIMEOUT',
  'UNAUTHORIZED',
  'NOT_FOUND',
  'SERVER',
  'BAD_RESPONSE',
  'SECURE_STORAGE_UNAVAILABLE',
])
export type LlmErrorCode = z.infer<typeof LlmErrorCode>
export const LlmTestResult = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    /** Model ids from `/models` (capped); empty when the server lists none. */
    models: z.array(z.string()),
    /** Whether the requested model is in the list; null if it was not asked for or the list is empty. */
    modelFound: z.boolean().nullable(),
  }),
  z.object({ ok: z.literal(false), code: LlmErrorCode, status: z.number().int().optional() }),
])
export type LlmTestResult = z.infer<typeof LlmTestResult>
export const LlmSaveResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), status: LlmProviderStatus }),
  z.object({ ok: z.literal(false), code: LlmErrorCode }),
])
export type LlmSaveResult = z.infer<typeof LlmSaveResult>

/** The Engclaw account (optional cloud sign-in). The renderer sees state and entitlements only, never a token. */
export const EngclawEntitlements = z
  .object({
    planId: z.string(),
    status: z.string(),
    subscription: z.record(z.string(), z.unknown()).optional(),
    entitlements: z.record(z.string(), z.unknown()),
  })
  .strict()
export type EngclawEntitlements = z.infer<typeof EngclawEntitlements>
export const EngclawStatus = z
  .object({
    state: z.enum(['signed-out', 'signing-in', 'signed-in']),
    /** False when this build has no Engclaw cloud address or client id. */
    configured: z.boolean(),
    /** False when the OS cannot encrypt secrets; sign-in is then refused. */
    secureStorage: z.boolean(),
    email: z.string().nullable(),
    entitlements: EngclawEntitlements.nullable(),
  })
  .strict()
export type EngclawStatus = z.infer<typeof EngclawStatus>
/** How cloud sync is going (ENGC-287). Status only: no data and no tokens cross to the renderer. */
export const SyncStatus = z
  .object({
    /** `off` while signed out or not joined. */
    state: z.enum(['off', 'idle', 'syncing', 'offline', 'error']),
    /** When the last sync finished without an error, in ms since the epoch. */
    lastSyncedAt: z.number().nullable(),
    /** Changes on this computer that are not in the cloud yet. */
    pending: z.number(),
    error: z.enum(['NETWORK', 'AUTH', 'QUOTA', 'BUSY', 'FAILED']).nullable(),
    /** Which limit of the plan is full, with its value. */
    quota: z.object({ limit: z.string(), max: z.number() }).nullable(),
  })
  .strict()
export type SyncStatus = z.infer<typeof SyncStatus>
const SyncError = z.enum(['NETWORK', 'AUTH', 'QUOTA', 'BUSY', 'FAILED', 'NOT_SIGNED_IN'])
export const SyncJoinResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), status: SyncStatus }).strict(),
  z.object({ ok: z.literal(false), error: SyncError, status: SyncStatus }).strict(),
])
export type SyncJoinResult = z.infer<typeof SyncJoinResult>
/** How much of the plan's sync storage is used. */
export const SyncUsageResult = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      items: z.number(),
      bytes: z.number(),
      recordingBytes: z.number(),
      limits: z.object({ items: z.number(), bytes: z.number(), recordingBytes: z.number() }),
    })
    .strict(),
  z.object({ ok: z.literal(false), error: SyncError }).strict(),
])
export type SyncUsageResult = z.infer<typeof SyncUsageResult>
/** The practice recordings on this computer: what turning on recording sync would upload. */
export const SyncRecordingsInfo = z.object({ count: z.number(), bytes: z.number() }).strict()
export type SyncRecordingsInfo = z.infer<typeof SyncRecordingsInfo>
export const SyncEraseResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }).strict(),
  z.object({ ok: z.literal(false), error: SyncError }).strict(),
])
export type SyncEraseResult = z.infer<typeof SyncEraseResult>
export const EngclawErrorCode = z.enum([
  'NOT_CONFIGURED',
  'SECURE_STORAGE_UNAVAILABLE',
  'BUSY',
  'CANCELLED',
  'TIMEOUT',
  'PORT_UNAVAILABLE',
  'DENIED',
  'NETWORK',
  'SESSION_EXPIRED',
  'SERVER',
  /** Account form: wrong email or password (Cognito does not say which). */
  'BAD_CREDENTIALS',
  'UNCONFIRMED',
  'ACCOUNT_EXISTS',
  /** The address already signs in with Google. */
  'USE_GOOGLE',
  /** A new account may not use an address with a +, or one of a disposable email provider. */
  'PLUS_EMAIL',
  'DISPOSABLE_EMAIL',
  'WEAK_PASSWORD',
  'CODE_WRONG',
  'CODE_EXPIRED',
  'TOO_MANY',
  'INVALID_INPUT',
])
export type EngclawErrorCode = z.infer<typeof EngclawErrorCode>
export const EngclawResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), status: EngclawStatus }),
  z.object({ ok: z.literal(false), code: EngclawErrorCode, status: EngclawStatus }),
])
export type EngclawResult = z.infer<typeof EngclawResult>

const EngclawEmail = z
  .string()
  .trim()
  .min(3)
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+$/)
const EngclawPassword = z.string().min(1).max(256)
const EngclawCode = z
  .string()
  .trim()
  .regex(/^\d{6}$/)
export const EngclawSignInPasswordRequest = z
  .object({ email: EngclawEmail, password: EngclawPassword })
  .strict()
export const EngclawEmailRequest = z.object({ email: EngclawEmail }).strict()
export const EngclawConfirmRequest = z
  .object({ email: EngclawEmail, code: EngclawCode, password: EngclawPassword })
  .strict()
/** What the account form does next after a step: show the code box, the new-password box, or finish. */
export const EngclawFlowResult = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    next: z.enum(['signed-in', 'confirm', 'reset', 'sign-in']),
    status: EngclawStatus,
  }),
  z.object({ ok: z.literal(false), code: EngclawErrorCode, status: EngclawStatus }),
])
export type EngclawFlowResult = z.infer<typeof EngclawFlowResult>

export const AgentErrorCode = z.enum([
  'NO_PROVIDER',
  'AUTH_EXPIRED',
  'RATE_LIMIT',
  /** Engclaw AI: the plan's token allowance is used up (the reset time is the detail). */
  'QUOTA_EXCEEDED',
  /** Engclaw AI: the service cannot take the request right now. */
  'UNAVAILABLE',
  'NETWORK',
  'TIMEOUT',
  'SERVER',
  'BAD_RESPONSE',
  'TOOL_ROUND_LIMIT',
  'BUSY',
  'NOT_FOUND',
])
export type AgentErrorCode = z.infer<typeof AgentErrorCode>

/** How much Converse coaches pronunciation (D70). */
export const PronunciationFeedback = z.enum(['off', 'light', 'balanced', 'detailed'])
export type PronunciationFeedback = z.infer<typeof PronunciationFeedback>

export const CONVERSE_MAX_FINDINGS = 3
/** One sound of one spoken word worth working on. */
export const PronunciationFinding = z
  .object({
    /** Index of the word in the message. */
    position: z.number().int().min(0).max(4000),
    word: z.string().min(1).max(40),
    /** How the word should sound, as IPA. */
    ipa: z.string().min(1).max(80),
    /** The sound to work on; '' only when `certainty` is 'none'. */
    target: z.string().max(8),
    /**
     * On a word the learner corrected that did not pass the feedback level: the sound is a weaker
     * guess ('possible'), or none differed ('none').
     */
    certainty: z.enum(['possible', 'none']).optional(),
    /** The word the transcript had here, when the learner corrected it to `word`. */
    heardWord: z.string().min(1).max(40).optional(),
    at: z.enum(['start', 'middle', 'end']),
    /** What came out in its place; '' when it was missing. */
    heard: z.string().max(8),
    /** False while the transcript may have the wrong word (D71). */
    confirmed: z.boolean(),
  })
  .strict()
export type PronunciationFinding = z.infer<typeof PronunciationFinding>

/**
 * Compact, versioned pronunciation and fluency summary of one spoken turn. This is the only
 * speech-derived data that leaves the device (as text, with the transcript); audio, pitch and
 * energy contours never do. Bounded so a turn adds only a few hundred tokens.
 */
export const SPEECH_SUMMARY_VERSION = 2
export const SpeechSummary = z
  .object({
    v: z.literal(SPEECH_SUMMARY_VERSION),
    /** Overall pronunciation score, 0-100. */
    score: z.number().min(0).max(100),
    /** Phoneme error rate, 0-1. */
    per: z.number().min(0).max(1),
    /** Word error rate, 0-1; only for a text the learner corrected, where it means something. */
    wer: z.number().min(0).max(1).optional(),
    /** Sounds worth coaching, worst first. */
    findings: z.array(PronunciationFinding).max(CONVERSE_MAX_FINDINGS),
    /** How many of them one reply may work on. */
    fixes: z.union([z.literal(1), z.literal(2)]),
    pace: z
      .object({
        /** Words per minute of speaking time (leading and trailing silence excluded). */
        wpm: z.number().int().min(0).max(400),
        /** Silent gaps of at least 0.3 s inside the utterance. */
        pauses: z.number().int().min(0).max(100),
        longestPauseSec: z.number().min(0).max(60),
      })
      .strict(),
    intonation: z
      .object({
        /** Pitch change from the first to the last third of the voiced speech. */
        ending: z.enum(['rising', 'falling', 'flat']),
        /** Spread of pitch (10th-90th percentile) in semitones; under ~3 sounds monotone. */
        rangeSemitones: z.number().min(0).max(48),
      })
      .strict(),
  })
  .strict()
export type SpeechSummary = z.infer<typeof SpeechSummary>

/** Longest learner message in Converse; its grammar check accepts the same (ENGC-278). */
export const AGENT_MESSAGE_MAX_CHARS = 4000
export const AgentSendRequest = z
  .object({
    /** Omitted = start a new conversation. */
    conversationId: z.string().min(1).max(64).optional(),
    text: z.string().trim().min(1).max(AGENT_MESSAGE_MAX_CHARS),
    /** Local analysis of the audio that produced `text`; absent for typed messages. */
    speech: SpeechSummary.optional(),
    /**
     * The learner corrected their last message: it and everything after it are replaced. Refused
     * unless it is the last message they sent in this conversation.
     */
    replaceMessageId: z.number().int().positive().optional(),
  })
  .strict()
export type AgentSendRequest = z.infer<typeof AgentSendRequest>
export const AgentSendResult = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    conversationId: z.string(),
    requestId: z.string(),
    /** The stored learner message. */
    messageId: z.number().int(),
  }),
  z.object({ ok: z.literal(false), code: AgentErrorCode }),
])
export type AgentSendResult = z.infer<typeof AgentSendResult>
export const AgentCancelRequest = z.object({ requestId: z.string().min(1).max(64) }).strict()
export const AgentMessagesRequest = z.object({ conversationId: z.string().min(1).max(64) }).strict()
/** What the learner answered about the marked words of one of their messages. */
export const AgentFindingsRequest = z
  .object({
    conversationId: z.string().min(1).max(64),
    messageId: z.number().int().positive(),
    findings: z.array(PronunciationFinding).max(CONVERSE_MAX_FINDINGS),
  })
  .strict()
export type AgentFindingsRequest = z.infer<typeof AgentFindingsRequest>
export const SimilarWordsRequest = z.object({ word: z.string().trim().min(1).max(40) }).strict()
/** A word that sounds like one in a misheard message. */
export const SimilarWordSuggestion = z.object({
  word: z.string().max(40),
  ipa: z.string().max(80),
  /** Short meaning from the built-in dictionary, when it has the word. */
  meaning: z.string().max(120).optional(),
})
export type SimilarWordSuggestion = z.infer<typeof SimilarWordSuggestion>
export const AgentConversation = z.object({
  id: z.string(),
  /** The first thing the learner said, trimmed for a list row. */
  title: z.string(),
  updatedAt: z.number().int(),
})
export type AgentConversation = z.infer<typeof AgentConversation>

/** Plain text only: the renderer shows these as text nodes, and markup-looking input is refused outright. */
const cardText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !/<\/?[a-z!][^>]*>/i.test(v), 'must be plain text without HTML tags')
export const AGENT_CARDS_PER_TURN = 4
/** Explanation cards the model may show inline (via `show_card`); the same shape is persisted with the message. */
export const AgentCard = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('vocabulary'),
      word: cardText(60),
      meaning: cardText(240),
      example: cardText(240).optional(),
      ipa: cardText(60).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('pronunciation'),
      word: cardText(60),
      ipa: cardText(60).optional(),
      tip: cardText(240).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('grammar'),
      title: cardText(80),
      body: cardText(400),
      example: cardText(240).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('correction'),
      said: cardText(240),
      better: cardText(240),
      why: cardText(240).optional(),
    })
    .strict(),
])
export type AgentCard = z.infer<typeof AgentCard>
/** Grammar and wording feedback on one learner message in Converse (ENGC-278). */
export const GrammarFeedback = z.object({
  /** The message with its mistakes fixed; the same text when there were none. */
  /** Room for a correction a little longer than the longest message. */
  corrected: z
    .string()
    .min(1)
    .max(AGENT_MESSAGE_MAX_CHARS * 2),
  /** Nothing needed fixing. Punctuation and capitals are not counted: speech has none. */
  alreadyCorrect: z.boolean(),
  /** One short reason per change, in the app language. */
  reasons: z.array(z.object({ before: z.string(), after: z.string(), reason: z.string() })).max(10),
  /** More natural ways to say it, each labelled with its tone; none when it already sounds natural. */
  rewrites: z
    .array(z.object({ label: z.string(), text: z.string().min(1), note: z.string() }))
    .max(2),
  /** Only the corrected text is available: the reply could not be read. */
  fallback: z.boolean(),
})
export type GrammarFeedback = z.infer<typeof GrammarFeedback>

export const AgentMessage = z.object({
  id: z.number().int(),
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  createdAt: z.number().int(),
  cards: z.array(AgentCard).max(AGENT_CARDS_PER_TURN),
  /** Words of a spoken message with a sound to work on. */
  findings: z.array(PronunciationFinding).max(CONVERSE_MAX_FINDINGS).optional(),
  /** The learner corrected what was transcribed. */
  edited: z.boolean().optional(),
  /** Grammar and wording feedback, once it was checked. */
  grammar: GrammarFeedback.optional(),
})
export type AgentMessage = z.infer<typeof AgentMessage>

/** Pushed from main while a reply streams; every event carries the request it belongs to. */
export const AgentEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('delta'), requestId: z.string(), text: z.string() }),
  z.object({ type: z.literal('tool'), requestId: z.string(), name: z.string(), ok: z.boolean() }),
  z.object({
    type: z.literal('done'),
    requestId: z.string(),
    conversationId: z.string(),
    text: z.string(),
    cards: z.array(AgentCard).max(AGENT_CARDS_PER_TURN),
  }),
  z.object({ type: z.literal('cancelled'), requestId: z.string() }),
  z.object({
    type: z.literal('error'),
    requestId: z.string(),
    code: AgentErrorCode,
    /** The provider's own error message, when it sent one. */
    detail: z.string().optional(),
  }),
])
export type AgentEvent = z.infer<typeof AgentEvent>

export const GameRecordResult = z.object({
  progress: GameProgressEntry,
  /** The stored best before this run, or null on the first pass. */
  previous: GameProgressEntry.nullable(),
  improved: z.boolean(),
})
export const DictionaryIdRequest = z
  .object({ language: LearningLanguage.optional(), id: z.number().int().min(0) })
  .strict()
export const DictionaryRootsRequest = z
  .object({ origin: z.string().max(40).optional(), query: z.string().max(100).optional() })
  .strict()
export const DictionarySearchResult = z.object({
  /** For a word only an installed dictionary has (`id` is then -1): that dictionary's name. */
  from: z.string().optional(),
  /** Exact traditional alias for Mandarin lookup; English results omit it. */
  traditional: z.string().optional(),
  id: z.number().int(),
  word: z.string(),
  match: z.enum(['prefix', 'fuzzy']),
  distance: z.number().optional(),
})
const RelatedWordSchema = z.object({ id: z.number().int().nullable(), word: z.string() })
export const DictionaryWord = z.object({
  language: LearningLanguage.optional(),
  pinyin: z.string().optional(),
  traditional: z.string().optional(),
  id: z.number().int(),
  word: z.string(),
  pronunciations: z.array(z.string()),
  senses: z.array(
    z.object({
      pos: z.string(),
      definition: z.string(),
      example: z.string().nullable(),
      synonyms: z.array(RelatedWordSchema).default([]),
      antonyms: z.array(RelatedWordSchema.extend({ indirect: z.boolean() })).default([]),
    }),
  ),
  morphemes: z.array(
    z.object({
      kind: z.enum(['prefix', 'root', 'suffix']),
      form: z.string(),
      root: RootSummarySchema,
    }),
  ),
  etymology: z
    .object({
      chain: z.array(
        z.object({ lang: z.string(), langCode: z.string().optional(), term: z.string() }),
      ),
      pieRoot: z.string().nullable(),
      firstUse: z.string().nullable(),
      sourceUrl: z.string(),
      etymonlineUrl: z.string(),
    })
    .nullable(),
})
export const WordImage = z.object({
  /** `data:` URL of the cached thumbnail; the renderer never fetches from Wikimedia itself. */
  src: z.string().startsWith('data:image/'),
  author: z.string(),
  license: z.string(),
  licenseUrl: z.string().nullable(),
  /** Commons file page: the link-back required by most licenses. */
  pageUrl: z.string(),
})
export type WordImage = z.infer<typeof WordImage>
export const DictionaryRoot = RootSummarySchema.extend({
  sourceUrl: z.string(),
  words: z.array(z.object({ id: z.number().int(), word: z.string() })),
  total: z.number().int(),
})
export const DictionaryRootListItem = RootSummarySchema.extend({ wordCount: z.number().int() })
export const DictionaryRootList = z.object({
  roots: z.array(DictionaryRootListItem),
  origins: z.array(z.string()),
})
export type DictionarySearchResult = z.infer<typeof DictionarySearchResult>
export type DictionaryWord = z.infer<typeof DictionaryWord>
export type DictionaryRoot = z.infer<typeof DictionaryRoot>
export type DictionaryRootList = z.infer<typeof DictionaryRootList>

/** Built-in ids, or the file name of an installed pack or imported dictionary. */
export const DictionaryId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/)
export const InstalledDictionary = z.object({
  id: DictionaryId,
  name: z.string(),
  origin: z.enum(['builtin', 'pack', 'imported']),
  learningLanguage: LearningLanguage,
  targetLanguage: LocaleTag,
  source: z.string(),
  license: z.string(),
  attribution: z.string(),
  url: z.string(),
  version: z.string(),
  bytes: z.number().int().min(0),
  entries: z.number().int().min(0),
  enabled: z.boolean(),
  isDefault: z.boolean(),
})
export type InstalledDictionary = z.infer<typeof InstalledDictionary>
export const DictionaryListRequest = z.object({ language: LearningLanguage.optional() }).strict()
export const DictionaryConfigureRequest = z.discriminatedUnion('action', [
  z
    .object({
      language: LearningLanguage,
      action: z.enum(['enable', 'disable', 'default']),
      id: DictionaryId,
    })
    .strict(),
  z
    .object({
      language: LearningLanguage,
      action: z.literal('order'),
      ids: z.array(DictionaryId).max(200),
    })
    .strict(),
])
export type DictionaryConfigureRequest = z.infer<typeof DictionaryConfigureRequest>
export const DictionaryRemoveRequest = z
  .object({ language: LearningLanguage, id: DictionaryId })
  .strict()
export const DictionaryLookupRequest = z
  .object({ language: LearningLanguage.optional(), word: z.string().min(1).max(100) })
  .strict()
export const DictionaryEntry = z.object({
  word: z.string(),
  /** How the query reached this entry; `base` is a guessed dictionary form of an inflection. */
  match: z.enum(['headword', 'form', 'reading', 'base']),
  readings: z.array(z.string()),
  content: z.discriminatedUnion('format', [
    z.object({
      format: z.literal('senses'),
      senses: z.array(
        z.object({ pos: z.string(), definition: z.string(), example: z.string().nullable() }),
      ),
    }),
    z.object({ format: z.literal('text'), body: z.string() }),
    z.object({ format: z.literal('html'), body: z.string() }),
  ]),
  /** Set for a built-in entry: the id `dictionary.word` opens with roots and etymology. */
  wordId: z.number().int().optional(),
})
export type DictionaryEntry = z.infer<typeof DictionaryEntry>
export const DictionaryLookupResult = z.object({
  defaultDictionary: z.object({ id: DictionaryId, name: z.string() }),
  /** Dictionaries in use that answered, in the user's order with the default first. */
  results: z.array(
    z.object({
      dictionaryId: DictionaryId,
      name: z.string(),
      targetLanguage: LocaleTag,
      isDefault: z.boolean(),
      entries: z.array(DictionaryEntry),
    }),
  ),
})
export type DictionaryLookupResult = z.infer<typeof DictionaryLookupResult>

export const DictionaryResourceRequest = z
  .object({ id: DictionaryId, name: z.string().min(1).max(500) })
  .strict()
export const DictionaryResource = z.object({
  mime: z.string(),
  data: z.custom<Uint8Array>((v) => v instanceof Uint8Array),
})
export type DictionaryResource = z.infer<typeof DictionaryResource>

/** A ready-made dictionary the app can download. */
export const DictionaryPack = z.object({
  id: DictionaryId,
  name: z.string(),
  learningLanguage: LearningLanguage,
  targetLanguage: LocaleTag,
  license: z.string(),
  sizeBytes: z.number().int().min(0),
  entries: z.number().int().min(0),
  installed: z.boolean(),
  /** Installed, and this version of the app lists a newer one. */
  updateAvailable: z.boolean(),
  downloading: z.boolean(),
})
export type DictionaryPack = z.infer<typeof DictionaryPack>
export const DictionaryPackRequest = z.object({ id: DictionaryId }).strict()
export const DictionaryPackDownloadRequest = z
  .object({
    id: DictionaryId,
    /** Make the pack the default once it has arrived. */
    makeDefault: z.boolean().optional(),
    /** Dictionaries to switch off once the pack is there to take their place. */
    switchOff: z.array(DictionaryId).max(200).optional(),
  })
  .strict()
export type DictionaryPackDownloadRequest = z.infer<typeof DictionaryPackDownloadRequest>

export const DictionaryImportFormat = z.enum(['stardict', 'mdict', 'mobi'])
export type DictionaryImportFormat = z.infer<typeof DictionaryImportFormat>
export const DictionaryImportError = z.enum([
  'unsupported',
  /** Encrypted or DRM-protected: refused, never unlocked. */
  'protected',
  'not-dictionary',
  'invalid',
  'too-large',
  'cancelled',
  'failed',
])
export type DictionaryImportError = z.infer<typeof DictionaryImportError>
export const DictionaryImportPhase = z.enum(['unpacking', 'importing'])
export type DictionaryImportPhase = z.infer<typeof DictionaryImportPhase>
/** Chosen by the page, so it can follow and cancel an import from its first moment. */
const ImportToken = z.string().regex(/^[A-Za-z0-9-]{8,64}$/)
export const DictionaryImportPickRequest = z.object({ token: ImportToken }).strict()
/** `paths` are filled in by the preload from dropped files; the page cannot name a path. */
export const DictionaryImportDropRequest = z
  .object({ token: ImportToken, paths: z.array(z.string().min(1).max(4096)).min(1).max(40) })
  .strict()
export const DictionaryImportStartRequest = z
  .object({
    token: ImportToken,
    name: z.string().trim().min(1).max(120),
    learningLanguage: LearningLanguage,
    targetLanguage: LocaleTag,
  })
  .strict()
export type DictionaryImportStartRequest = z.infer<typeof DictionaryImportStartRequest>
export const DictionaryImportCancelRequest = z.object({ token: ImportToken }).strict()
export const DictionaryImportPreview = z.object({
  format: DictionaryImportFormat,
  name: z.string(),
  entries: z.number().int().min(0),
  /** Guessed from the file; the user confirms or changes both. */
  learningLanguage: LearningLanguage,
  targetLanguage: LocaleTag,
  samples: z.array(z.string()),
})
export type DictionaryImportPreview = z.infer<typeof DictionaryImportPreview>
const ImportFailure = z.object({
  ok: z.literal(false),
  code: DictionaryImportError,
  message: z.string(),
})
export const DictionaryImportInspectResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), token: ImportToken, preview: DictionaryImportPreview }),
  ImportFailure,
])
export type DictionaryImportInspectResult = z.infer<typeof DictionaryImportInspectResult>
export const DictionaryImportResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), dictionary: InstalledDictionary }),
  ImportFailure,
])
export type DictionaryImportResult = z.infer<typeof DictionaryImportResult>
export const DictionaryImportProgress = z.object({
  token: ImportToken,
  phase: DictionaryImportPhase,
  done: z.number().min(0),
  /** 0 while the amount of work is not known. */
  total: z.number().min(0),
})
export type DictionaryImportProgress = z.infer<typeof DictionaryImportProgress>

export const DeckGrade = z.enum(['again', 'hard', 'good', 'easy'])
export type DeckGrade = z.infer<typeof DeckGrade>
const DeckWord = z.string().min(1).max(100)
const DeckId = z.number().int().min(1)
export const DeckCardKind = z.enum(['word', 'phrase', 'idiom'])
export type DeckCardKind = z.infer<typeof DeckCardKind>
/** The longest card text: a phrase or idiom, not a paragraph. */
export const DECK_TEXT_MAX = 120
/** Card text: a dictionary word, a phrase or an idiom. */
export const DeckText = z.string().trim().min(1).max(DECK_TEXT_MAX)
/** Where an example sentence came from: AI ones are the ones "Regenerate" replaces. */
export const DeckExampleSource = z.enum(['ai', 'user', 'dictionary'])
export type DeckExampleSource = z.infer<typeof DeckExampleSource>
export const DeckExample = z.object({
  text: z.string().min(1).max(500),
  /** In the app language; null when none was made. */
  translation: z.string().max(500).nullable(),
  /** A usage note in the app language: register, a common mistake. */
  note: z.string().max(300).optional(),
  /** Missing on examples saved before ENGC-273, which the user or a screen gave. */
  source: DeckExampleSource.optional(),
  /** The words of `text` that use the card, as they appear there ("broke the ice"). */
  highlight: z.string().max(200).optional(),
})
export type DeckExample = z.infer<typeof DeckExample>
const DeckSchedule = {
  ease: z.number(),
  interval: z.number().int(),
  repetitions: z.number().int(),
  lapses: z.number().int(),
  due: z.number().int(),
  addedAt: z.number(),
  lastReviewedAt: z.number().nullable(),
}
export const DeckCard = z.object({
  id: z.number().int(),
  text: z.string(),
  kind: DeckCardKind,
  /** Learning language of the card, e.g. "en". */
  language: z.string(),
  /** Own content; a dictionary word without it shows its dictionary entry. */
  meaning: z.string().nullable(),
  note: z.string().nullable(),
  ipa: z.string().nullable(),
  examples: z.array(DeckExample),
  /** Sets the card belongs to; SM-2 state is shared across them. */
  setIds: z.array(z.number().int()),
  ...DeckSchedule,
})
export type DeckCard = z.infer<typeof DeckCard>
export const DeckSetSource = z.enum(['manual', 'ai'])
export const DeckSet = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string(),
  source: DeckSetSource,
  /** The set dictionary words go into ("My words"); it cannot be deleted. */
  isDefault: z.boolean(),
  createdAt: z.number(),
  updatedAt: z.number(),
  cards: z.number().int(),
  /** Reviews due today and cards never studied, ignoring daily limits. */
  due: z.number().int(),
  fresh: z.number().int(),
  /** Cards whose interval reached the mature threshold. */
  mature: z.number().int(),
})
export type DeckSet = z.infer<typeof DeckSet>
const DeckSetName = z.string().trim().min(1).max(100)
const DeckSetDescription = z.string().trim().max(500)
export const DeckSetCreateRequest = z
  .object({ name: DeckSetName, description: DeckSetDescription.optional() })
  .strict()
export const DeckSetUpdateRequest = z
  .object({ id: DeckId, name: DeckSetName, description: DeckSetDescription.optional() })
  .strict()
export const DeckSetIdRequest = z.object({ id: DeckId }).strict()
export const DeckSetDeleteRequest = z
  .object({
    id: DeckId,
    /** Cards in no other set: delete them (true) or move them to the default set (false). */
    deleteOrphans: z.boolean(),
  })
  .strict()
export const DeckSetDeleteResult = z.object({ deleted: z.number().int(), moved: z.number().int() })
export const DeckCardsRequest = z.object({ setId: DeckId.optional() }).strict()
const DeckIds = z.array(DeckId).min(1).max(2000)
export const DeckCardsMoveRequest = z
  .object({
    ids: DeckIds,
    /** The set to move out of; without one the cards leave every other set. */
    from: DeckId.optional(),
    to: DeckId,
  })
  .strict()
export const DeckCardsCopyRequest = z.object({ ids: DeckIds, setId: DeckId }).strict()
export const DeckCardRemoveRequest = z
  .object({
    id: DeckId,
    /** The set to take it out of; without one the card is deleted from every set. */
    setId: DeckId.optional(),
    /** Delete the card when this is its last set instead of answering `last`. */
    deleteIfLast: z.boolean().optional(),
  })
  .strict()
/** `last`: the card is in no other set, so nothing changed; ask before deleting it. */
export const DeckCardRemoveResult = z.enum(['removed', 'deleted', 'last', 'absent'])
const CardContent = {
  meaning: z.string().trim().max(1000).nullable().optional(),
  note: z.string().trim().max(1000).nullable().optional(),
  ipa: z.string().trim().max(200).nullable().optional(),
  examples: z.array(DeckExample).max(10).optional(),
}
export const DeckCardAddRequest = z
  .object({
    text: DeckText,
    kind: DeckCardKind,
    /** Defaults to the learning language. */
    language: z.string().min(2).max(20).optional(),
    ...CardContent,
    /** Defaults to the default set. */
    setId: DeckId.optional(),
  })
  .strict()
export const DeckCardAddResult = z.object({ card: DeckCard, created: z.boolean() })
export const DeckCardFindRequest = z
  .object({ text: DeckText, kind: DeckCardKind, language: z.string().min(2).max(20).optional() })
  .strict()
/** A card's best result in its set's pronunciation game (ENGC-275). */
export const DeckGameEntry = GameProgressEntry.omit({ order: true }).extend({ cardId: DeckId })
export type DeckGameEntry = z.infer<typeof DeckGameEntry>
export const DeckGameProgressRequest = z.object({ setId: DeckId }).strict()
export const DeckGameRecordRequest = GameRecordRequest.omit({ order: true })
  .extend({ setId: DeckId, cardId: DeckId })
  .strict()
export type DeckGameRecordRequest = z.infer<typeof DeckGameRecordRequest>
export const DeckGameRecordResult = z.object({
  progress: DeckGameEntry,
  previous: DeckGameEntry.nullable(),
  improved: z.boolean(),
  /** The pass also counted as a "Good" review (a setting, off by default). */
  reviewed: z.boolean(),
})
export type DeckGameRecordResult = z.infer<typeof DeckGameRecordResult>
export const DeckCardUpdateRequest = z
  .object({ id: DeckId, text: DeckText.optional(), kind: DeckCardKind.optional(), ...CardContent })
  .strict()
export const DeckAddRequest = z.union([
  z.object({ words: z.array(DeckWord).min(1).max(500), setId: DeckId.optional() }).strict(),
  z.object({ rootId: z.number().int().min(0), setId: DeckId.optional() }).strict(),
])
export const DeckAddResult = z.object({ added: z.number().int(), skipped: z.number().int() })
export const DeckWordRequest = z.object({ word: DeckWord }).strict()
export const DeckHasRequest = z.object({ words: z.array(DeckWord).max(500) }).strict()
export const DeckNextRequest = z
  .object({
    rootId: z.number().int().min(0).optional(),
    /** Study one set; daily limits still apply across every set unless `drill` is set. */
    setId: DeckId.optional(),
    drill: z.boolean().optional(),
  })
  .strict()
export const DeckSession = z
  .object({
    card: DeckCard,
    /** The dictionary entry of a word card; null for phrases, idioms and unknown words. */
    entry: DictionaryWord.nullable(),
    remaining: z.object({ new: z.number().int(), due: z.number().int() }),
  })
  .nullable()
export type DeckSession = z.infer<typeof DeckSession>
export const DeckReviewRequest = z.object({ id: DeckId, grade: DeckGrade }).strict()
export const DeckStatsRequest = z.object({ setId: DeckId.optional() }).strict()
export const DeckStats = z.object({
  total: z.number().int(),
  dueToday: z.number().int(),
  newCards: z.number().int(),
  learning: z.number().int(),
  mature: z.number().int(),
  /** Share of reviews graded Good or Easy, 0..1; null before the first review. */
  retention: z.number().nullable(),
  streak: z.number().int(),
  /** Reviews per study day for the last 30 days, oldest first. */
  heatmap: z.array(z.object({ day: z.number().int(), count: z.number().int() })),
  quizAccuracy: z.number().nullable(),
  roots: z.array(
    z.object({
      rootId: z.number().int(),
      root: z.string(),
      meaning: z.string(),
      inDeck: z.number().int(),
      mature: z.number().int(),
      total: z.number().int(),
    }),
  ),
})
export type DeckStats = z.infer<typeof DeckStats>
export const DeckQuizRequest = z
  .object({ count: z.number().int().min(1).max(50).optional(), setId: DeckId.optional() })
  .strict()
export const DeckQuizQuestion = z.object({
  cardId: z.number().int(),
  word: z.string(),
  ipa: z.string().nullable(),
  options: z.array(z.string()).min(2).max(6),
  answer: z.number().int().min(0),
})
export type DeckQuizQuestion = z.infer<typeof DeckQuizQuestion>
export const DeckQuizAnswer = z.object({ id: DeckId, correct: z.boolean() }).strict()
/** Version 1 of the learning export: dictionary words only, no sets. Still importable. */
export const LearningExportV1 = z.object({
  format: z.literal('engclaw-learning'),
  version: z.literal(1),
  exportedAt: z.number(),
  cards: z.array(z.object({ word: z.string(), ...DeckSchedule })),
  reviews: z.array(
    z.object({
      word: DeckWord,
      reviewedAt: z.number(),
      grade: z.number().int().min(1).max(5),
      prevInterval: z.number().int(),
      isNew: z.boolean(),
    }),
  ),
})
export type LearningExportV1File = z.infer<typeof LearningExportV1>
const ExportCardKey = { text: DeckText, kind: DeckCardKind, language: z.string().min(1).max(20) }
/** The on-disk learning export (`engclaw-learning-v2.json`): sets, cards and the review log. */
export const LearningExportV2 = z.object({
  format: z.literal('engclaw-learning'),
  version: z.literal(2),
  exportedAt: z.number(),
  sets: z.array(
    z.object({
      /** Only used to link cards to sets inside the file. */
      key: z.number().int(),
      name: z.string().min(1).max(100),
      description: z.string().max(500),
      source: DeckSetSource,
      isDefault: z.boolean(),
    }),
  ),
  cards: z.array(
    z.object({
      ...ExportCardKey,
      meaning: z.string().max(1000).nullable(),
      note: z.string().max(1000).nullable(),
      ipa: z.string().max(200).nullable(),
      examples: z.array(DeckExample).max(10),
      sets: z.array(z.number().int()),
      ...DeckSchedule,
    }),
  ),
  reviews: z.array(
    z.object({
      ...ExportCardKey,
      reviewedAt: z.number(),
      grade: z.number().int().min(1).max(5),
      prevInterval: z.number().int(),
      isNew: z.boolean(),
    }),
  ),
})
export type LearningExportFile = z.infer<typeof LearningExportV2>
export const LearningExport = z.discriminatedUnion('version', [LearningExportV1, LearningExportV2])
export const LearningFileResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('cancelled') }),
  z.object({ status: z.literal('error'), message: z.string() }),
  z.object({ status: z.literal('exported'), count: z.number(), path: z.string() }),
  z.object({
    status: z.literal('imported'),
    imported: z.number(),
    updated: z.number(),
    skipped: z.number(),
  }),
])
export type LearningFileResult = z.infer<typeof LearningFileResult>

export const TranscriptExportRequest = z.object({
  /** Suggested file name (the main process sanitizes it again). */
  fileName: z.string().min(1).max(200),
  text: z.string().max(5_000_000),
})
export const TextFileResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('cancelled') }),
  z.object({ status: z.literal('error'), message: z.string() }),
  z.object({ status: z.literal('saved'), path: z.string() }),
])
export type TextFileResult = z.infer<typeof TextFileResult>

export const AppEnvironment = z.object({
  appVersion: z.string(),
  platform: z.string(),
  osVersion: z.string(),
  arch: z.string(),
  electronVersion: z.string(),
  /** Inference execution providers in preference order; the first that loads is used. */
  executionProviders: z.array(z.string()),
})
export type AppEnvironment = z.infer<typeof AppEnvironment>

export const StarPromptState = z.object({
  /** True once the user starred, or chose never to be asked again. */
  done: z.boolean(),
  /** Good practice results seen so far (the reminder only appears after a few). */
  moments: z.number().int().min(0),
  /** Times the reminder was shown. */
  shown: z.number().int().min(0),
  /** Epoch ms of the last time it was shown; 0 if never. */
  lastShownAt: z.number().min(0),
})
export type StarPromptState = z.infer<typeof StarPromptState>

export const PronunciationGuideLanguage = z.union([z.literal('auto'), LocaleTag])
export type PronunciationGuideLanguage = z.infer<typeof PronunciationGuideLanguage>

export const OnboardingStepId = z.enum([
  'account',
  'languages',
  'models',
  'dictionary',
  'quick',
  'provider',
])
export type OnboardingStepId = z.infer<typeof OnboardingStepId>

/** First-run setup. A new profile sees every step; an upgraded one only what needs action. */
export const OnboardingState = z.strictObject({
  flow: z.enum(['new', 'upgrade']),
  done: z.boolean(),
  /** Where to resume; null means the first step. */
  step: OnboardingStepId.nullable(),
})
export type OnboardingState = z.infer<typeof OnboardingState>

/** English practice voice: what the learner hears and what recordings are scored against. */
export const PracticeVoice = z.enum(['female', 'male'])
export type PracticeVoice = z.infer<typeof PracticeVoice>

export const AppSettings = z.object({
  /** Null until the main process has looked at the profile (and after "delete all data"). */
  onboarding: OnboardingState.nullable().default(null),
  /** Target language for learning, separate from the interface locale. */
  learningLanguage: LearningLanguage.default('en'),
  pronunciationGuideLanguage: PronunciationGuideLanguage.default('auto'),
  practiceVoice: PracticeVoice.default('female'),
  /** Stop recording after ~2 s of silence once speech was heard. */
  silenceAutoStop: z.boolean().default(true),
  /** Check GitHub releases for a newer version on launch. */
  checkForUpdates: z.boolean().default(true),
  /** Which provider the AI features use while signed in: Engclaw AI (default) or the saved custom one. */
  llmSource: LlmSource.default('engclaw'),
  /** Colour theme: follow the OS, or force light/dark. */
  theme: z.enum(['system', 'light', 'dark']).default('system'),
  /** Flashcards: new cards introduced per study day. */
  newCardsPerDay: z.number().int().min(0).max(200).default(20),
  /** Flashcards: reviews of already-learned cards per study day. */
  reviewsPerDay: z.number().int().min(0).max(2000).default(200),
  /** Passing a card in a set's pronunciation game also counts as a "Good" review (ENGC-275). */
  gamePassReviews: z.boolean().default(false),
  /** Dictionary: fetch and show a Wikimedia illustration for concrete words. */
  wordImages: z.boolean().default(true),
  /** Converse: show the live transcript of the conversation while it is spoken. */
  captionsVisible: z.boolean().default(true),
  /** Converse: how much pronunciation is marked and coached. */
  pronunciationFeedback: PronunciationFeedback.default('balanced'),
  /** Converse: check the grammar of each message and suggest more natural ways to say it. */
  grammarFeedback: z.boolean().default(true),
  /** Translate: keep recent translations and corrections on this computer. */
  saveTranslations: z.boolean().default(true),
  /** Cloud sync: upload this computer's practice recordings, and download those of other computers (ENGC-287). */
  syncRecordings: z.boolean().default(false),
  /** Friendly "star us on GitHub" reminder: how often it was shown and whether it is finished. */
  starPrompt: StarPromptState.default({ done: false, moments: 0, shown: 0, lastShownAt: 0 }),
})
export type AppSettings = z.infer<typeof AppSettings>
// Defaults apply when loading a complete settings record. A patch must only
// write the fields the caller supplied, so one preference cannot reset another.
const appSettingsPatchShape = Object.fromEntries(
  Object.entries(AppSettings.shape).map(([key, schema]) => [
    key,
    schema.removeDefault().optional(),
  ]),
) as {
  [Key in keyof typeof AppSettings.shape]: z.ZodOptional<
    ReturnType<(typeof AppSettings.shape)[Key]['removeDefault']>
  >
}
export const AppSettingsPatch = z.strictObject(appSettingsPatchShape)

export const TranslationLanguage = LocaleTag
export type TranslationLanguage = z.infer<typeof TranslationLanguage>
export const SentenceTranslationRequest = z
  .object({
    text: z.string().trim().min(1).max(2000),
    source: LearningLanguage,
    target: TranslationLanguage,
  })
  .strict()
export type SentenceTranslationRequest = z.infer<typeof SentenceTranslationRequest>
export const SentenceTranslationResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), text: z.string().min(1).max(5000) }),
  z.object({
    ok: z.literal(false),
    code: z.enum([
      'NO_PROVIDER',
      'UNAUTHORIZED',
      'RATE_LIMIT',
      'QUOTA',
      'UNAVAILABLE',
      'TIMEOUT',
      'FAILED',
    ]),
  }),
])
export type SentenceTranslationResult = z.infer<typeof SentenceTranslationResult>

/** Longest text the translator accepts. */
export const TRANSLATE_MAX_CHARS = 5000
/** Longest context, such as "An email to my boss". */
export const TRANSLATE_CONTEXT_MAX_CHARS = 500
export const TranslateRequest = z
  .object({
    /** Chosen by the caller, so that it can cancel. */
    requestId: RequestId,
    text: z.string().trim().min(1).max(TRANSLATE_MAX_CHARS),
    /** What kind of writing it is or where it will be used, to suggest better wording. */
    context: z.string().trim().max(TRANSLATE_CONTEXT_MAX_CHARS).optional(),
    source: z.union([z.literal('auto'), TranslationLanguage]),
    target: TranslationLanguage,
  })
  .strict()
export type TranslateRequest = z.infer<typeof TranslateRequest>
export const TranslateCancelRequest = z.object({ requestId: RequestId }).strict()
export const TranslateOption = z.object({
  /** Short name and note in the app language; both empty for the plain fallback. */
  label: z.string(),
  text: z.string().min(1),
  note: z.string(),
})
export type TranslateOption = z.infer<typeof TranslateOption>
export const TranslateMeaning = z.object({
  text: z.string().min(1),
  partOfSpeech: z.string(),
  example: z.string(),
})
export type TranslateMeaning = z.infer<typeof TranslateMeaning>
export const TranslateOutput = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('options'),
    /** The first option is the recommended one. */
    options: z.array(TranslateOption).min(1).max(3),
    /** The reply could not be split into options, so this is a single plain translation. */
    fallback: z.boolean(),
  }),
  z.object({ kind: z.literal('meanings'), meanings: z.array(TranslateMeaning).min(1).max(5) }),
  /** The writer's own text, corrected. Highlights are computed by the app from the two texts. */
  z.object({
    kind: z.literal('correction'),
    corrected: z.string().min(1),
    alreadyCorrect: z.boolean(),
    /** One short reason per change, in the app language. */
    reasons: z.array(z.object({ before: z.string(), after: z.string(), reason: z.string() })),
    rewrites: z.array(TranslateOption).max(2),
    /** Only the corrected text is available: the reply could not be read. */
    fallback: z.boolean(),
  }),
  /** A single word checked for spelling. */
  z.object({
    kind: z.literal('spelling'),
    correct: z.boolean(),
    suggestions: z.array(z.string().min(1)).max(5),
  }),
])
export type TranslateOutput = z.infer<typeof TranslateOutput>
export const TranslateErrorCode = z.enum([
  'NO_PROVIDER',
  'UNAUTHORIZED',
  'RATE_LIMIT',
  'QUOTA',
  'TIMEOUT',
  'CANCELLED',
  /** The reply stopped at a token limit before it was complete. */
  'CUT_OFF',
  'FAILED',
])
export type TranslateErrorCode = z.infer<typeof TranslateErrorCode>
/** What the provider said when a call failed in a way the codes cannot name, e.g. "HTTP 404: model not found". */
const FailureDetail = z.string().max(400).optional()
export const TranslateResult = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    /** The chosen or detected source language; null when it could not be told. */
    sourceLanguage: TranslationLanguage.nullable(),
    /** The text is already in the target language, so it was corrected rather than translated. */
    sameLanguage: z.boolean(),
    result: TranslateOutput,
  }),
  z.object({ ok: z.literal(false), code: TranslateErrorCode, detail: FailureDetail }),
])
export type TranslateResult = z.infer<typeof TranslateResult>

/** Checks the grammar and wording of something the learner said in Converse (ENGC-278). */
export const GrammarCheckRequest = z
  .object({
    requestId: RequestId,
    text: z.string().trim().min(1).max(AGENT_MESSAGE_MAX_CHARS),
    language: LearningLanguage,
    /** The stored message the feedback is kept with, so a reopened conversation still shows it. */
    conversationId: z.string().min(1).max(64).optional(),
    messageId: z.number().int().positive().optional(),
  })
  .strict()
export type GrammarCheckRequest = z.infer<typeof GrammarCheckRequest>
export const GrammarCheckResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), feedback: GrammarFeedback }),
  z.object({ ok: z.literal(false), code: TranslateErrorCode, detail: FailureDetail }),
])
export type GrammarCheckResult = z.infer<typeof GrammarCheckResult>

/** Longest text the analysis accepts; longer text is answered with `TOO_LONG` (ENGC-266). */
export const ANALYZE_MAX_CHARS = 2000
export const TextAnalysisRequest = z
  .object({
    requestId: RequestId,
    /** Up to the translator's limit, so that a longer text gets `TOO_LONG` rather than a refusal. */
    text: z.string().trim().min(1).max(TRANSLATE_MAX_CHARS),
    context: z.string().trim().max(TRANSLATE_CONTEXT_MAX_CHARS).optional(),
    /** The language of the text, or `auto` to have it detected. */
    language: z.union([z.literal('auto'), TranslationLanguage]),
    /** The language of the explanations. */
    appLanguage: TranslationLanguage,
  })
  .strict()
export type TextAnalysisRequest = z.infer<typeof TextAnalysisRequest>
export const AnalysisItemKind = z.enum([
  'grammar',
  'idiom',
  'phrasal_verb',
  'collocation',
  'phrase',
  'vocabulary',
  'context',
])
export type AnalysisItemKind = z.infer<typeof AnalysisItemKind>
/** A range of the analysed text, in UTF-16 code units as `String.prototype.slice` counts them. */
export const AnalysisSpan = z
  .object({ start: z.number().int().min(0), end: z.number().int().min(1) })
  .refine((s) => s.end > s.start)
export type AnalysisSpan = z.infer<typeof AnalysisSpan>
export const AnalysisItem = z.object({
  kind: AnalysisItemKind,
  /** Null when the item is about the text as a whole or its words could not be found in it. */
  span: AnalysisSpan.nullable(),
  /** The words of the text it is about; empty when there are none. */
  text: z.string(),
  title: z.string().min(1),
  explanation: z.string(),
  /** Idioms: the word-for-word sense, next to the figurative one in `explanation`. */
  literal: z.string().optional(),
  example: z.string().optional(),
  /** The sentence it belongs to, an index into `sentences`. */
  sentence: z.number().int().min(0),
})
export type AnalysisItem = z.infer<typeof AnalysisItem>
export const AnalysisSentence = z.object({
  text: z.string().min(1),
  start: z.number().int().min(0),
  end: z.number().int().min(1),
  /** Into the app language; empty when the reply had none. */
  translation: z.string(),
})
export type AnalysisSentence = z.infer<typeof AnalysisSentence>
export const AnalysisOutput = z.object({
  overview: z.object({
    /** What the text means, in the app language. */
    meaning: z.string().min(1),
    /** Formal, neutral, casual, ... in the app language. */
    register: z.string(),
    tone: z.string(),
    /** Where or when people would say or write it. */
    usage: z.string(),
  }),
  /** One for a single sentence. */
  sentences: z.array(AnalysisSentence).min(1),
  items: z.array(AnalysisItem),
  /** The gist of a paragraph; empty for a single sentence. */
  summary: z.string(),
})
export type AnalysisOutput = z.infer<typeof AnalysisOutput>
export const TextAnalysisErrorCode = z.enum([
  ...TranslateErrorCode.options,
  /** The text is longer than `ANALYZE_MAX_CHARS`. */
  'TOO_LONG',
  /** The reply could not be read, even after one retry. */
  'BAD_OUTPUT',
])
export type TextAnalysisErrorCode = z.infer<typeof TextAnalysisErrorCode>
export const TextAnalysisSuccess = z.object({
  ok: z.literal(true),
  /** The chosen or detected language of the text; null when it could not be told. */
  language: TranslationLanguage.nullable(),
  analysis: AnalysisOutput,
})
export type TextAnalysisSuccess = z.infer<typeof TextAnalysisSuccess>
export const TextAnalysisResult = z.discriminatedUnion('ok', [
  TextAnalysisSuccess,
  z.object({ ok: z.literal(false), code: TextAnalysisErrorCode, detail: FailureDetail }),
])
export type TextAnalysisResult = z.infer<typeof TextAnalysisResult>

/** Most examples a card keeps, whatever their source. */
export const DECK_EXAMPLES_MAX = 10
export const DeckExamplesRequest = z
  .object({
    requestId: RequestId,
    cardId: DeckId,
    /** How many to write; 3 when omitted. */
    count: z.number().int().min(1).max(5).optional(),
    /** Optional background for the sentences: a topic, a situation. */
    context: z.string().trim().max(300).optional(),
  })
  .strict()
export type DeckExamplesRequest = z.infer<typeof DeckExamplesRequest>
export const DeckExamplesErrorCode = z.enum([
  ...TranslateErrorCode.options,
  /** The reply could not be read, even after one retry. */
  'BAD_OUTPUT',
  /** The card no longer exists. */
  'NOT_FOUND',
])
export type DeckExamplesErrorCode = z.infer<typeof DeckExamplesErrorCode>
export const DeckExamplesResult = z.discriminatedUnion('ok', [
  /** The card with its AI examples replaced by the new ones. */
  z.object({ ok: z.literal(true), card: DeckCard }),
  z.object({ ok: z.literal(false), code: DeckExamplesErrorCode }),
])
export type DeckExamplesResult = z.infer<typeof DeckExamplesResult>

/** AI example sentences for a dictionary word; nothing is saved. */
export const DictionaryExamplesRequest = z
  .object({
    requestId: RequestId,
    word: z.string().trim().min(1).max(100),
    language: LearningLanguage,
    /** The senses the sentences should use, from the dictionary. */
    meaning: z.string().trim().max(1000).optional(),
  })
  .strict()
export type DictionaryExamplesRequest = z.infer<typeof DictionaryExamplesRequest>
export const DictionaryExamplesErrorCode = DeckExamplesErrorCode.exclude(['NOT_FOUND'])
export type DictionaryExamplesErrorCode = z.infer<typeof DictionaryExamplesErrorCode>
export const DictionaryExamplesResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), examples: z.array(DeckExample) }),
  z.object({ ok: z.literal(false), code: DictionaryExamplesErrorCode }),
])
export type DictionaryExamplesResult = z.infer<typeof DictionaryExamplesResult>

/** A set written by AI from a topic (ENGC-274): sizes the form offers, and the most it keeps. */
export const DECK_AI_SET_SIZES = [10, 20, 30] as const
export const DECK_AI_SET_MAX = 50
export const DeckSetLevel = z.enum(['beginner', 'intermediate', 'advanced'])
export type DeckSetLevel = z.infer<typeof DeckSetLevel>
export const DeckSetGenerateRequest = z
  .object({
    requestId: RequestId,
    /** What the user wants to learn, in their words. */
    topic: z.string().trim().min(1).max(500),
    level: DeckSetLevel,
    count: z.number().int().min(1).max(DECK_AI_SET_MAX),
    kinds: z.array(DeckCardKind).min(1).max(3),
    /** Cards already suggested, for "Make more": the reply leaves them out. */
    avoid: z.array(DeckText).max(DECK_AI_SET_MAX).optional(),
  })
  .strict()
export type DeckSetGenerateRequest = z.infer<typeof DeckSetGenerateRequest>
export const DeckSetItem = z.object({
  text: DeckText,
  kind: DeckCardKind,
  /** In the app language. */
  meaning: z.string().trim().min(1).max(500),
  example: z.string().trim().max(500).nullable(),
  exampleTranslation: z.string().trim().max(500).nullable(),
})
export type DeckSetItem = z.infer<typeof DeckSetItem>
export const DeckSetGenerateErrorCode = z.enum([
  ...TranslateErrorCode.options,
  'BAD_OUTPUT',
  /** The provider would not make a set for this topic. */
  'REFUSED',
])
export type DeckSetGenerateErrorCode = z.infer<typeof DeckSetGenerateErrorCode>
export const DeckSetGenerateResult = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    items: z.array(DeckSetItem),
    /** Suggested set name and description, in the app language. */
    name: z.string(),
    description: z.string(),
  }),
  z.object({ ok: z.literal(false), code: DeckSetGenerateErrorCode }),
])
export type DeckSetGenerateResult = z.infer<typeof DeckSetGenerateResult>
export const DeckSetFromItemsRequest = z
  .object({
    name: DeckSetName,
    description: DeckSetDescription.optional(),
    items: z.array(DeckSetItem).min(1).max(DECK_AI_SET_MAX),
  })
  .strict()
export type DeckSetFromItemsRequest = z.infer<typeof DeckSetFromItemsRequest>
export const DeckSetFromItemsResult = z.object({
  set: DeckSet,
  /** New cards, and cards the deck already had that joined the set. */
  created: z.number().int(),
  linked: z.number().int(),
})
export type DeckSetFromItemsResult = z.infer<typeof DeckSetFromItemsResult>

/** Exporting one set to a CSV file to share (ENGC-279). */
export const DeckSetExportRequest = z.object({ id: DeckId }).strict()
/** `tooBig`: the importer could not read the file back, so none is written. */
export const DeckSetExportResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('cancelled') }),
  z.object({ status: z.literal('error'), message: z.string() }),
  z.object({ status: z.literal('exported'), count: z.number(), path: z.string() }),
  z.object({ status: z.literal('tooBig'), code: z.enum(['TOO_MANY_ROWS', 'TOO_LARGE']) }),
])
export type DeckSetExportResult = z.infer<typeof DeckSetExportResult>
/** Why a CSV file could not be read at all. */
export const DeckCsvErrorCode = z.enum([
  'EMPTY',
  'TOO_LARGE',
  'TOO_MANY_ROWS',
  'NO_TEXT_COLUMN',
  'NOT_TEXT',
  'READ_FAILED',
])
export type DeckCsvErrorCode = z.infer<typeof DeckCsvErrorCode>
/** Why one row of a CSV file was left out. */
export const DeckCsvSkipReason = z.enum([
  'NO_TEXT',
  'TEXT_TOO_LONG',
  'BAD_KIND',
  'BAD_LANGUAGE',
  'TOO_LONG',
])
export type DeckCsvSkipReason = z.infer<typeof DeckCsvSkipReason>
/** A CSV file read and checked, nothing saved yet: what importing it would do. */
export const DeckSetImportPreview = z.object({
  status: z.literal('preview'),
  /** Names the file kept in the main process; pass it to save. */
  token: z.string(),
  /** From the file name; the user may change it. */
  name: z.string(),
  /** Cards to import, of which `existing` the deck already has. */
  cards: z.number().int(),
  fresh: z.number().int(),
  existing: z.number().int(),
  /** Rows repeating a card earlier in the file. */
  duplicates: z.number().int(),
  /** Rows left out, the first ones (spreadsheet row numbers), and how many in all. */
  skipped: z.array(z.object({ row: z.number().int(), reason: DeckCsvSkipReason })),
  skippedTotal: z.number().int(),
})
export type DeckSetImportPreview = z.infer<typeof DeckSetImportPreview>
export const DeckSetImportOpenResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('cancelled') }),
  z.object({ status: z.literal('error'), code: DeckCsvErrorCode }),
  DeckSetImportPreview,
])
export type DeckSetImportOpenResult = z.infer<typeof DeckSetImportOpenResult>
export const DeckSetImportSaveRequest = z
  .object({ token: z.string().min(1).max(100), name: DeckSetName })
  .strict()

/** A successful translation or correction, as kept in history. */
const TranslationHistoryFields = {
  text: z.string().min(1).max(TRANSLATE_MAX_CHARS),
  context: z.string().max(TRANSLATE_CONTEXT_MAX_CHARS),
  source: z.union([z.literal('auto'), TranslationLanguage]),
  target: TranslationLanguage,
}
/**
 * A successful translation, correction or analysis, as kept in history. Rows saved before
 * analyses existed have no `kind` and read as translations. For an analysis, `source` is the
 * language asked for and `target` the language of the explanations.
 */
export const TranslationHistoryEntry = z.union([
  z.object({
    ...TranslationHistoryFields,
    kind: z.literal('translation').default('translation'),
    result: z.object({
      ok: z.literal(true),
      sourceLanguage: TranslationLanguage.nullable(),
      sameLanguage: z.boolean(),
      result: TranslateOutput,
    }),
  }),
  z.object({
    ...TranslationHistoryFields,
    kind: z.literal('analysis'),
    result: TextAnalysisSuccess,
  }),
])
/** What is saved; `kind` may be left out for a translation. */
export type TranslationHistoryEntry = z.input<typeof TranslationHistoryEntry>
/** A result as it is read back, with its `kind`. */
export type TranslationShown = z.output<typeof TranslationHistoryEntry>
const HistoryMeta = { id: z.string(), createdAt: z.number() }
export const TranslationHistoryItem = z.union([
  TranslationHistoryEntry.options[0].extend(HistoryMeta),
  TranslationHistoryEntry.options[1].extend(HistoryMeta),
])
export type TranslationHistoryItem = z.infer<typeof TranslationHistoryItem>
export const TranslationHistoryDeleteRequest = z.object({ id: z.string().max(64) }).strict()

/** Quick access: staying in the tray, the global shortcut, the quick window and the floating button. */
export const QuickAccessSettings = z.object({
  /** Everything is on out of the box (D69). */
  enabled: z.boolean().default(true),
  /** Empty when the shortcut is turned off. */
  shortcut: z.string().max(60).default('Alt+Shift+T'),
  floating: z.boolean().default(true),
  startAtLogin: z.boolean().default(true),
  /** The system's login item has been set up for these defaults. */
  loginItemSet: z.boolean().default(false),
  /** The first close of the main window was explained. */
  toldStillRunning: z.boolean().default(false),
  /** What the quick window is set to when it opens (ENGC-268). */
  defaultAction: z.enum(['translate', 'analyze']).default('translate'),
})
export type QuickAccessSettings = z.infer<typeof QuickAccessSettings>
export const QuickAccessPatch = z.strictObject({
  enabled: z.boolean().optional(),
  shortcut: z.string().max(60).optional(),
  floating: z.boolean().optional(),
  startAtLogin: z.boolean().optional(),
  defaultAction: z.enum(['translate', 'analyze']).optional(),
})
export type QuickAccessPatch = z.infer<typeof QuickAccessPatch>
export const QuickAccessState = z.object({
  settings: QuickAccessSettings,
  platform: z.string(),
  /** False where the desktop shows no tray icons; quick access then cannot be turned on. */
  tray: z.boolean(),
  floating: z.enum(['available', 'wayland']),
  /** The screen edge the floating button hangs on. */
  floatingSide: z.enum(['left', 'right']),
  /** The floating button is slid out because the pointer is on it. */
  floatingOpen: z.boolean(),
  /** `inactive` while quick access is off. */
  shortcut: z.enum(['inactive', 'off', 'registered', 'taken']),
  /** The quick window stays open when focus moves away. */
  pinned: z.boolean(),
})
export type QuickAccessState = z.infer<typeof QuickAccessState>
export const ShortcutError = z.enum(['invalid', 'reserved', 'taken'])
export type ShortcutError = z.infer<typeof ShortcutError>
export const QuickAccessUpdateResult = z.object({
  state: QuickAccessState,
  /** Why a new shortcut was not taken over; the previous one stays. */
  rejected: ShortcutError.nullable(),
})
export type QuickAccessUpdateResult = z.infer<typeof QuickAccessUpdateResult>
export const QuickWindowOpenMainRequest = z
  .object({
    route: z
      .string()
      .max(500)
      .regex(/^\/(translate|dictionary|settings)(\?[^#]*)?$/),
    /** The result on screen, for `/translate?handoff=1` to show as it is (ENGC-268). */
    show: TranslationHistoryEntry.optional(),
  })
  .strict()
export const FloatingActionRequest = z
  .object({ action: z.enum(['drag', 'drop', 'open', 'menu']) })
  .strict()
export const AppNavigateEvent = z.object({ route: z.string() })

export const IPC = {
  ping: 'app:ping',
  settingsGetLanguage: 'settings:getLanguage',
  settingsSetLanguage: 'settings:setLanguage',
  settingsLanguageChanged: 'settings:languageChanged',
  /** The app menu asks the renderer to open the searchable language picker. */
  settingsOpenLanguagePicker: 'settings:openLanguagePicker',
  historySave: 'history:save',
  historyList: 'history:list',
  historyAudio: 'history:audio',
  historyDelete: 'history:delete',
  historyExport: 'history:export',
  historyImport: 'history:import',
  appGetSettings: 'app:getSettings',
  appUpdateSettings: 'app:updateSettings',
  appDeleteAllData: 'app:deleteAllData',
  appOpenMicSettings: 'app:openMicSettings',
  appOpenExternal: 'app:openExternal',
  appGetEnvironment: 'app:getEnvironment',
  modelsList: 'models:list',
  modelsDownload: 'models:download',
  modelsCancel: 'models:cancel',
  modelsRemove: 'models:remove',
  modelsDiscard: 'models:discard',
  modelsRemoveOld: 'models:removeOld',
  modelsUnused: 'models:unused',
  modelsRemoveUnused: 'models:removeUnused',
  modelsGetDir: 'models:getDir',
  modelsChooseDir: 'models:chooseDir',
  modelsDiskInfo: 'models:diskInfo',
  modelsOpenFolder: 'models:openFolder',
  modelsProgress: 'models:progress',
  youtubeMeta: 'youtube:meta',
  youtubeTranscript: 'youtube:transcript',
  youtubeSaveGeneratedTranscript: 'youtube:saveGeneratedTranscript',
  youtubeAudioRange: 'youtube:audioRange',
  youtubeRecent: 'youtube:recent',
  youtubeGetSettings: 'youtube:getSettings',
  youtubeSaveSettings: 'youtube:saveSettings',
  youtubeIpa: 'youtube:ipa',
  youtubeProsody: 'youtube:prosody',
  playerLoad: 'player:load',
  playerBounds: 'player:bounds',
  playerCommand: 'player:command',
  playerClose: 'player:close',
  playerEvent: 'player:event',
  ttsSpeak: 'tts:speak',
  dictionarySearch: 'dictionary:search',
  dictionaryWord: 'dictionary:word',
  dictionaryRoot: 'dictionary:root',
  dictionaryRoots: 'dictionary:roots',
  dictionaryImage: 'dictionary:image',
  dictionaryList: 'dictionary:list',
  dictionaryConfigure: 'dictionary:configure',
  dictionaryRemove: 'dictionary:remove',
  dictionaryLookup: 'dictionary:lookup',
  dictionaryResource: 'dictionary:resource',
  dictionaryPacks: 'dictionary:packs',
  dictionaryPackDownload: 'dictionary:packDownload',
  dictionaryPackCancel: 'dictionary:packCancel',
  dictionaryPackProgress: 'dictionary:packProgress',
  dictionaryImportPick: 'dictionary:importPick',
  dictionaryImportDrop: 'dictionary:importDrop',
  dictionaryImportStart: 'dictionary:importStart',
  dictionaryImportCancel: 'dictionary:importCancel',
  dictionaryImportProgress: 'dictionary:importProgress',
  gameChapter: 'game:chapter',
  gameMap: 'game:map',
  gameWorld: 'game:world',
  gameRecord: 'game:record',
  soundsProgress: 'sounds:progress',
  soundsRecord: 'sounds:record',
  llmTranslateSentence: 'llm:translateSentence',
  translateRun: 'translate:run',
  translateCancel: 'translate:cancel',
  translateHistory: 'translate:history',
  translateHistoryDelete: 'translate:historyDelete',
  translateHistoryClear: 'translate:historyClear',
  analyzeRun: 'analyze:run',
  analyzeCancel: 'analyze:cancel',
  /** The result the quick window handed to the main window, once. */
  translateTakeHandoff: 'translate:takeHandoff',
  quickAccessGet: 'quick:get',
  quickAccessUpdate: 'quick:update',
  quickAccessChanged: 'quick:changed',
  quickWindowOpen: 'quick:open',
  quickWindowHide: 'quick:hide',
  quickWindowPin: 'quick:pin',
  quickWindowOpenMain: 'quick:openMain',
  floatingAction: 'quick:floating',
  appNavigate: 'app:navigate',
  llmStatus: 'llm:status',
  llmSave: 'llm:save',
  llmTest: 'llm:test',
  llmRemove: 'llm:remove',
  engclawStatus: 'engclaw:status',
  engclawSignIn: 'engclaw:signIn',
  engclawCancelSignIn: 'engclaw:cancelSignIn',
  engclawSignOut: 'engclaw:signOut',
  engclawRefresh: 'engclaw:refresh',
  engclawSignInPassword: 'engclaw:signInPassword',
  engclawSignUp: 'engclaw:signUp',
  engclawConfirmSignUp: 'engclaw:confirmSignUp',
  engclawResendCode: 'engclaw:resendCode',
  engclawForgotPassword: 'engclaw:forgotPassword',
  engclawResetPassword: 'engclaw:resetPassword',
  syncStatus: 'sync:status',
  syncNow: 'sync:now',
  syncJoin: 'sync:join',
  syncUsage: 'sync:usage',
  syncRecordings: 'sync:recordings',
  syncEraseCloud: 'sync:eraseCloud',
  syncChanged: 'sync:changed',
  agentSend: 'agent:send',
  agentCancel: 'agent:cancel',
  agentMessages: 'agent:messages',
  agentFindings: 'agent:findings',
  agentGrammar: 'agent:grammar',
  agentGrammarCancel: 'agent:grammarCancel',
  agentSimilarWords: 'agent:similarWords',
  agentList: 'agent:list',
  agentEvent: 'agent:event',
  deckAdd: 'deck:add',
  deckRemove: 'deck:remove',
  deckHas: 'deck:has',
  deckNext: 'deck:next',
  deckReview: 'deck:review',
  deckStats: 'deck:stats',
  deckQuiz: 'deck:quiz',
  deckQuizAnswer: 'deck:quizAnswer',
  deckExport: 'deck:export',
  transcriptExport: 'transcript:export',
  deckImport: 'deck:import',
  deckSets: 'deck:sets',
  deckSetCreate: 'deck:setCreate',
  deckSetUpdate: 'deck:setUpdate',
  deckSetOrphans: 'deck:setOrphans',
  deckSetDelete: 'deck:setDelete',
  deckCards: 'deck:cards',
  deckCardsMove: 'deck:cardsMove',
  deckCardsCopy: 'deck:cardsCopy',
  deckCardRemove: 'deck:cardRemove',
  deckCardAdd: 'deck:cardAdd',
  deckCardUpdate: 'deck:cardUpdate',
  deckCardFind: 'deck:cardFind',
  deckExamples: 'deck:examples',
  deckExamplesCancel: 'deck:examplesCancel',
  dictionaryExamples: 'dictionary:examples',
  dictionaryExamplesCancel: 'dictionary:examplesCancel',
  deckSetGenerate: 'deck:setGenerate',
  deckSetGenerateCancel: 'deck:setGenerateCancel',
  deckSetFromItems: 'deck:setFromItems',
  deckSetExport: 'deck:setExport',
  deckSetImportOpen: 'deck:setImportOpen',
  deckSetImportSave: 'deck:setImportSave',
  deckGameProgress: 'deck:gameProgress',
  deckGameRecord: 'deck:gameRecord',
  inferenceAnalyze: 'inference:analyze',
  inferenceTranscribe: 'inference:transcribe',
  inferenceIntonation: 'inference:intonation',
  contoursHas: 'contours:has',
  inferencePhonemize: 'inference:phonemize',
  inferenceLanguages: 'inference:languages',
  inferenceCancel: 'inference:cancel',
  inferenceVad: 'inference:vad',
  inferenceProgress: 'inference:progress',
} as const

const noArgs = z.undefined()

/**
 * Every renderer -> main request/response channel. This registry is the single source of truth:
 * main registers handlers only for these channels, and preload exposes only methods built from
 * them. A channel without an entry here cannot be wired up (the types stop it).
 */
export const invokeChannels = {
  [IPC.ping]: { request: PingRequest, response: PingResponse },
  [IPC.settingsGetLanguage]: { request: noArgs, response: z.string() },
  [IPC.settingsSetLanguage]: { request: LanguageRequest, response: z.string() },
  [IPC.historySave]: { request: HistorySaveRequest, response: HistoryAttempt },
  [IPC.historyList]: {
    request: HistoryListRequest.optional(),
    response: z.object({ attempts: z.array(HistoryAttempt), total: z.number() }),
  },
  [IPC.historyAudio]: {
    request: HistoryIdRequest,
    response: z.custom<Float32Array>((v) => v instanceof Float32Array).nullable(),
  },
  [IPC.historyDelete]: { request: HistoryIdRequest, response: z.boolean() },
  /** Opens a save dialog and writes every attempt (with recordings) as JSON. */
  [IPC.historyExport]: { request: noArgs, response: HistoryFileResult },
  /** Opens a file picker and merges attempts from an export (existing ids are skipped). */
  [IPC.historyImport]: { request: noArgs, response: HistoryFileResult },
  [IPC.appGetSettings]: { request: noArgs, response: AppSettings },
  [IPC.appUpdateSettings]: { request: AppSettingsPatch, response: AppSettings },
  /** Deletes history, recordings and preferences (not downloaded models). */
  [IPC.appDeleteAllData]: { request: noArgs, response: z.null() },
  /** Opens the OS microphone privacy settings; false where the OS has no such page. */
  [IPC.appOpenMicSettings]: { request: noArgs, response: z.boolean() },
  /** Opens an https URL in the system browser; false when it is not allowed or the OS could not open it. */
  [IPC.appOpenExternal]: {
    request: z.object({ url: z.string().max(8192) }).strict(),
    response: z.boolean(),
  },
  /** Non-identifying app/OS facts for bug reports (no user name, paths or hostnames). */
  [IPC.appGetEnvironment]: { request: noArgs, response: AppEnvironment },
  [IPC.modelsList]: { request: noArgs, response: z.array(ModelStatus) },
  [IPC.modelsDownload]: { request: ModelRef, response: ModelOpResult },
  [IPC.modelsCancel]: { request: ModelRef, response: z.null() },
  [IPC.modelsRemove]: { request: ModelRef, response: ModelOpResult },
  [IPC.modelsDiscard]: { request: ModelRef, response: ModelOpResult },
  [IPC.modelsRemoveOld]: { request: ModelRefs, response: ModelOpResult },
  [IPC.modelsUnused]: { request: noArgs, response: ModelsUnused },
  [IPC.modelsRemoveUnused]: { request: noArgs, response: ModelOpResult },
  [IPC.modelsGetDir]: { request: noArgs, response: z.string() },
  /** Opens a folder picker and saves the folder if it is writable with enough room. */
  [IPC.modelsChooseDir]: { request: noArgs, response: ModelsDirChoice },
  /** Writability and free space of the current models folder. */
  [IPC.modelsDiskInfo]: { request: noArgs, response: ModelsDiskInfo },
  [IPC.modelsOpenFolder]: { request: noArgs, response: z.null() },
  [IPC.youtubeMeta]: { request: VideoRef, response: youtubeResult(VideoMeta) },
  [IPC.youtubeTranscript]: {
    request: TranscriptRequest,
    response: youtubeResult(z.array(TranscriptCue)),
  },
  [IPC.youtubeSaveGeneratedTranscript]: { request: GeneratedTranscriptSave, response: z.null() },
  [IPC.youtubeAudioRange]: {
    request: AudioRangeRequest,
    response: youtubeResult(AudioRangeResponse),
  },
  /** Videos opened before (with a cached transcript), newest first. */
  [IPC.youtubeRecent]: { request: noArgs, response: z.array(RecentVideo) },
  /** Remembered practice settings for a video, or null when none were saved. */
  [IPC.youtubeGetSettings]: { request: VideoRef, response: SentenceSettings.nullable() },
  [IPC.youtubeSaveSettings]: { request: SentenceSettingsSave, response: z.null() },
  [IPC.youtubeIpa]: {
    request: TranscriptIpaRequest,
    response: inferenceResult(z.array(z.array(IpaWord))),
  },
  [IPC.youtubeProsody]: {
    request: SegmentProsodyRequest,
    response: inferenceResult(SegmentProsody.nullable()),
  },
  /** Creates (or replaces) the sandboxed player view for a video, hidden until bounds are set. */
  [IPC.playerLoad]: { request: VideoRef, response: z.null() },
  [IPC.playerBounds]: { request: PlayerBounds, response: z.null() },
  [IPC.playerCommand]: { request: PlayerCommand, response: z.null() },
  /** Destroys the player view. */
  [IPC.playerClose]: { request: noArgs, response: z.null() },
  [IPC.ttsSpeak]: { request: SpeakRequest, response: SpeakResponse },
  /** Autocomplete: prefix matches first, then fuzzy (typo-tolerant) ones. */
  [IPC.dictionarySearch]: {
    request: DictionarySearchRequest,
    response: z.array(DictionarySearchResult),
  },
  [IPC.dictionaryWord]: { request: DictionaryIdRequest, response: DictionaryWord.nullable() },
  [IPC.dictionaryRoot]: { request: DictionaryIdRequest, response: DictionaryRoot.nullable() },
  /** Illustration for a word, or null when there is none, images are off, or the network failed. */
  [IPC.dictionaryImage]: { request: DictionaryIdRequest, response: WordImage.nullable() },
  [IPC.dictionaryList]: {
    request: DictionaryListRequest.optional(),
    response: z.array(InstalledDictionary),
  },
  [IPC.dictionaryConfigure]: {
    request: DictionaryConfigureRequest,
    response: z.array(InstalledDictionary),
  },
  [IPC.dictionaryRemove]: {
    request: DictionaryRemoveRequest,
    response: z.array(InstalledDictionary),
  },
  [IPC.dictionaryLookup]: { request: DictionaryLookupRequest, response: DictionaryLookupResult },
  [IPC.dictionaryResource]: {
    request: DictionaryResourceRequest,
    response: DictionaryResource.nullable(),
  },
  [IPC.dictionaryPacks]: {
    request: DictionaryListRequest.optional(),
    response: z.array(DictionaryPack),
  },
  [IPC.dictionaryPackDownload]: {
    request: DictionaryPackDownloadRequest,
    response: ModelOpResult,
  },
  [IPC.dictionaryPackCancel]: { request: DictionaryPackRequest, response: z.null() },
  [IPC.dictionaryImportPick]: {
    request: DictionaryImportPickRequest,
    response: DictionaryImportInspectResult,
  },
  [IPC.dictionaryImportDrop]: {
    request: DictionaryImportDropRequest,
    response: DictionaryImportInspectResult,
  },
  [IPC.dictionaryImportStart]: {
    request: DictionaryImportStartRequest,
    response: DictionaryImportResult,
  },
  [IPC.dictionaryImportCancel]: { request: DictionaryImportCancelRequest, response: z.null() },
  /** A chapter by its 1-based global order (null when out of range), plus the catalog size. */
  [IPC.gameChapter]: { request: GameChapterRequest, response: GameChapter },
  /** World list, catalog size and every passed chapter: the level map's first paint. */
  [IPC.gameMap]: { request: noArgs, response: GameMap },
  /** The chapters of one world (the map loads worlds lazily). */
  [IPC.gameWorld]: { request: GameWorldRequest, response: GameWorld },
  /** Stores a passed run; stars and scores only improve. */
  [IPC.gameRecord]: { request: GameRecordRequest, response: GameRecordResult },
  /** Every passed IPA learning sound. */
  [IPC.soundsProgress]: { request: noArgs, response: SoundProgressList },
  /** Stores a passed sound chapter; stars and scores only improve. */
  [IPC.soundsRecord]: { request: SoundRecordRequest, response: SoundRecordResult },
  [IPC.llmTranslateSentence]: {
    request: SentenceTranslationRequest,
    response: SentenceTranslationResult,
  },
  /** Translates with the AI provider, offering several options or meanings. */
  [IPC.translateRun]: { request: TranslateRequest, response: TranslateResult },
  [IPC.translateCancel]: { request: TranslateCancelRequest, response: z.null() },
  [IPC.translateHistory]: { request: noArgs, response: z.array(TranslationHistoryItem) },
  [IPC.translateHistoryDelete]: { request: TranslationHistoryDeleteRequest, response: z.null() },
  [IPC.translateHistoryClear]: { request: noArgs, response: z.null() },
  /** Breaks a sentence or paragraph down: grammar, idioms, phrases, vocabulary and context. */
  [IPC.analyzeRun]: { request: TextAnalysisRequest, response: TextAnalysisResult },
  [IPC.analyzeCancel]: { request: TranslateCancelRequest, response: z.null() },
  [IPC.translateTakeHandoff]: { request: noArgs, response: TranslationHistoryEntry.nullable() },
  [IPC.quickAccessGet]: { request: noArgs, response: QuickAccessState },
  [IPC.quickAccessUpdate]: { request: QuickAccessPatch, response: QuickAccessUpdateResult },
  [IPC.quickWindowOpen]: { request: noArgs, response: z.null() },
  [IPC.quickWindowHide]: { request: noArgs, response: z.null() },
  [IPC.quickWindowPin]: { request: z.object({ pinned: z.boolean() }).strict(), response: z.null() },
  /** Shows the main window at a page. */
  [IPC.quickWindowOpenMain]: { request: QuickWindowOpenMainRequest, response: z.null() },
  [IPC.floatingAction]: { request: FloatingActionRequest, response: z.null() },
  [IPC.llmStatus]: { request: noArgs, response: LlmProviderStatus },
  [IPC.llmSave]: { request: LlmProviderSaveRequest, response: LlmSaveResult },
  /** Lists `/models` on the draft settings; secrets stay in main. */
  [IPC.llmTest]: { request: LlmProviderTestRequest, response: LlmTestResult },
  [IPC.llmRemove]: { request: noArgs, response: LlmProviderStatus },
  [IPC.engclawStatus]: { request: noArgs, response: EngclawStatus },
  /** Opens the system browser at the Engclaw login; resolves when sign-in ends. */
  [IPC.engclawSignIn]: { request: noArgs, response: EngclawResult },
  [IPC.engclawCancelSignIn]: { request: noArgs, response: EngclawStatus },
  [IPC.engclawSignOut]: { request: noArgs, response: EngclawStatus },
  /** Renews the session and the entitlements. */
  [IPC.engclawRefresh]: { request: noArgs, response: EngclawResult },
  /** Email and password through SRP in the main process; the password is never stored or logged. */
  [IPC.engclawSignInPassword]: {
    request: EngclawSignInPasswordRequest,
    response: EngclawFlowResult,
  },
  [IPC.engclawSignUp]: { request: EngclawSignInPasswordRequest, response: EngclawFlowResult },
  /** Confirms the address with the emailed code, then signs in with the same password. */
  [IPC.engclawConfirmSignUp]: { request: EngclawConfirmRequest, response: EngclawFlowResult },
  [IPC.engclawResendCode]: { request: EngclawEmailRequest, response: EngclawFlowResult },
  [IPC.engclawForgotPassword]: { request: EngclawEmailRequest, response: EngclawFlowResult },
  /** Sets the new password with the emailed code, then signs in. */
  [IPC.engclawResetPassword]: { request: EngclawConfirmRequest, response: EngclawFlowResult },
  [IPC.syncStatus]: { request: noArgs, response: SyncStatus },
  /** Counts of what the account holds and what this computer holds, for "Combine them?". Changes nothing. */
  /** Combines this computer with the account (after a backup) and starts syncing. Never removes data here. */
  [IPC.syncJoin]: { request: noArgs, response: SyncJoinResult },
  [IPC.syncUsage]: { request: noArgs, response: SyncUsageResult },
  [IPC.syncRecordings]: { request: noArgs, response: SyncRecordingsInfo },
  /** Deletes the copy in the account (entities and recordings). Nothing is deleted on this computer. */
  [IPC.syncEraseCloud]: { request: noArgs, response: SyncEraseResult },
  /** Runs a sync now and answers when it is over. */
  [IPC.syncNow]: { request: noArgs, response: SyncStatus },
  /** Starts a streamed reply; deltas arrive on `agent:event`. Refuses (BUSY) while one is running. */
  [IPC.agentSend]: { request: AgentSendRequest, response: AgentSendResult },
  [IPC.agentCancel]: { request: AgentCancelRequest, response: z.null() },
  [IPC.agentMessages]: { request: AgentMessagesRequest, response: z.array(AgentMessage) },
  [IPC.agentFindings]: { request: AgentFindingsRequest, response: z.null() },
  [IPC.agentGrammar]: { request: GrammarCheckRequest, response: GrammarCheckResult },
  [IPC.agentGrammarCancel]: { request: TranslateCancelRequest, response: z.null() },
  [IPC.agentSimilarWords]: {
    request: SimilarWordsRequest,
    response: z.array(SimilarWordSuggestion).max(5),
  },
  /** Conversations that have at least one message, newest first. */
  [IPC.agentList]: { request: noArgs, response: z.array(AgentConversation) },
  [IPC.dictionaryRoots]: {
    request: DictionaryRootsRequest.optional(),
    response: DictionaryRootList,
  },
  /** Adds words (or a whole root family) to the flashcard deck; words already in it are skipped. */
  [IPC.deckAdd]: { request: DeckAddRequest, response: DeckAddResult },
  [IPC.deckRemove]: { request: DeckWordRequest, response: z.boolean() },
  /** Which of the given words are in the deck. */
  [IPC.deckHas]: { request: DeckHasRequest, response: z.array(z.string()) },
  /** Next card to study (due first, then new within the daily limits), optionally for one root only. */
  [IPC.deckNext]: { request: DeckNextRequest.optional(), response: DeckSession },
  [IPC.deckReview]: { request: DeckReviewRequest, response: DeckCard },
  [IPC.deckStats]: { request: DeckStatsRequest.optional(), response: DeckStats },
  /** Word-to-definition multiple choice over deck words; never changes schedules. */
  [IPC.deckQuiz]: { request: DeckQuizRequest.optional(), response: z.array(DeckQuizQuestion) },
  [IPC.deckQuizAnswer]: { request: DeckQuizAnswer, response: z.null() },
  [IPC.deckExport]: { request: noArgs, response: LearningFileResult },
  [IPC.deckImport]: { request: noArgs, response: LearningFileResult },
  /** Every set with its counts, the default set first. */
  [IPC.deckSets]: { request: noArgs, response: z.array(DeckSet) },
  [IPC.deckSetCreate]: { request: DeckSetCreateRequest, response: DeckSet },
  [IPC.deckSetUpdate]: { request: DeckSetUpdateRequest, response: DeckSet },
  /** How many cards are in this set and no other, for the delete confirmation. */
  [IPC.deckSetOrphans]: { request: DeckSetIdRequest, response: z.number().int() },
  /** The default set cannot be deleted. */
  [IPC.deckSetDelete]: { request: DeckSetDeleteRequest, response: DeckSetDeleteResult },
  /** Cards of one set, or of the whole deck. */
  [IPC.deckCards]: { request: DeckCardsRequest.optional(), response: z.array(DeckCard) },
  [IPC.deckCardsMove]: { request: DeckCardsMoveRequest, response: z.number().int() },
  [IPC.deckCardsCopy]: { request: DeckCardsCopyRequest, response: z.number().int() },
  [IPC.deckCardRemove]: { request: DeckCardRemoveRequest, response: DeckCardRemoveResult },
  /** Adds a word, phrase or idiom card; an existing identical card joins the set instead. */
  [IPC.deckCardAdd]: { request: DeckCardAddRequest, response: DeckCardAddResult },
  [IPC.deckCardUpdate]: { request: DeckCardUpdateRequest, response: DeckCard },
  /** The card with this text and kind (spaces collapsed) in a language, if there is one. */
  [IPC.deckCardFind]: { request: DeckCardFindRequest, response: DeckCard.nullable() },
  [IPC.deckExamples]: { request: DeckExamplesRequest, response: DeckExamplesResult },
  [IPC.deckExamplesCancel]: { request: TranslateCancelRequest, response: z.null() },
  [IPC.dictionaryExamples]: {
    request: DictionaryExamplesRequest,
    response: DictionaryExamplesResult,
  },
  [IPC.dictionaryExamplesCancel]: { request: TranslateCancelRequest, response: z.null() },
  [IPC.deckSetGenerate]: { request: DeckSetGenerateRequest, response: DeckSetGenerateResult },
  [IPC.deckSetGenerateCancel]: { request: TranslateCancelRequest, response: z.null() },
  [IPC.deckSetFromItems]: { request: DeckSetFromItemsRequest, response: DeckSetFromItemsResult },
  /** Opens a save dialog and writes one set's cards as CSV (content only). */
  [IPC.deckSetExport]: { request: DeckSetExportRequest, response: DeckSetExportResult },
  /** Opens a CSV file and checks it; nothing is saved until `deckSetImportSave`. */
  [IPC.deckSetImportOpen]: { request: noArgs, response: DeckSetImportOpenResult },
  /** Saves the opened file as a new set; fails if the file is no longer open or has no cards. */
  [IPC.deckSetImportSave]: {
    request: DeckSetImportSaveRequest,
    response: DeckSetFromItemsResult,
  },
  [IPC.deckGameProgress]: { request: DeckGameProgressRequest, response: z.array(DeckGameEntry) },
  [IPC.deckGameRecord]: { request: DeckGameRecordRequest, response: DeckGameRecordResult },
  /** Opens a save dialog and writes the transcript text as UTF-8. */
  [IPC.transcriptExport]: { request: TranscriptExportRequest, response: TextFileResult },
  [IPC.inferenceAnalyze]: {
    request: AnalyzeRequest,
    response: inferenceResult(PronunciationResult),
  },
  [IPC.inferenceTranscribe]: {
    request: TranscribeRequest,
    response: inferenceResult(TranscribeResult),
  },
  [IPC.inferenceIntonation]: {
    request: IntonationRequest,
    response: inferenceResult(IntonationResult),
  },
  /** Whether the reference contour of a video segment is already cached. */
  [IPC.contoursHas]: { request: SegmentRange, response: z.boolean() },
  [IPC.inferencePhonemize]: {
    request: PhonemizeRequest,
    response: inferenceResult(PhonemizeResult),
  },
  [IPC.inferenceLanguages]: { request: noArgs, response: z.array(LanguageInfo) },
  [IPC.inferenceCancel]: { request: CancelRequest, response: z.null() },
  [IPC.inferenceVad]: { request: VadRequest, response: inferenceResult(VadResult) },
} as const

/** Main -> renderer push channels and their payload schemas. */
export const eventChannels = {
  [IPC.dictionaryPackProgress]: ModelProgress,
  [IPC.quickAccessChanged]: QuickAccessState,
  [IPC.syncChanged]: SyncStatus,
  [IPC.appNavigate]: AppNavigateEvent,
  [IPC.dictionaryImportProgress]: DictionaryImportProgress,
  [IPC.settingsLanguageChanged]: z.string(),
  [IPC.settingsOpenLanguagePicker]: z.null(),
  [IPC.modelsProgress]: ModelProgress,
  [IPC.inferenceProgress]: InferenceProgress,
  [IPC.playerEvent]: PlayerEvent,
  [IPC.agentEvent]: AgentEvent,
} as const

export type InvokeChannel = keyof typeof invokeChannels
export type EventChannel = keyof typeof eventChannels
export type EventPayload<C extends EventChannel> = z.infer<(typeof eventChannels)[C]>
export type InvokeRequest<C extends InvokeChannel> = z.infer<(typeof invokeChannels)[C]['request']>
export type InvokeResponse<C extends InvokeChannel> = z.infer<
  (typeof invokeChannels)[C]['response']
>

export const isInvokeChannel = (channel: string): channel is InvokeChannel =>
  Object.prototype.hasOwnProperty.call(invokeChannels, channel)

export const isEventChannel = (channel: string): channel is EventChannel =>
  Object.prototype.hasOwnProperty.call(eventChannels, channel)

export interface EngclawApi {
  ping(req: PingRequest): Promise<PingResponse>
  settings: {
    getLanguage(): Promise<string>
    setLanguage(req: z.infer<typeof LanguageRequest>): Promise<string>
    /** Subscribes to language changes made anywhere (e.g. the app menu); returns an unsubscribe fn. */
    onLanguageChanged(cb: (language: string) => void): () => void
    /** Fires when the app menu's "Language…" item is chosen. */
    onOpenLanguagePicker(cb: () => void): () => void
  }
  history: {
    save(req: HistorySaveRequest): Promise<HistoryAttempt>
    list(
      req?: z.infer<typeof HistoryListRequest>,
    ): Promise<{ attempts: HistoryAttempt[]; total: number }>
    /** 16 kHz mono PCM of a stored recording, or null if the attempt has none. */
    audio(req: z.infer<typeof HistoryIdRequest>): Promise<Float32Array | null>
    delete(req: z.infer<typeof HistoryIdRequest>): Promise<boolean>
    export(): Promise<HistoryFileResult>
    import(): Promise<HistoryFileResult>
  }
  app: {
    getSettings(): Promise<AppSettings>
    updateSettings(req: z.infer<typeof AppSettingsPatch>): Promise<AppSettings>
    deleteAllData(): Promise<null>
    openMicSettings(): Promise<boolean>
    openExternal(req: { url: string }): Promise<boolean>
    getEnvironment(): Promise<AppEnvironment>
  }
  models: {
    list(): Promise<ModelStatus[]>
    download(req: z.infer<typeof ModelRef>): Promise<ModelOpResult>
    cancel(req: z.infer<typeof ModelRef>): Promise<null>
    remove(req: z.infer<typeof ModelRef>): Promise<ModelOpResult>
    /** Deletes the partial download only; an installed older version stays. */
    discard(req: z.infer<typeof ModelRef>): Promise<ModelOpResult>
    removeOld(req: z.infer<typeof ModelRefs>): Promise<ModelOpResult>
    unused(): Promise<z.infer<typeof ModelsUnused>>
    removeUnused(): Promise<ModelOpResult>
    getDir(): Promise<string>
    chooseDir(): Promise<ModelsDirChoice>
    diskInfo(): Promise<ModelsDiskInfo>
    openFolder(): Promise<null>
    onProgress(cb: (e: ModelProgress) => void): () => void
  }
  youtube: {
    meta(req: z.infer<typeof VideoRef>): Promise<YouTubeResult<z.infer<typeof VideoMeta>>>
    transcript(
      req: z.infer<typeof TranscriptRequest>,
    ): Promise<YouTubeResult<z.infer<typeof TranscriptCue>[]>>
    saveGeneratedTranscript(req: z.infer<typeof GeneratedTranscriptSave>): Promise<null>
    audioRange(
      req: z.infer<typeof AudioRangeRequest>,
    ): Promise<YouTubeResult<z.infer<typeof AudioRangeResponse>>>
    recent(): Promise<RecentVideo[]>
    getSettings(req: z.infer<typeof VideoRef>): Promise<SentenceSettings | null>
    saveSettings(req: z.infer<typeof SentenceSettingsSave>): Promise<null>
    ipa(
      req: z.infer<typeof TranscriptIpaRequest>,
    ): Promise<InferenceResult<z.infer<typeof IpaWord>[][]>>
    prosody(
      req: z.infer<typeof SegmentProsodyRequest>,
    ): Promise<InferenceResult<SegmentProsody | null>>
  }
  player: {
    load(req: z.infer<typeof VideoRef>): Promise<null>
    setBounds(req: PlayerBounds): Promise<null>
    command(req: PlayerCommand): Promise<null>
    close(): Promise<null>
    onEvent(cb: (e: PlayerEvent) => void): () => void
  }
  contours: {
    /** True when the reference contour for the segment is cached, so no audio fetch is needed. */
    has(req: z.infer<typeof SegmentRange>): Promise<boolean>
  }
  dictionary: {
    search(req: z.infer<typeof DictionarySearchRequest>): Promise<DictionarySearchResult[]>
    word(req: z.infer<typeof DictionaryIdRequest>): Promise<DictionaryWord | null>
    root(req: z.infer<typeof DictionaryIdRequest>): Promise<DictionaryRoot | null>
    roots(req?: z.infer<typeof DictionaryRootsRequest>): Promise<DictionaryRootList>
    image(req: z.infer<typeof DictionaryIdRequest>): Promise<WordImage | null>
    list(req?: z.infer<typeof DictionaryListRequest>): Promise<InstalledDictionary[]>
    configure(req: DictionaryConfigureRequest): Promise<InstalledDictionary[]>
    remove(req: z.infer<typeof DictionaryRemoveRequest>): Promise<InstalledDictionary[]>
    lookup(req: z.infer<typeof DictionaryLookupRequest>): Promise<DictionaryLookupResult>
    /** AI example sentences for a word, written fresh each time; nothing is saved. */
    examples(req: DictionaryExamplesRequest): Promise<DictionaryExamplesResult>
    cancelExamples(requestId: string): Promise<null>
    /** A picture, sound or style sheet an installed dictionary carries. */
    resource(req: z.infer<typeof DictionaryResourceRequest>): Promise<DictionaryResource | null>
    /** The ready-made dictionaries on offer for a learning language. */
    packs(req?: z.infer<typeof DictionaryListRequest>): Promise<DictionaryPack[]>
    /** Downloads or updates a pack. Nothing is fetched except through this. */
    downloadPack(req: DictionaryPackDownloadRequest): Promise<ModelOpResult>
    cancelPack(req: { id: string }): Promise<null>
    onPackProgress(cb: (progress: ModelProgress) => void): () => void
    /** Opens the file dialog, then reads what was chosen. */
    importPick(req: { token: string }): Promise<DictionaryImportInspectResult>
    importFiles(req: { token: string }, files: File[]): Promise<DictionaryImportInspectResult>
    importStart(req: DictionaryImportStartRequest): Promise<DictionaryImportResult>
    importCancel(req: { token: string }): Promise<null>
    onImportProgress(cb: (progress: DictionaryImportProgress) => void): () => void
  }
  translate: {
    run(req: TranslateRequest): Promise<TranslateResult>
    cancel(requestId: string): Promise<null>
    /** Saved translations and corrections, newest first. */
    history(): Promise<TranslationHistoryItem[]>
    deleteHistory(id: string): Promise<null>
    clearHistory(): Promise<null>
    analyze(req: TextAnalysisRequest): Promise<TextAnalysisResult>
    cancelAnalyze(requestId: string): Promise<null>
    /** What "Open in app" in the quick window passed on; null once taken. */
    takeHandoff(): Promise<TranslationShown | null>
  }
  quick: {
    state(): Promise<QuickAccessState>
    update(patch: QuickAccessPatch): Promise<QuickAccessUpdateResult>
    onChanged(cb: (state: QuickAccessState) => void): () => void
    open(): Promise<null>
    hide(): Promise<null>
    pin(pinned: boolean): Promise<null>
    /** `show` is a result for `/translate?handoff=1` to show without asking again. */
    openMain(route: string, show?: TranslationShown): Promise<null>
    floating(action: z.infer<typeof FloatingActionRequest>['action']): Promise<null>
    onNavigate(cb: (e: { route: string }) => void): () => void
  }
  llm: {
    translateSentence(req: SentenceTranslationRequest): Promise<SentenceTranslationResult>
    status(): Promise<LlmProviderStatus>
    save(req: LlmProviderSaveRequest): Promise<LlmSaveResult>
    test(req: LlmProviderTestRequest): Promise<LlmTestResult>
    remove(): Promise<LlmProviderStatus>
  }
  engclaw: {
    status(): Promise<EngclawStatus>
    signIn(): Promise<EngclawResult>
    cancelSignIn(): Promise<EngclawStatus>
    signOut(): Promise<EngclawStatus>
    refresh(): Promise<EngclawResult>
    signInPassword(req: z.infer<typeof EngclawSignInPasswordRequest>): Promise<EngclawFlowResult>
    signUp(req: z.infer<typeof EngclawSignInPasswordRequest>): Promise<EngclawFlowResult>
    confirmSignUp(req: z.infer<typeof EngclawConfirmRequest>): Promise<EngclawFlowResult>
    resendCode(req: z.infer<typeof EngclawEmailRequest>): Promise<EngclawFlowResult>
    forgotPassword(req: z.infer<typeof EngclawEmailRequest>): Promise<EngclawFlowResult>
    resetPassword(req: z.infer<typeof EngclawConfirmRequest>): Promise<EngclawFlowResult>
  }
  sync: {
    status(): Promise<SyncStatus>
    syncNow(): Promise<SyncStatus>
    join(): Promise<SyncJoinResult>
    usage(): Promise<SyncUsageResult>
    recordings(): Promise<SyncRecordingsInfo>
    eraseCloud(): Promise<SyncEraseResult>
    onChanged(cb: (status: SyncStatus) => void): () => void
  }
  agent: {
    send(req: AgentSendRequest): Promise<AgentSendResult>
    cancel(req: z.infer<typeof AgentCancelRequest>): Promise<null>
    messages(req: z.infer<typeof AgentMessagesRequest>): Promise<AgentMessage[]>
    findings(req: AgentFindingsRequest): Promise<null>
    grammar(req: GrammarCheckRequest): Promise<GrammarCheckResult>
    grammarCancel(requestId: string): Promise<null>
    similarWords(req: z.infer<typeof SimilarWordsRequest>): Promise<SimilarWordSuggestion[]>
    list(): Promise<AgentConversation[]>
    onEvent(cb: (e: AgentEvent) => void): () => void
  }
  game: {
    chapter(req: z.infer<typeof GameChapterRequest>): Promise<GameChapter>
    map(): Promise<GameMap>
    world(req: z.infer<typeof GameWorldRequest>): Promise<GameWorld>
    record(req: z.infer<typeof GameRecordRequest>): Promise<z.infer<typeof GameRecordResult>>
  }
  sounds: {
    progress(): Promise<z.infer<typeof SoundProgressList>>
    record(req: z.infer<typeof SoundRecordRequest>): Promise<z.infer<typeof SoundRecordResult>>
  }
  deck: {
    add(req: z.infer<typeof DeckAddRequest>): Promise<z.infer<typeof DeckAddResult>>
    remove(req: z.infer<typeof DeckWordRequest>): Promise<boolean>
    has(req: z.infer<typeof DeckHasRequest>): Promise<string[]>
    next(req?: z.infer<typeof DeckNextRequest>): Promise<DeckSession>
    review(req: z.infer<typeof DeckReviewRequest>): Promise<DeckCard>
    stats(req?: z.infer<typeof DeckStatsRequest>): Promise<DeckStats>
    quiz(req?: z.infer<typeof DeckQuizRequest>): Promise<DeckQuizQuestion[]>
    quizAnswer(req: z.infer<typeof DeckQuizAnswer>): Promise<null>
    export(): Promise<LearningFileResult>
    import(): Promise<LearningFileResult>
    sets(): Promise<DeckSet[]>
    createSet(req: z.infer<typeof DeckSetCreateRequest>): Promise<DeckSet>
    updateSet(req: z.infer<typeof DeckSetUpdateRequest>): Promise<DeckSet>
    setOrphans(req: z.infer<typeof DeckSetIdRequest>): Promise<number>
    deleteSet(
      req: z.infer<typeof DeckSetDeleteRequest>,
    ): Promise<z.infer<typeof DeckSetDeleteResult>>
    cards(req?: z.infer<typeof DeckCardsRequest>): Promise<DeckCard[]>
    moveCards(req: z.infer<typeof DeckCardsMoveRequest>): Promise<number>
    copyCards(req: z.infer<typeof DeckCardsCopyRequest>): Promise<number>
    removeCard(
      req: z.infer<typeof DeckCardRemoveRequest>,
    ): Promise<z.infer<typeof DeckCardRemoveResult>>
    addCard(req: z.infer<typeof DeckCardAddRequest>): Promise<z.infer<typeof DeckCardAddResult>>
    updateCard(req: z.infer<typeof DeckCardUpdateRequest>): Promise<DeckCard>
    findCard(req: z.infer<typeof DeckCardFindRequest>): Promise<DeckCard | null>
    /** Writes AI example sentences for a card, replacing its earlier AI ones (ENGC-273). */
    generateExamples(req: DeckExamplesRequest): Promise<DeckExamplesResult>
    cancelExamples(requestId: string): Promise<null>
    /** Suggests cards for a topic (ENGC-274); nothing is saved. */
    generateSet(req: DeckSetGenerateRequest): Promise<DeckSetGenerateResult>
    cancelGenerateSet(requestId: string): Promise<null>
    /** Creates an AI set with the chosen suggestions; cards the deck has are linked, not copied. */
    createSetFromItems(req: DeckSetFromItemsRequest): Promise<DeckSetFromItemsResult>
    /** Shares a set as a CSV file (ENGC-279): content only, no review history. */
    exportSet(req: z.infer<typeof DeckSetExportRequest>): Promise<DeckSetExportResult>
    /** Picks and checks a CSV file; `saveImport` then creates the set. */
    openImport(): Promise<DeckSetImportOpenResult>
    saveImport(req: z.infer<typeof DeckSetImportSaveRequest>): Promise<DeckSetFromItemsResult>
    /** A set's pronunciation game (ENGC-275): best results, and recording a passed card. */
    gameProgress(req: z.infer<typeof DeckGameProgressRequest>): Promise<DeckGameEntry[]>
    recordGame(req: DeckGameRecordRequest): Promise<DeckGameRecordResult>
  }
  transcript: {
    export(req: z.infer<typeof TranscriptExportRequest>): Promise<TextFileResult>
  }
  tts: {
    /** Reference-voice audio (16 kHz mono) for a sentence; repeats are served from a disk cache. */
    speak(req: z.infer<typeof SpeakRequest>): Promise<SpeakResponse>
  }
  inference: {
    /** OpenPronounce `/pronunciation`: score a recording against the sentence it should say. */
    analyze(req: z.infer<typeof AnalyzeRequest>): Promise<InferenceResult<PronunciationResult>>
    /** `/speech2text`. */
    transcribe(
      req: z.infer<typeof TranscribeRequest>,
    ): Promise<InferenceResult<z.infer<typeof TranscribeResult>>>
    /** Fluency: compares the attempt's pitch/energy contour with the reference speech's. */
    intonation(req: z.infer<typeof IntonationRequest>): Promise<InferenceResult<IntonationResult>>
    /** `/phonemes`. */
    phonemize(
      req: z.infer<typeof PhonemizeRequest>,
    ): Promise<InferenceResult<z.infer<typeof PhonemizeResult>>>
    /** `/languages`. */
    languages(): Promise<LanguageInfo[]>
    /** Voice activity in a live recording (silence auto-stop). */
    vad(req: z.infer<typeof VadRequest>): Promise<InferenceResult<z.infer<typeof VadResult>>>
    /** Aborts a running analyze/transcribe; that call resolves with code CANCELLED. */
    cancel(req: z.infer<typeof CancelRequest>): Promise<null>
    onProgress(cb: (e: InferenceProgress) => void): () => void
  }
}
