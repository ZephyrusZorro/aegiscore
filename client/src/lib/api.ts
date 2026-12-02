import type {
  ApiKeyScope,
  ApiKeySummary,
  AuditEntry,
  AuditVerificationResult,
  BacktestResult,
  CaseRecord,
  DecisionAction,
  DecisionThresholds,
  DslFieldSpec,
  EntityType,
  EvaluatedTransaction,
  FraudRingSummary,
  GeoTelemetryPayload,
  GlobalSearchResult,
  GraphNodeDTO,
  ModelArtifact,
  OverviewMetrics,
  RiskRule,
  RuleMode,
  RuleStats,
  SarDossier,
  SubgraphDTO,
  TransactionInput,
  WebhookDelivery,
  WebhookEndpoint,
  WebhookEventType,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error ?? `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  getOverview: () => request<OverviewMetrics>('/v1/metrics/overview'),
  getGeoTelemetry: (limit = 180) => request<GeoTelemetryPayload>(`/v1/geo/telemetry?limit=${limit}`),
  globalSearch: (q: string) => request<GlobalSearchResult>(`/v1/search?q=${encodeURIComponent(q)}`),

  listTransactions: (params: {
    limit?: number;
    offset?: number;
    decision?: string;
    search?: string;
    minScore?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.offset) qs.set('offset', String(params.offset));
    if (params.decision && params.decision !== 'ALL') qs.set('decision', params.decision);
    if (params.search) qs.set('search', params.search);
    if (params.minScore) qs.set('minScore', params.minScore);
    return request<{ items: EvaluatedTransaction[]; total: number }>(`/v1/transactions?${qs.toString()}`);
  },

  getTransaction: (id: string) => request<EvaluatedTransaction>(`/v1/transactions/${encodeURIComponent(id)}`),

  evaluateTransaction: (payload: TransactionInput, idempotencyKey?: string, apiKey?: string) => {
    const headers: Record<string, string> = {};
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    if (apiKey) headers['X-API-Key'] = apiKey;
    return request<EvaluatedTransaction>('/v1/evaluate', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  },

  evaluateBatch: (transactions: TransactionInput[]) =>
    request<{
      processed: number;
      totalMs: number;
      avgMsPerTx: number;
      decisions: Record<DecisionAction, number>;
      results: EvaluatedTransaction[];
    }>('/v1/evaluate/batch', { method: 'POST', body: JSON.stringify({ transactions }) }),

  listModels: () => request<{ models: ModelArtifact[] }>('/v1/models'),

  trainModel: (body: {
    name?: string;
    learningRate?: number;
    l2Lambda?: number;
    epochs?: number;
    positiveClassWeight?: number;
  }) =>
    request<{ model: ModelArtifact; models: ModelArtifact[] }>('/v1/models/train', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  promoteModel: (id: string) =>
    request<{ promoted: ModelArtifact; models: ModelArtifact[] }>(`/v1/models/${encodeURIComponent(id)}/promote`, {
      method: 'POST',
    }),

  listRules: () => request<{ rules: RuleStats[]; dslFields: DslFieldSpec[] }>('/v1/rules'),

  validateDsl: (expression: string) =>
    request<{ valid: boolean; error?: string; position?: number; referencedFields: string[] }>('/v1/rules/validate', {
      method: 'POST',
      body: JSON.stringify({ expression }),
    }),

  createRule: (body: {
    name: string;
    description: string;
    expression: string;
    action: DecisionAction;
    mode: RuleMode;
    priority: number;
  }) => request<RiskRule>('/v1/rules', { method: 'POST', body: JSON.stringify(body) }),

  updateRule: (
    id: string,
    body: Partial<{
      name: string;
      description: string;
      expression: string;
      action: DecisionAction;
      mode: RuleMode;
      priority: number;
    }>
  ) => request<RiskRule>(`/v1/rules/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),

  deleteRule: (id: string) => request<{ deleted: boolean }>(`/v1/rules/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  updateThresholds: (thresholds: DecisionThresholds) =>
    request<DecisionThresholds>('/v1/settings/thresholds', { method: 'PUT', body: JSON.stringify(thresholds) }),

  runBacktest: (body: {
    candidateExpression?: string;
    candidateAction?: DecisionAction;
    thresholds?: DecisionThresholds;
    disableRuleIds?: string[];
    falseDeclineCostRatio?: number;
  }) => request<BacktestResult>('/v1/backtest', { method: 'POST', body: JSON.stringify(body) }),

  listRings: () =>
    request<{
      stats: { totalNodes: number; totalEdges: number; confirmedFraudEntities: number };
      rings: FraudRingSummary[];
    }>('/v1/graph/rings'),

  searchGraphEntities: (q: string) => request<{ entities: GraphNodeDTO[] }>(`/v1/graph/search?q=${encodeURIComponent(q)}`),

  getEntitySubgraph: (type: EntityType, value: string, depth = 2) =>
    request<SubgraphDTO>(`/v1/graph/entity/${type}/${encodeURIComponent(value)}?depth=${depth}`),

  labelEntity: (type: EntityType, value: string, label: 'CONFIRMED_FRAUD' | 'ALLOWLIST' | 'CLEAR', reason: string) =>
    request<{ ok: boolean; subgraph: SubgraphDTO; rings: FraudRingSummary[] }>(
      `/v1/graph/entity/${type}/${encodeURIComponent(value)}/label`,
      { method: 'POST', body: JSON.stringify({ label, reason }) }
    ),

  listCases: (status = 'ALL') => request<{ cases: CaseRecord[] }>(`/v1/cases?status=${status}`),

  getSarDossier: (caseId: string) => request<SarDossier>(`/v1/cases/${encodeURIComponent(caseId)}/sar`),

  resolveCase: (id: string, resolution: 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE' | 'ESCALATED', notes: string) =>
    request<{ caseRecord: CaseRecord; graphMutated: boolean }>(`/v1/cases/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ resolution, notes }),
    }),

  listAudit: () => request<{ entries: AuditEntry[]; verification: AuditVerificationResult }>('/v1/audit'),
  verifyAudit: () => request<AuditVerificationResult>('/v1/audit/verify'),

  listWebhooks: () => request<{ endpoints: WebhookEndpoint[]; deliveries: WebhookDelivery[] }>('/v1/webhooks'),

  createWebhook: (body: { name: string; url: string; events: WebhookEventType[] }) =>
    request<WebhookEndpoint>('/v1/webhooks', { method: 'POST', body: JSON.stringify(body) }),

  deleteWebhook: (id: string) => request<{ deleted: boolean }>(`/v1/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  replayWebhook: (deliveryId: string) =>
    request<WebhookDelivery>(`/v1/webhooks/deliveries/${encodeURIComponent(deliveryId)}/replay`, { method: 'POST' }),

  listApiKeys: () => request<{ keys: ApiKeySummary[] }>('/v1/apikeys'),

  createApiKey: (body: { name: string; env: 'live' | 'test'; scopes: ApiKeyScope[]; rateLimitPerMin: number }) =>
    request<{ record: ApiKeySummary; rawKey: string }>('/v1/apikeys', { method: 'POST', body: JSON.stringify(body) }),

  revokeApiKey: (id: string) =>
    request<{ revoked: boolean }>(`/v1/apikeys/${encodeURIComponent(id)}/revoke`, { method: 'POST' }),

  runScenario: (
    scenario: 'NORMAL_TRAFFIC' | 'CARD_TESTING' | 'IMPOSSIBLE_TRAVEL_ATO' | 'AML_MULE_RING' | 'SYNTHETIC_COLLUSION'
  ) =>
    request<{ scenario: string; count: number; transactions: EvaluatedTransaction[] }>('/v1/simulator/scenario', {
      method: 'POST',
      body: JSON.stringify({ scenario }),
    }),

  toggleStream: (enabled: boolean) =>
    request<{ liveStreamRunning: boolean }>('/v1/simulator/stream', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),
};

export function formatUsd(n: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: Math.abs(n) >= 1000 ? 0 : 2,
  }).format(n);
}

export function formatPct(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function decisionPillClass(action: DecisionAction): string {
  switch (action) {
    case 'BLOCK':
      return 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/30';
    case 'REVIEW':
      return 'bg-amber-500/12 text-amber-800 dark:text-amber-300 border border-amber-500/35';
    case 'CHALLENGE_3DS':
      return 'bg-blue-500/12 text-blue-700 dark:text-blue-300 border border-blue-500/30';
    case 'APPROVE':
      return 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30';
  }
}

export function scoreToneClass(score: number): string {
  if (score >= 82) return 'text-rose-600 dark:text-rose-400';
  if (score >= 65) return 'text-amber-700 dark:text-amber-400';
  if (score >= 45) return 'text-blue-700 dark:text-blue-400';
  return 'text-emerald-700 dark:text-emerald-400';
}
