/**
 * The pronunciation score (D34): a linear model over what the phone model says about a recording,
 * on its own and next to the reference voice (`speechFeatures`). No transcript is involved.
 */
import { fastDtw, type DtwResult } from './dtw'
import type { SpeechFeatures } from './speech-features'

/**
 * FastDTW (euclidean, radius 1) between two sequences of `dim`-wide frames, normalised by path
 * length.
 */
export function sequenceDistance(
  a: Float32Array,
  b: Float32Array,
  dim: number,
  radius = 1,
): { distance: number; path: DtwResult['path'] } {
  const { distance, path } = fastDtw(a, b, dim, radius)
  return { distance: distance / path.length, path }
}

/*
 * Fitted by ridge regression to the human sentence ratings (0-10) of 300 recordings from the
 * speechocean762 train split (Apache-2.0), each input standardised with its mean and spread there.
 * On test-split recordings it ranks as people do better than the previous formula (Spearman 0.71
 * against 0.67 on 600). Refit all constants together if an input changes.
 */
const INTERCEPT = 7.17333
const MODEL: Record<keyof SpeechFeatures, { mean: number; sd: number; weight: number }> = {
  phoneErrorRate: { mean: 0.364249, sd: 0.285591, weight: -0.191394 },
  alignmentMean: { mean: -1.03287, sd: 0.991797, weight: 0.208936 },
  alignmentMin: { mean: -2.09001, sd: 1.81132, weight: 0.160883 },
  editMean: { mean: 0.190188, sd: 0.1906, weight: -0.220553 },
  flaggedShare: { mean: 0.210254, sd: 0.247082, weight: -0.202796 },
  posteriorDistance: { mean: 0.13358, sd: 0.052527, weight: -0.020398 },
  posteriorDistanceRoot: { mean: 0.184397, sd: 0.0699188, weight: 0.0570052 },
  logLength: { mean: 0.612852, sd: 0.398882, weight: -0.508164 },
}

/*
 * The model's rating is mapped onto the app's 0-100 scale so that scores are spread like the
 * previous formula's on the same recordings: these ratings (every 5th percentile) get these scores.
 */
const RATINGS = [
  2.71917, 4.81626, 5.20017, 5.66767, 5.99217, 6.38064, 6.71949, 6.95458, 7.05558, 7.29637, 7.57139,
  7.79046, 7.87859, 7.99602, 8.06646, 8.16471, 8.25216, 8.37661, 8.47899, 8.58753, 8.99513,
]
const SCORES = [
  1.47, 10.52, 14.93, 19.22, 23.24, 26.49, 31.4, 38.87, 44.71, 48.96, 53.96, 60.86, 65.96, 70.57,
  74.32, 78.75, 82, 84.29, 87.71, 90.24, 100,
]

const clip = (x: number) => Math.min(100, Math.max(0, x))

/** 0-100, 2 dp. */
export function speechScore(features: SpeechFeatures): number {
  const rating = (Object.keys(MODEL) as (keyof SpeechFeatures)[]).reduce((sum, name) => {
    const { mean, sd, weight } = MODEL[name]
    return sum + (weight * (features[name] - mean)) / sd
  }, INTERCEPT)
  const above = RATINGS.findIndex((r) => r >= rating)
  let score: number
  if (above === 0)
    // Below every fitting recording: on towards zero along the first stretch.
    score = SCORES[0]! * Math.max(0, rating / RATINGS[0]!)
  else if (above < 0) score = SCORES.at(-1)!
  else {
    const share = (rating - RATINGS[above - 1]!) / (RATINGS[above]! - RATINGS[above - 1]!)
    score = SCORES[above - 1]! + share * (SCORES[above]! - SCORES[above - 1]!)
  }
  return Math.round(clip(score) * 100) / 100
}

/** Speaking pace against the reference voice, 0-100: as fast or faster is 100, half as fast 50. */
export const paceScore = (logLength: number): number => clip(100 * Math.exp(-logLength))
