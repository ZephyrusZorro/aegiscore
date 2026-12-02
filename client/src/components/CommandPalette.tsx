import { useEffect, useState } from 'react';
import { ArrowRight, Network, Search, Shield, ShieldAlert, Receipt, X } from 'lucide-react';
import { api, decisionPillClass, formatUsd } from '../lib/api';
import type { EntityType, EvaluatedTransaction, GlobalSearchResult } from '../lib/types';

interface Props {
  open: boolean;
  onClose: () => void;
  onSelectTx: (tx: EvaluatedTransaction) => void;
  onSelectEntity: (type: EntityType, value: string) => void;
  onNavigate: (tab: string) => void;
}

const QUICK_ROUTES = [
  { id: 'overview', label: 'Command Overview', desc: 'Executive KPIs, telemetry & live attack lab' },
  { id: 'geo', label: 'Global Geo-Threat Map', desc: 'Haversine impossible-travel flight arcs' },
  { id: 'graph', label: 'Entity Force Graph', desc: 'Interactive PageRank fraud ring physics canvas' },
  { id: 'models', label: 'ML Model Lab (ROC / SGD)', desc: 'Train challenger models, inspect ROC & promote' },
  { id: 'backtest', label: 'Counterfactual Backtest', desc: 'Simulate policy & threshold financial impact' },
  { id: 'rules', label: 'Policy DSL Studio', desc: 'Zero-eval AST rule compiler & shadow canary' },
  { id: 'cases', label: 'Case Queue & FinCEN SAR', desc: 'Analyst triage & regulatory SAR dossiers' },
  { id: 'audit', label: 'SHA-256 Audit Ledger', desc: 'Tamper-evident compliance hash chain' },
  { id: 'developers', label: 'Webhooks, API Keys & Batch', desc: 'HMAC signatures, rate limits & batch scoring' },
];

export function CommandPalette({ open, onClose, onSelectTx, onSelectEntity, onNavigate }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GlobalSearchResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults(null);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    if (!query.trim()) {
      setResults(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.globalSearch(query);
        if (!cancelled) setResults(res);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 140);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, open]);

  if (!open) return null;

  const filteredRoutes = query.trim()
    ? QUICK_ROUTES.filter(
        (r) =>
          r.label.toLowerCase().includes(query.toLowerCase()) ||
          r.desc.toLowerCase().includes(query.toLowerCase())
      )
    : QUICK_ROUTES;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 px-4 pt-20 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
        style={{ boxShadow: 'var(--elevated-shadow)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--text-muted)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search transactions, accounts, devices, rules, cases, or jump to view..."
            className="w-full bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          {loading && <span className="font-mono text-[11px] text-[var(--text-muted)]">Searching…</span>}
          <button
            onClick={onClose}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[420px] overflow-y-auto p-2">
          {results && results.transactions.length > 0 && (
            <div className="mb-2">
              <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Transactions
              </div>
              {results.transactions.map((tx) => (
                <button
                  key={tx.id}
                  onClick={() => {
                    onSelectTx(tx);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-[var(--bg-subtle)]"
                >
                  <div className="flex items-center gap-2.5">
                    <Receipt className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <span className="font-mono font-semibold text-[var(--text-primary)]">{tx.id}</span>
                    <span className="text-[var(--text-secondary)]">
                      {tx.input.accountId} · {tx.input.merchantName}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold">{formatUsd(tx.input.amount)}</span>
                    <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${decisionPillClass(tx.decision)}`}>
                      {tx.decision}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}

          {results && results.entities.length > 0 && (
            <div className="mb-2">
              <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Graph Entities
              </div>
              {results.entities.map((e) => (
                <button
                  key={e.id}
                  onClick={() => {
                    onSelectEntity(e.type, e.label);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-[var(--bg-subtle)]"
                >
                  <div className="flex items-center gap-2.5">
                    <Network className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-secondary)]">
                      {e.type}
                    </span>
                    <span className="font-mono font-medium text-[var(--text-primary)]">{e.label}</span>
                  </div>
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    PR {(e.pagerankRisk * 100).toFixed(0)}% · {e.txCount} tx
                  </span>
                </button>
              ))}
            </div>
          )}

          {results && results.rules.length > 0 && (
            <div className="mb-2">
              <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Policy Rules
              </div>
              {results.rules.map((r) => (
                <button
                  key={r.id}
                  onClick={() => {
                    onNavigate('rules');
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-[var(--bg-subtle)]"
                >
                  <div className="flex items-center gap-2">
                    <Shield className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <span className="font-medium text-[var(--text-primary)]">{r.name}</span>
                  </div>
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">{r.mode}</span>
                </button>
              ))}
            </div>
          )}

          {results && results.cases.length > 0 && (
            <div className="mb-2">
              <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Investigation Cases
              </div>
              {results.cases.map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    onNavigate('cases');
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-[var(--bg-subtle)]"
                >
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <span className="font-mono font-medium text-[var(--text-primary)]">{c.id}</span>
                    <span className="text-[var(--text-secondary)]">{c.accountId}</span>
                  </div>
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">{c.status}</span>
                </button>
              ))}
            </div>
          )}

          {filteredRoutes.length > 0 && (
            <div>
              <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Navigation
              </div>
              {filteredRoutes.map((route) => (
                <button
                  key={route.id}
                  onClick={() => {
                    onNavigate(route.id);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-[var(--bg-subtle)]"
                >
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">{route.label}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">{route.desc}</div>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
