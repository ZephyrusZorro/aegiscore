import { performance } from 'node:perf_hooks';
import { compileDsl, evaluateAst, type ASTNode } from './dsl.js';
import { EntityGraphEngine } from './graph.js';
import { KinematicsEngine } from './kinematics.js';
import { DEFAULT_CHAMPION_WEIGHTS, DEFAULT_INTERCEPT, scoreWithModel } from './mlEnsemble.js';
import { OnlineStatsEngine } from './onlineStats.js';
import { VelocityEngine } from './velocity.js';
import type {
  DecisionAction,
  DecisionThresholds,
  EvaluatedTransaction,
  FeatureSnapshot,
  ModelScoreResult,
  RiskRule,
  RuleMatch,
  TransactionInput,
} from './types.js';

export const DEFAULT_THRESHOLDS: DecisionThresholds = {
  challenge: 45,
  review: 65,
  block: 82,
};

const ACTION_SEVERITY: Record<DecisionAction, number> = {
  APPROVE: 0,
  CHALLENGE_3DS: 1,
  REVIEW: 2,
  BLOCK: 3,
};

export function actionFromMlScore(score: number, thresholds: DecisionThresholds): DecisionAction {
  if (score >= thresholds.block) return 'BLOCK';
  if (score >= thresholds.review) return 'REVIEW';
  if (score >= thresholds.challenge) return 'CHALLENGE_3DS';
  return 'APPROVE';
}

export function buildDslContext(features: FeatureSnapshot, ml: ModelScoreResult): Record<string, unknown> {
  return {
    tx: features.tx,
    kinematics: features.kinematics,
    velocity: features.velocity,
    stats: features.stats,
    graph: features.graph,
    ml: {
      score: ml.score,
      rawLogOdds: ml.rawLogOdds,
    },
  };
}

interface CompiledRule {
  rule: RiskRule;
  ast: ASTNode;
}

export interface ActiveModelParams {
  version: string;
  intercept: number;
  weights: Record<string, number>;
}

/**
 * Unified Real-Time Risk Decisioning Pipeline (V2).
 * Supports Champion model live scoring + optional Challenger model shadow scoring,
 * Personalized PageRank graph diffusion, Haversine kinematics, Welford stats,
 * sliding-window velocity, and compiled Zero-Eval DSL policies.
 */
export class DecisionEngine {
  public readonly velocity = new VelocityEngine();
  public readonly kinematics = new KinematicsEngine();
  public readonly stats = new OnlineStatsEngine();
  public readonly graph = new EntityGraphEngine();

  private compiledRules: CompiledRule[] = [];
  private thresholds: DecisionThresholds = { ...DEFAULT_THRESHOLDS };
  private championModel: ActiveModelParams = {
    version: 'v2.0-base',
    intercept: DEFAULT_INTERCEPT,
    weights: { ...DEFAULT_CHAMPION_WEIGHTS },
  };
  private challengerModel: ActiveModelParams | null = null;

  public setRules(rules: RiskRule[]): void {
    const sorted = [...rules].sort((a, b) => a.priority - b.priority);
    const compiled: CompiledRule[] = [];
    for (const rule of sorted) {
      if (rule.mode === 'DISABLED') continue;
      try {
        const ast = compileDsl(rule.expression);
        compiled.push({ rule, ast });
      } catch {
        // Safely skip malformed persisted rules
      }
    }
    this.compiledRules = compiled;
  }

  public setThresholds(thresholds: DecisionThresholds): void {
    this.thresholds = { ...thresholds };
  }

  public getThresholds(): DecisionThresholds {
    return { ...this.thresholds };
  }

  public setChampionModel(model: ActiveModelParams): void {
    this.championModel = {
      version: model.version,
      intercept: model.intercept,
      weights: { ...model.weights },
    };
  }

  public setChallengerModel(model: ActiveModelParams | null): void {
    this.challengerModel = model
      ? { version: model.version, intercept: model.intercept, weights: { ...model.weights } }
      : null;
  }

  public evaluateAndRecord(input: TransactionInput, txId: string): EvaluatedTransaction {
    const start = performance.now();
    const timestamp = input.timestamp ?? Date.now();

    const velocityFeatures = this.velocity.evaluate(input, timestamp);
    const kinematicsFeatures = this.kinematics.evaluate(input.accountId, timestamp, input.geo, input.cardCountry);
    const statsFeatures = this.stats.evaluate(input.accountId, input.amount, timestamp);
    const graphFeatures = this.graph.evaluate(input);

    const features: FeatureSnapshot = {
      tx: {
        amount: input.amount,
        accountAgeDays: input.accountAgeDays,
        mcc: input.mcc,
        paymentMethod: input.paymentMethod,
        country: input.geo.country,
        cardCountry: input.cardCountry,
        currency: input.currency,
      },
      kinematics: kinematicsFeatures,
      velocity: velocityFeatures,
      stats: statsFeatures,
      graph: graphFeatures,
    };

    const ml = scoreWithModel(features, this.championModel.intercept, this.championModel.weights);
    const challengerScore = this.challengerModel
      ? scoreWithModel(features, this.challengerModel.intercept, this.challengerModel.weights).score
      : null;

    const dslContext = buildDslContext(features, ml);
    const matchedRules: RuleMatch[] = [];
    const shadowMatches: RuleMatch[] = [];

    for (const { rule, ast } of this.compiledRules) {
      const hit = Boolean(evaluateAst(ast, dslContext));
      if (!hit) continue;
      const match: RuleMatch = {
        ruleId: rule.id,
        ruleName: rule.name,
        action: rule.action,
        mode: rule.mode,
        expression: rule.expression,
      };
      if (rule.mode === 'ACTIVE') {
        matchedRules.push(match);
      } else if (rule.mode === 'SHADOW') {
        shadowMatches.push(match);
      }
    }

    let decision: DecisionAction = actionFromMlScore(ml.score, this.thresholds);
    let decisionSource: EvaluatedTransaction['decisionSource'] = 'ML_MODEL';

    const blockCheck = this.graph.isBlocklisted(input);
    if (blockCheck.blocked) {
      decision = 'BLOCK';
      decisionSource = 'BLOCKLIST';
    } else if (this.graph.isAllowlisted(input)) {
      decision = 'APPROVE';
      decisionSource = 'ALLOWLIST';
    } else if (matchedRules.length > 0) {
      let winningRule = matchedRules[0];
      for (const m of matchedRules) {
        if (ACTION_SEVERITY[m.action] > ACTION_SEVERITY[winningRule.action]) {
          winningRule = m;
        }
      }
      if (ACTION_SEVERITY[winningRule.action] >= ACTION_SEVERITY[decision] || winningRule.action === 'APPROVE') {
        decision = winningRule.action;
        decisionSource = 'RULE';
      }
    }

    const wasBlockedOrDeclined = decision === 'BLOCK';
    this.velocity.record(input, timestamp, wasBlockedOrDeclined);
    this.kinematics.record(input.accountId, timestamp, input.geo);
    if (!wasBlockedOrDeclined) {
      this.stats.record(input.accountId, input.amount);
    }
    this.graph.recordTransaction(input, timestamp);

    const latencyMs = Math.round((performance.now() - start) * 1000) / 1000;

    return {
      id: txId,
      timestamp,
      input: { ...input, id: txId, timestamp },
      features,
      ml,
      challengerScore,
      modelVersion: this.championModel.version,
      decision,
      decisionSource,
      matchedRules,
      shadowMatches,
      latencyMs,
      groundTruth: input.groundTruth ?? 'UNKNOWN',
      scenarioTag: input.scenarioTag ?? null,
    };
  }

  public resetState(): void {
    this.velocity.clear();
    this.kinematics.clear();
    this.stats.clear();
    this.graph.clear();
  }
}
