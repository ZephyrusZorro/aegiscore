import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import type { AegisStore } from '../db/store.js';
import type { ApiKeyScope } from '../engine/auth.js';
import { runBacktest } from '../engine/backtest.js';
import { KNOWN_DSL_FIELDS, validateDsl } from '../engine/dsl.js';
import type { EntityType, EvaluatedTransaction } from '../engine/types.js';
import type { WebhookEventType } from '../engine/webhooks.js';
import { buildNormalTransaction, runScenario, type ScenarioType } from '../sim/simulator.js';

const TransactionInputSchema = z.object({
  id: z.string().optional(),
  timestamp: z.number().optional(),
  accountId: z.string().min(1),
  accountAgeDays: z.number().min(0),
  amount: z.number().positive(),
  currency: z.string().min(3).max(5).default('USD'),
  merchantId: z.string().min(1).default('MRC-API'),
  merchantName: z.string().min(1),
  mcc: z.string().min(4).max(4).default('5734'),
  paymentMethod: z.enum(['CARD', 'WIRE', 'ACH', 'CRYPTO_ONRAMP', 'WALLET']).default('CARD'),
  cardHash: z.string().min(1).default('CRD-API-0001'),
  cardCountry: z.string().min(2).max(2).default('US'),
  deviceId: z.string().min(1),
  ipAddress: z.string().min(1),
  geo: z.object({
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    country: z.string().min(2).max(2),
    city: z.string().min(1),
  }),
  beneficiaryId: z.string().min(1),
  isPriorDecline: z.boolean().optional(),
  scenarioTag: z.string().optional(),
  groundTruth: z.enum(['UNKNOWN', 'CONFIRMED_FRAUD', 'LEGITIMATE']).optional(),
});

const BatchSchema = z.object({
  transactions: z.array(TransactionInputSchema).min(1).max(250),
});

const RuleCreateSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(400).default(''),
  expression: z.string().min(3).max(1000),
  action: z.enum(['APPROVE', 'CHALLENGE_3DS', 'REVIEW', 'BLOCK']),
  mode: z.enum(['ACTIVE', 'SHADOW', 'DISABLED']).default('ACTIVE'),
  priority: z.number().int().min(1).max(9999).default(100),
  actor: z.string().optional(),
});

const RulePatchSchema = RuleCreateSchema.partial();

const BacktestSchema = z.object({
  candidateExpression: z.string().optional(),
  candidateAction: z.enum(['APPROVE', 'CHALLENGE_3DS', 'REVIEW', 'BLOCK']).optional(),
  thresholds: z
    .object({
      challenge: z.number().min(0).max(100),
      review: z.number().min(0).max(100),
      block: z.number().min(0).max(100),
    })
    .optional(),
  disableRuleIds: z.array(z.string()).optional(),
  falseDeclineCostRatio: z.number().min(0).max(1).optional(),
});

const ThresholdsSchema = z.object({
  challenge: z.number().min(1).max(99),
  review: z.number().min(1).max(99),
  block: z.number().min(1).max(100),
  actor: z.string().optional(),
});

const TrainModelSchema = z.object({
  name: z.string().max(120).optional(),
  learningRate: z.number().min(0.005).max(0.5).optional(),
  l2Lambda: z.number().min(0).max(2).optional(),
  epochs: z.number().int().min(10).max(200).optional(),
  positiveClassWeight: z.number().min(1).max(10).optional(),
});

const WebhookCreateSchema = z.object({
  name: z.string().min(2).max(100),
  url: z.string().refine((u) => u.startsWith('https://') || u.startsWith('http://') || u.startsWith('internal://'), {
    message: 'URL must start with https://, http://, or internal://',
  }),
  events: z.array(z.enum(['TX_BLOCKED', 'TX_REVIEW', 'CASE_RESOLVED', 'MODEL_PROMOTED', 'RING_CRITICAL'])).min(1),
});

const ApiKeyCreateSchema = z.object({
  name: z.string().min(2).max(100),
  env: z.enum(['live', 'test']).default('live'),
  scopes: z.array(z.enum(['evaluate:write', 'rules:write', 'cases:write', 'read:all'])).min(1),
  rateLimitPerMin: z.number().int().min(10).max(10000).default(600),
});

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function parseBoundedInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function parseOptionalNumber(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export interface AppController {
  app: express.Express;
  stopStreamLoop: () => void;
}

export function createApp(store: AegisStore, staticClientDir?: string): AppController {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '4mb' }));

  const sseClients = new Set<Response>();
  let liveStreamInterval: NodeJS.Timeout | null = null;
  let liveStreamRunning = false;

  const broadcast = (event: string, data: unknown): void => {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  const emitTxBatch = (txs: EvaluatedTransaction[]): void => {
    for (const tx of txs) broadcast('transaction', tx);
    broadcast('metrics', { ...store.getOverviewMetrics(), liveStreamRunning });
  };

  // Optional API Key Auth & Token-Bucket Rate Limiter for external integrations
  const enforceApiKeyIfPresent = (req: Request, res: Response, requiredScope: ApiKeyScope): boolean => {
    const rawKey = req.header('X-API-Key');
    if (!rawKey) return true; // Local console requests without X-API-Key pass through

    const keyRecord = store.verifyApiKey(rawKey);
    if (!keyRecord) {
      res.status(401).json({ error: 'Invalid or revoked API key' });
      return false;
    }
    if (!keyRecord.scopes.includes(requiredScope)) {
      res.status(403).json({ error: `API key missing required scope: ${requiredScope}` });
      return false;
    }
    const rl = store.rateLimiter.consume(keyRecord.id, keyRecord.rateLimitPerMin);
    res.setHeader('X-RateLimit-Limit', String(rl.limit));
    res.setHeader('X-RateLimit-Remaining', String(rl.remaining));
    res.setHeader('X-RateLimit-Reset', String(rl.resetEpochSec));
    if (!rl.allowed) {
      res.status(429).json({ error: 'Rate limit exceeded for API key', retryAfterSec: 10 });
      return false;
    }
    return true;
  };

  // ---- Health ----
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'aegiscore',
      version: '2.0.0',
      uptimeSec: Math.round(process.uptime()),
      liveStreamRunning,
    });
  });

  // ---- Global Search (Cmd+K Palette) ----
  app.get('/v1/search', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json(store.globalSearch(q));
  });

  // ---- Real-Time SSE Stream ----
  app.get('/v1/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    sseClients.add(res);
    res.write(`event: connected\ndata: ${JSON.stringify({ liveStreamRunning })}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // ---- Real-Time Single & Batch Evaluation ----
  app.post('/v1/evaluate', (req: Request, res: Response) => {
    if (!enforceApiKeyIfPresent(req, res, 'evaluate:write')) return;

    const parsed = TransactionInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }

    const idemKey = req.header('Idempotency-Key') ?? req.header('X-Idempotency-Key') ?? undefined;
    const evaluated = store.evaluateTransaction(parsed.data, idemKey);
    emitTxBatch([evaluated]);
    res.status(200).json(evaluated);
  });

  app.post('/v1/evaluate/batch', (req: Request, res: Response) => {
    if (!enforceApiKeyIfPresent(req, res, 'evaluate:write')) return;

    const parsed = BatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Batch validation failed', details: parsed.error.flatten() });
      return;
    }

    const start = performance.now();
    const results: EvaluatedTransaction[] = [];
    const counts = { APPROVE: 0, CHALLENGE_3DS: 0, REVIEW: 0, BLOCK: 0 };

    for (const txInput of parsed.data.transactions) {
      const ev = store.evaluateTransaction(txInput, undefined, { dispatchWebhooks: false });
      counts[ev.decision]++;
      results.push(ev);
    }

    const totalMs = Math.round((performance.now() - start) * 100) / 100;
    emitTxBatch(results.slice(-8));
    res.status(200).json({
      processed: results.length,
      totalMs,
      avgMsPerTx: Math.round((totalMs / Math.max(1, results.length)) * 1000) / 1000,
      decisions: counts,
      results,
    });
  });

  // ---- Transactions & CSV Export ----
  app.get('/v1/transactions/export/csv', (_req, res) => {
    const txs = store.getAllTransactionsForBacktest(1000);
    const headers = [
      'id',
      'timestamp_iso',
      'account_id',
      'amount',
      'currency',
      'merchant_name',
      'payment_method',
      'mcc',
      'city',
      'country',
      'device_id',
      'ip_address',
      'beneficiary_id',
      'ml_score',
      'decision',
      'decision_source',
      'fraud_hops',
      'pagerank_risk',
      'speed_kmh',
      'latency_ms',
      'ground_truth',
    ];
    const lines = [headers.join(',')];
    for (const tx of txs) {
      lines.push(
        [
          tx.id,
          new Date(tx.timestamp).toISOString(),
          tx.input.accountId,
          tx.input.amount,
          tx.input.currency,
          tx.input.merchantName,
          tx.input.paymentMethod,
          tx.input.mcc,
          tx.input.geo.city,
          tx.input.geo.country,
          tx.input.deviceId,
          tx.input.ipAddress,
          tx.input.beneficiaryId,
          tx.ml.score,
          tx.decision,
          tx.decisionSource,
          tx.features.graph.fraudHops,
          tx.features.graph.pagerankRisk,
          tx.features.kinematics.speedKmh,
          tx.latencyMs,
          tx.groundTruth,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="aegiscore-transactions.csv"');
    res.send(lines.join('\n'));
  });

  app.get('/v1/transactions', (req, res) => {
    const limit = parseBoundedInt(req.query.limit, 60, 1, 200);
    const offset = parseBoundedInt(req.query.offset, 0, 0, 100_000);
    const decision = typeof req.query.decision === 'string' ? req.query.decision : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const minScore = parseOptionalNumber(req.query.minScore);

    res.json(store.listTransactions({ limit, offset, decision, search, minScore }));
  });

  app.get('/v1/transactions/:id', (req, res) => {
    const tx = store.getTransactionById(req.params.id);
    if (!tx) {
      res.status(404).json({ error: 'Transaction not found' });
      return;
    }
    res.json(tx);
  });

  // ---- Overview Metrics & Geo Telemetry ----
  app.get('/v1/metrics/overview', (_req, res) => {
    res.json({ ...store.getOverviewMetrics(), liveStreamRunning });
  });

  app.get('/v1/geo/telemetry', (req, res) => {
    const limit = parseBoundedInt(req.query.limit, 160, 10, 300);
    res.json(store.getGeoTelemetry(limit));
  });

  app.put('/v1/settings/thresholds', (req, res) => {
    const parsed = ThresholdsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid thresholds', details: parsed.error.flatten() });
      return;
    }
    const { challenge, review, block, actor } = parsed.data;
    if (!(challenge < review && review < block)) {
      res.status(400).json({ error: 'Thresholds must satisfy challenge < review < block' });
      return;
    }
    const updated = store.updateThresholds({ challenge, review, block }, actor ?? 'risk-lead');
    broadcast('metrics', { ...store.getOverviewMetrics(), liveStreamRunning });
    res.json(updated);
  });

  // ---- ML Model Registry & Online Training (Champion/Challenger) ----
  app.get('/v1/models', (_req, res) => {
    res.json({ models: store.listModels(true) });
  });

  app.post('/v1/models/train', (req, res) => {
    const parsed = TrainModelSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid training parameters', details: parsed.error.flatten() });
      return;
    }
    try {
      const challenger = store.trainNewChallenger(parsed.data);
      broadcast('metrics', { ...store.getOverviewMetrics(), liveStreamRunning });
      res.status(201).json({ model: challenger, models: store.listModels(true) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Training failed' });
    }
  });

  app.post('/v1/models/:id/promote', (req, res) => {
    const promoted = store.promoteModelToChampion(req.params.id);
    if (!promoted) {
      res.status(404).json({ error: 'Model not found' });
      return;
    }
    broadcast('metrics', { ...store.getOverviewMetrics(), liveStreamRunning });
    res.json({ promoted, models: store.listModels(true) });
  });

  // ---- Policy DSL Rules Engine ----
  app.get('/v1/rules', (_req, res) => {
    res.json({ rules: store.listRulesWithStats(), dslFields: KNOWN_DSL_FIELDS });
  });

  app.post('/v1/rules/validate', (req, res) => {
    const expression = typeof req.body?.expression === 'string' ? req.body.expression : '';
    res.json(validateDsl(expression));
  });

  app.post('/v1/rules', (req, res) => {
    const parsed = RuleCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }
    try {
      const created = store.createRule(parsed.data, parsed.data.actor ?? 'risk-engineer');
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create rule' });
    }
  });

  app.patch('/v1/rules/:id', (req, res) => {
    const parsed = RulePatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }
    try {
      const updated = store.updateRule(req.params.id, parsed.data, parsed.data.actor ?? 'risk-engineer');
      if (!updated) {
        res.status(404).json({ error: 'Rule not found' });
        return;
      }
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update rule' });
    }
  });

  app.delete('/v1/rules/:id', (req, res) => {
    const deleted = store.deleteRule(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Rule not found' });
      return;
    }
    res.json({ deleted: true, id: req.params.id });
  });

  // ---- Counterfactual Backtesting Simulator ----
  app.post('/v1/backtest', (req, res) => {
    const parsed = BacktestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid backtest payload', details: parsed.error.flatten() });
      return;
    }
    if (parsed.data.thresholds) {
      const { challenge, review, block } = parsed.data.thresholds;
      if (!(challenge < review && review < block)) {
        res.status(400).json({ error: 'Thresholds must satisfy challenge < review < block' });
        return;
      }
    }
    if (parsed.data.candidateExpression && parsed.data.candidateExpression.trim().length > 0) {
      const check = validateDsl(parsed.data.candidateExpression);
      if (!check.valid) {
        res.status(400).json({ error: `Invalid DSL expression: ${check.error}`, position: check.position });
        return;
      }
    }
    const history = store.getAllTransactionsForBacktest(2500);
    res.json(runBacktest(history, store.listRules(), store.getThresholds(), parsed.data));
  });

  // ---- Fraud Ring Graph Explorer ----
  app.get('/v1/graph/rings', (req, res) => {
    const limit = parseBoundedInt(req.query.limit, 25, 1, 100);
    res.json({
      stats: store.engine.graph.getStats(),
      rings: store.engine.graph.discoverFraudRings(limit),
    });
  });

  app.get('/v1/graph/search', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({ entities: store.engine.graph.searchEntities(q, 12) });
  });

  app.get('/v1/graph/entity/:type/:value', (req, res) => {
    const type = req.params.type as EntityType;
    const validTypes: EntityType[] = ['account', 'device', 'ip', 'card', 'beneficiary'];
    if (!validTypes.includes(type)) {
      res.status(400).json({ error: 'Invalid entity type' });
      return;
    }
    const depth = parseBoundedInt(req.query.depth, 2, 1, 3);
    res.json(store.engine.graph.getSubgraph(type, req.params.value, depth));
  });

  app.post('/v1/graph/entity/:type/:value/label', (req, res) => {
    const type = req.params.type as EntityType;
    const validTypes: EntityType[] = ['account', 'device', 'ip', 'card', 'beneficiary'];
    if (!validTypes.includes(type)) {
      res.status(400).json({ error: 'Invalid entity type' });
      return;
    }
    const action = req.body?.label as 'CONFIRMED_FRAUD' | 'ALLOWLIST' | 'CLEAR';
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'Manual analyst graph action';
    const actor = typeof req.body?.actor === 'string' ? req.body.actor : 'analyst-ops';

    if (action === 'CLEAR') {
      store.clearEntityLabel(type, req.params.value, actor);
    } else if (action === 'CONFIRMED_FRAUD' || action === 'ALLOWLIST') {
      store.setEntityLabel(type, req.params.value, action, reason, actor);
    } else {
      res.status(400).json({ error: 'label must be CONFIRMED_FRAUD, ALLOWLIST, or CLEAR' });
      return;
    }

    broadcast('metrics', { ...store.getOverviewMetrics(), liveStreamRunning });
    res.json({
      ok: true,
      subgraph: store.engine.graph.getSubgraph(type, req.params.value, 2),
      rings: store.engine.graph.discoverFraudRings(20),
    });
  });

  // ---- Analyst Cases & FinCEN SAR Dossier ----
  app.get('/v1/cases', (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : 'ALL';
    res.json({ cases: store.listCases(status) });
  });

  app.get('/v1/cases/:id/sar', (req, res) => {
    const sar = store.generateSarDossier(req.params.id);
    if (!sar) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    res.json(sar);
  });

  app.post('/v1/cases/:id/resolve', (req, res) => {
    const resolution = req.body?.resolution as 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE' | 'ESCALATED';
    if (!['CONFIRMED_FRAUD', 'FALSE_POSITIVE', 'ESCALATED'].includes(resolution)) {
      res.status(400).json({ error: 'Invalid resolution' });
      return;
    }
    const notes = typeof req.body?.notes === 'string' ? req.body.notes : '';
    const actor = typeof req.body?.actor === 'string' ? req.body.actor : 'analyst-ops';

    const result = store.resolveCase(req.params.id, resolution, notes, actor);
    if (!result) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }
    broadcast('metrics', { ...store.getOverviewMetrics(), liveStreamRunning });
    res.json(result);
  });

  // ---- Cryptographic Audit Ledger ----
  app.get('/v1/audit', (req, res) => {
    const limit = parseBoundedInt(req.query.limit, 100, 1, 500);
    res.json({ entries: store.listAudit(limit), verification: store.verifyAuditIntegrity() });
  });

  app.get('/v1/audit/verify', (_req, res) => {
    res.json(store.verifyAuditIntegrity());
  });

  // ---- Webhooks & API Keys ----
  app.get('/v1/webhooks', (_req, res) => {
    res.json({
      endpoints: store.listWebhookEndpoints(),
      deliveries: store.listWebhookDeliveries(50),
    });
  });

  app.post('/v1/webhooks', (req, res) => {
    const parsed = WebhookCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid webhook endpoint', details: parsed.error.flatten() });
      return;
    }
    const created = store.createWebhookEndpoint({
      name: parsed.data.name,
      url: parsed.data.url,
      events: parsed.data.events as WebhookEventType[],
    });
    res.status(201).json(created);
  });

  app.delete('/v1/webhooks/:id', (req, res) => {
    if (!store.deleteWebhookEndpoint(req.params.id)) {
      res.status(404).json({ error: 'Webhook endpoint not found' });
      return;
    }
    res.json({ deleted: true });
  });

  app.post('/v1/webhooks/deliveries/:id/replay', async (req, res) => {
    const replayed = await store.replayWebhookDelivery(req.params.id);
    if (!replayed) {
      res.status(404).json({ error: 'Delivery or endpoint not found' });
      return;
    }
    res.json(replayed);
  });

  app.get('/v1/apikeys', (_req, res) => {
    res.json({ keys: store.listApiKeys() });
  });

  app.post('/v1/apikeys', (req, res) => {
    const parsed = ApiKeyCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid API key payload', details: parsed.error.flatten() });
      return;
    }
    const created = store.createApiKey({
      name: parsed.data.name,
      env: parsed.data.env,
      scopes: parsed.data.scopes as ApiKeyScope[],
      rateLimitPerMin: parsed.data.rateLimitPerMin,
    });
    res.status(201).json(created);
  });

  app.post('/v1/apikeys/:id/revoke', (req, res) => {
    if (!store.revokeApiKey(req.params.id)) {
      res.status(404).json({ error: 'API key not found' });
      return;
    }
    res.json({ revoked: true });
  });

  // ---- Live Traffic & Adversarial Attack Simulator ----
  app.post('/v1/simulator/scenario', (req, res) => {
    const scenario = req.body?.scenario as ScenarioType;
    const allowed: ScenarioType[] = [
      'NORMAL_TRAFFIC',
      'CARD_TESTING',
      'IMPOSSIBLE_TRAVEL_ATO',
      'AML_MULE_RING',
      'SYNTHETIC_COLLUSION',
    ];
    if (!allowed.includes(scenario)) {
      res.status(400).json({ error: 'Invalid scenario type' });
      return;
    }
    const txs = runScenario(store, scenario, Date.now());
    emitTxBatch(txs);
    res.json({ scenario, count: txs.length, transactions: txs });
  });

  app.post('/v1/simulator/stream', (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    if (enabled && !liveStreamRunning) {
      liveStreamRunning = true;
      liveStreamInterval = setInterval(() => {
        const roll = Math.random();
        if (roll < 0.78) {
          emitTxBatch([store.evaluateTransaction(buildNormalTransaction(Date.now()))]);
        } else if (roll < 0.87) {
          emitTxBatch(runScenario(store, 'IMPOSSIBLE_TRAVEL_ATO', Date.now()));
        } else if (roll < 0.94) {
          emitTxBatch(runScenario(store, 'CARD_TESTING', Date.now()));
        } else {
          emitTxBatch(runScenario(store, 'AML_MULE_RING', Date.now()));
        }
      }, 2200);
    } else if (!enabled && liveStreamRunning) {
      liveStreamRunning = false;
      if (liveStreamInterval) {
        clearInterval(liveStreamInterval);
        liveStreamInterval = null;
      }
    }
    broadcast('stream_status', { liveStreamRunning });
    res.json({ liveStreamRunning });
  });

  if (staticClientDir && fs.existsSync(staticClientDir)) {
    app.use(express.static(staticClientDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(staticClientDir, 'index.html'));
    });
  }

  // Global JSON error handler (catches malformed JSON bodies cleanly instead of returning HTML)
  app.use((err: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Malformed JSON request body' });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({ error: message });
  });

  return {
    app,
    stopStreamLoop: () => {
      if (liveStreamInterval) {
        clearInterval(liveStreamInterval);
        liveStreamInterval = null;
      }
      liveStreamRunning = false;
    },
  };
}
