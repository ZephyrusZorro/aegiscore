import { useEffect, useState } from 'react';
import { ArrowRight, FlaskConical, Play, TrendingDown, TrendingUp } from 'lucide-react';
import { api, decisionPillClass, formatPct, formatUsd } from '../lib/api';
import type { BacktestResult, DecisionAction, DecisionThresholds } from '../lib/types';

interface Props {
  productionThresholds: DecisionThresholds;
  onSelectTxId: (txId: string) => void;
}

const PRESETS = [
  {
    label: 'High-Risk Crypto Guard',
    expr: 'tx.paymentMethod == "CRYPTO_ONRAMP" AND tx.amount >= 1500 AND tx.accountAgeDays < 30',
    action: 'BLOCK' as DecisionAction,
  },
  {
    label: 'PageRank Contagion Escalation',
    expr: 'graph.pagerankRisk >= 0.35 AND tx.amount >= 500',
    action: 'BLOCK' as DecisionAction,
  },
  {
    label: 'Cross-Border High-Ticket Block',
    expr: 'kinematics.countryMismatch == true AND tx.amount >= 1000',
    action: 'BLOCK' as DecisionAction,
  },
];

export function BacktestPage({ productionThresholds, onSelectTxId }: Props) {
  const [candidateExpression, setCandidateExpression] = useState(PRESETS[0].expr);
  const [candidateAction, setCandidateAction] = useState<DecisionAction>('BLOCK');
  const [thresholds, setThresholds] = useState<DecisionThresholds>(productionThresholds);
  const [falseDeclineRatio, setFalseDeclineRatio] = useState(0.15);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    setThresholds(productionThresholds);
  }, [productionThresholds.challenge, productionThresholds.review, productionThresholds.block]);

  const execute = async () => {
    if (!(thresholds.challenge < thresholds.review && thresholds.review < thresholds.block)) {
      setError('Thresholds must strictly satisfy challenge < review < block.');
      return;
    }
    setRunning(true);
    setError(null);
    try {
      const res = await api.runBacktest({
        candidateExpression: candidateExpression.trim() || undefined,
        candidateAction,
        thresholds,
        falseDeclineCostRatio: falseDeclineRatio,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backtest failed');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="surface-card rounded-xl p-5">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <FlaskConical className="h-4 w-4 text-[var(--accent-cobalt)]" />
              Counterfactual Policy &amp; Threshold Backtesting Simulator
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Replay candidate rules and thresholds across stored point-in-time feature snapshots with zero lookahead leakage
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                onClick={() => {
                  setCandidateExpression(p.expr);
                  setCandidateAction(p.action);
                }}
                className="btn-secondary rounded-md px-2.5 py-1 text-[11px] font-medium"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-2.5 lg:col-span-7">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Candidate DSL Expression
            </label>
            <textarea
              rows={2}
              value={candidateExpression}
              onChange={(e) => setCandidateExpression(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 font-mono text-xs text-[var(--accent-cobalt)] focus:border-[var(--accent-cobalt)] focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <select
                value={candidateAction}
                onChange={(e) => setCandidateAction(e.target.value as DecisionAction)}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 font-mono text-[var(--text-primary)]"
              >
                <option value="BLOCK">Action: BLOCK</option>
                <option value="REVIEW">Action: REVIEW</option>
                <option value="CHALLENGE_3DS">Action: CHALLENGE_3DS</option>
              </select>
              <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                <span>False Decline Cost Ratio:</span>
                <input
                  type="number"
                  step={0.05}
                  min={0.05}
                  max={0.5}
                  value={falseDeclineRatio}
                  onChange={(e) => setFalseDeclineRatio(Number(e.target.value))}
                  className="w-16 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-1 font-mono text-[var(--text-primary)]"
                />
              </div>
            </div>
          </div>

          <div className="space-y-2.5 lg:col-span-5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Candidate ML Thresholds
            </label>
            <div className="grid grid-cols-3 gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
              {(['challenge', 'review', 'block'] as const).map((k) => (
                <div key={k}>
                  <div className="text-[10px] font-medium uppercase text-[var(--text-muted)]">{k}</div>
                  <input
                    type="number"
                    min={5}
                    max={100}
                    value={thresholds[k]}
                    onChange={(e) => setThresholds({ ...thresholds, [k]: Number(e.target.value) })}
                    className="mt-1 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-sm font-bold text-[var(--text-primary)]"
                  />
                </div>
              ))}
            </div>

            <button
              disabled={running}
              onClick={execute}
              className="btn-primary flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {running ? 'Simulating Replay…' : 'Run Counterfactual Backtest'}
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}
      </div>

      {result && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="surface-card rounded-xl p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Net Financial Impact Delta
              </div>
              <div
                className={`mt-1.5 flex items-center gap-1.5 font-mono text-2xl font-bold ${
                  result.deltas.netFinancialImpact >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {result.deltas.netFinancialImpact >= 0 ? (
                  <TrendingUp className="h-5 w-5" />
                ) : (
                  <TrendingDown className="h-5 w-5" />
                )}
                {result.deltas.netFinancialImpact >= 0 ? '+' : ''}
                {formatUsd(result.deltas.netFinancialImpact)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                Candidate Net: {formatUsd(result.candidate.netFinancialImpact)}
              </div>
            </div>

            <div className="surface-card rounded-xl p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Recall / Precision
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-[var(--text-primary)]">
                {formatPct(result.candidate.recall)}{' '}
                <span className="text-sm font-normal text-[var(--text-muted)]">/ {formatPct(result.candidate.precision)}</span>
              </div>
              <div className="mt-1 font-mono text-[11px] text-[var(--accent-cobalt)]">
                ΔRecall {result.deltas.recall >= 0 ? '+' : ''}
                {(result.deltas.recall * 100).toFixed(1)}% · ΔPrec {result.deltas.precision >= 0 ? '+' : ''}
                {(result.deltas.precision * 100).toFixed(1)}%
              </div>
            </div>

            <div className="surface-card rounded-xl p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Fraud Prevented ($)
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-emerald-700 dark:text-emerald-400">
                {formatUsd(result.candidate.fraudDollarsBlocked)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-rose-700 dark:text-rose-400">
                Missed {formatUsd(result.candidate.fraudDollarsMissed)} · False Declines{' '}
                {formatUsd(result.candidate.falseDeclineDollars)}
              </div>
            </div>

            <div className="surface-card rounded-xl p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Decision Flips
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-amber-800 dark:text-amber-300">
                {result.flipsCount}
              </div>
              <div className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                {result.candidateRuleHits} rule hits · {result.totalEvaluated} tx replayed
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {(
              [
                ['Current Production Policy', result.baseline],
                ['Simulated Candidate Policy', result.candidate],
              ] as const
            ).map(([title, m]) => (
              <div key={title} className="surface-card rounded-xl p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">{title}</h3>
                  <span className="font-mono text-xs text-[var(--accent-cobalt)]">
                    F1 {formatPct(m.f1)} · FPR {formatPct(m.fpr)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5 font-mono text-xs">
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/8 p-3">
                    <div className="text-[10px] text-emerald-800 dark:text-emerald-300">TRUE POSITIVES</div>
                    <div className="mt-1 text-xl font-bold text-emerald-800 dark:text-emerald-300">{m.tp}</div>
                  </div>
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/8 p-3">
                    <div className="text-[10px] text-amber-800 dark:text-amber-300">FALSE POSITIVES</div>
                    <div className="mt-1 text-xl font-bold text-amber-800 dark:text-amber-300">{m.fp}</div>
                  </div>
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/8 p-3">
                    <div className="text-[10px] text-rose-700 dark:text-rose-300">FALSE NEGATIVES</div>
                    <div className="mt-1 text-xl font-bold text-rose-700 dark:text-rose-300">{m.fn}</div>
                  </div>
                  <div className="surface-subtle rounded-lg p-3">
                    <div className="text-[10px] text-[var(--text-muted)]">TRUE NEGATIVES</div>
                    <div className="mt-1 text-xl font-bold text-[var(--text-primary)]">{m.tn}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="surface-card overflow-hidden rounded-xl">
            <div className="border-b border-[var(--border-hairline)] px-5 py-3.5">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Counterfactual Decision Flips ({result.flipsCount}) — Click to Inspect
              </h3>
            </div>
            {result.flips.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                No transactions changed decision under this configuration.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] font-mono text-[10px] uppercase text-[var(--text-muted)]">
                    <tr>
                      <th className="px-4 py-2.5">Tx ID</th>
                      <th className="px-4 py-2.5">Account / Merchant</th>
                      <th className="px-4 py-2.5 text-right">Amount</th>
                      <th className="px-4 py-2.5 text-right">ML Score</th>
                      <th className="px-4 py-2.5">Decision Transition</th>
                      <th className="px-4 py-2.5">Ground Truth</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {result.flips.map((f) => (
                      <tr
                        key={f.txId}
                        onClick={() => onSelectTxId(f.txId)}
                        className="cursor-pointer transition hover:bg-[var(--bg-hover)]"
                      >
                        <td className="px-4 py-2.5 font-mono font-semibold text-[var(--accent-cobalt)]">{f.txId}</td>
                        <td className="px-4 py-2.5">
                          <span className="font-mono font-medium text-[var(--text-primary)]">{f.accountId}</span>
                          <span className="ml-2 text-[var(--text-muted)]">{f.merchantName}</span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold text-[var(--text-primary)]">
                          {formatUsd(f.amount)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-[var(--text-secondary)]">
                          {f.mlScore.toFixed(1)}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${decisionPillClass(f.baselineDecision)}`}>
                              {f.baselineDecision}
                            </span>
                            <ArrowRight className="h-3 w-3 text-[var(--text-muted)]" />
                            <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${decisionPillClass(f.candidateDecision)}`}>
                              {f.candidateDecision}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] font-semibold">
                          {f.groundTruth === 'CONFIRMED_FRAUD' ? (
                            <span className="text-rose-600 dark:text-rose-400">CONFIRMED_FRAUD</span>
                          ) : f.groundTruth === 'LEGITIMATE' ? (
                            <span className="text-emerald-700 dark:text-emerald-400">LEGITIMATE</span>
                          ) : (
                            <span className="text-[var(--text-muted)]">UNKNOWN</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
