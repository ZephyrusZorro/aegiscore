import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Command,
  Cpu,
  FileCheck2,
  FlaskConical,
  Globe2,
  ListFilter,
  Moon,
  Network,
  Radio,
  Shield,
  ShieldAlert,
  Sliders,
  Sun,
  Terminal,
} from 'lucide-react';
import { CommandPalette } from './components/CommandPalette';
import { ForensicDrawer } from './components/ForensicDrawer';
import { api } from './lib/api';
import type { EntityType, EvaluatedTransaction, GeoTelemetryPayload, OverviewMetrics } from './lib/types';
import { AuditPage } from './pages/AuditPage';
import { BacktestPage } from './pages/BacktestPage';
import { CasesPage } from './pages/CasesPage';
import { DevelopersPage } from './pages/DevelopersPage';
import { GeoMapPage } from './pages/GeoMapPage';
import { GraphPage } from './pages/GraphPage';
import { ModelLabPage } from './pages/ModelLabPage';
import { OverviewPage } from './pages/OverviewPage';
import { RulesPage } from './pages/RulesPage';
import { TransactionsPage } from './pages/TransactionsPage';

type NavId =
  | 'overview'
  | 'transactions'
  | 'geo'
  | 'graph'
  | 'models'
  | 'backtest'
  | 'rules'
  | 'cases'
  | 'audit'
  | 'developers';

const NAV_GROUPS: Array<{
  title: string;
  items: Array<{ id: NavId; label: string; subtitle: string; icon: typeof Activity }>;
}> = [
  {
    title: 'Monitoring',
    items: [
      { id: 'overview', label: 'Command Overview', subtitle: 'Real-time payment risk & fraud telemetry', icon: Activity },
      { id: 'transactions', label: 'Transaction Ledger', subtitle: 'Searchable SQLite WAL decision log & CSV export', icon: ListFilter },
      { id: 'geo', label: 'Global Threat Map', subtitle: 'Haversine geo-kinematics & impossible travel arcs', icon: Globe2 },
    ],
  },
  {
    title: 'Intelligence',
    items: [
      { id: 'graph', label: 'Entity Force Graph', subtitle: 'Personalized PageRank contagion & fraud rings', icon: Network },
      { id: 'models', label: 'ML Model Lab', subtitle: 'Champion/Challenger L2-SGD trainer & ROC curve', icon: Cpu },
      { id: 'backtest', label: 'Backtest Simulator', subtitle: 'Counterfactual policy & financial impact replay', icon: FlaskConical },
    ],
  },
  {
    title: 'Governance',
    items: [
      { id: 'rules', label: 'Policy DSL Studio', subtitle: 'Zero-eval AST rule compiler & shadow canary', icon: Sliders },
      { id: 'cases', label: 'Case Queue & SAR', subtitle: 'Analyst triage & FinCEN SAR dossier export', icon: ShieldAlert },
      { id: 'audit', label: 'SHA-256 Audit Ledger', subtitle: 'Tamper-evident cryptographic compliance log', icon: FileCheck2 },
    ],
  },
  {
    title: 'Developers',
    items: [
      { id: 'developers', label: 'Webhooks, Keys & API', subtitle: 'HMAC-SHA256 webhooks, rate limits & batch scoring', icon: Terminal },
    ],
  },
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

export function App() {
  const [activeTab, setActiveTab] = useState<NavId>('overview');
  const [overview, setOverview] = useState<OverviewMetrics | null>(null);
  const [geoTelemetry, setGeoTelemetry] = useState<GeoTelemetryPayload | null>(null);
  const [liveFeed, setLiveFeed] = useState<EvaluatedTransaction[]>([]);
  const [selectedTx, setSelectedTx] = useState<EvaluatedTransaction | null>(null);
  const [graphTarget, setGraphTarget] = useState<{ type: EntityType; value: string } | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [obsidianTheme, setObsidianTheme] = useState(false);

  const loadAll = useCallback(async () => {
    const [ov, txs, geo] = await Promise.all([
      api.getOverview(),
      api.listTransactions({ limit: 25 }),
      api.getGeoTelemetry(180),
    ]);
    setOverview(ov);
    setLiveFeed(txs.items);
    setGeoTelemetry(geo);
    setRefreshSignal((n) => n + 1);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('theme-obsidian', obsidianTheme);
  }, [obsidianTheme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    loadAll();

    const es = new EventSource('/v1/stream');
    es.addEventListener('connected', () => setSseConnected(true));
    es.addEventListener('transaction', (ev) => {
      try {
        const tx = JSON.parse((ev as MessageEvent).data) as EvaluatedTransaction;
        setLiveFeed((prev) => [tx, ...prev.filter((p) => p.id !== tx.id)].slice(0, 40));
        setRefreshSignal((n) => n + 1);
      } catch {
        // ignore
      }
    });
    es.addEventListener('metrics', (ev) => {
      try {
        const m = JSON.parse((ev as MessageEvent).data) as OverviewMetrics;
        setOverview((prev) => ({ ...m, liveStreamRunning: m.liveStreamRunning ?? prev?.liveStreamRunning }));
      } catch {
        // ignore
      }
    });
    es.addEventListener('stream_status', (ev) => {
      try {
        const st = JSON.parse((ev as MessageEvent).data) as { liveStreamRunning: boolean };
        setOverview((prev) => (prev ? { ...prev, liveStreamRunning: st.liveStreamRunning } : prev));
      } catch {
        // ignore
      }
    });
    es.onerror = () => setSseConnected(false);

    return () => es.close();
  }, [loadAll]);

  // Debounced geo map refresh when live SSE transactions burst
  useEffect(() => {
    if (refreshSignal <= 1) return;
    let cancelled = false;
    const t = setTimeout(() => {
      api
        .getGeoTelemetry(180)
        .then((g) => {
          if (!cancelled) setGeoTelemetry(g);
        })
        .catch(() => {
          // ignore transient error
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [refreshSignal]);

  const handleInspectEntity = (type: EntityType, value: string) => {
    setSelectedTx(null);
    setGraphTarget({ type, value });
    setActiveTab('graph');
  };

  const handleSelectTxById = async (txId: string) => {
    try {
      const tx = await api.getTransaction(txId);
      setSelectedTx(tx);
    } catch {
      // ignore if deleted
    }
  };

  const currentMeta = ALL_NAV_ITEMS.find((i) => i.id === activeTab) ?? ALL_NAV_ITEMS[0];

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Persistent Architectural Sidebar */}
      <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:flex">
        {/* Brand Identity */}
        <div className="flex h-14 items-center justify-between border-b border-[var(--border-hairline)] px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-ink)] text-[var(--accent-ink-fg)]">
              <Shield className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold tracking-tight text-[var(--text-primary)]">AegisCore</span>
                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[var(--text-secondary)]">
                  v2.0
                </span>
              </div>
            </div>
          </div>
          <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[9px] font-semibold text-emerald-800 dark:text-emerald-300">
            PROD
          </span>
        </div>

        {/* Navigation Groups */}
        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.title}>
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {group.title}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => setActiveTab(item.id)}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium transition ${
                        active
                          ? 'bg-[var(--bg-subtle)] font-semibold text-[var(--text-primary)] shadow-[inset_2px_0_0_var(--accent-cobalt)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className={`h-3.5 w-3.5 ${active ? 'text-[var(--accent-cobalt)]' : 'text-[var(--text-muted)]'}`} />
                        {item.label}
                      </span>
                      {item.id === 'cases' && overview && overview.openCases > 0 && (
                        <span className="rounded-full bg-rose-500/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                          {overview.openCases}
                        </span>
                      )}
                      {item.id === 'graph' && overview && overview.graphStats.activeRings > 0 && (
                        <span className="rounded-full bg-amber-500/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                          {overview.graphStats.activeRings}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Sidebar Engine Footer */}
        <div className="border-t border-[var(--border-hairline)] p-3.5 font-mono text-[11px]">
          <div className="flex items-center justify-between text-[var(--text-secondary)]">
            <span>Champion</span>
            <span className="font-semibold text-[var(--text-primary)]">{overview?.championVersion ?? 'v2.0'}</span>
          </div>
          <div className="mt-1 flex items-center justify-between text-[var(--text-secondary)]">
            <span>Engine p99</span>
            <span className="font-semibold text-[var(--accent-cobalt)]">
              {overview ? `${overview.latencyMs.p99.toFixed(2)} ms` : '—'}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sticky Top Header Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-6 backdrop-blur">
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold text-[var(--text-primary)]">{currentMeta.label}</h1>
            <p className="hidden truncate text-[11px] text-[var(--text-muted)] sm:block">{currentMeta.subtitle}</p>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Global Cmd+K Search Trigger */}
            <button
              onClick={() => setPaletteOpen(true)}
              className="btn-secondary flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs text-[var(--text-secondary)]"
            >
              <Command className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span className="hidden sm:inline">Search entities, tx, rules…</span>
              <kbd className="rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                Ctrl K
              </kbd>
            </button>

            {/* Live SSE Pulse */}
            <div
              className={`hidden items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] font-medium sm:flex ${
                sseConnected
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300'
              }`}
            >
              <Radio className={`h-3 w-3 ${sseConnected ? 'animate-pulse' : ''}`} />
              {sseConnected ? 'LIVE' : 'SYNC'}
            </div>

            {/* Theme Switcher (Swiss Alabaster <-> Precision Obsidian) */}
            <button
              onClick={() => setObsidianTheme((v) => !v)}
              className="btn-secondary flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium"
              title="Toggle Light / Obsidian theme"
            >
              {obsidianTheme ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span className="hidden md:inline">{obsidianTheme ? 'Alabaster' : 'Obsidian'}</span>
            </button>
          </div>
        </header>

        {/* Mobile Compact Nav */}
        <div className="flex gap-1 overflow-x-auto border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 lg:hidden">
          {ALL_NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-medium ${
                activeTab === item.id
                  ? 'bg-[var(--accent-ink)] text-[var(--accent-ink-fg)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Active Page Canvas */}
        <main className="mx-auto w-full max-w-[1460px] flex-1 p-6">
          {activeTab === 'overview' && (
            <OverviewPage
              overview={overview}
              geoTelemetry={geoTelemetry}
              liveFeed={liveFeed}
              onSelectTx={setSelectedTx}
              onSelectTxId={handleSelectTxById}
              onNavigate={(tab) => setActiveTab(tab as NavId)}
              onRefresh={loadAll}
            />
          )}
          {activeTab === 'transactions' && (
            <TransactionsPage onSelectTx={setSelectedTx} refreshSignal={refreshSignal} />
          )}
          {activeTab === 'geo' && <GeoMapPage telemetry={geoTelemetry} onSelectTxId={handleSelectTxById} />}
          {activeTab === 'graph' && <GraphPage initialTarget={graphTarget} onMutated={loadAll} />}
          {activeTab === 'models' && <ModelLabPage onMutated={loadAll} />}
          {activeTab === 'backtest' && (
            <BacktestPage
              productionThresholds={overview?.thresholds ?? { challenge: 45, review: 65, block: 82 }}
              onSelectTxId={handleSelectTxById}
            />
          )}
          {activeTab === 'rules' && (
            <RulesPage
              thresholds={overview?.thresholds ?? { challenge: 45, review: 65, block: 82 }}
              onUpdated={loadAll}
            />
          )}
          {activeTab === 'cases' && <CasesPage onSelectTxId={handleSelectTxById} onMutated={loadAll} />}
          {activeTab === 'audit' && <AuditPage />}
          {activeTab === 'developers' && <DevelopersPage onMutated={loadAll} />}
        </main>
      </div>

      {/* Overlays */}
      <ForensicDrawer tx={selectedTx} onClose={() => setSelectedTx(null)} onInspectEntity={handleInspectEntity} />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectTx={setSelectedTx}
        onSelectEntity={handleInspectEntity}
        onNavigate={(tab) => setActiveTab(tab as NavId)}
      />
    </div>
  );
}

export default App;
