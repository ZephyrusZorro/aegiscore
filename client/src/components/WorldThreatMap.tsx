import { useMemo, useState } from 'react';
import { formatUsd } from '../lib/api';
import type { GeoTelemetryPayload } from '../lib/types';

interface Props {
  telemetry: GeoTelemetryPayload | null;
  compact?: boolean;
  onSelectTxId?: (txId: string) => void;
}

// Clean stylized architectural continental landmasses in 960x440 Equirectangular projection (lon -180..180, lat 90..-60)
const CONTINENT_PATHS = [
  // North America
  'M 96,72 L 154,60 L 210,70 L 260,84 L 284,116 L 266,144 L 244,168 L 222,192 L 204,218 L 188,214 L 176,192 L 152,172 L 138,148 L 114,128 L 96,104 Z',
  // Greenland
  'M 294,42 L 348,36 L 372,56 L 352,86 L 318,88 L 298,68 Z',
  // South America
  'M 226,232 L 264,230 L 306,256 L 328,288 L 312,334 L 288,374 L 268,408 L 252,402 L 248,364 L 236,320 L 224,274 Z',
  // Europe
  'M 442,76 L 486,62 L 538,66 L 566,86 L 552,118 L 522,126 L 494,132 L 468,128 L 444,116 L 434,98 Z',
  // Africa
  'M 446,150 L 504,144 L 554,162 L 584,198 L 594,234 L 574,284 L 548,334 L 522,354 L 498,332 L 486,282 L 466,246 L 434,224 L 424,186 Z',
  // Asia
  'M 564,66 L 648,54 L 748,60 L 826,80 L 848,116 L 814,154 L 784,188 L 758,218 L 724,232 L 692,216 L 664,228 L 638,204 L 610,192 L 584,166 L 562,140 L 556,104 Z',
  // Japan / Archipelago accent
  'M 822,138 L 838,132 L 846,154 L 830,166 Z',
  // SE Asia / Indonesia
  'M 738,244 L 786,246 L 816,258 L 798,270 L 744,264 Z',
  // Australia
  'M 768,296 L 826,286 L 866,312 L 862,354 L 824,370 L 782,360 L 762,332 Z',
];

const CITY_LABEL_OFFSET: Record<string, { dx: number; dy: number; anchor: 'start' | 'middle' | 'end' }> = {
  Toronto: { dx: -8, dy: -11, anchor: 'end' },
  'New York': { dx: 10, dy: 14, anchor: 'start' },
  London: { dx: -10, dy: 3, anchor: 'end' },
  Berlin: { dx: 10, dy: -10, anchor: 'start' },
  Moscow: { dx: 10, dy: -8, anchor: 'start' },
  Dubai: { dx: 10, dy: 4, anchor: 'start' },
  Singapore: { dx: 0, dy: 18, anchor: 'middle' },
  Tokyo: { dx: 10, dy: 4, anchor: 'start' },
  'San Francisco': { dx: -10, dy: 4, anchor: 'end' },
  Lagos: { dx: -10, dy: 14, anchor: 'end' },
};

function project(lat: number, lon: number): { x: number; y: number } {
  const x = ((lon + 180) / 360) * 960;
  // Crop extreme Antarctica (lat range 85..-58)
  const y = ((85 - lat) / 143) * 440;
  return { x, y };
}

export function WorldThreatMap({ telemetry, compact = false, onSelectTxId }: Props) {
  const [hoveredArc, setHoveredArc] = useState<GeoTelemetryPayload['arcs'][number] | null>(null);
  const [hoveredCity, setHoveredCity] = useState<{
    city: string;
    country: string;
    total: number;
    blocked: number;
    volume: number;
    x: number;
    y: number;
  } | null>(null);

  const cityHubs = useMemo(() => {
    if (!telemetry) return [];
    const map = new Map<
      string,
      { city: string; country: string; lat: number; lon: number; total: number; blocked: number; volume: number; sampleTxId: string }
    >();
    for (const p of telemetry.points) {
      const key = `${p.city}-${p.country}`;
      const existing = map.get(key);
      if (existing) {
        existing.total += 1;
        if (p.decision === 'BLOCK' || p.decision === 'REVIEW') existing.blocked += 1;
        existing.volume += p.amount;
      } else {
        map.set(key, {
          city: p.city,
          country: p.country,
          lat: p.lat,
          lon: p.lon,
          total: 1,
          blocked: p.decision === 'BLOCK' || p.decision === 'REVIEW' ? 1 : 0,
          volume: p.amount,
          sampleTxId: p.txId,
        });
      }
    }
    return Array.from(map.values()).map((h) => ({ ...h, ...project(h.lat, h.lon) }));
  }, [telemetry]);

  const arcs = useMemo(() => {
    if (!telemetry) return [];
    return telemetry.arcs.slice(0, 18).map((a) => {
      const from = project(a.fromLat, a.fromLon);
      const to = project(a.toLat, a.toLon);
      const midX = (from.x + to.x) / 2;
      const dist = Math.hypot(to.x - from.x, to.y - from.y);
      const midY = Math.min(from.y, to.y) - Math.min(95, dist * 0.28);
      return { ...a, from, to, pathD: `M ${from.x} ${from.y} Q ${midX} ${midY} ${to.x} ${to.y}` };
    });
  }, [telemetry]);

  return (
    <div className="relative w-full overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
      <svg viewBox="0 0 960 440" className={`w-full ${compact ? 'h-[260px]' : 'h-[430px]'} block select-none`}>
        {/* Subtle Editorial Graticule */}
        {[80, 160, 240, 320, 400].map((y) => (
          <line key={`h-${y}`} x1="0" y1={y} x2="960" y2={y} stroke="var(--border-hairline)" strokeWidth="0.7" />
        ))}
        {[120, 240, 360, 480, 600, 720, 840].map((x) => (
          <line key={`v-${x}`} x1={x} y1="0" x2={x} y2="440" stroke="var(--border-hairline)" strokeWidth="0.7" />
        ))}

        {/* Continents */}
        {CONTINENT_PATHS.map((d, i) => (
          <path
            key={i}
            d={d}
            fill="var(--bg-surface)"
            stroke="var(--border-strong)"
            strokeWidth="1"
            strokeLinejoin="round"
          />
        ))}

        {/* Geo-Kinematics Flight Arcs */}
        {arcs.map((a, idx) => (
          <g
            key={`${a.txId}-${idx}`}
            className="cursor-pointer"
            onMouseEnter={() => setHoveredArc(a)}
            onMouseLeave={() => setHoveredArc(null)}
            onClick={() => onSelectTxId?.(a.txId)}
          >
            <path
              d={a.pathD}
              fill="none"
              stroke={a.impossibleTravel ? '#be123c' : '#1d4ed8'}
              strokeWidth={a.impossibleTravel ? 2.2 : 1.3}
              strokeOpacity={a.impossibleTravel ? 0.85 : 0.45}
              strokeDasharray={a.impossibleTravel ? '6 4' : undefined}
              className={a.impossibleTravel ? 'animate-arc-flow' : undefined}
            />
            <path d={a.pathD} fill="none" stroke="transparent" strokeWidth="10" />
          </g>
        ))}

        {/* City Activity Hubs */}
        {cityHubs.map((hub) => {
          const hasThreat = hub.blocked > 0;
          const r = Math.min(10, Math.max(4.5, 3.5 + Math.log2(hub.total + 1) * 1.4));
          return (
            <g
              key={`${hub.city}-${hub.country}`}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredCity(hub)}
              onMouseLeave={() => setHoveredCity(null)}
              onClick={() => onSelectTxId?.(hub.sampleTxId)}
            >
              {hasThreat && (
                <circle
                  cx={hub.x}
                  cy={hub.y}
                  r={r + 6}
                  fill="#be123c"
                  fillOpacity="0.14"
                  stroke="#be123c"
                  strokeOpacity="0.45"
                  strokeWidth="1"
                />
              )}
              <circle
                cx={hub.x}
                cy={hub.y}
                r={r}
                fill={hasThreat ? '#be123c' : '#047857'}
                stroke="var(--bg-surface)"
                strokeWidth="1.5"
              />
              {!compact && (() => {
                const off = CITY_LABEL_OFFSET[hub.city] ?? { dx: 0, dy: -r - 6, anchor: 'middle' as const };
                return (
                  <text
                    x={hub.x + off.dx}
                    y={hub.y + off.dy}
                    textAnchor={off.anchor}
                    className="pointer-events-none fill-[var(--text-secondary)] font-mono text-[9px] font-medium"
                  >
                    {hub.city}
                  </text>
                );
              })()}
            </g>
          );
        })}
      </svg>

      {/* Floating Legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-3 py-1.5 text-[11px] text-[var(--text-secondary)] backdrop-blur-sm">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-emerald-700" /> Clean Hub
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-rose-700" /> Flagged Activity
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 border-t-2 border-dashed border-rose-700" /> Impossible Travel Arc (&gt;900 km/h)
        </span>
      </div>

      {/* Hover Tooltip */}
      {(hoveredArc || hoveredCity) && (
        <div className="pointer-events-none absolute top-3 right-3 max-w-xs rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs shadow-lg">
          {hoveredArc ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-3">
                <span className="font-mono font-semibold text-rose-700 dark:text-rose-400">
                  {hoveredArc.impossibleTravel ? 'IMPOSSIBLE TRAVEL ATO' : 'GEO TRANSIT'}
                </span>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">{hoveredArc.accountId}</span>
              </div>
              <div className="font-medium text-[var(--text-primary)]">
                {hoveredArc.fromCity} → {hoveredArc.toCity}
              </div>
              <div className="font-mono text-[11px] text-[var(--text-secondary)]">
                {hoveredArc.distanceKm.toLocaleString()} km · {Math.round(hoveredArc.speedKmh).toLocaleString()} km/h ·{' '}
                {formatUsd(hoveredArc.amount)}
              </div>
            </div>
          ) : hoveredCity ? (
            <div className="space-y-1">
              <div className="font-semibold text-[var(--text-primary)]">
                {hoveredCity.city}, {hoveredCity.country}
              </div>
              <div className="font-mono text-[11px] text-[var(--text-secondary)]">
                {hoveredCity.total} tx · {hoveredCity.blocked} flagged · {formatUsd(hoveredCity.volume)}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
