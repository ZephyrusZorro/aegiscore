import { compileDsl, evaluateAst, type ASTNode } from './dsl.js';
import { actionFromMlScore, buildDslContext } from './decision.js';
import type {
  BacktestFlip,
  BacktestRequest,
  BacktestResult,
  ConfusionMatrix,
  DecisionAction,
  DecisionThresholds,
  EvaluatedTransaction,
  RiskRule,
} from './types.js';

const ACTION_SEVERITY: Record<DecisionAction, number> = {
  APPROVE: 0,
  CHALLENGE_3DS: 1,
  REVIEW: 2,
  BLOCK: 3,
};

function isFlaggedDecision(action: DecisionAction): boolean {
  return action === 'BLOCK' || action === 'REVIEW';
}

function computeMatrix(
  records: Array<{ tx: EvaluatedTransaction; decision: DecisionAction }>,
  falseDeclineCostRatio: number
): ConfusionMatrix {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  let fraudDollarsBlocked = 0;
  let fraudDollarsMissed = 0;
  let falseDeclineDollars = 0;

  for (const { tx, decision } of records) {
    if (tx.groundTruth === 'UNKNOWN') continue;
    const isFraud = tx.groundTruth === 'CONFIRMED_FRAUD';
    const flagged = isFlaggedDecision(decision);

    if (isFraud && flagged) {
      tp++;
      fraudDollarsBlocked += tx.input.amount;
    } else if (isFraud && !flagged) {
      fn++;
      fraudDollarsMissed += tx.input.amount;
    } else if (!isFraud && flagged) {
      fp++;
      falseDeclineDollars += tx.input.amount;
    } else {
      tn++;
    }
  }

  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const fpr = fp + tn > 0 ? fp / (fp + tn) : 0;

  // Net financial impact = fraud dollars prevented - (false decline volume * margin/LTV churn ratio) - fraud dollars missed
  const netFinancialImpact = fraudDollarsBlocked - falseDeclineDollars * falseDeclineCostRatio;

  return {
    tp,
    fp,
    tn,
    fn,
    precision: Math.round(precision * 10000) / 10000,
    recall: Math.round(recall * 10000) / 10000,
    f1: Math.round(f1 * 10000) / 10000,
    fpr: Math.round(fpr * 10000) / 10000,
    fraudDollarsBlocked: Math.round(fraudDollarsBlocked * 100) / 100,
    fraudDollarsMissed: Math.round(fraudDollarsMissed * 100) / 100,
    falseDeclineDollars: Math.round(falseDeclineDollars * 100) / 100,
    netFinancialImpact: Math.round(netFinancialImpact * 100) / 100,
  };
}

/**
 * Counterfactual Historical Policy & Threshold Backtesting Engine.
 * Replays stored point-in-time feature snapshots against candidate rules and ML thresholds
 * with zero lookahead leakage, measuring exact Precision, Recall, F1, FPR, Financial Impact,
 * and every transaction whose decision flips.
 */
export function runBacktest(
  history: EvaluatedTransaction[],
  productionRules: RiskRule[],
  productionThresholds: DecisionThresholds,
  request: BacktestRequest
): BacktestResult {
  const falseDeclineCostRatio = request.falseDeclineCostRatio ?? 0.15;
  const disabledIds = new Set(request.disableRuleIds ?? []);
  const candidateThresholds: DecisionThresholds = request.thresholds ?? productionThresholds;

  const activeBaselineRules = productionRules
    .filter((r) => r.mode === 'ACTIVE')
    .sort((a, b) => a.priority - b.priority)
    .map((rule) => ({ rule, ast: compileDsl(rule.expression) }));

  const activeCandidateRules = activeBaselineRules.filter((r) => !disabledIds.has(r.rule.id));

  let candidateAst: ASTNode | null = null;
  const candidateAction: DecisionAction = request.candidateAction ?? 'BLOCK';
  if (request.candidateExpression && request.candidateExpression.trim().length > 0) {
    candidateAst = compileDsl(request.candidateExpression);
  }

  const evalPolicy = (
    tx: EvaluatedTransaction,
    rules: Array<{ rule: RiskRule; ast: ASTNode }>,
    thresholds: DecisionThresholds,
    extraRule?: { ast: ASTNode; action: DecisionAction }
  ): { decision: DecisionAction; extraHit: boolean } => {
    if (tx.decisionSource === 'BLOCKLIST') return { decision: 'BLOCK', extraHit: false };
    if (tx.decisionSource === 'ALLOWLIST') return { decision: 'APPROVE', extraHit: false };

    const ctx = buildDslContext(tx.features, tx.ml);
    let decision = actionFromMlScore(tx.ml.score, thresholds);

    let strongestRuleAction: DecisionAction | null = null;
    for (const { rule, ast } of rules) {
      if (evaluateAst(ast, ctx)) {
        if (!strongestRuleAction || ACTION_SEVERITY[rule.action] > ACTION_SEVERITY[strongestRuleAction]) {
          strongestRuleAction = rule.action;
        }
      }
    }

    let extraHit = false;
    if (extraRule && evaluateAst(extraRule.ast, ctx)) {
      extraHit = true;
      if (!strongestRuleAction || ACTION_SEVERITY[extraRule.action] > ACTION_SEVERITY[strongestRuleAction]) {
        strongestRuleAction = extraRule.action;
      }
    }

    if (strongestRuleAction) {
      if (ACTION_SEVERITY[strongestRuleAction] >= ACTION_SEVERITY[decision] || strongestRuleAction === 'APPROVE') {
        decision = strongestRuleAction;
      }
    }

    return { decision, extraHit };
  };

  const baselineRecords: Array<{ tx: EvaluatedTransaction; decision: DecisionAction }> = [];
  const candidateRecords: Array<{ tx: EvaluatedTransaction; decision: DecisionAction }> = [];
  const flips: BacktestFlip[] = [];
  let candidateRuleHits = 0;

  for (const tx of history) {
    const base = evalPolicy(tx, activeBaselineRules, productionThresholds);
    const cand = evalPolicy(
      tx,
      activeCandidateRules,
      candidateThresholds,
      candidateAst ? { ast: candidateAst, action: candidateAction } : undefined
    );

    if (cand.extraHit) candidateRuleHits++;

    baselineRecords.push({ tx, decision: base.decision });
    candidateRecords.push({ tx, decision: cand.decision });

    if (base.decision !== cand.decision) {
      flips.push({
        txId: tx.id,
        timestamp: tx.timestamp,
        accountId: tx.input.accountId,
        amount: tx.input.amount,
        merchantName: tx.input.merchantName,
        groundTruth: tx.groundTruth,
        mlScore: tx.ml.score,
        baselineDecision: base.decision,
        candidateDecision: cand.decision,
      });
    }
  }

  const baseline = computeMatrix(baselineRecords, falseDeclineCostRatio);
  const candidate = computeMatrix(candidateRecords, falseDeclineCostRatio);
  const labeledCount = history.filter((t) => t.groundTruth !== 'UNKNOWN').length;

  return {
    totalEvaluated: history.length,
    labeledCount,
    baseline,
    candidate,
    deltas: {
      precision: Math.round((candidate.precision - baseline.precision) * 10000) / 10000,
      recall: Math.round((candidate.recall - baseline.recall) * 10000) / 10000,
      f1: Math.round((candidate.f1 - baseline.f1) * 10000) / 10000,
      fpr: Math.round((candidate.fpr - baseline.fpr) * 10000) / 10000,
      fraudDollarsBlocked: Math.round((candidate.fraudDollarsBlocked - baseline.fraudDollarsBlocked) * 100) / 100,
      falseDeclineDollars: Math.round((candidate.falseDeclineDollars - baseline.falseDeclineDollars) * 100) / 100,
      netFinancialImpact: Math.round((candidate.netFinancialImpact - baseline.netFinancialImpact) * 100) / 100,
    },
    flipsCount: flips.length,
    flips: flips.slice(0, 100),
    candidateRuleHits,
  };
}
