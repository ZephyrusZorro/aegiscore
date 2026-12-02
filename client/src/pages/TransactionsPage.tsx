import { useEffect, useState } from 'react';
import { Download, Filter, RefreshCw, Search } from 'lucide-react';
import { api, decisionPillClass, formatTime, formatUsd, scoreToneClass } from '../lib/api';
import type { EvaluatedTransaction } from '../lib/types';

interface Props {
  onSelectTx: (tx: EvaluatedTransaction) => void;
  refreshSignal: number;
}

export function TransactionsPage({ onSelectTx, refreshSignal }: Props) {
  const [items, setItems] = useState<EvaluatedTransaction[]>([]);
  const [total, setTotal] = useState(0);
  const [decision, setDecision] = useState('ALL');
  const [search, setSearch] = useState('');
  const [minScore, setMinScore] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.listTransactions({ limit: 80, decision, search, minScore });
      setItems(res.items);
      setTotal(res.total);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decision, refreshSignal]);

  return (
    <div className="space-y-4">
      <div className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-xl p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[var(--text-muted)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && load()}
              placeholder="Search tx, account, device, IP, beneficiary…"
              className="w-72 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] py-1.5 pr-3 pl-8 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-cobalt)] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-xs">
            {['ALL', 'BLOCK', 'REVIEW', 'CHALLENGE_3DS', 'APPROVE'].map((d) => (
              <button
                key={d}
                onClick={() => setDecision(d)}
                className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                  decision === d
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {d}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1 text-xs">
            <Filter className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <span className="text-[var(--text-secondary)]">Score ≥</span>
            <input
              type="number"
              min={0}
              max={100}
              value={minScore}
              onChange={(e) => setMinScore(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && load()}
              placeholder="0"
              className="w-12 bg-transparent font-mono text-[var(--text-primary)] focus:outline-none"
            />
          </div>

          <button onClick={load} className="btn-primary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Query
          </button>
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono text-xs text-[var(--text-muted)]">
            {items.length} of {total.toLocaleString()} records
          </span>
          <a
            href="/v1/transactions/export/csv"
            download="aegiscore-transactions.csv"
            className="btn-secondary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </a>
        </div>
      </div>

      <div className="surface-card overflow-hidden rounded-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Transaction / Account</th>
                <th className="px-4 py-3">Merchant / Beneficiary</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Device / IP</th>
                <th className="px-4 py-3 text-right">PageRank</th>
                <th className="px-4 py-3 text-right">ML Score</th>
                <th className="px-4 py-3">Decision / Source</th>
                <th className="px-4 py-3">Label</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {items.map((tx) => (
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
                    <div className="font-mono text-[10px] text-[var(--text-muted)]">{tx.input.beneficiaryId}</div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono font-semibold text-[var(--text-primary)]">
                    {formatUsd(tx.input.amount)}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px]">
                    <div className="text-[var(--text-primary)]">{tx.input.deviceId}</div>
                    <div className="text-[var(--text-muted)]">
                      {tx.input.ipAddress} ({tx.input.geo.country})
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs">
                    {tx.features.graph.pagerankRisk > 0.1 ? (
                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                        {(tx.features.graph.pagerankRisk * 100).toFixed(0)}%
                      </span>
                    ) : (
                      <span className="text-[var(--text-muted)]">0%</span>
                    )}
                  </td>
                  <td className={`px-4 py-2.5 text-right font-mono font-bold ${scoreToneClass(tx.ml.score)}`}>
                    {tx.ml.score.toFixed(1)}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <span className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${decisionPillClass(tx.decision)}`}>
                        {tx.decision}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">{tx.decisionSource}</span>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[10px] font-semibold">
                    {tx.groundTruth === 'CONFIRMED_FRAUD' ? (
                      <span className="text-rose-600 dark:text-rose-400">FRAUD</span>
                    ) : tx.groundTruth === 'LEGITIMATE' ? (
                      <span className="text-emerald-700 dark:text-emerald-400">LEGIT</span>
                    ) : (
                      <span className="text-[var(--text-muted)]">UNLABELED</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
