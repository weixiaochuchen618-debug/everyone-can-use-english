import { speakMandarin } from './mandarin-speech'
// Inference worker entry (utility process): serves the main process over `rpc` messages.
import { join } from 'node:path'
import type { ContourData } from '@engclaw/ipc-contract'
import { CachedPhonemizer, TTS_MODEL_ID } from '@engclaw/pronounce'
import { EspeakProcess, speakEnglishIpa } from './espeak'
import { resolveEspeak } from './espeak-binary'
import { loadKokoro } from './kokoro'
import { InferenceError, toInferenceError } from './errors'
import { InferenceService, type ModelDirs } from './inference'
import { analyzeIntonation } from './intonation'
import { loadModelAdapter } from './model-adapter'
import { loadMoonshine, MOONSHINE_FILES } from './moonshine'
import { loadSwiftF0 } from './pitch'
import type { RpcCancel, RpcRequest, RpcResult } from './rpc'
import { runSmoke } from './smoke'
import { loadSileroVad } from './vad'
import { speechPool } from './voice-speech'
import type { KokoroLocation } from '../shared/practice-voice'

const espeak = new EspeakProcess(resolveEspeak())
const phonemizer = new CachedPhonemizer(espeak)

// Kokoro loads lazily on the first use of a voice and stays warm.
const speechFor = speechPool((files) => loadKokoro(files, (l) => espeak.phonemize(l)))
process.on('exit', () => phonemizer.dispose())

/** Loads once, on first use, and keeps the result; a failed load is tried again next time. */
function once<T>(load: (path: string) => Promise<T>): (path: string) => Promise<T> {
  let loaded: Promise<T> | null = null
  return (path) => {
    if (!loaded) {
      loaded = load(path)
      loaded.catch(() => (loaded = null))
    }
    return loaded
  }
}

// The two models shipped with the app load on first use and stay. The speech detector and
// intonation answer outside the inference queue, so a running analysis does not hold them back.
const vadFor = once((path) => loadSileroVad(path))
const pitchFor = once((path) => loadSwiftF0(path))

const inference = new InferenceService({
  loadAdapter: loadModelAdapter,
  loadTranscriber: (dir) => loadMoonshine(join(dir, MOONSHINE_FILES)),
  speechDetector: vadFor,
  pitchTracker: pitchFor,
  phonemizer,
  speak: async (text, voice) => {
    if (!voice)
      throw new InferenceError('MODEL_MISSING', 'reference voice not installed', TTS_MODEL_ID)
    return (await (await speechFor(voice)).speak(text)).samples
  },
})
const running = new Map<number, AbortController>()
const post = (m: object) => process.parentPort.postMessage(m)

async function dispatch(req: RpcRequest, signal: AbortSignal): Promise<unknown> {
  const p = req.params as {
    audio?: Float32Array
    text?: string
    pinyin?: boolean
    ipa?: boolean
    ipaExample?: string
    segmented?: boolean
    nativeText?: string
    language?: string
    reference?: { audio: Float32Array } | { contour: ContourData }
    models?: ModelDirs
    kokoro?: KokoroLocation
    soundScores?: boolean
    modelPath?: string
    frames?: Float32Array
    state?: Float32Array
  }
  const opts = {
    signal,
    onStage: (stage: string) => post({ type: 'rpc-progress', id: req.id, stage }),
  }
  switch (req.method) {
    case 'vad':
      return (await vadFor(p.modelPath!)).process(p.frames!, p.state)
    case 'analyze':
      return inference.analyze(p.audio!, p.text!, p.language, p.models ?? {}, {
        ...opts,
        ...(p.kokoro ? { voice: p.kokoro } : {}),
        ...(p.soundScores ? { soundScores: true } : {}),
      })
    case 'transcribe':
      return inference.transcribe(p.audio!, p.language, p.models ?? {}, opts)
    case 'intonation':
      return analyzeIntonation(p.audio!, p.reference!, await pitchFor(p.modelPath!))
    case 'prosody':
      return inference.prosody(p.audio!, p.text!, p.language, p.models ?? {}, opts)
    case 'phonemize':
      return inference.phonemize(p.text!, p.language)
    case 'speak': {
      if (p.language === 'en' && (p.ipa || p.ipaExample))
        return {
          samples: await speakEnglishIpa(
            p.ipaExample ?? p.text!,
            resolveEspeak(),
            p.ipaExample ? p.text : undefined,
          ),
          sampleRate: 16000,
          cached: false,
        }
      if (p.language === 'zh')
        return {
          ...(await speakMandarin(p.text!, p.pinyin, p.nativeText)),
          sampleRate: 16000,
          cached: false,
        }
      if (!p.kokoro)
        throw new InferenceError('MODEL_MISSING', 'reference voice not installed', TTS_MODEL_ID)
      return (await speechFor(p.kokoro)).speak(p.text!, p.segmented)
    }
  }
}

async function handleRpc(req: RpcRequest): Promise<void> {
  const ctl = new AbortController()
  running.set(req.id, ctl)
  let reply: RpcResult
  try {
    reply = { type: 'rpc-result', id: req.id, ok: true, value: await dispatch(req, ctl.signal) }
  } catch (e) {
    const err = toInferenceError(e)
    reply = {
      type: 'rpc-result',
      id: req.id,
      ok: false,
      code: err.code,
      message: err.message,
      ...(err.modelId ? { modelId: err.modelId } : {}),
    }
  } finally {
    running.delete(req.id)
  }
  post(reply)
}

process.parentPort.on('message', (e) => {
  const data = e.data as { type?: string; modelPath?: string }
  if (data.type === 'hello') post({ type: 'ready', pid: process.pid })
  if (data.type === 'smoke' && data.modelPath)
    void runSmoke(data.modelPath).then((report) => post({ type: 'smoke', report }))
  if (data.type === 'rpc') void handleRpc(e.data as RpcRequest)
  if (data.type === 'rpc-cancel') running.get((e.data as RpcCancel).id)?.abort()
})
