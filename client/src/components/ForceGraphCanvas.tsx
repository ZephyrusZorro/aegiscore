import { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import type { EntityType, GraphNodeDTO, SubgraphDTO } from '../lib/types';

interface Props {
  subgraph: SubgraphDTO | null;
  selectedNodeId: string | null;
  onSelectNode: (node: GraphNodeDTO) => void;
  onRecenter: (type: EntityType, value: string) => void;
}

const TYPE_META: Record<EntityType, { fill: string; ring: string; tag: string }> = {
  account: { fill: '#1d4ed8', ring: '#93c5fd', tag: 'ACC' },
  device: { fill: '#b45309', ring: '#fcd34d', tag: 'DEV' },
  ip: { fill: '#6d28d9', ring: '#c4b5fd', tag: 'IP' },
  card: { fill: '#047857', ring: '#6ee7b7', tag: 'CRD' },
  beneficiary: { fill: '#be123c', ring: '#fda4af', tag: 'BEN' },
};

interface SimNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  node: GraphNodeDTO;
}

/**
 * Interactive Verlet / Spring-Repulsion Physics Force-Directed Multi-Partite Fraud Graph.
 * Supports node dragging, zoom/pan, PageRank contagion halo visualization,
 * and crimson Shortest-Fraud-Path highlighting.
 */
export function ForceGraphCanvas({ subgraph, selectedNodeId, onSelectNode, onRecenter }: Props) {
  const [positions, setPositions] = useState<Map<string, { x: number; y: number }>>(new Map());
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const svgRef = useRef<SVGSVGElement | null>(null);
  const simRef = useRef<Map<string, SimNode>>(new Map());

  const fraudPathEdges = useMemo(() => {
    const set = new Set<string>();
    const p = subgraph?.shortestFraudPath ?? [];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i];
      const b = p[i + 1];
      set.add(a < b ? `${a}--${b}` : `${b}--${a}`);
    }
    return set;
  }, [subgraph]);

  // Run fast deterministic spring-repulsion relaxation whenever subgraph changes
  useEffect(() => {
    if (!subgraph || subgraph.nodes.length === 0) {
      setPositions(new Map());
      return;
    }

    const cx = 380;
    const cy = 240;
    const sim = new Map<string, SimNode>();

    subgraph.nodes.forEach((n, idx) => {
      const hop = n.hopDistance ?? 1;
      const angle = (2 * Math.PI * idx) / Math.max(1, subgraph.nodes.length);
      const r = hop === 0 ? 0 : hop === 1 ? 115 : 210;
      sim.set(n.id, {
        id: n.id,
        x: cx + Math.cos(angle) * r,
        y: cy + Math.sin(angle) * r,
        vx: 0,
        vy: 0,
        node: n,
      });
    });

    const nodeArr = Array.from(sim.values());
    // 110 iterations of Fruchterman-Reingold style spring-repulsion physics
    for (let iter = 0; iter < 110; iter++) {
      const cooling = 1 - iter / 120;

      // Pairwise repulsion
      for (let i = 0; i < nodeArr.length; i++) {
        for (let j = i + 1; j < nodeArr.length; j++) {
          const a = nodeArr[i];
          const b = nodeArr[j];
          const dx = b.x - a.x || 0.5;
          const dy = b.y - a.y || 0.5;
          const distSq = Math.max(220, dx * dx + dy * dy);
          const dist = Math.sqrt(distSq);
          const force = 7800 / distSq;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      // Edge spring attraction
      for (const e of subgraph.edges) {
        const a = sim.get(e.source);
        const b = sim.get(e.target);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
        const idealLen = 138;
        const force = (dist - idealLen) * 0.042;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }

      // Gentle gravity toward center + anchor center node
      for (const n of nodeArr) {
        if (n.id === subgraph.centerId) {
          n.x = cx;
          n.y = cy;
          n.vx = 0;
          n.vy = 0;
          continue;
        }
        n.vx += (cx - n.x) * 0.012;
        n.vy += (cy - n.y) * 0.012;
        n.x += Math.max(-18, Math.min(18, n.vx * cooling * 0.65));
        n.y += Math.max(-18, Math.min(18, n.vy * cooling * 0.65));
        n.x = Math.max(54, Math.min(706, n.x));
        n.y = Math.max(44, Math.min(436, n.y));
        n.vx *= 0.55;
        n.vy *= 0.55;
      }
    }

    simRef.current = sim;
    const out = new Map<string, { x: number; y: number }>();
    for (const [id, s] of sim.entries()) out.set(id, { x: s.x, y: s.y });
    setPositions(out);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [subgraph]);

  const clientToSvg = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const sx = ((clientX - rect.left) / rect.width) * 760;
    const sy = ((clientY - rect.top) / rect.height) * 480;
    return {
      x: (sx - 380 - pan.x) / zoom + 380,
      y: (sy - 240 - pan.y) / zoom + 240,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (draggingId) {
      const pt = clientToSvg(e.clientX, e.clientY);
      setPositions((prev) => {
        const next = new Map(prev);
        next.set(draggingId, { x: pt.x, y: pt.y });
        return next;
      });
    } else if (panning) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
    }
  };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 1.1 : 0.91;
      setZoom((z) => Math.max(0.55, Math.min(2.4, z * delta)));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [subgraph]);

  const handlePointerUp = () => {
    setDraggingId(null);
    setPanning(false);
  };

  if (!subgraph || subgraph.nodes.length === 0) {
    return (
      <div className="flex h-[480px] items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-xs text-[var(--text-muted)]">
        Select a detected fraud ring or search an entity to render its 2-hop PageRank contagion graph.
      </div>
    );
  }

  return (
    <div className="relative h-[480px] w-full overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
      <svg
        ref={svgRef}
        viewBox="0 0 760 480"
        className={`h-full w-full select-none ${panning ? 'cursor-grabbing' : 'cursor-grab'}`}
        onPointerDown={(e) => {
          if ((e.target as Element).tagName === 'svg') {
            setPanning(true);
            panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
          }
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        {/* Subtle dot grid pattern */}
        <defs>
          <pattern id="graph-dots" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="0.85" fill="var(--border-strong)" fillOpacity="0.6" />
          </pattern>
        </defs>
        <rect width="760" height="480" fill="url(#graph-dots)" />

        <g transform={`translate(${380 + pan.x}, ${240 + pan.y}) scale(${zoom}) translate(-380, -240)`}>
          {/* Edges */}
          {subgraph.edges.map((e, i) => {
            const s = positions.get(e.source);
            const t = positions.get(e.target);
            if (!s || !t) return null;
            const key = e.source < e.target ? `${e.source}--${e.target}` : `${e.target}--${e.source}`;
            const onFraudPath = fraudPathEdges.has(key);
            return (
              <line
                key={i}
                x1={s.x}
                y1={s.y}
                x2={t.x}
                y2={t.y}
                stroke={onFraudPath ? '#be123c' : 'var(--border-strong)'}
                strokeWidth={onFraudPath ? 2.8 : Math.min(2.6, 1 + e.weight * 0.35)}
                strokeDasharray={onFraudPath ? '6 3' : undefined}
                strokeOpacity={onFraudPath ? 0.95 : 0.85}
              />
            );
          })}

          {/* Nodes */}
          {subgraph.nodes.map((node) => {
            const pos = positions.get(node.id);
            if (!pos) return null;
            const meta = TYPE_META[node.type];
            const isSel = selectedNodeId === node.id;
            const isCenter = node.id === subgraph.centerId;
            const r = isCenter ? 19 : node.type === 'account' ? 15 : 12;

            return (
              <g
                key={node.id}
                transform={`translate(${pos.x}, ${pos.y})`}
                className="cursor-pointer"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setDraggingId(node.id);
                  onSelectNode(node);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onRecenter(node.type, node.label);
                }}
              >
                {/* PageRank Risk Contagion Halo */}
                {node.pagerankRisk > 0.15 && (
                  <circle
                    r={r + 5 + node.pagerankRisk * 8}
                    fill="#be123c"
                    fillOpacity={0.07 + node.pagerankRisk * 0.14}
                    stroke="#be123c"
                    strokeOpacity={0.3 + node.pagerankRisk * 0.4}
                    strokeWidth="1"
                    strokeDasharray={node.confirmedFraud ? undefined : '3 2'}
                  />
                )}

                {isSel && <circle r={r + 4} fill="none" stroke="var(--accent-cobalt)" strokeWidth="2.2" />}

                <circle
                  r={r}
                  fill={node.confirmedFraud ? '#be123c' : meta.fill}
                  stroke="var(--bg-surface)"
                  strokeWidth="2"
                />

                <text
                  y="3"
                  textAnchor="middle"
                  className="pointer-events-none fill-white font-mono text-[8px] font-bold"
                >
                  {meta.tag}
                </text>

                <rect
                  x="-46"
                  y={r + 4}
                  width="92"
                  height="15"
                  rx="3"
                  fill="var(--bg-surface)"
                  fillOpacity="0.92"
                  stroke="var(--border-hairline)"
                  strokeWidth="0.7"
                />
                <text
                  y={r + 14}
                  textAnchor="middle"
                  className="pointer-events-none fill-[var(--text-primary)] font-mono text-[8.5px] font-medium"
                >
                  {node.label.length > 14 ? `${node.label.slice(0, 12)}…` : node.label}
                </text>
              </g>
            );
          })}
        </g>
      </svg>

      {/* Controls Overlay */}
      <div className="absolute top-3 right-3 flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 shadow-sm">
        <button
          onClick={() => setZoom((z) => Math.min(2.4, z * 1.18))}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          title="Zoom in"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => setZoom((z) => Math.max(0.55, z * 0.85))}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          title="Zoom out"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          title="Reset viewport"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Shortest Fraud Path Banner */}
      {subgraph.shortestFraudPath.length > 1 && (
        <div className="absolute bottom-3 left-3 max-w-[85%] truncate rounded-md border border-rose-500/30 bg-[var(--bg-surface)]/95 px-3 py-1.5 font-mono text-[11px] text-rose-700 shadow-sm dark:text-rose-300">
          Contagion Chain: {subgraph.shortestFraudPath.join(' → ')}
        </div>
      )}
    </div>
  );
}
