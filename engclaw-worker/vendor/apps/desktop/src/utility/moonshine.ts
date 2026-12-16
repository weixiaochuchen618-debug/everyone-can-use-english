/**
 * Moonshine v2 English transcription (D26, D27) on onnxruntime-node, with the official streaming
 * `.ort` files: frontend, encoder, adapter, cross attention, then a greedy decoder with a KV cache.
 * Audio is split at pauses with the speech detector; each segment is encoded in one pass.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createSession, type Ort } from './sessions'
import { splitSpeech } from './speech-segments'
import type { SileroVad } from './vad'

type Session = Awaited<ReturnType<typeof createSession>>['session']
type Tensor = InstanceType<Ort['Tensor']>

/** Folder of the files inside the installed model (the layout of the upstream repository). */
export const MOONSHINE_FILES = 'model/small-streaming-en/quantized_26_11_07'

const SAMPLE_RATE = 16000
/** The frontend takes whole 80 ms chunks. */
const CHUNK_SAMPLES = 1280
/** Without silence around it, a short clip often comes out empty or in another language. */
const PAD_SAMPLES = SAMPLE_RATE / 2
/** Stops repeat loops: more than people say in a second. */
const TOKENS_PER_SECOND = 6.5
const MAX_TOKENS = 440

export interface TranscriptSegment {
  /** Seconds from the start of the audio. */
  start: number
  end: number
  text: string
}

export interface Transcript {
  text: string
  segments: TranscriptSegment[]
}

export interface Transcriber {
  /** `check` is called before each segment and throws to cancel. */
  transcribe(
    audio: Float32Array,
    vad: Pick<SileroVad, 'probabilities'>,
    check: () => void,
  ): Promise<Transcript>
  dispose(): Promise<void>
}

interface Config {
  encoder_dim: number
  depth: number
  nheads: number
  head_dim: number
  vocab_size: number
  bos_id: number
  eos_id: number
  total_lookahead: number
  frontend_state_shapes: Record<string, number[]>
}

/** `tokenizer.bin`: headerless list of (length, bytes); a length of 128 or more takes two bytes. */
export function parseTokenizer(file: Buffer): Uint8Array[] {
  const tokens: Uint8Array[] = []
  for (let i = 0; i < file.length;) {
    let length = file[i++]!
    if (length >= 128) length = file[i++]! * 128 + length - 128
    tokens.push(file.subarray(i, i + length))
    i += length
  }
  return tokens
}

export function detokenize(ids: readonly number[], tokens: readonly Uint8Array[]): string {
  const parts = ids.flatMap((id) => {
    const t = tokens[id]
    const special = !t || (t.length > 2 && t[0] === 0x3c && t[t.length - 1] === 0x3e)
    return special ? [] : [t]
  })
  return Buffer.concat(parts).toString('utf8').replaceAll('▁', ' ').trim()
}

export async function loadMoonshine(
  dir: string,
  make: typeof createSession = createSession,
): Promise<Transcriber> {
  const config = JSON.parse(readFileSync(join(dir, 'streaming_config.json'), 'utf8')) as Config
  const tokenizer = parseTokenizer(readFileSync(join(dir, 'tokenizer.bin')))
  // WebGPU fails on these graphs, so they run on the CPU.
  const opened = await Promise.all(
    ['frontend.weights', 'frontend.model', 'encoder', 'adapter', 'cross_kv', 'decoder_kv'].map(
      (name) => make(join(dir, `${name}.ort`), ['cpu']),
    ),
  )
  const ort = opened[0]!.ort
  const [weightGraph, frontend, encoder, adapter, crossKv, decoder] = opened.map(
    (o) => o.session,
  ) as [Session, Session, Session, Session, Session, Session]
  // This graph only produces the frontend's constant weights.
  const weights = { ...(await weightGraph.run({})) }

  const float = (data: Float32Array, dims: number[]) => new ort.Tensor('float32', data, dims)
  const int64 = (values: number[], dims: number[]) =>
    new ort.Tensor('int64', BigInt64Array.from(values, BigInt), dims)

  async function decode(speech: Float32Array): Promise<string> {
    const padded = speech.length + 2 * PAD_SAMPLES
    const audio = new Float32Array(Math.ceil(padded / CHUNK_SAMPLES) * CHUNK_SAMPLES)
    audio.set(speech, PAD_SAMPLES)

    const state: Record<string, Tensor> = {}
    for (const [name, dims] of Object.entries(config.frontend_state_shapes)) {
      const size = dims.reduce((a, b) => a * b, 1)
      state[name] =
        name === 'sample_len' || name === 'frame_count'
          ? int64([0], dims)
          : float(new Float32Array(size), dims)
    }
    const { features } = await frontend.run({
      audio_chunk: float(audio, [1, audio.length]),
      ...state,
      ...weights,
    })
    const data = features!.data as Float32Array
    const { depth, nheads, head_dim, encoder_dim, total_lookahead } = config
    const { encoded } = await encoder.run({
      features: float(data, [1, data.length / encoder_dim, encoder_dim]),
      cache: float(new Float32Array(depth * total_lookahead * encoder_dim), [
        depth,
        1,
        total_lookahead,
        encoder_dim,
      ]),
      cache_valid: float(new Float32Array(total_lookahead), [total_lookahead]),
    })
    const { memory } = await adapter.run({ encoded: encoded!, pos_offset: int64([0], [1]) })
    const cross = await crossKv.run({ memory: memory! })

    const empty = () => float(new Float32Array(0), [depth, 1, nheads, 0, head_dim])
    let selfKeys: Tensor = empty()
    let selfValues: Tensor = empty()
    const limit = Math.min(Math.ceil((padded / SAMPLE_RATE) * TOKENS_PER_SECOND), MAX_TOKENS)
    const tokens: number[] = []
    let token = config.bos_id
    while (tokens.length < limit) {
      const out = await decoder.run({
        token: int64([token], [1, 1]),
        k_self: selfKeys,
        v_self: selfValues,
        out_k_cross: cross['k_cross']!,
        out_v_cross: cross['v_cross']!,
      })
      selfKeys = out['out_k_self']!
      selfValues = out['out_v_self']!
      const logits = out['logits']!.data as Float32Array
      let best = 0
      for (let i = 1; i < config.vocab_size; i++) if (logits[i]! > logits[best]!) best = i
      if (best === config.eos_id) break
      tokens.push(best)
      token = best
    }
    return detokenize(tokens, tokenizer)
  }

  return {
    async transcribe(audio, vad, check) {
      check()
      // No speech, no model run: on silence the model invents words.
      const parts = splitSpeech(await vad.probabilities(audio), audio.length)
      const segments: TranscriptSegment[] = []
      for (const { start, end } of parts) {
        check()
        const text = await decode(audio.subarray(start, end))
        if (text) segments.push({ start: start / SAMPLE_RATE, end: end / SAMPLE_RATE, text })
      }
      return { text: segments.map((s) => s.text).join(' '), segments }
    },
    async dispose() {
      await Promise.all(opened.map((o) => o.session.release()))
    },
  }
}
