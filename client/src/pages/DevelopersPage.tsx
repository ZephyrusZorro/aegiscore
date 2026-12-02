import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Layers,
  Plus,
  RotateCcw,
  Send,
  Terminal,
  Trash2,
  Webhook,
} from 'lucide-react';
import { api, decisionPillClass, formatTime } from '../lib/api';
import type {
  ApiKeySummary,
  EvaluatedTransaction,
  TransactionInput,
  WebhookDelivery,
  WebhookEndpoint,
  WebhookEventType,
} from '../lib/types';

interface Props {
  onMutated: () => void;
}

const SAMPLE_SINGLE: TransactionInput = {
  accountId: 'ACC-1001',
  accountAgeDays: 842,
  amount: 5400,
  currency: 'USD',
  merchantId: 'MRC-CRYPTX',
  merchantName: 'FastSwap Crypto On-Ramp',
  mcc: '6051',
  paymentMethod: 'CRYPTO_ONRAMP',
  cardHash: 'CRD-4111-A101',
  cardCountry: 'US',
  deviceId: 'DEV-SHARED-RING-ALPHA',
  ipAddress: '185.199.44.12',
  geo: { lat: 6.5244, lon: 3.3792, country: 'NG', city: 'Lagos' },
  beneficiaryId: 'BEN-RING-ALPHA-EXIT',
};

const SAMPLE_BATCH: TransactionInput[] = [
  {
    accountId: 'ACC-1002',
    accountAgeDays: 615,
    amount: 142.5,
    currency: 'USD',
    merchantId: 'MRC-WFM',
    merchantName: 'Whole Foods Market',
    mcc: '5411',
    paymentMethod: 'CARD',
    cardHash: 'CRD-4242-B202',
    cardCountry: 'US',
    deviceId: 'DEV-IPH-1002',
    ipAddress: '64.233.160.44',
    geo: { lat: 37.7749, lon: -122.4194, country: 'US', city: 'San Francisco' },
    beneficiaryId: 'BEN-WHOLEFOODS',
  },
  {
    accountId: 'ACC-BATCH-MULE-1',
    accountAgeDays: 4,
    amount: 9450,
    currency: 'USD',
    merchantId: 'MRC-WIRE-INTL',
    merchantName: 'Offshore Clearing Wire',
    mcc: '4829',
    paymentMethod: 'WIRE',
    cardHash: 'WIRE-BATCH-1',
    cardCountry: 'AE',
    deviceId: 'DEV-SHARED-RING-ALPHA',
    ipAddress: '185.199.44.12',
    geo: { lat: 25.2048, lon: 55.2708, country: 'AE', city: 'Dubai' },
    beneficiaryId: 'BEN-RING-ALPHA-EXIT',
  },
];

export function DevelopersPage({ onMutated }: Props) {
  const [tab, setTab] = useState<'playground' | 'webhooks' | 'apikeys'>('playground');

  // Playground & Batch state
  const [mode, setMode] = useState<'single' | 'batch'>('single');
  const [jsonInput, setJsonInput] = useState(() => JSON.stringify(SAMPLE_SINGLE, null, 2));
  const [idemKey, setIdemKey] = useState('idem-v2-demo-01');
  const [rawApiKeyHeader, setRawApiKeyHeader] = useState('');
  const [evalResult, setEvalResult] = useState<unknown>(null);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [evalLoading, setEvalLoading] = useState(false);

  // Webhooks state
  const [endpoints, setEndpoints] = useState<WebhookEndpoint[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('internal://sink/compliance-ops');
  const [whEvents, setWhEvents] = useState<WebhookEventType[]>(['TX_BLOCKED', 'CASE_RESOLVED']);

  // API Keys state
  const [keys, setKeys] = useState<ApiKeySummary[]>([]);
  const [keyName, setKeyName] = useState('');
  const [keyEnv, setKeyEnv] = useState<'live' | 'test'>('live');
  const [keyRate, setKeyRate] = useState(600);
  const [newlyMintedKey, setNewlyMintedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadWebhooks = async () => {
    const res = await api.listWebhooks();
    setEndpoints(res.endpoints);
    setDeliveries(res.deliveries);
  };

  const loadKeys = async () => {
    const res = await api.listApiKeys();
    setKeys(res.keys);
  };

  useEffect(() => {
    if (tab === 'webhooks') loadWebhooks();
    if (tab === 'apikeys') loadKeys();
  }, [tab]);

  const handleRunPlayground = async () => {
    setEvalLoading(true);
    setEvalError(null);
    try {
      const parsed = JSON.parse(jsonInput);
      if (mode === 'single') {
        const res = await api.evaluateTransaction(
          parsed as TransactionInput,
          idemKey.trim() || undefined,
          rawApiKeyHeader.trim() || undefined
        );
        setEvalResult(res);
      } else {
        const list = Array.isArray(parsed) ? parsed : parsed?.transactions;
        if (!Array.isArray(list) || list.length === 0) {
          throw new Error('Batch payload must be a non-empty JSON array of transaction objects.');
        }
        const res = await api.evaluateBatch(list as TransactionInput[]);
        setEvalResult(res);
      }
      onMutated();
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Evaluation failed');
    } finally {
      setEvalLoading(false);
    }
  };

  const handleCreateWebhook = async () => {
    if (!whName.trim() || !whUrl.trim() || whEvents.length === 0) return;
    await api.createWebhook({ name: whName.trim(), url: whUrl.trim(), events: whEvents });
    setWhName('');
    await loadWebhooks();
  };

  const handleReplay = async (deliveryId: string) => {
    await api.replayWebhook(deliveryId);
    await loadWebhooks();
  };

  const handleCreateKey = async () => {
    if (!keyName.trim()) return;
    const res = await api.createApiKey({
      name: keyName.trim(),
      env: keyEnv,
      scopes: ['evaluate:write', 'read:all', 'cases:write'],
      rateLimitPerMin: keyRate,
    });
    setNewlyMintedKey(res.rawKey);
    setKeyName('');
    await loadKeys();
  };

  const copySecret = (text: string) => {
    navigator.clipboard?.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const singleRes = mode === 'single' && evalResult ? (evalResult as EvaluatedTransaction) : null;

  return (
    <div className="space-y-5">
      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] pb-3">
        {(
          [
            ['playground', 'API Playground & Batch Scorer', Terminal],
            ['webhooks', 'HMAC-SHA256 Webhooks & Deliveries', Webhook],
            ['apikeys', 'Scoped API Keys & Rate Limits', KeyRound],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition ${
              tab === id
                ? 'border-[var(--accent-cobalt)] bg-[var(--accent-cobalt-soft)] text-[var(--accent-cobalt)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: Playground & Batch */}
      {tab === 'playground' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="surface-card space-y-3 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-xs">
                <button
                  onClick={() => {
                    setMode('single');
                    setJsonInput(JSON.stringify(SAMPLE_SINGLE, null, 2));
                    setEvalResult(null);
                  }}
                  className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold ${
                    mode === 'single' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  POST /v1/evaluate
                </button>
                <button
                  onClick={() => {
                    setMode('batch');
                    setJsonInput(JSON.stringify(SAMPLE_BATCH, null, 2));
                    setEvalResult(null);
                  }}
                  className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold ${
                    mode === 'batch' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Layers className="h-3 w-3" /> POST /v1/evaluate/batch
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <input
                value={idemKey}
                onChange={(e) => setIdemKey(e.target.value)}
                placeholder="Idempotency-Key (optional)"
                disabled={mode === 'batch'}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 font-mono text-[11px] text-[var(--text-primary)] disabled:opacity-45"
              />
              <input
                value={rawApiKeyHeader}
                onChange={(e) => setRawApiKeyHeader(e.target.value)}
                placeholder="X-API-Key (optional)"
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 font-mono text-[11px] text-[var(--text-primary)]"
              />
            </div>

            <textarea
              rows={16}
              value={jsonInput}
              onChange={(e) => setJsonInput(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent-cobalt)] focus:outline-none"
            />

            <button
              disabled={evalLoading}
              onClick={handleRunPlayground}
              className="btn-primary flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold"
            >
              <Send className="h-3.5 w-3.5" />
              {evalLoading ? 'Evaluating…' : mode === 'single' ? 'Score Transaction Now' : 'Score Transaction Batch'}
            </button>

            {evalError && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {evalError}
              </div>
            )}
          </div>

          <div className="surface-card space-y-3 rounded-xl p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
                Live Engine Response
              </h3>
              {singleRes && (
                <div className="flex items-center gap-2">
                  <span className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${decisionPillClass(singleRes.decision)}`}>
                    {singleRes.decision}
                  </span>
                  <span className="font-mono text-xs text-[var(--accent-cobalt)]">{singleRes.latencyMs.toFixed(2)} ms</span>
                </div>
              )}
            </div>

            <pre className="h-[430px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5 font-mono text-[11px] text-[var(--text-primary)]">
              {evalResult
                ? JSON.stringify(evalResult, null, 2)
                : '// Execute a single transaction or batch to inspect sub-ms scoring,\n// PageRank contagion, SHAP attributions, and rate-limit headers.'}
            </pre>
          </div>
        </div>
      )}

      {/* TAB 2: Webhooks */}
      {tab === 'webhooks' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="surface-card space-y-3 rounded-xl p-5 lg:col-span-5">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Register HMAC-SHA256 Webhook</h3>
              <p className="text-xs text-[var(--text-muted)]">
                Every event is signed with{' '}
                <code className="rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-[10px] text-[var(--text-primary)]">
                  X-Aegis-Signature: t=…,v1=HMAC_SHA256
                </code>
                . Use{' '}
                <code className="rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-[10px] text-[var(--text-primary)]">
                  internal://sink/…
                </code>{' '}
                for verified local delivery testing.
              </p>
              <input
                value={whName}
                onChange={(e) => setWhName(e.target.value)}
                placeholder="Endpoint name (e.g. PagerDuty High-Risk Alerts)"
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-primary)]"
              />
              <input
                value={whUrl}
                onChange={(e) => setWhUrl(e.target.value)}
                placeholder="https://... or internal://sink/alerts"
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]"
              />
              <div className="flex flex-wrap gap-1.5">
                {(['TX_BLOCKED', 'TX_REVIEW', 'CASE_RESOLVED', 'MODEL_PROMOTED'] as WebhookEventType[]).map((ev) => {
                  const active = whEvents.includes(ev);
                  return (
                    <button
                      key={ev}
                      onClick={() =>
                        setWhEvents((prev) => (prev.includes(ev) ? prev.filter((x) => x !== ev) : [...prev, ev]))
                      }
                      className={`rounded-md border px-2 py-1 font-mono text-[10px] font-semibold ${
                        active
                          ? 'border-[var(--accent-cobalt)] bg-[var(--accent-cobalt-soft)] text-[var(--accent-cobalt)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {ev}
                    </button>
                  );
                })}
              </div>
              <button
                onClick={handleCreateWebhook}
                disabled={!whName.trim() || !whUrl.trim() || whEvents.length === 0}
                className="btn-primary flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" /> Add Signed Webhook Endpoint
              </button>
            </div>

            <div className="surface-card overflow-hidden rounded-xl lg:col-span-7">
              <div className="border-b border-[var(--border-hairline)] px-5 py-3.5">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  Active Endpoints ({endpoints.length})
                </h3>
              </div>
              <div className="divide-y divide-[var(--border-hairline)]">
                {endpoints.map((ep) => (
                  <div key={ep.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                    <div>
                      <div className="text-xs font-semibold text-[var(--text-primary)]">{ep.name}</div>
                      <div className="font-mono text-[11px] text-[var(--accent-cobalt)]">{ep.url}</div>
                      <div className="mt-1 font-mono text-[10px] text-[var(--text-muted)]">
                        Secret: {ep.secret.slice(0, 14)}… · Events: {ep.events.join(', ')}
                      </div>
                    </div>
                    <button
                      onClick={async () => {
                        await api.deleteWebhook(ep.id);
                        await loadWebhooks();
                      }}
                      className="rounded p-1.5 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Delivery Log */}
          <div className="surface-card overflow-hidden rounded-xl">
            <div className="border-b border-[var(--border-hairline)] px-5 py-3.5">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Signed Webhook Delivery Log ({deliveries.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] font-mono text-[10px] uppercase text-[var(--text-muted)]">
                  <tr>
                    <th className="px-4 py-2.5">Time</th>
                    <th className="px-4 py-2.5">Event / Endpoint</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">HMAC Signature</th>
                    <th className="px-4 py-2.5 text-right">Latency</th>
                    <th className="px-4 py-2.5 text-right">Replay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] font-mono text-[11px]">
                  {deliveries.map((d) => (
                    <tr key={d.id} className="hover:bg-[var(--bg-hover)]">
                      <td className="whitespace-nowrap px-4 py-2.5 text-[var(--text-muted)]">{formatTime(d.createdAt)}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-[var(--text-primary)]">{d.event}</div>
                        <div className="text-[10px] text-[var(--text-muted)]">{d.endpointName}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            d.status === 'DELIVERED'
                              ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                              : 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {d.status} ({d.httpStatus ?? 'ERR'})
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-[var(--text-secondary)]">{d.signature.slice(0, 32)}…</td>
                      <td className="px-4 py-2.5 text-right text-[var(--text-secondary)]">{d.latencyMs.toFixed(2)} ms</td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          onClick={() => handleReplay(d.id)}
                          className="btn-secondary inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] font-sans font-medium"
                        >
                          <RotateCcw className="h-3 w-3" /> Replay
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: API Keys */}
      {tab === 'apikeys' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="surface-card space-y-3 rounded-xl p-5 lg:col-span-5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Mint Scoped API Key</h3>
            <p className="text-xs text-[var(--text-muted)]">
              Keys are stored exclusively as SHA-256 hashes and enforced with per-key Token-Bucket rate limiting on{' '}
              <code className="rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-[10px] text-[var(--text-primary)]">
                POST /v1/evaluate
              </code>
              .
            </p>
            <input
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              placeholder="Service name (e.g. Stripe Checkout Worker)"
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-primary)]"
            />
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <select
                value={keyEnv}
                onChange={(e) => setKeyEnv(e.target.value as 'live' | 'test')}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-2 font-mono text-[var(--text-primary)]"
              >
                <option value="live">Environment: sk_live_</option>
                <option value="test">Environment: sk_test_</option>
              </select>
              <input
                type="number"
                min={10}
                max={10000}
                value={keyRate}
                onChange={(e) => setKeyRate(Number(e.target.value))}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-2 font-mono text-[var(--text-primary)]"
                placeholder="Req/min"
              />
            </div>

            <button
              onClick={handleCreateKey}
              disabled={!keyName.trim()}
              className="btn-primary flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold"
            >
              <KeyRound className="h-3.5 w-3.5" /> Generate API Secret Key
            </button>

            {newlyMintedKey && (
              <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs">
                <div className="flex items-center justify-between font-semibold text-emerald-800 dark:text-emerald-300">
                  <span className="flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Copy Secret Now (Shown Once)
                  </span>
                  <button
                    onClick={() => copySecret(newlyMintedKey)}
                    className="flex items-center gap-1 rounded bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] text-[var(--text-primary)]"
                  >
                    <Copy className="h-3 w-3" /> {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <code className="mt-1.5 block break-all text-[11px] text-[var(--text-primary)]">{newlyMintedKey}</code>
              </div>
            )}
          </div>

          <div className="surface-card overflow-hidden rounded-xl lg:col-span-7">
            <div className="border-b border-[var(--border-hairline)] px-5 py-3.5">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">API Credentials ({keys.length})</h3>
            </div>
            <div className="divide-y divide-[var(--border-hairline)]">
              {keys.map((k) => (
                <div key={k.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[var(--text-primary)]">{k.name}</span>
                      {k.revoked ? (
                        <span className="rounded bg-rose-500/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                          REVOKED
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                          ACTIVE
                        </span>
                      )}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                      {k.prefix}•••••••• · Limit {k.rateLimitPerMin} req/min · Scopes: {k.scopes.join(', ')}
                    </div>
                  </div>
                  {!k.revoked && (
                    <button
                      onClick={async () => {
                        await api.revokeApiKey(k.id);
                        await loadKeys();
                      }}
                      className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-500/15 dark:text-rose-300"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
