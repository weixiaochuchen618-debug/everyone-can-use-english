/**
 * Pitch comes from a tracker outside this package (SwiftF0, in the app's utility process), so the
 * functions here take it as data.
 */
export interface PitchTrack {
  /** Hz per frame, 0 where unvoiced. */
  f0: ArrayLike<number>
  /** Frame `i` is the pitch at `i * frameSec` seconds. */
  frameSec: number
}

/** The lowest and highest pitch to look for, in Hz. */
export interface PitchRange {
  fmin: number
  fmax: number
}

/** The pronunciation chart's range (OpenPronounce). */
export const CHART_PITCH_RANGE: PitchRange = { fmin: 50, fmax: 300 }
/**
 * For intonation and word prosody, wider than the chart's: higher voices and noisy video audio need
 * the headroom.
 */
export const SPEECH_PITCH_RANGE: PitchRange = { fmin: 75, fmax: 500 }

/**
 * The pitch at `frames` times `i * frameSec`: the nearest frame of the track, without averaging. On
 * the contour's 32 ms frames, a 16 ms track gives every other frame and the ones between are dropped.
 */
export function pitchAt(track: PitchTrack, frames: number, frameSec: number): Float32Array {
  const out = new Float32Array(frames)
  const last = track.f0.length - 1
  if (last < 0) return out
  for (let i = 0; i < frames; i++)
    out[i] = track.f0[Math.min(last, Math.round((i * frameSec) / track.frameSec))]!
  return out
}
