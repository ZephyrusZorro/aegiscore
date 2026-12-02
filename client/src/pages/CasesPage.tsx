import { useEffect, useState } from 'react';
import { Download, FileText, ShieldAlert, X } from 'lucide-react';
import { api, decisionPillClass, formatTime, formatUsd, scoreToneClass } from '../lib/api';
import type { CaseRecord, SarDossier } from '../lib/types';

interface Props {
  onSelectTxId: (txId: string) => void;
  onMutated: () => void;
}

export function CasesPage({ onSelectTxId, onMutated }: Props) {
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [filter, setFilter] = useState('OPEN');
  const [notesByCase, setNotesByCase] = useState<Record<string, string>>({});
  const [sarModal, setSarModal] = useState<SarDossier | null>(null);
  const [loadingSar, setLoadingSar] = useState<string | null>(null);

  const load = async () => {
    const res = await api.listCases(filter);
    setCases(res.cases);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  const handleResolve = async (id: string, resolution: 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE' | 'ESCALATED') => {
    await api.resolveCase(id, resolution, notesByCase[id] ?? '');
    await load();
    onMutated();
  };

  const openSar = async (caseId: string) => {
    setLoadingSar(caseId);
    try {
      const dossier = await api.getSarDossier(caseId);
      setSarModal(dossier);
    } finally {
      setLoadingSar(null);
    }
  };

  const downloadSarJson = (sar: SarDossier) => {
    const blob = new Blob([JSON.stringify(sar, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sar.filingId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-xl p-4">
        <div className="flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-xs">
          {['OPEN', 'CONFIRMED_FRAUD', 'FALSE_POSITIVE', 'ESCALATED', 'ALL'].map((st) => (
            <button
              key={st}
              onClick={() => setFilter(st)}
              className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                filter === st
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
        <span className="font-mono text-xs text-[var(--text-muted)]">
          Confirming fraud mutates live PageRank contagion &amp; appends SHA-256 audit proof
        </span>
      </div>

      <div className="space-y-3">
        {cases.length === 0 ? (
          <div className="surface-card rounded-xl p-10 text-center text-xs text-[var(--text-muted)]">
            No analyst cases matching filter <span className="font-mono font-semibold">{filter}</span>.
          </div>
        ) : (
          cases.map((c) => (
            <div
              key={c.id}
              className="surface-card flex flex-col justify-between gap-4 rounded-xl p-4 lg:flex-row lg:items-center"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-[var(--text-muted)]" />
                  <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">{c.id}</span>
                  <button
                    onClick={() => onSelectTxId(c.txId)}
                    className="font-mono text-xs font-medium text-[var(--accent-cobalt)] hover:underline"
                  >
                    {c.txId}
                  </button>
                  <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${decisionPillClass(c.decision)}`}>
                    {c.decision}
                  </span>
                  <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--text-secondary)]">
                    {c.status}
                  </span>
                  {c.scenarioTag && (
                    <span className="rounded bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] text-rose-700 dark:text-rose-300">
                      {c.scenarioTag}
                    </span>
                  )}
                </div>

                <div className="text-xs text-[var(--text-secondary)]">
                  Account <span className="font-mono font-semibold text-[var(--text-primary)]">{c.accountId}</span> ·{' '}
                  {c.merchantName} ·{' '}
                  <span className="font-mono font-semibold text-[var(--text-primary)]">{formatUsd(c.amount)}</span> · Score{' '}
                  <span className={`font-mono font-bold ${scoreToneClass(c.mlScore)}`}>{c.mlScore.toFixed(1)}</span> ·{' '}
                  {formatTime(c.createdAt)}
                </div>
                {c.notes && <div className="text-xs text-[var(--text-muted)] italic">Analyst Note: {c.notes}</div>}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  disabled={loadingSar === c.id}
                  onClick={() => openSar(c.id)}
                  className="btn-secondary flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {loadingSar === c.id ? 'Generating…' : 'FinCEN SAR'}
                </button>

                {c.status === 'OPEN' && (
                  <>
                    <input
                      value={notesByCase[c.id] ?? ''}
                      onChange={(e) => setNotesByCase({ ...notesByCase, [c.id]: e.target.value })}
                      placeholder="Investigation note…"
                      className="w-44 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent-cobalt)] focus:outline-none"
                    />
                    <button
                      onClick={() => handleResolve(c.id, 'CONFIRMED_FRAUD')}
                      className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-500/15 dark:text-rose-300"
                    >
                      Confirm Fraud
                    </button>
                    <button
                      onClick={() => handleResolve(c.id, 'FALSE_POSITIVE')}
                      className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-500/15 dark:text-emerald-300"
                    >
                      False Positive
                    </button>
                    <button
                      onClick={() => handleResolve(c.id, 'ESCALATED')}
                      className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-500/15 dark:text-amber-300"
                    >
                      Escalate
                    </button>
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* FinCEN SAR Regulatory Dossier Modal */}
      {sarModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
          onClick={() => setSarModal(null)}
        >
          <div
            className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
            style={{ boxShadow: 'var(--elevated-shadow)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-6 py-4">
              <div>
                <div className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--accent-cobalt)]">
                  {sarModal.regulatoryFramework}
                </div>
                <h3 className="mt-0.5 font-mono text-base font-bold text-[var(--text-primary)]">{sarModal.filingId}</h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => downloadSarJson(sarModal)}
                  className="btn-primary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                >
                  <Download className="h-3.5 w-3.5" /> Export JSON Dossier
                </button>
                <button
                  onClick={() => setSarModal(null)}
                  className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-4 overflow-y-auto p-6 text-xs">
              <div className="grid grid-cols-3 gap-3 font-mono">
                <div className="surface-subtle rounded-lg p-3">
                  <div className="text-[10px] text-[var(--text-muted)]">SUBJECT ACCOUNT</div>
                  <div className="mt-1 font-semibold text-[var(--text-primary)]">{sarModal.subjectAccount}</div>
                </div>
                <div className="surface-subtle rounded-lg p-3">
                  <div className="text-[10px] text-[var(--text-muted)]">SUSPICIOUS AMOUNT</div>
                  <div className="mt-1 font-semibold text-rose-700 dark:text-rose-400">
                    {formatUsd(sarModal.suspiciousAmountUsd)}
                  </div>
                </div>
                <div className="surface-subtle rounded-lg p-3">
                  <div className="text-[10px] text-[var(--text-muted)]">AUDIT CHAIN PROOF</div>
                  <div className="mt-1 font-semibold text-emerald-700 dark:text-emerald-400">
                    {sarModal.auditIntegrityProof.valid ? 'VERIFIED SHA-256' : 'BROKEN'}
                  </div>
                </div>
              </div>

              <div className="surface-subtle rounded-lg p-4">
                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Part V — Suspicious Activity Narrative
                </div>
                <p className="leading-relaxed text-[var(--text-primary)]">{sarModal.narrative}</p>
              </div>

              {sarModal.linkedFraudRing && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/8 p-4">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                    Linked Entity Resolution Ring ({sarModal.linkedFraudRing.ringId})
                  </div>
                  <div className="mt-1.5 font-mono text-[11px] text-[var(--text-primary)]">
                    Accounts: {sarModal.linkedFraudRing.accounts.join(', ')} · Volume:{' '}
                    {formatUsd(sarModal.linkedFraudRing.totalVolume)}
                  </div>
                </div>
              )}

              <div className="font-mono text-[11px] text-[var(--text-muted)]">
                Chain Head Hash: {sarModal.auditIntegrityProof.headHash}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
