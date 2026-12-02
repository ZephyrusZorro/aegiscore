import { useEffect, useState } from 'react';
import { CheckCircle2, ShieldCheck, XCircle } from 'lucide-react';
import { api, formatTime } from '../lib/api';
import type { AuditEntry, AuditVerificationResult } from '../lib/types';

export function AuditPage() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [verification, setVerification] = useState<AuditVerificationResult | null>(null);
  const [verifying, setVerifying] = useState(false);

  const load = async () => {
    setVerifying(true);
    try {
      const res = await api.listAudit();
      setEntries(res.entries);
      setVerification(res.verification);
    } finally {
      setVerifying(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="space-y-5">
      <div className="surface-card flex flex-wrap items-center justify-between gap-4 rounded-xl p-5">
        <div className="flex items-center gap-3.5">
          {verification?.valid ? (
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-5 w-5" />
            </div>
          ) : (
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-500/12 text-rose-700 dark:text-rose-400">
              <XCircle className="h-5 w-5" />
            </div>
          )}
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              {verification?.valid
                ? `SHA-256 Cryptographic Chain Verified (${verification.checkedCount} immutable entries)`
                : `Tamper Detected at Ledger Entry #${verification?.brokenAtId}`}
            </div>
            <div className="mt-0.5 font-mono text-xs text-[var(--text-muted)]">
              Head Hash: {verification?.headHash ?? '—'}
            </div>
          </div>
        </div>
        <button
          disabled={verifying}
          onClick={load}
          className="btn-primary flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          {verifying ? 'Verifying…' : 'Re-Verify Hash Chain'}
        </button>
      </div>

      <div className="surface-card overflow-hidden rounded-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] font-mono text-[10px] uppercase text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-3">Seq</th>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action / Entity Reference</th>
                <th className="px-4 py-3">Prev Hash</th>
                <th className="px-4 py-3">Entry SHA-256 Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)] font-mono text-[11px]">
              {entries.map((e) => (
                <tr key={e.id} className="hover:bg-[var(--bg-hover)]">
                  <td className="px-4 py-2.5 text-[var(--text-muted)]">#{e.id}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-[var(--text-secondary)]">{formatTime(e.timestamp)}</td>
                  <td className="px-4 py-2.5 font-medium text-[var(--accent-cobalt)]">{e.actor}</td>
                  <td className="px-4 py-2.5">
                    <span className="font-semibold text-[var(--text-primary)]">{e.action}</span>
                    <span className="ml-2 text-[var(--text-muted)]">{e.entityRef}</span>
                  </td>
                  <td className="px-4 py-2.5 text-[var(--text-muted)]">{e.prevHash.slice(0, 14)}…</td>
                  <td className="px-4 py-2.5 font-medium text-emerald-700 dark:text-emerald-400">
                    {e.entryHash.slice(0, 26)}…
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
