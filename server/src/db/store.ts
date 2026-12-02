import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { computeAuditHash, GENESIS_HASH, verifyAuditChain } from '../engine/audit.js';
import {
  generateApiKey,
  hashApiKey,
  TokenBucketRateLimiter,
  type ApiKeyRecord,
  type ApiKeyScope,
} from '../engine/auth.js';
import { DecisionEngine, DEFAULT_THRESHOLDS } from '../engine/decision.js';
import { validateDsl } from '../engine/dsl.js';
import {
  DEFAULT_CHAMPION_WEIGHTS,
  DEFAULT_INTERCEPT,
  evaluateModelMetrics,
  trainChallengerModel,
  type ModelArtifact,
} from '../engine/mlEnsemble.js';
import {
  deliverWebhook,
  generateWebhookSecret,
  type WebhookDelivery,
  type WebhookEndpoint,
  type WebhookEventType,
} from '../engine/webhooks.js';
import type {
  AuditEntry,
  AuditVerificationResult,
  CaseStatus,
  DecisionAction,
  DecisionThresholds,
  EntityType,
  EvaluatedTransaction,
  GroundTruthLabel,
  RiskRule,
  RuleMode,
  TransactionInput,
} from '../engine/types.js';

export interface CaseRecord {
  id: string;
  txId: string;
  accountId: string;
  amount: number;
  merchantName: string;
  mlScore: number;
  decision: DecisionAction;
  status: CaseStatus;
  notes: string;
  assignedTo: string;
  createdAt: number;
  resolvedAt: number | null;
  scenarioTag: string | null;
}

export interface RuleStats {
  rule: RiskRule;
  totalHits: number;
  confirmedFraudHits: number;
  falsePositiveHits: number;
  precision: number | null;
}

export interface GeoTelemetryPayload {
  points: Array<{
    txId: string;
    accountId: string;
    lat: number;
    lon: number;
    city: string;
    country: string;
    amount: number;
    mlScore: number;
    decision: DecisionAction;
    timestamp: number;
    impossibleTravel: boolean;
  }>;
  arcs: Array<{
    txId: string;
    accountId: string;
    fromLat: number;
    fromLon: number;
    fromCity: string;
    toLat: number;
    toLon: number;
    toCity: string;
    distanceKm: number;
    speedKmh: number;
    amount: number;
    decision: DecisionAction;
    impossibleTravel: boolean;
  }>;
}

export interface OverviewMetrics {
  totalTransactions: number;
  totalGmvUsd: number;
  blockedVolumeUsd: number;
  reviewVolumeUsd: number;
  confirmedFraudBlockedUsd: number;
  falseDeclineUsd: number;
  precision: number;
  recall: number;
  fpr: number;
  openCases: number;
  activeRules: number;
  shadowRules: number;
  championVersion: string;
  championAuc: number;
  latencyMs: { p50: number; p95: number; p99: number; avg: number };
  decisions: Record<DecisionAction, number>;
  graphStats: { totalNodes: number; totalEdges: number; confirmedFraudEntities: number; activeRings: number };
  timeline: Array<{
    bucketLabel: string;
    total: number;
    blocked: number;
    reviewed: number;
    challenged: number;
    approved: number;
    volumeUsd: number;
    avgScore: number;
  }>;
  thresholds: DecisionThresholds;
}

export interface SarDossier {
  filingId: string;
  generatedAt: string;
  regulatoryFramework: string;
  caseSummary: CaseRecord;
  subjectAccount: string;
  suspiciousAmountUsd: number;
  narrative: string;
  transactionEvidence: EvaluatedTransaction;
  linkedFraudRing: ReturnType<DecisionEngine['graph']['discoverFraudRings']>[number] | null;
  auditIntegrityProof: AuditVerificationResult;
}

const DEFAULT_RULES: Array<Omit<RiskRule, 'id' | 'createdAt' | 'updatedAt'>> = [
  {
    name: 'Impossible Travel Account Takeover',
    description: 'Block transactions exhibiting physically impossible geo-velocity (>900 km/h) over >100km with elevated amount.',
    expression: 'kinematics.impossibleTravel == true AND tx.amount >= 250',
    action: 'BLOCK',
    mode: 'ACTIVE',
    priority: 10,
  },
  {
    name: 'Card-Testing Botnet Burst',
    description: 'Block rapid <= $5 micro-probes (>= 4 within 10 minutes) indicative of automated BIN/card enumeration.',
    expression: 'velocity.smallProbeCount10m >= 4',
    action: 'BLOCK',
    mode: 'ACTIVE',
    priority: 20,
  },
  {
    name: '1-Hop Fraud Ring Contagion',
    description: 'Block accounts sharing a device, IP, card, or beneficiary directly with a confirmed fraudster.',
    expression: 'graph.fraudHops <= 1 AND tx.amount >= 150',
    action: 'BLOCK',
    mode: 'ACTIVE',
    priority: 30,
  },
  {
    name: 'AML Mule Fan-In Structuring',
    description: 'Route to compliance review when >= 3 distinct accounts funnel transfer-rail funds to the same beneficiary within 24h or hit CTR structuring bands.',
    expression: '(velocity.beneficiaryFanIn24h >= 3 AND tx.paymentMethod IN ["WIRE", "CRYPTO_ONRAMP", "WALLET"]) OR velocity.structuringCount24h >= 2',
    action: 'REVIEW',
    mode: 'ACTIVE',
    priority: 40,
  },
  {
    name: 'Shared Device Farm High-Risk Rail',
    description: 'Review when >= 3 accounts share a single device fingerprint on crypto or wire rails.',
    expression: 'velocity.distinctAccountsOnDevice24h >= 3 AND tx.paymentMethod IN ["CRYPTO_ONRAMP", "WIRE"]',
    action: 'REVIEW',
    mode: 'ACTIVE',
    priority: 50,
  },
  {
    name: 'PageRank High Contagion Canary',
    description: 'Shadow canary evaluating Personalized PageRank diffused fraud risk > 0.45 on transfers >= $1,000.',
    expression: 'graph.pagerankRisk >= 0.45 AND tx.amount >= 1000',
    action: 'REVIEW',
    mode: 'SHADOW',
    priority: 60,
  },
];

export class AegisStore {
  public readonly db: DatabaseSync;
  public readonly engine: DecisionEngine;
  public readonly rateLimiter = new TokenBucketRateLimiter();
  private closed = false;

  public close(): void {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.engine = new DecisionEngine();

    this.initSchema();
    this.ensureDefaults();
    this.rehydrateEngine();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL,
        account_id TEXT NOT NULL,
        amount REAL NOT NULL,
        currency TEXT NOT NULL,
        merchant_name TEXT NOT NULL,
        mcc TEXT NOT NULL,
        payment_method TEXT NOT NULL,
        country TEXT NOT NULL,
        device_id TEXT NOT NULL,
        ip_address TEXT NOT NULL,
        card_hash TEXT NOT NULL,
        beneficiary_id TEXT NOT NULL,
        ml_score REAL NOT NULL,
        decision TEXT NOT NULL,
        decision_source TEXT NOT NULL,
        latency_ms REAL NOT NULL,
        ground_truth TEXT NOT NULL DEFAULT 'UNKNOWN',
        scenario_tag TEXT,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tx_timestamp ON transactions(timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_tx_account ON transactions(account_id);
      CREATE INDEX IF NOT EXISTS idx_tx_decision ON transactions(decision);

      CREATE TABLE IF NOT EXISTS rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        expression TEXT NOT NULL,
        action TEXT NOT NULL,
        mode TEXT NOT NULL,
        priority INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cases (
        id TEXT PRIMARY KEY,
        tx_id TEXT NOT NULL UNIQUE,
        account_id TEXT NOT NULL,
        amount REAL NOT NULL,
        merchant_name TEXT NOT NULL,
        ml_score REAL NOT NULL,
        decision TEXT NOT NULL,
        status TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        assigned_to TEXT NOT NULL DEFAULT 'unassigned',
        created_at INTEGER NOT NULL,
        resolved_at INTEGER,
        scenario_tag TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_cases_status ON cases(status, created_at DESC);

      CREATE TABLE IF NOT EXISTS entity_labels (
        entity_key TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_value TEXT NOT NULL,
        label TEXT NOT NULL,
        reason TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        entity_ref TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS idempotency_keys (
        idem_key TEXT PRIMARY KEY,
        tx_id TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ml_models (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        version TEXT NOT NULL,
        role TEXT NOT NULL,
        intercept REAL NOT NULL,
        weights_json TEXT NOT NULL,
        metrics_json TEXT NOT NULL,
        trained_samples INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhook_endpoints (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        secret TEXT NOT NULL,
        events_json TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhook_deliveries (
        id TEXT PRIMARY KEY,
        endpoint_id TEXT NOT NULL,
        endpoint_name TEXT NOT NULL,
        url TEXT NOT NULL,
        event TEXT NOT NULL,
        status TEXT NOT NULL,
        http_status INTEGER,
        latency_ms REAL NOT NULL,
        attempts INTEGER NOT NULL,
        signature TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        error_message TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_wh_del_time ON webhook_deliveries(created_at DESC);

      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        prefix TEXT NOT NULL,
        key_hash TEXT NOT NULL UNIQUE,
        scopes_json TEXT NOT NULL,
        rate_limit_per_min INTEGER NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER
      );
    `);
  }

  private ensureDefaults(): void {
    const now = Date.now();

    const ruleCount = (this.db.prepare('SELECT COUNT(*) as c FROM rules').get() as { c: number }).c;
    if (ruleCount === 0) {
      const stmt = this.db.prepare(`
        INSERT INTO rules (id, name, description, expression, action, mode, priority, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (let i = 0; i < DEFAULT_RULES.length; i++) {
        const r = DEFAULT_RULES[i];
        const id = `RULE-${String(i + 1).padStart(3, '0')}`;
        stmt.run(id, r.name, r.description, r.expression, r.action, r.mode, r.priority, now, now);
      }
      this.appendAudit('system', 'RULES_INITIALIZED', 'rules', { count: DEFAULT_RULES.length });
    }

    const threshRow = this.db.prepare("SELECT value_json FROM settings WHERE key = 'thresholds'").get() as
      | { value_json: string }
      | undefined;
    if (!threshRow) {
      this.db
        .prepare("INSERT INTO settings (key, value_json) VALUES ('thresholds', ?)")
        .run(JSON.stringify(DEFAULT_THRESHOLDS));
    }

    const modelCount = (this.db.prepare('SELECT COUNT(*) as c FROM ml_models').get() as { c: number }).c;
    if (modelCount === 0) {
      const baseMetrics = evaluateModelMetrics([], DEFAULT_INTERCEPT, DEFAULT_CHAMPION_WEIGHTS);
      this.db
        .prepare(
          `INSERT INTO ml_models (id, name, version, role, intercept, weights_json, metrics_json, trained_samples, created_at)
           VALUES (?, ?, ?, 'CHAMPION', ?, ?, ?, 0, ?)`
        )
        .run(
          'MDL-CHAMPION-V2',
          'AegisCore Calibrated Log-Odds Ensemble',
          'v2.0-calibrated',
          DEFAULT_INTERCEPT,
          JSON.stringify(DEFAULT_CHAMPION_WEIGHTS),
          JSON.stringify(baseMetrics),
          now
        );
    }

    const whCount = (this.db.prepare('SELECT COUNT(*) as c FROM webhook_endpoints').get() as { c: number }).c;
    if (whCount === 0) {
      this.db
        .prepare(
          `INSERT INTO webhook_endpoints (id, name, url, secret, events_json, enabled, created_at)
           VALUES (?, ?, ?, ?, ?, 1, ?)`
        )
        .run(
          'EP-INTERNAL-SIEM',
          'Internal Risk SIEM & PagerDuty Sink',
          'internal://sink/risk-alerts',
          generateWebhookSecret(),
          JSON.stringify(['TX_BLOCKED', 'TX_REVIEW', 'CASE_RESOLVED', 'MODEL_PROMOTED']),
          now
        );
    }

    const keyCount = (this.db.prepare('SELECT COUNT(*) as c FROM api_keys').get() as { c: number }).c;
    if (keyCount === 0) {
      const k = generateApiKey('live');
      this.db
        .prepare(
          `INSERT INTO api_keys (id, name, prefix, key_hash, scopes_json, rate_limit_per_min, revoked, created_at, last_used_at)
           VALUES (?, ?, ?, ?, ?, 600, 0, ?, NULL)`
        )
        .run(
          'KEY-PROD-CORE',
          'Core Payments Checkout Service',
          k.prefix,
          k.keyHash,
          JSON.stringify(['evaluate:write', 'read:all']),
          now
        );
    }
  }

  public rehydrateEngine(): void {
    this.engine.resetState();
    this.engine.setRules(this.listRules());
    this.engine.setThresholds(this.getThresholds());
    this.syncModelsToEngine();

    const labels = this.db.prepare('SELECT entity_type, entity_value, label FROM entity_labels').all() as Array<{
      entity_type: EntityType;
      entity_value: string;
      label: string;
    }>;
    for (const row of labels) {
      if (row.label === 'CONFIRMED_FRAUD') {
        this.engine.graph.setEntityFraudStatus(row.entity_type, row.entity_value, true);
      } else if (row.label === 'ALLOWLIST') {
        this.engine.graph.setEntityAllowlistStatus(row.entity_type, row.entity_value, true);
      }
    }

    const rows = this.db
      .prepare('SELECT payload_json FROM transactions ORDER BY timestamp ASC')
      .all() as Array<{ payload_json: string }>;

    for (const row of rows) {
      const tx = JSON.parse(row.payload_json) as EvaluatedTransaction;
      const wasBlocked = tx.decision === 'BLOCK';
      this.engine.velocity.record(tx.input, tx.timestamp, wasBlocked);
      this.engine.kinematics.record(tx.input.accountId, tx.timestamp, tx.input.geo);
      if (!wasBlocked) {
        this.engine.stats.record(tx.input.accountId, tx.input.amount);
      }
      this.engine.graph.recordTransaction(tx.input, tx.timestamp);
    }
  }

  private syncModelsToEngine(): void {
    const models = this.listModels(false);
    const champ = models.find((m) => m.role === 'CHAMPION');
    const chal = models.find((m) => m.role === 'CHALLENGER');
    if (champ) {
      this.engine.setChampionModel({ version: champ.version, intercept: champ.intercept, weights: champ.weights });
    }
    this.engine.setChallengerModel(
      chal ? { version: chal.version, intercept: chal.intercept, weights: chal.weights } : null
    );
  }

  public getThresholds(): DecisionThresholds {
    const row = this.db.prepare("SELECT value_json FROM settings WHERE key = 'thresholds'").get() as
      | { value_json: string }
      | undefined;
    return row ? (JSON.parse(row.value_json) as DecisionThresholds) : { ...DEFAULT_THRESHOLDS };
  }

  public updateThresholds(thresholds: DecisionThresholds, actor = 'risk-lead'): DecisionThresholds {
    this.db
      .prepare("INSERT OR REPLACE INTO settings (key, value_json) VALUES ('thresholds', ?)")
      .run(JSON.stringify(thresholds));
    this.engine.setThresholds(thresholds);
    this.appendAudit(actor, 'THRESHOLDS_UPDATED', 'settings:thresholds', { ...thresholds });
    return thresholds;
  }

  public appendAudit(
    actor: string,
    action: string,
    entityRef: string,
    payload: Record<string, unknown>
  ): AuditEntry {
    const last = this.db
      .prepare('SELECT entry_hash FROM audit_ledger ORDER BY id DESC LIMIT 1')
      .get() as { entry_hash: string } | undefined;
    const prevHash = last?.entry_hash ?? GENESIS_HASH;
    const timestamp = Date.now();
    const entryHash = computeAuditHash({ prevHash, timestamp, actor, action, entityRef, payload });

    const res = this.db
      .prepare(
        `INSERT INTO audit_ledger (timestamp, actor, action, entity_ref, payload_json, prev_hash, entry_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(timestamp, actor, action, entityRef, JSON.stringify(payload), prevHash, entryHash);

    return {
      id: Number(res.lastInsertRowid),
      timestamp,
      actor,
      action,
      entityRef,
      payload,
      prevHash,
      entryHash,
    };
  }

  public listAudit(limit = 100): AuditEntry[] {
    const rows = this.db
      .prepare(
        `SELECT id, timestamp, actor, action, entity_ref, payload_json, prev_hash, entry_hash
         FROM audit_ledger ORDER BY id DESC LIMIT ?`
      )
      .all(limit) as Array<{
      id: number;
      timestamp: number;
      actor: string;
      action: string;
      entity_ref: string;
      payload_json: string;
      prev_hash: string;
      entry_hash: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      timestamp: r.timestamp,
      actor: r.actor,
      action: r.action,
      entityRef: r.entity_ref,
      payload: JSON.parse(r.payload_json) as Record<string, unknown>,
      prevHash: r.prev_hash,
      entryHash: r.entry_hash,
    }));
  }

  public verifyAuditIntegrity(): AuditVerificationResult {
    const rows = this.db
      .prepare(
        `SELECT id, timestamp, actor, action, entity_ref, payload_json, prev_hash, entry_hash
         FROM audit_ledger ORDER BY id ASC`
      )
      .all() as Array<{
      id: number;
      timestamp: number;
      actor: string;
      action: string;
      entity_ref: string;
      payload_json: string;
      prev_hash: string;
      entry_hash: string;
    }>;

    const entries: AuditEntry[] = rows.map((r) => ({
      id: r.id,
      timestamp: r.timestamp,
      actor: r.actor,
      action: r.action,
      entityRef: r.entity_ref,
      payload: JSON.parse(r.payload_json) as Record<string, unknown>,
      prevHash: r.prev_hash,
      entryHash: r.entry_hash,
    }));

    return verifyAuditChain(entries);
  }

  public evaluateTransaction(
    input: TransactionInput,
    idempotencyKey?: string,
    opts: { dispatchWebhooks?: boolean } = { dispatchWebhooks: true }
  ): EvaluatedTransaction {
    if (idempotencyKey) {
      const existing = this.db
        .prepare('SELECT tx_id FROM idempotency_keys WHERE idem_key = ?')
        .get(idempotencyKey) as { tx_id: string } | undefined;
      if (existing) {
        const cached = this.getTransactionById(existing.tx_id);
        if (cached) return cached;
      }
    }

    const txId = input.id ?? `TX-${randomUUID().slice(0, 12).toUpperCase()}`;
    const evaluated = this.engine.evaluateAndRecord(input, txId);

    this.db
      .prepare(
        `INSERT INTO transactions (
          id, timestamp, account_id, amount, currency, merchant_name, mcc, payment_method,
          country, device_id, ip_address, card_hash, beneficiary_id, ml_score, decision,
          decision_source, latency_ms, ground_truth, scenario_tag, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        evaluated.id,
        evaluated.timestamp,
        evaluated.input.accountId,
        evaluated.input.amount,
        evaluated.input.currency,
        evaluated.input.merchantName,
        evaluated.input.mcc,
        evaluated.input.paymentMethod,
        evaluated.input.geo.country,
        evaluated.input.deviceId,
        evaluated.input.ipAddress,
        evaluated.input.cardHash,
        evaluated.input.beneficiaryId,
        evaluated.ml.score,
        evaluated.decision,
        evaluated.decisionSource,
        evaluated.latencyMs,
        evaluated.groundTruth,
        evaluated.scenarioTag,
        JSON.stringify(evaluated)
      );

    if (idempotencyKey) {
      this.db
        .prepare('INSERT OR IGNORE INTO idempotency_keys (idem_key, tx_id, created_at) VALUES (?, ?, ?)')
        .run(idempotencyKey, evaluated.id, Date.now());
    }

    if (evaluated.decision === 'REVIEW' || evaluated.decision === 'BLOCK') {
      const caseId = `CASE-${evaluated.id.replace('TX-', '')}`;
      this.db
        .prepare(
          `INSERT OR IGNORE INTO cases (
            id, tx_id, account_id, amount, merchant_name, ml_score, decision, status,
            notes, assigned_to, created_at, resolved_at, scenario_tag
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', '', 'unassigned', ?, NULL, ?)`
        )
        .run(
          caseId,
          evaluated.id,
          evaluated.input.accountId,
          evaluated.input.amount,
          evaluated.input.merchantName,
          evaluated.ml.score,
          evaluated.decision,
          evaluated.timestamp,
          evaluated.scenarioTag
        );

      if (opts.dispatchWebhooks) {
        const evType: WebhookEventType = evaluated.decision === 'BLOCK' ? 'TX_BLOCKED' : 'TX_REVIEW';
        void this.dispatchWebhookEvent(evType, {
          txId: evaluated.id,
          accountId: evaluated.input.accountId,
          amount: evaluated.input.amount,
          merchantName: evaluated.input.merchantName,
          mlScore: evaluated.ml.score,
          decision: evaluated.decision,
          decisionSource: evaluated.decisionSource,
        });
      }
    }

    return evaluated;
  }

  public getTransactionById(id: string): EvaluatedTransaction | null {
    const row = this.db.prepare('SELECT payload_json, ground_truth FROM transactions WHERE id = ?').get(id) as
      | { payload_json: string; ground_truth: GroundTruthLabel }
      | undefined;
    if (!row) return null;
    const tx = JSON.parse(row.payload_json) as EvaluatedTransaction;
    tx.groundTruth = row.ground_truth;
    return tx;
  }

  public listTransactions(opts: {
    limit?: number;
    offset?: number;
    decision?: string;
    search?: string;
    minScore?: number;
  } = {}): { items: EvaluatedTransaction[]; total: number } {
    const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
    const offset = Math.max(0, opts.offset ?? 0);
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (opts.decision && opts.decision !== 'ALL') {
      clauses.push('decision = ?');
      params.push(opts.decision);
    }
    if (opts.minScore !== undefined && !Number.isNaN(opts.minScore)) {
      clauses.push('ml_score >= ?');
      params.push(opts.minScore);
    }
    if (opts.search && opts.search.trim().length > 0) {
      const pattern = `%${opts.search.trim()}%`;
      clauses.push(
        '(id LIKE ? OR account_id LIKE ? OR merchant_name LIKE ? OR device_id LIKE ? OR ip_address LIKE ? OR beneficiary_id LIKE ?)'
      );
      params.push(pattern, pattern, pattern, pattern, pattern, pattern);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const total = (this.db.prepare(`SELECT COUNT(*) as c FROM transactions ${where}`).get(...params) as { c: number }).c;

    const rows = this.db
      .prepare(
        `SELECT payload_json, ground_truth FROM transactions ${where} ORDER BY timestamp DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Array<{ payload_json: string; ground_truth: GroundTruthLabel }>;

    const items = rows.map((r) => {
      const tx = JSON.parse(r.payload_json) as EvaluatedTransaction;
      tx.groundTruth = r.ground_truth;
      return tx;
    });

    return { items, total };
  }

  public getAllTransactionsForBacktest(limit = 2500): EvaluatedTransaction[] {
    const rows = this.db
      .prepare('SELECT payload_json, ground_truth FROM transactions ORDER BY timestamp DESC LIMIT ?')
      .all(limit) as Array<{ payload_json: string; ground_truth: GroundTruthLabel }>;

    return rows.map((r) => {
      const tx = JSON.parse(r.payload_json) as EvaluatedTransaction;
      tx.groundTruth = r.ground_truth;
      return tx;
    });
  }

  // ---- ML Model Registry & Real Online Gradient-Descent Trainer ----

  public listModels(recomputeLiveMetrics = true): ModelArtifact[] {
    const rows = this.db
      .prepare('SELECT * FROM ml_models ORDER BY CASE WHEN role = \'CHAMPION\' THEN 0 WHEN role = \'CHALLENGER\' THEN 1 ELSE 2 END, created_at DESC')
      .all() as Array<Record<string, unknown>>;

    const labeled = recomputeLiveMetrics
      ? this.getAllTransactionsForBacktest(2000)
          .filter((t) => t.groundTruth !== 'UNKNOWN')
          .map((t) => ({ features: t.features, isFraud: t.groundTruth === 'CONFIRMED_FRAUD' }))
      : [];

    return rows.map((r) => {
      const intercept = Number(r.intercept);
      const weights = JSON.parse(String(r.weights_json)) as Record<string, number>;
      const metrics =
        recomputeLiveMetrics && labeled.length > 0
          ? evaluateModelMetrics(labeled, intercept, weights)
          : (JSON.parse(String(r.metrics_json)) as ModelArtifact['metrics']);
      return {
        id: String(r.id),
        name: String(r.name),
        version: String(r.version),
        role: r.role as ModelArtifact['role'],
        intercept,
        weights,
        createdAt: Number(r.created_at),
        trainedSamples: Number(r.trained_samples),
        metrics,
      };
    });
  }

  public trainNewChallenger(params: {
    name?: string;
    learningRate?: number;
    l2Lambda?: number;
    epochs?: number;
    positiveClassWeight?: number;
    actor?: string;
  }): ModelArtifact {
    const history = this.getAllTransactionsForBacktest(2500);
    const labeled = history
      .filter((t) => t.groundTruth !== 'UNKNOWN')
      .map((t) => ({ features: t.features, isFraud: t.groundTruth === 'CONFIRMED_FRAUD' }));

    if (labeled.length < 10) {
      throw new Error('At least 10 labeled transactions are required to train a challenger model.');
    }

    const models = this.listModels(false);
    const champ = models.find((m) => m.role === 'CHAMPION');
    const priorIntercept = champ?.intercept ?? DEFAULT_INTERCEPT;
    const priorWeights = champ?.weights ?? DEFAULT_CHAMPION_WEIGHTS;

    const trained = trainChallengerModel({
      samples: labeled,
      priorIntercept,
      priorWeights,
      learningRate: params.learningRate,
      l2Lambda: params.l2Lambda,
      epochs: params.epochs,
      positiveClassWeight: params.positiveClassWeight,
    });

    // Archive any previous challenger
    this.db.prepare("UPDATE ml_models SET role = 'ARCHIVED' WHERE role = 'CHALLENGER'").run();

    const now = Date.now();
    const nextMinor = models.length;
    const id = `MDL-${randomUUID().slice(0, 8).toUpperCase()}`;
    const version = `v2.${nextMinor}-sgd`;
    const name = params.name?.trim() || `L2-Logistic Challenger (${version})`;

    this.db
      .prepare(
        `INSERT INTO ml_models (id, name, version, role, intercept, weights_json, metrics_json, trained_samples, created_at)
         VALUES (?, ?, ?, 'CHALLENGER', ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        name,
        version,
        trained.intercept,
        JSON.stringify(trained.weights),
        JSON.stringify(trained.metrics),
        labeled.length,
        now
      );

    this.syncModelsToEngine();
    this.appendAudit(params.actor ?? 'ml-platform', 'MODEL_TRAINED', id, {
      version,
      trainedSamples: labeled.length,
      aucRoc: trained.metrics.aucRoc,
      logLoss: trained.metrics.logLoss,
    });

    return {
      id,
      name,
      version,
      role: 'CHALLENGER',
      intercept: trained.intercept,
      weights: trained.weights,
      createdAt: now,
      trainedSamples: labeled.length,
      metrics: trained.metrics,
    };
  }

  public promoteModelToChampion(id: string, actor = 'ml-platform'): ModelArtifact | null {
    const models = this.listModels(true);
    const target = models.find((m) => m.id === id);
    if (!target) return null;

    this.db.prepare("UPDATE ml_models SET role = 'ARCHIVED' WHERE role = 'CHAMPION'").run();
    this.db.prepare("UPDATE ml_models SET role = 'CHAMPION' WHERE id = ?").run(id);

    this.syncModelsToEngine();
    this.appendAudit(actor, 'MODEL_PROMOTED', id, { version: target.version, aucRoc: target.metrics.aucRoc });
    void this.dispatchWebhookEvent('MODEL_PROMOTED', {
      modelId: id,
      version: target.version,
      aucRoc: target.metrics.aucRoc,
    });

    return { ...target, role: 'CHAMPION' };
  }

  // ---- Geo-Kinematics Telemetry for World Map ----

  public getGeoTelemetry(limit = 160): GeoTelemetryPayload {
    const txs = this.getAllTransactionsForBacktest(limit);
    const points: GeoTelemetryPayload['points'] = [];
    const arcs: GeoTelemetryPayload['arcs'] = [];

    for (const tx of txs) {
      points.push({
        txId: tx.id,
        accountId: tx.input.accountId,
        lat: tx.input.geo.lat,
        lon: tx.input.geo.lon,
        city: tx.input.geo.city,
        country: tx.input.geo.country,
        amount: tx.input.amount,
        mlScore: tx.ml.score,
        decision: tx.decision,
        timestamp: tx.timestamp,
        impossibleTravel: tx.features.kinematics.impossibleTravel,
      });

      const k = tx.features.kinematics;
      if (k.hasPriorEvent && k.prevLat !== null && k.prevLon !== null && k.distanceKm > 80) {
        arcs.push({
          txId: tx.id,
          accountId: tx.input.accountId,
          fromLat: k.prevLat,
          fromLon: k.prevLon,
          fromCity: k.prevCity ?? 'Origin',
          toLat: tx.input.geo.lat,
          toLon: tx.input.geo.lon,
          toCity: tx.input.geo.city,
          distanceKm: k.distanceKm,
          speedKmh: k.speedKmh,
          amount: tx.input.amount,
          decision: tx.decision,
          impossibleTravel: k.impossibleTravel,
        });
      }
    }

    return { points, arcs };
  }

  // ---- Webhooks Engine ----

  public listWebhookEndpoints(): WebhookEndpoint[] {
    const rows = this.db.prepare('SELECT * FROM webhook_endpoints ORDER BY created_at DESC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      url: String(r.url),
      secret: String(r.secret),
      events: JSON.parse(String(r.events_json)) as WebhookEventType[],
      enabled: Number(r.enabled) === 1,
      createdAt: Number(r.created_at),
    }));
  }

  public createWebhookEndpoint(
    data: { name: string; url: string; events: WebhookEventType[] },
    actor = 'dev-ops'
  ): WebhookEndpoint {
    const id = `EP-${randomUUID().slice(0, 8).toUpperCase()}`;
    const secret = generateWebhookSecret();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO webhook_endpoints (id, name, url, secret, events_json, enabled, created_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)`
      )
      .run(id, data.name, data.url, secret, JSON.stringify(data.events), now);
    this.appendAudit(actor, 'WEBHOOK_CREATED', id, { name: data.name, url: data.url, events: data.events });
    return { id, name: data.name, url: data.url, secret, events: data.events, enabled: true, createdAt: now };
  }

  public deleteWebhookEndpoint(id: string, actor = 'dev-ops'): boolean {
    const res = this.db.prepare('DELETE FROM webhook_endpoints WHERE id = ?').run(id);
    if (res.changes > 0) {
      this.appendAudit(actor, 'WEBHOOK_DELETED', id, {});
      return true;
    }
    return false;
  }

  public async dispatchWebhookEvent(
    event: WebhookEventType,
    payload: Record<string, unknown>
  ): Promise<WebhookDelivery[]> {
    if (this.closed) return [];
    let endpoints: WebhookEndpoint[];
    try {
      endpoints = this.listWebhookEndpoints().filter((ep) => ep.enabled && ep.events.includes(event));
    } catch {
      return [];
    }
    const deliveries: WebhookDelivery[] = [];

    for (const ep of endpoints) {
      const del = await deliverWebhook(ep, event, payload);
      if (this.closed) break;
      try {
        this.saveWebhookDelivery(del);
      } catch {
        // Ignore if database closed while async delivery was in flight
      }
      deliveries.push(del);
    }
    return deliveries;
  }

  private saveWebhookDelivery(del: WebhookDelivery): void {
    this.db
      .prepare(
        `INSERT INTO webhook_deliveries (
          id, endpoint_id, endpoint_name, url, event, status, http_status,
          latency_ms, attempts, signature, payload_json, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        del.id,
        del.endpointId,
        del.endpointName,
        del.url,
        del.event,
        del.status,
        del.httpStatus,
        del.latencyMs,
        del.attempts,
        del.signature,
        JSON.stringify(del.payload),
        del.errorMessage,
        del.createdAt
      );
  }

  public listWebhookDeliveries(limit = 50): WebhookDelivery[] {
    const rows = this.db
      .prepare('SELECT * FROM webhook_deliveries ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      endpointId: String(r.endpoint_id),
      endpointName: String(r.endpoint_name),
      url: String(r.url),
      event: r.event as WebhookEventType,
      status: r.status as 'DELIVERED' | 'FAILED',
      httpStatus: r.http_status !== null ? Number(r.http_status) : null,
      latencyMs: Number(r.latency_ms),
      attempts: Number(r.attempts),
      signature: String(r.signature),
      payload: JSON.parse(String(r.payload_json)) as Record<string, unknown>,
      errorMessage: r.error_message !== null ? String(r.error_message) : null,
      createdAt: Number(r.created_at),
    }));
  }

  public async replayWebhookDelivery(deliveryId: string): Promise<WebhookDelivery | null> {
    const orig = this.listWebhookDeliveries(200).find((d) => d.id === deliveryId);
    if (!orig) return null;
    const ep = this.listWebhookEndpoints().find((e) => e.id === orig.endpointId);
    if (!ep) return null;
    const innerData = (orig.payload.data as Record<string, unknown>) ?? orig.payload;
    const replayed = await deliverWebhook(ep, orig.event, innerData);
    this.saveWebhookDelivery(replayed);
    return replayed;
  }

  // ---- Scoped API Keys ----

  public listApiKeys(): Array<Omit<ApiKeyRecord, 'keyHash'>> {
    const rows = this.db.prepare('SELECT * FROM api_keys ORDER BY created_at DESC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      prefix: String(r.prefix),
      scopes: JSON.parse(String(r.scopes_json)) as ApiKeyScope[],
      rateLimitPerMin: Number(r.rate_limit_per_min),
      revoked: Number(r.revoked) === 1,
      createdAt: Number(r.created_at),
      lastUsedAt: r.last_used_at !== null ? Number(r.last_used_at) : null,
    }));
  }

  public createApiKey(
    data: { name: string; env: 'live' | 'test'; scopes: ApiKeyScope[]; rateLimitPerMin: number },
    actor = 'security-admin'
  ): { record: Omit<ApiKeyRecord, 'keyHash'>; rawKey: string } {
    const generated = generateApiKey(data.env);
    const id = `KEY-${randomUUID().slice(0, 8).toUpperCase()}`;
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO api_keys (id, name, prefix, key_hash, scopes_json, rate_limit_per_min, revoked, created_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL)`
      )
      .run(id, data.name, generated.prefix, generated.keyHash, JSON.stringify(data.scopes), data.rateLimitPerMin, now);

    this.appendAudit(actor, 'API_KEY_CREATED', id, { name: data.name, prefix: generated.prefix, scopes: data.scopes });

    return {
      rawKey: generated.rawKey,
      record: {
        id,
        name: data.name,
        prefix: generated.prefix,
        scopes: data.scopes,
        rateLimitPerMin: data.rateLimitPerMin,
        revoked: false,
        createdAt: now,
        lastUsedAt: null,
      },
    };
  }

  public revokeApiKey(id: string, actor = 'security-admin'): boolean {
    const res = this.db.prepare('UPDATE api_keys SET revoked = 1 WHERE id = ?').run(id);
    if (res.changes > 0) {
      this.appendAudit(actor, 'API_KEY_REVOKED', id, {});
      return true;
    }
    return false;
  }

  public verifyApiKey(rawKey: string): ApiKeyRecord | null {
    const hash = hashApiKey(rawKey);
    const row = this.db.prepare('SELECT * FROM api_keys WHERE key_hash = ?').get(hash) as
      | Record<string, unknown>
      | undefined;
    if (!row || Number(row.revoked) === 1) return null;
    this.db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(Date.now(), String(row.id));
    return {
      id: String(row.id),
      name: String(row.name),
      prefix: String(row.prefix),
      keyHash: String(row.key_hash),
      scopes: JSON.parse(String(row.scopes_json)) as ApiKeyScope[],
      rateLimitPerMin: Number(row.rate_limit_per_min),
      revoked: false,
      createdAt: Number(row.created_at),
      lastUsedAt: Date.now(),
    };
  }

  // ---- Rules CRUD ----

  public listRules(): RiskRule[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, description, expression, action, mode, priority, created_at, updated_at
         FROM rules ORDER BY priority ASC, created_at ASC`
      )
      .all() as Array<{
      id: string;
      name: string;
      description: string;
      expression: string;
      action: DecisionAction;
      mode: RuleMode;
      priority: number;
      created_at: number;
      updated_at: number;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      expression: r.expression,
      action: r.action,
      mode: r.mode,
      priority: r.priority,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public listRulesWithStats(): RuleStats[] {
    const rules = this.listRules();
    const txs = this.getAllTransactionsForBacktest(2000);
    const statsMap = new Map<string, { total: number; fraud: number; fp: number }>();

    for (const r of rules) statsMap.set(r.id, { total: 0, fraud: 0, fp: 0 });

    for (const tx of txs) {
      for (const m of [...tx.matchedRules, ...tx.shadowMatches]) {
        const st = statsMap.get(m.ruleId);
        if (!st) continue;
        st.total++;
        if (tx.groundTruth === 'CONFIRMED_FRAUD') st.fraud++;
        else if (tx.groundTruth === 'LEGITIMATE') st.fp++;
      }
    }

    return rules.map((rule) => {
      const st = statsMap.get(rule.id) ?? { total: 0, fraud: 0, fp: 0 };
      const labeled = st.fraud + st.fp;
      return {
        rule,
        totalHits: st.total,
        confirmedFraudHits: st.fraud,
        falsePositiveHits: st.fp,
        precision: labeled > 0 ? Math.round((st.fraud / labeled) * 1000) / 1000 : null,
      };
    });
  }

  public createRule(
    data: {
      name: string;
      description: string;
      expression: string;
      action: DecisionAction;
      mode: RuleMode;
      priority: number;
    },
    actor = 'risk-engineer'
  ): RiskRule {
    const check = validateDsl(data.expression);
    if (!check.valid) throw new Error(`Invalid DSL expression: ${check.error}`);

    const now = Date.now();
    const id = `RULE-${randomUUID().slice(0, 6).toUpperCase()}`;
    this.db
      .prepare(
        `INSERT INTO rules (id, name, description, expression, action, mode, priority, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, data.name, data.description, data.expression, data.action, data.mode, data.priority, now, now);

    this.engine.setRules(this.listRules());
    this.appendAudit(actor, 'RULE_CREATED', id, { ...data });
    return { id, ...data, createdAt: now, updatedAt: now };
  }

  public updateRule(
    id: string,
    patch: Partial<{
      name: string;
      description: string;
      expression: string;
      action: DecisionAction;
      mode: RuleMode;
      priority: number;
    }>,
    actor = 'risk-engineer'
  ): RiskRule | null {
    const existing = this.listRules().find((r) => r.id === id);
    if (!existing) return null;

    const merged = {
      name: patch.name ?? existing.name,
      description: patch.description ?? existing.description,
      expression: patch.expression ?? existing.expression,
      action: patch.action ?? existing.action,
      mode: patch.mode ?? existing.mode,
      priority: patch.priority ?? existing.priority,
    };

    const check = validateDsl(merged.expression);
    if (!check.valid) throw new Error(`Invalid DSL expression: ${check.error}`);

    const now = Date.now();
    this.db
      .prepare(
        `UPDATE rules SET name = ?, description = ?, expression = ?, action = ?, mode = ?, priority = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(merged.name, merged.description, merged.expression, merged.action, merged.mode, merged.priority, now, id);

    this.engine.setRules(this.listRules());
    this.appendAudit(actor, 'RULE_UPDATED', id, { before: existing, after: merged });
    return { id, ...merged, createdAt: existing.createdAt, updatedAt: now };
  }

  public deleteRule(id: string, actor = 'risk-engineer'): boolean {
    const existing = this.listRules().find((r) => r.id === id);
    if (!existing) return false;
    this.db.prepare('DELETE FROM rules WHERE id = ?').run(id);
    this.engine.setRules(this.listRules());
    this.appendAudit(actor, 'RULE_DELETED', id, { name: existing.name, expression: existing.expression });
    return true;
  }

  // ---- Cases, SAR Compliance Export & Entity Labeling ----

  public listCases(status?: string): CaseRecord[] {
    const rows =
      status && status !== 'ALL'
        ? (this.db.prepare('SELECT * FROM cases WHERE status = ? ORDER BY created_at DESC LIMIT 150').all(status) as Array<
            Record<string, unknown>
          >)
        : (this.db.prepare("SELECT * FROM cases ORDER BY CASE WHEN status = 'OPEN' THEN 0 ELSE 1 END, created_at DESC LIMIT 150").all() as Array<
            Record<string, unknown>
          >);

    return rows.map((r) => ({
      id: String(r.id),
      txId: String(r.tx_id),
      accountId: String(r.account_id),
      amount: Number(r.amount),
      merchantName: String(r.merchant_name),
      mlScore: Number(r.ml_score),
      decision: r.decision as DecisionAction,
      status: r.status as CaseStatus,
      notes: String(r.notes ?? ''),
      assignedTo: String(r.assigned_to ?? 'unassigned'),
      createdAt: Number(r.created_at),
      resolvedAt: r.resolved_at !== null ? Number(r.resolved_at) : null,
      scenarioTag: r.scenario_tag !== null ? String(r.scenario_tag) : null,
    }));
  }

  public resolveCase(
    caseId: string,
    resolution: 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE' | 'ESCALATED',
    notes: string,
    actor = 'analyst-ops'
  ): { caseRecord: CaseRecord; graphMutated: boolean } | null {
    const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(caseId) as Record<string, unknown> | undefined;
    if (!row) return null;

    const now = Date.now();
    const txId = String(row.tx_id);
    this.db
      .prepare('UPDATE cases SET status = ?, notes = ?, assigned_to = ?, resolved_at = ? WHERE id = ?')
      .run(resolution, notes, actor, now, caseId);

    let graphMutated = false;
    const tx = this.getTransactionById(txId);
    if (tx) {
      if (resolution === 'CONFIRMED_FRAUD') {
        tx.groundTruth = 'CONFIRMED_FRAUD';
        this.db
          .prepare('UPDATE transactions SET ground_truth = ?, payload_json = ? WHERE id = ?')
          .run('CONFIRMED_FRAUD', JSON.stringify(tx), txId);
        this.setEntityLabel('account', tx.input.accountId, 'CONFIRMED_FRAUD', `Case ${caseId}: ${notes || 'Confirmed fraud'}`, actor);
        this.setEntityLabel('device', tx.input.deviceId, 'CONFIRMED_FRAUD', `Linked to confirmed fraud ${caseId}`, actor);
        graphMutated = true;
      } else if (resolution === 'FALSE_POSITIVE') {
        tx.groundTruth = 'LEGITIMATE';
        this.db
          .prepare('UPDATE transactions SET ground_truth = ?, payload_json = ? WHERE id = ?')
          .run('LEGITIMATE', JSON.stringify(tx), txId);
        this.clearEntityLabel('account', tx.input.accountId, actor);
        graphMutated = true;
      }
    }

    this.appendAudit(actor, 'CASE_RESOLVED', caseId, { txId, resolution, notes, graphMutated });
    void this.dispatchWebhookEvent('CASE_RESOLVED', { caseId, txId, resolution, actor, graphMutated });

    const updated = this.listCases('ALL').find((c) => c.id === caseId)!;
    return { caseRecord: updated, graphMutated };
  }

  public generateSarDossier(caseId: string): SarDossier | null {
    const c = this.listCases('ALL').find((x) => x.id === caseId);
    if (!c) return null;
    const tx = this.getTransactionById(c.txId);
    if (!tx) return null;

    const rings = this.engine.graph.discoverFraudRings(50);
    const linkedRing = rings.find((r) => r.accounts.includes(c.accountId)) ?? null;
    const topSignals = tx.ml.contributions
      .filter((x) => x.direction === 'RISK')
      .slice(0, 4)
      .map((x) => `${x.label} (+${x.scoreImpact.toFixed(1)} pts)`)
      .join('; ');

    const narrative = [
      `On ${new Date(tx.timestamp).toISOString()}, AegisCore automated risk controls flagged transaction ${tx.id} initiated by account ${c.accountId} for $${c.amount.toLocaleString('en-US', { minimumFractionDigits: 2 })} ${tx.input.currency} to ${c.merchantName} (Beneficiary: ${tx.input.beneficiaryId}, Rail: ${tx.input.paymentMethod}, MCC: ${tx.input.mcc}).`,
      `The transaction received a calibrated risk score of ${tx.ml.score.toFixed(1)}/100 (Decision: ${tx.decision} via ${tx.decisionSource}). Primary quantitative indicators: ${topSignals || 'Policy rule trigger'}.`,
      tx.features.kinematics.impossibleTravel
        ? `Geo-kinematic telemetry recorded physically impossible travel of ${tx.features.kinematics.distanceKm} km from ${tx.features.kinematics.prevCity} to ${tx.input.geo.city} at an implied velocity of ${Math.round(tx.features.kinematics.speedKmh)} km/h.`
        : `Transaction originated from ${tx.input.geo.city}, ${tx.input.geo.country} (IP ${tx.input.ipAddress}, Device ${tx.input.deviceId}).`,
      linkedRing
        ? `Entity resolution graph analysis linked ${c.accountId} to multi-account fraud ring ${linkedRing.ringId} (${linkedRing.severity} severity, ${linkedRing.accountCount} accounts, $${linkedRing.totalVolume.toLocaleString()} aggregate volume, PageRank contagion ${(tx.features.graph.pagerankRisk * 100).toFixed(1)}%).`
        : `Standalone entity graph check found ${tx.features.graph.componentAccounts} connected account(s) with PageRank contagion score ${(tx.features.graph.pagerankRisk * 100).toFixed(1)}%.`,
      c.notes ? `Analyst investigation notes (${c.assignedTo}): ${c.notes}.` : '',
    ]
      .filter(Boolean)
      .join(' ');

    const cleanSuffix = caseId.replace(/[^A-Z0-9]/gi, '').slice(-4).toUpperCase();
    return {
      filingId: `SAR-${Date.now().toString(36).toUpperCase()}-${cleanSuffix}`,
      generatedAt: new Date().toISOString(),
      regulatoryFramework: 'FinCEN BSA/AML 31 CFR 1020.320 Suspicious Activity Report Dossier',
      caseSummary: c,
      subjectAccount: c.accountId,
      suspiciousAmountUsd: c.amount,
      narrative,
      transactionEvidence: tx,
      linkedFraudRing: linkedRing,
      auditIntegrityProof: this.verifyAuditIntegrity(),
    };
  }

  public setEntityLabel(
    type: EntityType,
    value: string,
    label: 'CONFIRMED_FRAUD' | 'ALLOWLIST',
    reason: string,
    actor = 'analyst-ops'
  ): void {
    const key = `${type}:${value}`;
    const now = Date.now();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO entity_labels (entity_key, entity_type, entity_value, label, reason, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(key, type, value, label, reason, now);

    if (label === 'CONFIRMED_FRAUD') {
      this.engine.graph.setEntityFraudStatus(type, value, true);
    } else {
      this.engine.graph.setEntityAllowlistStatus(type, value, true);
    }
    this.appendAudit(actor, `ENTITY_${label}`, key, { reason });
  }

  public clearEntityLabel(type: EntityType, value: string, actor = 'analyst-ops'): void {
    const key = `${type}:${value}`;
    this.db.prepare('DELETE FROM entity_labels WHERE entity_key = ?').run(key);
    this.engine.graph.setEntityFraudStatus(type, value, false);
    this.engine.graph.setEntityAllowlistStatus(type, value, false);
    this.appendAudit(actor, 'ENTITY_CLEARED', key, {});
  }

  // ---- Global Unified Search (Command Palette) ----

  public globalSearch(query: string): {
    transactions: EvaluatedTransaction[];
    entities: ReturnType<DecisionEngine['graph']['searchEntities']>;
    rules: RiskRule[];
    cases: CaseRecord[];
  } {
    const q = query.trim().toLowerCase();
    if (!q) return { transactions: [], entities: [], rules: [], cases: [] };

    const transactions = this.listTransactions({ search: q, limit: 6 }).items;
    const entities = this.engine.graph.searchEntities(q, 6);
    const rules = this.listRules()
      .filter((r) => r.name.toLowerCase().includes(q) || r.expression.toLowerCase().includes(q) || r.id.toLowerCase().includes(q))
      .slice(0, 5);
    const cases = this.listCases('ALL')
      .filter((c) => c.id.toLowerCase().includes(q) || c.accountId.toLowerCase().includes(q) || c.txId.toLowerCase().includes(q))
      .slice(0, 5);

    return { transactions, entities, rules, cases };
  }

  // ---- Real-Time Overview Metrics ----

  public getOverviewMetrics(): OverviewMetrics {
    const rows = this.db
      .prepare(
        `SELECT timestamp, amount, ml_score, decision, latency_ms, ground_truth
         FROM transactions ORDER BY timestamp ASC`
      )
      .all() as Array<{
      timestamp: number;
      amount: number;
      ml_score: number;
      decision: DecisionAction;
      latency_ms: number;
      ground_truth: GroundTruthLabel;
    }>;

    const decisions: Record<DecisionAction, number> = {
      APPROVE: 0,
      CHALLENGE_3DS: 0,
      REVIEW: 0,
      BLOCK: 0,
    };

    let totalGmvUsd = 0;
    let blockedVolumeUsd = 0;
    let reviewVolumeUsd = 0;
    let confirmedFraudBlockedUsd = 0;
    let falseDeclineUsd = 0;
    let tp = 0;
    let fp = 0;
    let tn = 0;
    let fn = 0;
    const latencies: number[] = [];

    for (const r of rows) {
      totalGmvUsd += r.amount;
      decisions[r.decision] = (decisions[r.decision] ?? 0) + 1;
      latencies.push(r.latency_ms);
      if (r.decision === 'BLOCK') blockedVolumeUsd += r.amount;
      if (r.decision === 'REVIEW') reviewVolumeUsd += r.amount;

      const flagged = r.decision === 'BLOCK' || r.decision === 'REVIEW';
      if (r.ground_truth === 'CONFIRMED_FRAUD') {
        if (flagged) {
          tp++;
          confirmedFraudBlockedUsd += r.amount;
        } else {
          fn++;
        }
      } else if (r.ground_truth === 'LEGITIMATE') {
        if (flagged) {
          fp++;
          falseDeclineUsd += r.amount;
        } else {
          tn++;
        }
      }
    }

    const precision = tp + fp > 0 ? Math.round((tp / (tp + fp)) * 1000) / 1000 : 1;
    const recall = tp + fn > 0 ? Math.round((tp / (tp + fn)) * 1000) / 1000 : 1;
    const fpr = fp + tn > 0 ? Math.round((fp / (fp + tn)) * 10000) / 10000 : 0;

    latencies.sort((a, b) => a - b);
    const pct = (p: number): number => {
      if (latencies.length === 0) return 0;
      const idx = Math.min(latencies.length - 1, Math.floor(p * latencies.length));
      return Math.round(latencies[idx] * 1000) / 1000;
    };
    const avgLat =
      latencies.length > 0 ? Math.round((latencies.reduce((s, v) => s + v, 0) / latencies.length) * 1000) / 1000 : 0;

    const bucketCount = 14;
    const timeline: OverviewMetrics['timeline'] = [];
    if (rows.length > 0) {
      const minTs = rows[0].timestamp;
      const maxTs = Math.max(rows[rows.length - 1].timestamp, minTs + 1000);
      const span = (maxTs - minTs) / bucketCount;

      for (let b = 0; b < bucketCount; b++) {
        const bStart = minTs + b * span;
        const bEnd = b === bucketCount - 1 ? maxTs + 1 : minTs + (b + 1) * span;
        let total = 0;
        let blocked = 0;
        let reviewed = 0;
        let challenged = 0;
        let approved = 0;
        let volumeUsd = 0;
        let scoreSum = 0;

        for (const r of rows) {
          if (r.timestamp >= bStart && r.timestamp < bEnd) {
            total++;
            volumeUsd += r.amount;
            scoreSum += r.ml_score;
            if (r.decision === 'BLOCK') blocked++;
            else if (r.decision === 'REVIEW') reviewed++;
            else if (r.decision === 'CHALLENGE_3DS') challenged++;
            else approved++;
          }
        }

        const dt = new Date(bStart);
        const label = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
        timeline.push({
          bucketLabel: label,
          total,
          blocked,
          reviewed,
          challenged,
          approved,
          volumeUsd: Math.round(volumeUsd * 100) / 100,
          avgScore: total > 0 ? Math.round((scoreSum / total) * 10) / 10 : 0,
        });
      }
    }

    const openCases = (this.db.prepare("SELECT COUNT(*) as c FROM cases WHERE status = 'OPEN'").get() as { c: number }).c;
    const rules = this.listRules();
    const graphStats = this.engine.graph.getStats();
    const activeRings = this.engine.graph.discoverFraudRings(50).filter((r) => r.severity === 'CRITICAL' || r.severity === 'HIGH').length;
    const models = this.listModels(true);
    const champ = models.find((m) => m.role === 'CHAMPION');

    return {
      totalTransactions: rows.length,
      totalGmvUsd: Math.round(totalGmvUsd * 100) / 100,
      blockedVolumeUsd: Math.round(blockedVolumeUsd * 100) / 100,
      reviewVolumeUsd: Math.round(reviewVolumeUsd * 100) / 100,
      confirmedFraudBlockedUsd: Math.round(confirmedFraudBlockedUsd * 100) / 100,
      falseDeclineUsd: Math.round(falseDeclineUsd * 100) / 100,
      precision,
      recall,
      fpr,
      openCases,
      activeRules: rules.filter((r) => r.mode === 'ACTIVE').length,
      shadowRules: rules.filter((r) => r.mode === 'SHADOW').length,
      championVersion: champ?.version ?? 'v2.0-calibrated',
      championAuc: champ?.metrics.aucRoc ?? 0.95,
      latencyMs: { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), avg: avgLat },
      decisions,
      graphStats: { ...graphStats, activeRings },
      timeline,
      thresholds: this.getThresholds(),
    };
  }
}
