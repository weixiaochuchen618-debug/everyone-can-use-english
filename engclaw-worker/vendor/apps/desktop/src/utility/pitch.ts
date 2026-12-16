/**
 * SwiftF0 (0.3.0, MIT; `resources/pitch/`): the pitch of each 16 ms of speech, run as its Python
 * package runs it.
 */
import type { PitchRange, PitchTrack } from '@engclaw/prosody'
import { createSession } from './sessions'

const SAMPLE_RATE = 16000
/** Samples per pitch frame. */
const HOP = 256
/** The pitches the model knows, in Hz. */
const MODEL_FMIN = 46.875
const MODEL_FMAX = 2093.75
/** Long audio runs in windows of this many frames (30 s), which keeps memory flat. */
const WINDOW = 1875
/** Frames before and after a window that give its own frames the values of one run over all. */
const LEFT = 11
const LOOKAHEAD = 10
/** A frame is voiced from this confidence on. */
const VOICED = 0.5
/** The model answers digital silence with random voiced frames, so quieter frames never count. */
const SILENCE_PEAK = 1e-3

export interface PitchTracker {
  /** The pitch of 16 kHz mono audio, searched within `range`; 0 where unvoiced. */
  track(audio: Float32Array, range: PitchRange): Promise<PitchTrack>
  dispose(): Promise<void>
}

export async function loadSwiftF0(
  path: string,
  make: typeof createSession = createSession,
): Promise<PitchTracker> {
  // The model is tiny and its windows differ in length, so the CPU is the right place for it.
  const { ort, session } = await make(path, ['cpu'])
  const scalar = (v: number) => new ort.Tensor('float32', Float32Array.of(v), [])

  return {
    async track(audio, range) {
      const frames = audio.length ? Math.max(1, Math.floor(audio.length / HOP)) : 0
      const f0 = new Float32Array(frames)
      const fmin = scalar(Math.max(MODEL_FMIN, range.fmin))
      const fmax = scalar(Math.min(MODEL_FMAX, range.fmax))
      for (let start = 0; start < frames; start += WINDOW) {
        const end = Math.min(start + WINDOW, frames)
        const first = Math.max(0, start - LEFT)
        const window = audio.slice(
          first * HOP,
          end < frames ? (end + LOOKAHEAD) * HOP : audio.length,
        )
        const out = await session.run({
          audio: new ort.Tensor('float32', window, [1, window.length]),
          fmin,
          fmax,
        })
        const pitch = out['pitch']!.data as Float32Array
        const confidence = out['confidence']!.data as Float32Array
        for (let i = start; i < end; i++) {
          const j = i - first
          if (confidence[j]! >= VOICED && peak(window, j * HOP) >= SILENCE_PEAK) f0[i] = pitch[j]!
        }
      }
      return { f0, frameSec: HOP / SAMPLE_RATE }
    },
    dispose: () => session.release(),
  }
}

/** The loudest sample of the frame starting at `from`. */
function peak(audio: Float32Array, from: number): number {
  let max = 0
  for (let i = from; i < Math.min(audio.length, from + HOP); i++)
    max = Math.max(max, Math.abs(audio[i]!))
  return max
}
