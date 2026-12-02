import { Globe2, Plane } from 'lucide-react';
import { WorldThreatMap } from '../components/WorldThreatMap';
import { decisionPillClass, formatUsd } from '../lib/api';
import type { GeoTelemetryPayload } from '../lib/types';

interface Props {
  telemetry: GeoTelemetryPayload | null;
  onSelectTxId: (txId: string) => void;
}

export function GeoMapPage({ telemetry, onSelectTxId }: Props) {
  const impossibleArcs = telemetry?.arcs.filter((a) => a.impossibleTravel) ?? [];
  const allArcs = telemetry?.arcs ?? [];

  return (
    <div className="space-y-5">
      <div className="surface-card rounded-xl p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-primary)]">
              <Globe2 className="h-4 w-4 text-[var(--accent-cobalt)]" />
              Global Geo-Kinematics &amp; Impossible Travel Map
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Real-time Haversine great-circle velocity tracking across consecutive account locations; click any flight arc or city hub for forensics
            </p>
          </div>
          <div className="flex items-center gap-4 font-mono text-xs">
            <span className="rounded-md bg-[var(--bg-subtle)] px-2.5 py-1 text-[var(--text-secondary)]">
              {telemetry?.points.length ?? 0} plotted events
            </span>
            <span className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 font-semibold text-rose-700 dark:text-rose-300">
              {impossibleArcs.length} impossible travel alerts
            </span>
          </div>
        </div>

        <WorldThreatMap telemetry={telemetry} onSelectTxId={onSelectTxId} />
      </div>

      {/* Detected Trajectories Table */}
      <div className="surface-card overflow-hidden rounded-xl">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Plane className="h-4 w-4 text-[var(--text-muted)]" />
            Cross-City Kinematic Trajectories ({allArcs.length})
          </h3>
          <span className="font-mono text-[11px] text-[var(--text-muted)]">Threshold: &gt;900 km/h over &gt;100 km</span>
        </div>

        {allArcs.length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--text-muted)]">
            No cross-city jumps recorded yet. Trigger an Impossible Travel ATO from the Command Overview or header simulator.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] font-mono text-[10px] uppercase text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-2.5">Tx ID</th>
                  <th className="px-4 py-2.5">Account</th>
                  <th className="px-4 py-2.5">Trajectory</th>
                  <th className="px-4 py-2.5 text-right">Haversine Distance</th>
                  <th className="px-4 py-2.5 text-right">Implied Speed</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                  <th className="px-4 py-2.5">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {allArcs.map((a, idx) => (
                  <tr
                    key={`${a.txId}-${idx}`}
                    onClick={() => onSelectTxId(a.txId)}
                    className="cursor-pointer transition hover:bg-[var(--bg-hover)]"
                  >
                    <td className="px-4 py-2.5 font-mono font-semibold text-[var(--accent-cobalt)]">{a.txId}</td>
                    <td className="px-4 py-2.5 font-mono text-[var(--text-primary)]">{a.accountId}</td>
                    <td className="px-4 py-2.5 font-medium text-[var(--text-primary)]">
                      {a.fromCity} → {a.toCity}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-[var(--text-secondary)]">
                      {a.distanceKm.toLocaleString()} km
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-mono font-bold ${
                        a.impossibleTravel ? 'text-rose-600 dark:text-rose-400' : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {Math.round(a.speedKmh).toLocaleString()} km/h
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-[var(--text-primary)]">
                      {formatUsd(a.amount)}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${decisionPillClass(a.decision)}`}>
                        {a.decision}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
