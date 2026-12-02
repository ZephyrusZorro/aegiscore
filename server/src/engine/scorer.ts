import { DEFAULT_CHAMPION_WEIGHTS, DEFAULT_INTERCEPT, scoreWithModel } from './mlEnsemble.js';
import type { FeatureSnapshot, ModelScoreResult } from './types.js';

export function scoreFeatures(
  f: FeatureSnapshot,
  intercept: number = DEFAULT_INTERCEPT,
  weights: Record<string, number> = DEFAULT_CHAMPION_WEIGHTS
): ModelScoreResult {
  return scoreWithModel(f, intercept, weights);
}
