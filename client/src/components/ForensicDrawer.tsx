import { Activity, AlertTriangle, Globe2, Network, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { decisionPillClass, formatTime, formatUsd, scoreToneClass } from '../lib/api';
import type { EntityType, EvaluatedTransaction } from '../lib/types';

interface Props {
  tx: EvaluatedTransaction | null;
  onClose: () => void;
  onInspectEntity: (type: EntityType, value: string) => void;
}

export function ForensicDrawer({ tx, onClose, onInspectEntity }: Props) {
  if (!tx) return null;

  const { features, ml, input } = tx;
  const maxImpact = Math.max(15, ...ml.contributions.map((c) => Math.abs(c.scoreImpact)));

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[2px]" onClick={onClose}>
      <div
        className="flex h-full w-full max-w-2xl flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-surface)]"
        style={{ boxShadow: 'var(--elevated-shadow)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-[var(--border-hairline)] px-6 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-semibold text-[var(--text-primary)]">{tx.id}</span>
              <span className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${decisionPillClass(tx.decision)}`}>
                {tx.decision}
              </span>
              <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                via {tx.decisionSource}
              </span>
              {tx.modelVersion && (
                <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                  {tx.modelVersion}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {input.merchantName} · <strong className="font-mono text-[var(--text-primary)]">{formatUsd(input.amount)}</strong>{' '}
              {input.currency} · {formatTime(tx.timestamp)} ·{' '}
              <span className="font-mono text-[var(--accent-cobalt)]">{tx.latencyMs.toFixed(2)} ms</span>
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-md border border-[var(--border-hairline)] p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Top Metrics */}
          <div className="grid grid-cols-3 gap-3">
            <div className="surface-subtle rounded-lg p-3.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Champion Risk Score
              </div>
              <div className={`mt-1 font-mono text-3xl font-bold ${scoreToneClass(ml.score)}`}>{ml.score.toFixed(1)}</div>
              <div className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                Prior {ml.baseScore.toFixed(1)}
                {tx.challengerScore !== null && tx.challengerScore !== undefined
                  ? ` · Challenger ${tx.challengerScore.toFixed(1)}`
                  : ` · log-odds ${ml.rawLogOdds.toFixed(2)}`}
              </div>
            </div>

            <div className="surface-subtle rounded-lg p-3.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Graph PageRank Risk
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-[var(--text-primary)]">
                {(features.graph.pagerankRisk * 100).toFixed(1)}%
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                {features.graph.fraudHops >= 99 ? 'Clean neighborhood' : `${features.graph.fraudHops}-hop to fraud`} ·{' '}
                {features.graph.componentAccounts} accts
              </div>
            </div>

            <div className="surface-subtle rounded-lg p-3.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Geo-Kinematics
              </div>
              <div
                className={`mt-1 font-mono text-2xl font-bold ${
                  features.kinematics.impossibleTravel ? 'text-rose-600 dark:text-rose-400' : 'text-[var(--text-primary)]'
                }`}
              >
                {features.kinematics.speedKmh > 0 ? `${Math.round(features.kinematics.speedKmh)} km/h` : 'Static'}
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                {features.kinematics.hasPriorEvent
                  ? `${features.kinematics.distanceKm} km from ${features.kinematics.prevCity}`
                  : `${input.geo.city}, ${input.geo.country}`}
              </div>
            </div>
          </div>

          {/* Exact Additive Feature Attribution */}
          <div className="surface-card rounded-lg p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
                <Activity className="h-3.5 w-3.5 text-[var(--accent-cobalt)]" />
                Exact Log-Odds Feature Attribution
              </div>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">additive SHAP decomposition</span>
            </div>

            {ml.contributions.length === 0 ? (
              <div className="flex items-center gap-2 rounded-md bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                <ShieldCheck className="h-4 w-4" />
                No elevated risk signals detected; transaction aligns with baseline customer behavior.
              </div>
            ) : (
              <div className="space-y-2.5">
                {ml.contributions.map((c, idx) => {
                  const widthPct = Math.min(100, (Math.abs(c.scoreImpact) / maxImpact) * 100);
                  const isRisk = c.direction === 'RISK';
                  return (
                    <div key={`${c.feature}-${idx}`} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[var(--text-primary)]">{c.label}</span>
                        <span
                          className={`font-mono font-semibold ${
                            isRisk ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {c.scoreImpact >= 0 ? '+' : ''}
                          {c.scoreImpact.toFixed(1)} pts
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                        <div
                          className={`h-full rounded-full ${isRisk ? 'bg-rose-600' : 'bg-emerald-600'}`}
                          style={{ width: `${Math.max(4, widthPct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Shortest Fraud Contagion Path */}
          {features.graph.shortestFraudPath && features.graph.shortestFraudPath.length > 1 && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/8 p-3.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-rose-700 dark:text-rose-300">
                <AlertTriangle className="h-3.5 w-3.5" />
                Graph Shortest Fraud Contagion Path
              </div>
              <div className="mt-1.5 font-mono text-[11px] text-[var(--text-primary)]">
                {features.graph.shortestFraudPath.join('  →  ')}
              </div>
            </div>
          )}

          {/* Policy Rule Hits */}
          <div className="surface-card rounded-lg p-4">
            <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
              Policy Rule Hits ({tx.matchedRules.length} Active · {tx.shadowMatches.length} Shadow)
            </div>
            {tx.matchedRules.length === 0 && tx.shadowMatches.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                No deterministic DSL policy rules triggered; governed by Champion ML thresholds.
              </p>
            ) : (
              <div className="space-y-2">
                {[...tx.matchedRules, ...tx.shadowMatches].map((m) => (
                  <div
                    key={`${m.ruleId}-${m.mode}`}
                    className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--text-primary)]">{m.ruleName}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                          {m.mode}
                        </span>
                        <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${decisionPillClass(m.action)}`}>
                          {m.action}
                        </span>
                      </div>
                    </div>
                    <code className="mt-1 block text-[11px] text-[var(--accent-cobalt)]">{m.expression}</code>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Linked Entities */}
          <div className="surface-card rounded-lg p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
                <Network className="h-3.5 w-3.5 text-[var(--accent-cobalt)]" />
                Entity Identifiers (Click to Open Force Graph)
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ['account', input.accountId, `Age ${input.accountAgeDays}d`],
                  ['device', input.deviceId, `${features.velocity.distinctAccountsOnDevice24h} accts/24h`],
                  ['ip', input.ipAddress, `${features.velocity.distinctAccountsOnIp24h} accts/24h`],
                  ['card', input.cardHash, `Issuer ${input.cardCountry}`],
                  ['beneficiary', input.beneficiaryId, `Fan-in ${features.velocity.beneficiaryFanIn24h} accts`],
                ] as Array<[EntityType, string, string]>
              ).map(([type, val, meta]) => (
                <button
                  key={`${type}-${val}`}
                  onClick={() => onInspectEntity(type, val)}
                  className="flex flex-col items-start rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-left transition hover:border-[var(--accent-cobalt)]"
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">{type}</span>
                    <span className="font-mono text-[10px] text-[var(--accent-cobalt)]">{meta}</span>
                  </div>
                  <span className="mt-0.5 truncate font-mono text-xs font-medium text-[var(--text-primary)]">{val}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Telemetry Snapshot */}
          <div className="surface-card rounded-lg p-4">
            <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              <Globe2 className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              Point-in-Time Telemetry Snapshot
            </div>
            <div className="grid grid-cols-3 gap-2 font-mono text-xs">
              {[
                ['Tx (10m/1h/24h)', `${features.velocity.tx10m} / ${features.velocity.tx1h} / ${features.velocity.tx24h}`],
                ['Vol (1h / 24h)', `${formatUsd(features.velocity.volume1h)} / ${formatUsd(features.velocity.volume24h)}`],
                ['Welford Z-Score', `${features.stats.amountZScore.toFixed(2)} (μ=${formatUsd(features.stats.meanAmount)})`],
                ['Micro-Probes (10m)', String(features.velocity.smallProbeCount10m)],
                ['CTR Structuring', String(features.velocity.structuringCount24h)],
                ['Distinct Cards (24h)', String(features.velocity.distinctCards24h)],
                ['Geo Location', `${input.geo.city}, ${input.geo.country}`],
                ['Rail / MCC', `${input.paymentMethod} / ${input.mcc}`],
                ['Ground Truth', tx.groundTruth],
              ].map(([k, v]) => (
                <div key={k} className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-2">
                  <div className="text-[10px] text-[var(--text-muted)]">{k}</div>
                  <div className="mt-0.5 text-[var(--text-primary)]">{v}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
