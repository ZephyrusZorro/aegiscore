import { useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Globe2,
  Play,
  Radio,
  Square,
  Zap,
} from 'lucide-react';
import { WorldThreatMap } from '../components/WorldThreatMap';
import { api, decisionPillClass, formatPct, formatTime, formatUsd, scoreToneClass } from '../lib/api';
import type { EvaluatedTransaction, GeoTelemetryPayload, OverviewMetrics } from '../lib/types';

interface Props {
  overview: OverviewMetrics | null;
  geoTelemetry: GeoTelemetryPayload | null;
  liveFeed: EvaluatedTransaction[];
  onSelectTx: (tx: EvaluatedTransaction) => void;
  onSelectTxId: (txId: string) => void;
  onNavigate: (tab: string) => void;
  onRefresh: () => void;
}

const SCENARIOS = [
  { id: 'IMPOSSIBLE_TRAVEL_ATO' as const, label: 'Impossible Travel ATO', sub: 'NYC → Lagos in 10m ($4.8k crypto)' },
  { id: 'CARD_TESTING' as const, label: 'Card-Testing Botnet', sub: '5 micro-probes + $2.49k cashout' },
  { id: 'AML_MULE_RING' as const, label: 'AML Mule Structuring', sub: '4 mules structuring $8.6k-$9.9k' },
  { id: 'SYNTHETIC_COLLUSION' as const, label: 'Synthetic Collusion', sub: '4 fresh accounts on shared emulator' },
  { id: 'NORMAL_TRAFFIC' as const, label: 'Baseline Customer Burst', sub: '6 legitimate card payments' },
];

export function OverviewPage({
  overview,
  geoTelemetry,
  liveFeed,
  onSelectTx,
  onSelectTxId,
  onNavigate,
  onRefresh,
}: Props) {
  const [busyScenario, setBusyScenario] = useState<string | null>(null);
  const [streamBusy, setStreamBusy] = useState(false);

  if (!overview) {
    return (
      <div className="flex h-72 items-center justify-center text-sm text-[var(--text-muted)]">
        Initializing decisioning telemetry…
      </div>
    );
  }

  const total = Math.max(1, overview.totalTransactions);
  const maxBucket = Math.max(1, ...overview.timeline.map((b) => b.total));

  const triggerScenario = async (id: (typeof SCENARIOS)[number]['id']) => {
    setBusyScenario(id);
    try {
      await api.runScenario(id);
      onRefresh();
    } finally {
      setBusyScenario(null);
    }
  };

  const toggleStream = async () => {
    setStreamBusy(true);
    try {
      await api.toggleStream(!overview.liveStreamRunning);
      onRefresh();
    } finally {
      setStreamBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Executive KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <div className="surface-card rounded-xl p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Protected Volume (GMV)
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            {formatUsd(overview.totalGmvUsd)}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
            <span className="font-mono">{overview.totalTransactions.toLocaleString()} tx scored</span>
            <span className="font-mono text-emerald-700 dark:text-emerald-400">
              {((overview.decisions.APPROVE / total) * 100).toFixed(1)}% approved
            </span>
          </div>
        </div>

        <div className="surface-card rounded-xl p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Fraud Prevented / Held
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-rose-700 dark:text-rose-400">
            {formatUsd(overview.blockedVolumeUsd + overview.reviewVolumeUsd)}
          </div>
          <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-[var(--text-secondary)]">
            <span>{overview.decisions.BLOCK} blocked</span>
            <span>{overview.decisions.REVIEW} in review</span>
          </div>
        </div>

        <div className="surface-card rounded-xl p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Detection Precision / FPR
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            {formatPct(overview.precision)}{' '}
            <span className="text-sm font-normal text-[var(--text-muted)]">/ {formatPct(overview.fpr)}</span>
          </div>
          <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-[var(--text-secondary)]">
            <span>Recall {formatPct(overview.recall)}</span>
            <span>AUC {overview.championAuc.toFixed(3)}</span>
          </div>
        </div>

        <div className="surface-card rounded-xl p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Decision Latency (p99)
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            {overview.latencyMs.p99.toFixed(2)} <span className="text-sm font-medium text-[var(--text-muted)]">ms</span>
          </div>
          <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-[var(--text-secondary)]">
            <span>p50 {overview.latencyMs.p50.toFixed(2)}ms</span>
            <span>{overview.championVersion}</span>
          </div>
        </div>

        <div className="surface-card rounded-xl p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Active Fraud Rings
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            {overview.graphStats.activeRings}
          </div>
          <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-[var(--text-secondary)]">
            <span>{overview.graphStats.totalNodes} entities</span>
            <button
              onClick={() => onNavigate('graph')}
              className="flex items-center gap-0.5 font-sans font-medium text-[var(--accent-cobalt)] hover:underline"
            >
              Inspect <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Middle Row: Decision Velocity Chart + Live Global Threat Map */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Decision Velocity & Mean Risk */}
        <div className="surface-card rounded-xl p-5 xl:col-span-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <Activity className="h-4 w-4 text-[var(--accent-cobalt)]" />
                Decision Velocity &amp; Risk Curve
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Chronological throughput stacked by outcome with calibrated mean risk score overlay
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-[var(--text-secondary)]">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-xs bg-emerald-600" /> Approve
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-xs bg-amber-600" /> Review
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-xs bg-rose-700" /> Block
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-0.5 w-3 bg-blue-700" /> Avg Risk
              </span>
            </div>
          </div>

          <div className="h-56 w-full">
            <svg viewBox="0 0 680 210" className="h-full w-full overflow-visible">
              {[0, 0.25, 0.5, 0.75, 1].map((g) => (
                <line
                  key={g}
                  x1="0"
                  y1={178 - g * 156}
                  x2="680"
                  y2={178 - g * 156}
                  stroke="var(--border-hairline)"
                  strokeDasharray="3 3"
                />
              ))}

              {overview.timeline.map((b, i) => {
                const slotW = 680 / Math.max(1, overview.timeline.length);
                const barW = Math.min(26, slotW * 0.52);
                const x = i * slotW + (slotW - barW) / 2;
                const scale = 156 / maxBucket;
                const hApp = b.approved * scale;
                const hCha = b.challenged * scale;
                const hRev = b.reviewed * scale;
                const hBlk = b.blocked * scale;

                const yApp = 178 - hApp;
                const yCha = yApp - hCha;
                const yRev = yCha - hRev;
                const yBlk = yRev - hBlk;

                return (
                  <g key={i}>
                    <rect x={x} y={yApp} width={barW} height={hApp} fill="#059669" fillOpacity="0.72" rx="2" />
                    <rect x={x} y={yCha} width={barW} height={hCha} fill="#2563eb" fillOpacity="0.82" rx="2" />
                    <rect x={x} y={yRev} width={barW} height={hRev} fill="#d97706" fillOpacity="0.88" rx="2" />
                    <rect x={x} y={yBlk} width={barW} height={hBlk} fill="#be123c" fillOpacity="0.92" rx="2" />
                    <text
                      x={x + barW / 2}
                      y="198"
                      textAnchor="middle"
                      className="fill-[var(--text-muted)] font-mono text-[9.5px]"
                    >
                      {b.bucketLabel}
                    </text>
                  </g>
                );
              })}

              {overview.timeline.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#1d4ed8"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  points={overview.timeline
                    .map((b, i) => {
                      const slotW = 680 / overview.timeline.length;
                      const cx = i * slotW + slotW / 2;
                      const cy = 178 - (Math.min(100, b.avgScore) / 100) * 156;
                      return `${cx},${cy}`;
                    })
                    .join(' ')}
                />
              )}
            </svg>
          </div>
        </div>

        {/* Live Geo-Threat Map Preview */}
        <div className="surface-card flex flex-col justify-between rounded-xl p-5 xl:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <Globe2 className="h-4 w-4 text-[var(--accent-cobalt)]" />
                Live Global Geo-Kinematics
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                {geoTelemetry?.arcs.filter((a) => a.impossibleTravel).length ?? 0} impossible-travel attack arcs detected
              </p>
            </div>
            <button
              onClick={() => onNavigate('geo')}
              className="btn-secondary flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium"
            >
              Full Map <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <WorldThreatMap telemetry={geoTelemetry} compact onSelectTxId={onSelectTxId} />
        </div>
      </div>

      {/* Bottom Row: Adversarial Scenario Ribbon + Real-Time Decision Feed */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Live Feed */}
        <div className="surface-card overflow-hidden rounded-xl xl:col-span-9">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <Radio className="h-4 w-4 text-emerald-600" />
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">Real-Time Decision Ledger</h2>
              <span className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                SSE LIVE · Click any row for SHAP forensics
              </span>
            </div>
            <button
              onClick={() => onNavigate('transactions')}
              className="text-xs font-medium text-[var(--accent-cobalt)] hover:underline"
            >
              View full ledger →
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-2.5">Time</th>
                  <th className="px-4 py-2.5">Transaction / Account</th>
                  <th className="px-4 py-2.5">Merchant / Rail</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                  <th className="px-4 py-2.5">Primary Risk Signal</th>
                  <th className="px-4 py-2.5 text-right">Score</th>
                  <th className="px-4 py-2.5">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {liveFeed.slice(0, 14).map((tx) => {
                  const topFactor = tx.ml.contributions.find((c) => c.direction === 'RISK');
                  return (
                    <tr
                      key={tx.id}
                      onClick={() => onSelectTx(tx)}
                      className="cursor-pointer transition hover:bg-[var(--bg-hover)]"
                    >
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[var(--text-muted)]">
                        {formatTime(tx.timestamp)}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-mono font-semibold text-[var(--text-primary)]">{tx.id}</div>
                        <div className="font-mono text-[11px] text-[var(--text-muted)]">{tx.input.accountId}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-[var(--text-primary)]">{tx.input.merchantName}</div>
                        <div className="font-mono text-[10px] text-[var(--text-muted)]">
                          {tx.input.paymentMethod} · {tx.input.geo.city}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono font-semibold text-[var(--text-primary)]">
                        {formatUsd(tx.input.amount)}
                      </td>
                      <td className="max-w-[230px] truncate px-4 py-2.5 text-[var(--text-secondary)]">
                        {tx.matchedRules[0] ? (
                          <span className="font-medium text-amber-800 dark:text-amber-300">{tx.matchedRules[0].ruleName}</span>
                        ) : topFactor ? (
                          topFactor.label
                        ) : (
                          <span className="text-[var(--text-muted)]">Baseline normal activity</span>
                        )}
                      </td>
                      <td className={`px-4 py-2.5 text-right font-mono font-bold ${scoreToneClass(tx.ml.score)}`}>
                        {tx.ml.score.toFixed(1)}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`inline-block rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${decisionPillClass(tx.decision)}`}>
                          {tx.decision}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Adversarial Simulation Panel */}
        <div className="surface-card flex flex-col rounded-xl p-5 xl:col-span-3">
          <div className="mb-3">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Adversarial Traffic Lab</h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Stress-test the live scoring &amp; graph pipeline with real attack vectors
            </p>
          </div>

          <button
            disabled={streamBusy}
            onClick={toggleStream}
            className={`mb-3.5 flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition ${
              overview.liveStreamRunning
                ? 'border border-rose-500/35 bg-rose-500/10 text-rose-700 hover:bg-rose-500/15 dark:text-rose-300'
                : 'btn-primary'
            }`}
          >
            {overview.liveStreamRunning ? (
              <>
                <Square className="h-3.5 w-3.5 fill-current" /> Pause Live Stream
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" /> Stream Live Payments
              </>
            )}
          </button>

          <div className="space-y-2">
            {SCENARIOS.map((sc) => (
              <button
                key={sc.id}
                disabled={busyScenario !== null}
                onClick={() => triggerScenario(sc.id)}
                className="btn-secondary flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left disabled:opacity-50"
              >
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)]">{sc.label}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">{sc.sub}</div>
                </div>
                <Zap className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] ${busyScenario === sc.id ? 'animate-pulse text-[var(--accent-cobalt)]' : ''}`} />
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
