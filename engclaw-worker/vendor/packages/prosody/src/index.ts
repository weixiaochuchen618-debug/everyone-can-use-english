/** Pure TS — no Electron/DOM imports. Shared by Pronounce and Shadowing. */
export { rms } from './energy'
export {
  CHART_PITCH_RANGE,
  SPEECH_PITCH_RANGE,
  pitchAt,
  type PitchRange,
  type PitchTrack,
} from './pitch'
export { ENERGY_MAX, extractEnergy, interpolateF0 } from './contour'
export {
  compareIntonation,
  hasPitch,
  extractContour,
  toSemitones,
  type Contour,
  type IntonationChart,
  type IntonationResult,
} from './intonation'
export {
  analyzeSegmentProsody,
  type Pause,
  type PitchDirection,
  type SegmentProsody,
  type TimedWord,
  type WordProsody,
} from './words'
