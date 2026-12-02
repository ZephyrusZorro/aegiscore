import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Network, Search, ShieldBan, ShieldCheck, Undo2 } from 'lucide-react';
import { ForceGraphCanvas } from '../components/ForceGraphCanvas';
import { api, formatUsd } from '../lib/api';
import type { EntityType, FraudRingSummary, GraphNodeDTO, SubgraphDTO } from '../lib/types';

interface Props {
  initialTarget?: { type: EntityType; value: string } | null;
  onMutated: () => void;
}

function severityPill(sev: FraudRingSummary['severity']): string {
  switch (sev) {
    case 'CRITICAL':
      return 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/35';
    case 'HIGH':
      return 'bg-amber-500/12 text-amber-800 dark:text-amber-300 border border-amber-500/35';
    case 'MEDIUM':
      return 'bg-blue-500/12 text-blue-700 dark:text-blue-300 border border-blue-500/35';
    default:
      return 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-hairline)]';
  }
}

export function GraphPage({ initialTarget, onMutated }: Props) {
  const [rings, setRings] = useState<FraudRingSummary[]>([]);
  const [graphStats, setGraphStats] = useState({ totalNodes: 0, totalEdges: 0, confirmedFraudEntities: 0 });
  const [subgraph, setSubgraph] = useState<SubgraphDTO | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNodeDTO | null>(null);
  const [activeRingId, setActiveRingId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<GraphNodeDTO[]>([]);
  const [busyAction, setBusyAction] = useState(false);

  const loadSubgraph = async (type: EntityType, value: string) => {
    const sg = await api.getEntitySubgraph(type, value, 2);
    setSubgraph(sg);
    const center = sg.nodes.find((n) => n.id === sg.centerId) ?? sg.nodes[0] ?? null;
    setSelectedNode(center);
  };

  const loadRings = async (selectFirst = false) => {
    const res = await api.listRings();
    setRings(res.rings);
    setGraphStats(res.stats);
    if (selectFirst && res.rings.length > 0 && !initialTarget) {
      const first = res.rings[0];
      setActiveRingId(first.ringId);
      if (first.sharedDevices[0]) {
        await loadSubgraph('device', first.sharedDevices[0]);
      } else if (first.accounts[0]) {
        await loadSubgraph('account', first.accounts[0]);
      }
    }
  };

  useEffect(() => {
    loadRings(!initialTarget);
    if (initialTarget) {
      loadSubgraph(initialTarget.type, initialTarget.value);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTarget?.type, initialTarget?.value]);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchHits([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      const res = await api.searchGraphEntities(searchQuery);
      if (!cancelled) setSearchHits(res.entities);
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [searchQuery]);

  const handleLabel = async (label: 'CONFIRMED_FRAUD' | 'ALLOWLIST' | 'CLEAR') => {
    if (!selectedNode) return;
    setBusyAction(true);
    try {
      const res = await api.labelEntity(
        selectedNode.type,
        selectedNode.label,
        label,
        `Force graph analyst action: ${label}`
      );
      setSubgraph(res.subgraph);
      setRings(res.rings);
      setSelectedNode(res.subgraph.nodes.find((n) => n.id === selectedNode.id) ?? null);
      onMutated();
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left Column: Entity Search + Detected Rings */}
      <div className="space-y-4 lg:col-span-4">
        {/* Instant Entity Search */}
        <div className="surface-card relative rounded-xl p-3.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[var(--text-muted)]" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Jump to account, device, IP, card, beneficiary…"
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] py-1.5 pr-3 pl-8 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-cobalt)] focus:outline-none"
            />
          </div>
          {searchHits.length > 0 && (
            <div className="mt-2 max-h-48 divide-y divide-[var(--border-hairline)] overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              {searchHits.map((h) => (
                <button
                  key={h.id}
                  onClick={() => {
                    loadSubgraph(h.type, h.label);
                    setSearchQuery('');
                    setSearchHits([]);
                  }}
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-[var(--bg-subtle)]"
                >
                  <span className="truncate font-mono font-medium text-[var(--text-primary)]">{h.id}</span>
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">PR {(h.pagerankRisk * 100).toFixed(0)}%</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Detected Fraud Rings */}
        <div className="surface-card flex flex-col overflow-hidden rounded-xl">
          <div className="border-b border-[var(--border-hairline)] px-4 py-3.5">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <Network className="h-4 w-4 text-[var(--accent-cobalt)]" />
                Detected Fraud Rings ({rings.length})
              </h2>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {graphStats.totalNodes} nodes · {graphStats.confirmedFraudEntities} poisoned
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Super-node filtered components ranked by PageRank contagion &amp; volume
            </p>
          </div>

          <div className="max-h-[490px] divide-y divide-[var(--border-hairline)] overflow-y-auto">
            {rings.map((ring) => {
              const isSelected = activeRingId === ring.ringId;
              return (
                <button
                  key={ring.ringId}
                  onClick={() => {
                    setActiveRingId(ring.ringId);
                    if (ring.sharedDevices[0]) {
                      loadSubgraph('device', ring.sharedDevices[0]);
                    } else if (ring.sharedBeneficiaries[0]) {
                      loadSubgraph('beneficiary', ring.sharedBeneficiaries[0]);
                    } else if (ring.accounts[0]) {
                      loadSubgraph('account', ring.accounts[0]);
                    }
                  }}
                  className={`w-full px-4 py-3.5 text-left transition hover:bg-[var(--bg-hover)] ${
                    isSelected ? 'bg-[var(--accent-cobalt-soft)]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">{ring.ringId}</span>
                    <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${severityPill(ring.severity)}`}>
                      {ring.severity}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-[var(--text-secondary)]">
                    <span>
                      {ring.accountCount} accounts · {ring.confirmedFraudCount} confirmed
                    </span>
                    <span className="font-semibold text-[var(--text-primary)]">{formatUsd(ring.totalVolume)}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {ring.sharedDevices.slice(0, 2).map((d) => (
                      <span
                        key={d}
                        className="rounded bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-800 dark:text-amber-300"
                      >
                        DEV:{d}
                      </span>
                    ))}
                    {ring.sharedBeneficiaries.slice(0, 2).map((b) => (
                      <span
                        key={b}
                        className="rounded bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] text-rose-700 dark:text-rose-300"
                      >
                        BEN:{b}
                      </span>
                    ))}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Right Column: Interactive Physics Force Graph + Node Action Bar */}
      <div className="flex flex-col gap-4 lg:col-span-8">
        <div className="surface-card rounded-xl p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Interactive Force-Directed Contagion Graph{' '}
                {subgraph && <span className="font-mono text-xs text-[var(--accent-cobalt)]">({subgraph.centerId})</span>}
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Drag nodes · Scroll to zoom · Drag background to pan · Double-click any node to re-center
              </p>
            </div>
            <div className="flex items-center gap-3 font-mono text-[10px] text-[var(--text-secondary)]">
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-[#1d4ed8]" /> ACC
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-[#b45309]" /> DEV
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-[#6d28d9]" /> IP
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-[#047857]" /> CRD
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-[#be123c]" /> BEN/FRAUD
              </span>
            </div>
          </div>

          <ForceGraphCanvas
            subgraph={subgraph}
            selectedNodeId={selectedNode?.id ?? null}
            onSelectNode={setSelectedNode}
            onRecenter={loadSubgraph}
          />
        </div>

        {/* Selected Node Action Bar */}
        {selectedNode && (
          <div className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-xl px-5 py-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-[var(--text-secondary)]">
                  {selectedNode.type}
                </span>
                <span className="font-mono text-sm font-semibold text-[var(--text-primary)]">{selectedNode.label}</span>
                <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent-cobalt)]">
                  PageRank Risk {(selectedNode.pagerankRisk * 100).toFixed(1)}%
                </span>
                {selectedNode.confirmedFraud && (
                  <span className="flex items-center gap-1 rounded bg-rose-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                    <AlertTriangle className="h-3 w-3" /> POISONED (CONFIRMED FRAUD)
                  </span>
                )}
                {selectedNode.allowlisted && (
                  <span className="flex items-center gap-1 rounded bg-emerald-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" /> ALLOWLISTED
                  </span>
                )}
              </div>
              <p className="mt-1 font-mono text-xs text-[var(--text-secondary)]">
                {selectedNode.txCount} linked transactions · {formatUsd(selectedNode.totalVolume)} cumulative volume
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                disabled={busyAction}
                onClick={() => loadSubgraph(selectedNode.type, selectedNode.label)}
                className="btn-secondary rounded-lg px-2.5 py-1.5 text-xs font-medium"
              >
                Re-center
              </button>
              <button
                disabled={busyAction}
                onClick={() => handleLabel('CONFIRMED_FRAUD')}
                className="flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-500/15 dark:text-rose-300"
              >
                <ShieldBan className="h-3.5 w-3.5" /> Poison Entity
              </button>
              <button
                disabled={busyAction}
                onClick={() => handleLabel('ALLOWLIST')}
                className="flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-500/15 dark:text-emerald-300"
              >
                <ShieldCheck className="h-3.5 w-3.5" /> Allowlist
              </button>
              {(selectedNode.confirmedFraud || selectedNode.allowlisted) && (
                <button
                  disabled={busyAction}
                  onClick={() => handleLabel('CLEAR')}
                  className="btn-secondary flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                >
                  <Undo2 className="h-3.5 w-3.5" /> Clear
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
