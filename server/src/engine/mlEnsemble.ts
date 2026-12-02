import type { FeatureContribution, FeatureSnapshot, ModelScoreResult } from './types.js';

export const HIGH_RISK_MCCS = new Set(['6051', '7995', '4829', '5967', '6011', '6211']);

export interface FeatureSpec {
  key: string;
  label: string;
  extract: (f: FeatureSnapshot) => { value: number; rawDisplay: number | boolean | string; detailLabel: string };
}

export const MODEL_FEATURES: ReadonlyArray<FeatureSpec> = [
  {
    key: 'graph_direct_fraud',
    label: 'Direct Confirmed Fraud Entity Match',
    extract: (f) => ({
      value: f.graph.fraudHops === 0 ? 1 : 0,
      rawDisplay: f.graph.fraudHops,
      detailLabel: 'Direct Confirmed Fraud Entity Match (0-hop)',
    }),
  },
  {
    key: 'graph_1hop_contagion',
    label: '1-Hop Shared Entity with Confirmed Fraudster',
    extract: (f) => ({
      value: f.graph.fraudHops === 1 ? 1 : 0,
      rawDisplay: f.graph.fraudHops,
      detailLabel: '1-Hop Shared Entity with Confirmed Fraudster',
    }),
  },
  {
    key: 'graph_pagerank_risk',
    label: 'Personalized PageRank Graph Contagion',
    extract: (f) => ({
      value: Math.min(1, f.graph.pagerankRisk),
      rawDisplay: f.graph.pagerankRisk,
      detailLabel: `PageRank Graph Contagion (${(f.graph.pagerankRisk * 100).toFixed(0)}%)`,
    }),
  },
  {
    key: 'impossible_travel',
    label: 'Impossible Geo-Velocity Travel',
    extract: (f) => ({
      value: f.kinematics.impossibleTravel
        ? Math.min(1.5, 1 + Math.log10(Math.max(1, f.kinematics.speedKmh / 900)) * 0.35)
        : 0,
      rawDisplay: f.kinematics.speedKmh,
      detailLabel: `Impossible Travel (${Math.round(f.kinematics.speedKmh)} km/h over ${f.kinematics.distanceKm} km)`,
    }),
  },
  {
    key: 'card_testing_probes',
    label: 'Card-Testing Micro-Probes (10m)',
    extract: (f) => ({
      value: f.velocity.smallProbeCount10m >= 3 ? Math.min(2, (f.velocity.smallProbeCount10m - 2) * 0.5 + 0.5) : 0,
      rawDisplay: f.velocity.smallProbeCount10m,
      detailLabel: `Card-Testing Micro-Probes (${f.velocity.smallProbeCount10m} tx <= $5 in 10m)`,
    }),
  },
  {
    key: 'aml_mule_fan_in',
    label: 'AML Transfer-Rail Beneficiary Fan-In',
    extract: (f) => {
      const isTransferRail = f.tx.paymentMethod !== 'CARD' || HIGH_RISK_MCCS.has(f.tx.mcc);
      const val = isTransferRail && f.velocity.beneficiaryFanIn24h >= 3 ? Math.min(2, (f.velocity.beneficiaryFanIn24h - 2) * 0.55 + 0.45) : 0;
      return {
        value: val,
        rawDisplay: f.velocity.beneficiaryFanIn24h,
        detailLabel: `AML Mule Fan-In (${f.velocity.beneficiaryFanIn24h} accounts -> 1 beneficiary)`,
      };
    },
  },
  {
    key: 'ctr_structuring',
    label: 'BSA/AML CTR Structuring Band ($8k-$9.99k)',
    extract: (f) => ({
      value:
        f.velocity.structuringCount24h >= 2
          ? Math.min(1.8, 0.8 + (f.velocity.structuringCount24h - 2) * 0.4)
          : f.tx.amount >= 8500 && f.tx.amount <= 9999.99
            ? 0.4
            : 0,
      rawDisplay: f.velocity.structuringCount24h,
      detailLabel: `CTR Structuring Band ($8k-$9.99k x${Math.max(1, f.velocity.structuringCount24h)})`,
    }),
  },
  {
    key: 'device_sharing_cardinality',
    label: 'Shared Device Across Multiple Accounts',
    extract: (f) => ({
      value:
        f.velocity.distinctAccountsOnDevice24h >= 3
          ? Math.min(1.8, 0.55 + (f.velocity.distinctAccountsOnDevice24h - 2) * 0.35)
          : 0,
      rawDisplay: f.velocity.distinctAccountsOnDevice24h,
      detailLabel: `Shared Device Across ${f.velocity.distinctAccountsOnDevice24h} Accounts (24h)`,
    }),
  },
  {
    key: 'ip_sharing_cardinality',
    label: 'High Account Density on IP',
    extract: (f) => ({
      value:
        f.velocity.distinctAccountsOnIp24h >= 4
          ? Math.min(1.5, 0.45 + (f.velocity.distinctAccountsOnIp24h - 3) * 0.25)
          : 0,
      rawDisplay: f.velocity.distinctAccountsOnIp24h,
      detailLabel: `High Account Density on IP (${f.velocity.distinctAccountsOnIp24h} accounts/24h)`,
    }),
  },
  {
    key: 'welford_amount_zscore',
    label: 'Welford Online Spend Anomaly Z-Score',
    extract: (f) => ({
      value: f.stats.amountZScore >= 2.5 ? Math.min(2, (f.stats.amountZScore - 2.0) * 0.32) : 0,
      rawDisplay: f.stats.amountZScore,
      detailLabel: `Spend Anomaly Spike (Z=${f.stats.amountZScore.toFixed(1)} vs avg $${f.stats.meanAmount})`,
    }),
  },
  {
    key: 'hourly_velocity_burst',
    label: 'Hourly Transaction Velocity Burst',
    extract: (f) => ({
      value: f.velocity.tx1h >= 4 ? Math.min(1.6, 0.4 + (f.velocity.tx1h - 3) * 0.22) : 0,
      rawDisplay: f.velocity.tx1h,
      detailLabel: `Hourly Velocity Burst (${f.velocity.tx1h} tx in 1h)`,
    }),
  },
  {
    key: 'card_rotation_24h',
    label: 'Stolen Card Rotation Velocity',
    extract: (f) => ({
      value: f.velocity.distinctCards24h >= 3 ? Math.min(1.8, 0.5 + (f.velocity.distinctCards24h - 2) * 0.35) : 0,
      rawDisplay: f.velocity.distinctCards24h,
      detailLabel: `Card Rotation (${f.velocity.distinctCards24h} distinct cards/24h)`,
    }),
  },
  {
    key: 'prior_declines_1h',
    label: 'Recent Authorization Declines',
    extract: (f) => ({
      value: f.velocity.declines1h >= 2 ? Math.min(1.5, 0.45 + (f.velocity.declines1h - 1) * 0.3) : 0,
      rawDisplay: f.velocity.declines1h,
      detailLabel: `Recent Authorization Declines (${f.velocity.declines1h} in 1h)`,
    }),
  },
  {
    key: 'country_mismatch',
    label: 'Cross-Border IP vs Card Issuer Mismatch',
    extract: (f) => ({
      value: f.kinematics.countryMismatch ? 1 : 0,
      rawDisplay: `${f.tx.country}!=${f.tx.cardCountry}`,
      detailLabel: `Cross-Border Mismatch (IP ${f.tx.country} vs Card ${f.tx.cardCountry})`,
    }),
  },
  {
    key: 'high_risk_rail_mcc',
    label: 'High-Risk Rail / MCC',
    extract: (f) => ({
      value: HIGH_RISK_MCCS.has(f.tx.mcc) || f.tx.paymentMethod === 'CRYPTO_ONRAMP' ? 1 : 0,
      rawDisplay: `${f.tx.paymentMethod}/${f.tx.mcc}`,
      detailLabel: `High-Risk Rail / MCC (${f.tx.paymentMethod} · ${f.tx.mcc})`,
    }),
  },
  {
    key: 'new_account_large_tx',
    label: 'New Account Large Value Transfer',
    extract: (f) => ({
      value: f.tx.accountAgeDays <= 14 && f.tx.amount >= 1000 ? 1 : 0,
      rawDisplay: f.tx.accountAgeDays,
      detailLabel: `New Account (${f.tx.accountAgeDays}d) Large Transfer ($${f.tx.amount})`,
    }),
  },
  {
    key: 'ring_density',
    label: 'Connected Entity Ring Risk Density',
    extract: (f) => ({
      value: f.graph.ringRiskDensity >= 0.4 && f.graph.componentAccounts >= 2 ? f.graph.ringRiskDensity : 0,
      rawDisplay: f.graph.ringRiskDensity,
      detailLabel: `Entity Ring Density (${f.graph.componentAccounts} accts, ${(f.graph.ringRiskDensity * 100).toFixed(0)}%)`,
    }),
  },
  {
    key: 'established_account_trust',
    label: 'Established Account Tenure Trust Signal',
    extract: (f) => ({
      value: f.tx.accountAgeDays >= 365 && f.stats.priorTxCount >= 5 && !f.kinematics.impossibleTravel ? 1 : 0,
      rawDisplay: f.tx.accountAgeDays,
      detailLabel: `Established Account Tenure (${f.tx.accountAgeDays}d, ${f.stats.priorTxCount} prior tx)`,
    }),
  },
  {
    key: 'known_beneficiary_trust',
    label: 'Known Trusted Beneficiary Baseline',
    extract: (f) => ({
      value: !f.velocity.isNewBeneficiaryForAccount && f.stats.amountZScore < 1.5 && f.graph.fraudHops > 2 ? 1 : 0,
      rawDisplay: true,
      detailLabel: 'Known Trusted Beneficiary Within Normal Spend Band',
    }),
  },
];

export interface ModelArtifact {
  id: string;
  name: string;
  version: string;
  role: 'CHAMPION' | 'CHALLENGER' | 'ARCHIVED';
  intercept: number;
  weights: Record<string, number>;
  createdAt: number;
  trainedSamples: number;
  metrics: {
    aucRoc: number;
    prAuc: number;
    logLoss: number;
    brierScore: number;
    rocCurve: Array<{ fpr: number; tpr: number; threshold: number }>;
    scoreHistogram: Array<{ bin: string; fraud: number; legit: number }>;
  };
}

export const DEFAULT_CHAMPION_WEIGHTS: Record<string, number> = {
  graph_direct_fraud: 5.4,
  graph_1hop_contagion: 3.1,
  graph_pagerank_risk: 2.6,
  impossible_travel: 2.85,
  card_testing_probes: 2.25,
  aml_mule_fan_in: 2.1,
  ctr_structuring: 1.75,
  device_sharing_cardinality: 1.85,
  ip_sharing_cardinality: 1.25,
  welford_amount_zscore: 1.45,
  hourly_velocity_burst: 1.25,
  card_rotation_24h: 1.55,
  prior_declines_1h: 1.2,
  country_mismatch: 0.78,
  high_risk_rail_mcc: 0.72,
  new_account_large_tx: 1.15,
  ring_density: 1.75,
  established_account_trust: -0.95,
  known_beneficiary_trust: -0.65,
};

export const DEFAULT_INTERCEPT = -3.35;

export function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

export function extractFeatureVector(f: FeatureSnapshot): {
  vector: Record<string, number>;
  details: Array<{ key: string; val: number; rawDisplay: number | boolean | string; detailLabel: string }>;
} {
  const vector: Record<string, number> = {};
  const details: Array<{ key: string; val: number; rawDisplay: number | boolean | string; detailLabel: string }> = [];
  for (const spec of MODEL_FEATURES) {
    const res = spec.extract(f);
    vector[spec.key] = res.value;
    if (res.value !== 0) {
      details.push({ key: spec.key, val: res.value, rawDisplay: res.rawDisplay, detailLabel: res.detailLabel });
    }
  }
  return { vector, details };
}

export function scoreWithModel(
  f: FeatureSnapshot,
  intercept: number = DEFAULT_INTERCEPT,
  weights: Record<string, number> = DEFAULT_CHAMPION_WEIGHTS
): ModelScoreResult {
  const { details } = extractFeatureVector(f);
  const activeFactors: Array<{
    feature: string;
    label: string;
    rawValue: number | boolean | string;
    logOddsDelta: number;
  }> = [];

  for (const d of details) {
    const w = weights[d.key] ?? 0;
    const delta = w * d.val;
    if (Math.abs(delta) < 0.01) continue;
    activeFactors.push({
      feature: d.key,
      label: d.detailLabel,
      rawValue: d.rawDisplay,
      logOddsDelta: delta,
    });
  }

  const totalLogOddsDelta = activeFactors.reduce((s, x) => s + x.logOddsDelta, 0);
  const rawLogOdds = intercept + totalLogOddsDelta;

  const baseProb = sigmoid(intercept);
  const finalProb = sigmoid(rawLogOdds);
  const baseScore = Math.round(baseProb * 1000) / 10;
  const finalScore = Math.round(finalProb * 1000) / 10;
  const totalScoreDelta = finalScore - baseScore;
  const denom = Math.abs(totalLogOddsDelta) > 1e-6 ? totalLogOddsDelta : 1;

  const contributions: FeatureContribution[] = activeFactors
    .map((fac) => ({
      feature: fac.feature,
      label: fac.label,
      rawValue: fac.rawValue,
      logOddsDelta: Math.round(fac.logOddsDelta * 100) / 100,
      scoreImpact:
        Math.abs(totalLogOddsDelta) > 1e-6
          ? Math.round((fac.logOddsDelta / denom) * totalScoreDelta * 10) / 10
          : 0,
      direction: (fac.logOddsDelta >= 0 ? 'RISK' : 'SAFE') as 'RISK' | 'SAFE',
    }))
    .sort((a, b) => Math.abs(b.logOddsDelta) - Math.abs(a.logOddsDelta));

  return {
    score: Math.max(0, Math.min(100, finalScore)),
    rawLogOdds: Math.round(rawLogOdds * 1000) / 1000,
    baseScore,
    contributions,
  };
}

export function evaluateModelMetrics(
  samples: Array<{ features: FeatureSnapshot; isFraud: boolean }>,
  intercept: number,
  weights: Record<string, number>
): ModelArtifact['metrics'] {
  if (samples.length === 0) {
    return {
      aucRoc: 0.5,
      prAuc: 0,
      logLoss: 0.693,
      brierScore: 0.25,
      rocCurve: [
        { fpr: 0, tpr: 0, threshold: 100 },
        { fpr: 1, tpr: 1, threshold: 0 },
      ],
      scoreHistogram: [],
    };
  }

  const scored = samples.map((s) => {
    const res = scoreWithModel(s.features, intercept, weights);
    return { prob: Math.min(0.99999, Math.max(0.00001, res.score / 100)), score: res.score, isFraud: s.isFraud };
  });

  // Log-loss & Brier score
  let logLossSum = 0;
  let brierSum = 0;
  let totalPos = 0;
  let totalNeg = 0;

  for (const s of scored) {
    const y = s.isFraud ? 1 : 0;
    if (s.isFraud) totalPos++;
    else totalNeg++;
    logLossSum += -(y * Math.log(s.prob) + (1 - y) * Math.log(1 - s.prob));
    brierSum += (s.prob - y) * (s.prob - y);
  }

  // ROC Curve across 21 thresholds (100 down to 0)
  const rocCurve: Array<{ fpr: number; tpr: number; threshold: number }> = [];
  const prPoints: Array<{ recall: number; precision: number }> = [];

  for (let t = 100; t >= 0; t -= 5) {
    let tp = 0;
    let fp = 0;
    for (const s of scored) {
      if (s.score >= t) {
        if (s.isFraud) tp++;
        else fp++;
      }
    }
    const tpr = totalPos > 0 ? tp / totalPos : 0;
    const fpr = totalNeg > 0 ? fp / totalNeg : 0;
    const prec = tp + fp > 0 ? tp / (tp + fp) : 1;
    rocCurve.push({
      fpr: Math.round(fpr * 1000) / 1000,
      tpr: Math.round(tpr * 1000) / 1000,
      threshold: t,
    });
    prPoints.push({ recall: tpr, precision: prec });
  }

  // Trapezoidal AUC-ROC
  const sortedRoc = [...rocCurve].sort((a, b) => a.fpr - b.fpr || a.tpr - b.tpr);
  let aucRoc = 0;
  for (let i = 1; i < sortedRoc.length; i++) {
    aucRoc += ((sortedRoc[i].fpr - sortedRoc[i - 1].fpr) * (sortedRoc[i].tpr + sortedRoc[i - 1].tpr)) / 2;
  }

  // Trapezoidal PR-AUC
  const sortedPr = [...prPoints].sort((a, b) => a.recall - b.recall);
  let prAuc = 0;
  for (let i = 1; i < sortedPr.length; i++) {
    prAuc += ((sortedPr[i].recall - sortedPr[i - 1].recall) * (sortedPr[i].precision + sortedPr[i - 1].precision)) / 2;
  }

  // 10-bin score distribution histogram
  const scoreHistogram: Array<{ bin: string; fraud: number; legit: number }> = [];
  for (let b = 0; b < 10; b++) {
    const lo = b * 10;
    const hi = b === 9 ? 100.1 : (b + 1) * 10;
    let fraud = 0;
    let legit = 0;
    for (const s of scored) {
      if (s.score >= lo && s.score < hi) {
        if (s.isFraud) fraud++;
        else legit++;
      }
    }
    scoreHistogram.push({ bin: `${lo}-${b === 9 ? 100 : (b + 1) * 10}`, fraud, legit });
  }

  return {
    aucRoc: Math.round(aucRoc * 10000) / 10000,
    prAuc: Math.round(prAuc * 10000) / 10000,
    logLoss: Math.round((logLossSum / scored.length) * 10000) / 10000,
    brierScore: Math.round((brierSum / scored.length) * 10000) / 10000,
    rocCurve: sortedRoc,
    scoreHistogram,
  };
}

/**
 * Real L2-Regularized Batch Gradient Descent Logistic Regression Trainer.
 * Warm-starts from prior champion weights with Bayesian L2 shrinkage toward the prior,
 * preventing overfitting on small labeled datasets while genuinely adapting weights
 * to newly discovered fraud patterns and analyst false-positive resolutions.
 */
export function trainChallengerModel(params: {
  samples: Array<{ features: FeatureSnapshot; isFraud: boolean }>;
  priorIntercept: number;
  priorWeights: Record<string, number>;
  learningRate?: number;
  l2Lambda?: number;
  epochs?: number;
  positiveClassWeight?: number;
}): {
  intercept: number;
  weights: Record<string, number>;
  metrics: ModelArtifact['metrics'];
} {
  const lr = params.learningRate ?? 0.08;
  const lambda = params.l2Lambda ?? 0.08;
  const epochs = Math.min(200, Math.max(10, params.epochs ?? 60));
  const posWeight = params.positiveClassWeight ?? 2.5;

  let intercept = params.priorIntercept;
  const weights: Record<string, number> = { ...params.priorWeights };
  const keys = MODEL_FEATURES.map((f) => f.key);

  const precomputed = params.samples.map((s) => ({
    vec: extractFeatureVector(s.features).vector,
    y: s.isFraud ? 1 : 0,
  }));

  const n = Math.max(1, precomputed.length);

  for (let epoch = 0; epoch < epochs; epoch++) {
    let gradB = 0;
    const gradW: Record<string, number> = {};
    for (const k of keys) gradW[k] = 0;

    for (const row of precomputed) {
      let z = intercept;
      for (const k of keys) {
        const x = row.vec[k] ?? 0;
        if (x !== 0) z += (weights[k] ?? 0) * x;
      }
      const pred = sigmoid(z);
      const sampleWeight = row.y === 1 ? posWeight : 1.0;
      const err = (pred - row.y) * sampleWeight;

      gradB += err;
      for (const k of keys) {
        const x = row.vec[k] ?? 0;
        if (x !== 0) gradW[k] += err * x;
      }
    }

    // Shrinkage toward prior weights (Bayesian L2 prior)
    intercept -= lr * (gradB / n + lambda * 0.25 * (intercept - params.priorIntercept));
    for (const k of keys) {
      const priorW = params.priorWeights[k] ?? 0;
      const updated = (weights[k] ?? 0) - lr * (gradW[k] / n + lambda * ((weights[k] ?? 0) - priorW));
      weights[k] = Math.round(Math.max(-6, Math.min(7, updated)) * 1000) / 1000;
    }
    intercept = Math.round(Math.max(-6, Math.min(2, intercept)) * 1000) / 1000;
  }

  const metrics = evaluateModelMetrics(params.samples, intercept, weights);
  return { intercept, weights, metrics };
}
