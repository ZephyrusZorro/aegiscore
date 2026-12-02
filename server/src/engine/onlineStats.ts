import type { BehavioralStatsFeatures } from './types.js';

interface WelfordState {
  count: number;
  mean: number;
  m2: number;
}

/**
 * Online Behavioral Baseline Tracker using Welford's one-pass numerically stable algorithm.
 * Computes running mean, sample standard deviation, and amount Z-score per account without
 * storing unbounded raw history.
 */
export class OnlineStatsEngine {
  private readonly accountAmountStats = new Map<string, WelfordState>();

  public evaluate(accountId: string, amount: number, timestamp: number): BehavioralStatsFeatures {
    const state = this.accountAmountStats.get(accountId);
    const utcHour = new Date(timestamp).getUTCHours();
    const isNightHourUtc = utcHour >= 1 && utcHour <= 5;

    if (!state || state.count < 3) {
      return {
        priorTxCount: state?.count ?? 0,
        meanAmount: state ? Math.round(state.mean * 100) / 100 : amount,
        stdAmount: 0,
        amountZScore: 0,
        isNightHourUtc,
      };
    }

    const variance = state.m2 / (state.count - 1);
    const stdAmount = Math.sqrt(Math.max(variance, 1e-6));
    // Floor denominator at 15% of mean (min $25) to avoid noisy infinite z-scores on identical subscriptions
    const effectiveStd = Math.max(stdAmount, state.mean * 0.15, 25);
    const zScore = (amount - state.mean) / effectiveStd;

    return {
      priorTxCount: state.count,
      meanAmount: Math.round(state.mean * 100) / 100,
      stdAmount: Math.round(stdAmount * 100) / 100,
      amountZScore: Math.round(zScore * 100) / 100,
      isNightHourUtc,
    };
  }

  public record(accountId: string, amount: number): void {
    let state = this.accountAmountStats.get(accountId);
    if (!state) {
      state = { count: 0, mean: 0, m2: 0 };
      this.accountAmountStats.set(accountId, state);
    }
    state.count += 1;
    const delta = amount - state.mean;
    state.mean += delta / state.count;
    const delta2 = amount - state.mean;
    state.m2 += delta * delta2;
  }

  public clear(): void {
    this.accountAmountStats.clear();
  }
}
