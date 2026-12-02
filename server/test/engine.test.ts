import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeAuditHash, GENESIS_HASH, verifyAuditChain } from '../src/engine/audit.js';
import { runBacktest } from '../src/engine/backtest.js';
import { DecisionEngine, DEFAULT_THRESHOLDS } from '../src/engine/decision.js';
import { evaluateDsl, validateDsl } from '../src/engine/dsl.js';
import { EntityGraphEngine } from '../src/engine/graph.js';
import { haversineKm, KinematicsEngine } from '../src/engine/kinematics.js';
import { OnlineStatsEngine } from '../src/engine/onlineStats.js';
import { scoreFeatures } from '../src/engine/scorer.js';
import { VelocityEngine } from '../src/engine/velocity.js';
import type { AuditEntry, RiskRule, TransactionInput } from '../src/engine/types.js';

function baseTx(overrides: Partial<TransactionInput> = {}): TransactionInput {
  return {
    timestamp: 1_750_000_000_000,
    accountId: 'ACC-TEST-1',
    accountAgeDays: 500,
    amount: 120,
    currency: 'USD',
    merchantId: 'MRC-1',
    merchantName: 'Test Merchant',
    mcc: '5411',
    paymentMethod: 'CARD',
    cardHash: 'CRD-1111',
    cardCountry: 'US',
    deviceId: 'DEV-1',
    ipAddress: '10.0.0.1',
    geo: { lat: 40.7128, lon: -74.006, country: 'US', city: 'New York' },
    beneficiaryId: 'BEN-1',
    groundTruth: 'LEGITIMATE',
    ...overrides,
  };
}

describe('Safe Policy DSL Compiler & Evaluator', () => {
  it('evaluates nested boolean, comparison, IN, NOT IN, CONTAINS, and STARTS_WITH expressions', () => {
    const ctx = {
      tx: { amount: 4200, country: 'NG', paymentMethod: 'CRYPTO_ONRAMP', mcc: '6051' },
      velocity: { tx1h: 5, smallProbeCount10m: 0 },
      kinematics: { impossibleTravel: true, speedKmh: 6200 },
      graph: { fraudHops: 1 },
      ml: { score: 88.4 },
    };

    assert.equal(
      evaluateDsl('tx.amount > 1000 AND (kinematics.impossibleTravel == true OR graph.fraudHops <= 1)', ctx),
      true
    );
    assert.equal(evaluateDsl('tx.paymentMethod IN ["CRYPTO_ONRAMP", "WIRE"] AND NOT (tx.country == "US")', ctx), true);
    assert.equal(evaluateDsl('tx.country NOT IN ["US", "GB", "CA"]', ctx), true);
    assert.equal(evaluateDsl('tx.paymentMethod STARTS_WITH "CRYPTO" AND tx.paymentMethod CONTAINS "ONRAMP"', ctx), true);
    assert.equal(evaluateDsl('tx.amount < 100 OR velocity.tx1h > 10', ctx), false);
  });

  it('rejects unknown fields and syntax errors with exact position', () => {
    const unknown = validateDsl('tx.nonExistentField > 5');
    assert.equal(unknown.valid, false);
    assert.match(unknown.error ?? '', /Unknown field/);

    const syntax = validateDsl('tx.amount > 500 AND (velocity.tx1h >= 2');
    assert.equal(syntax.valid, false);
    assert.match(syntax.error ?? '', /Expected "\)"/);

    const valid = validateDsl('tx.amount >= 500 AND graph.fraudHops <= 2');
    assert.equal(valid.valid, true);
    assert.deepEqual(valid.referencedFields.sort(), ['graph.fraudHops', 'tx.amount']);
  });
});

describe('Haversine Geo-Kinematics Engine', () => {
  it('accurately computes NYC -> London distance (~5570 km) and flags impossible travel', () => {
    const nyc = { lat: 40.7128, lon: -74.006, country: 'US', city: 'New York' };
    const lon = { lat: 51.5074, lon: -0.1278, country: 'GB', city: 'London' };
    const dist = haversineKm(nyc, lon);
    assert.ok(dist > 5500 && dist < 5650, `Expected ~5570 km, got ${dist}`);

    const kin = new KinematicsEngine();
    const t0 = 1_750_000_000_000;
    const first = kin.evaluate('ACC-1', t0, nyc, 'US');
    assert.equal(first.impossibleTravel, false);
    kin.record('ACC-1', t0, nyc);

    // 15 minutes later in London -> ~22,280 km/h -> impossible travel!
    const second = kin.evaluate('ACC-1', t0 + 15 * 60_000, lon, 'US');
    assert.equal(second.impossibleTravel, true);
    assert.equal(second.countryMismatch, true);
    assert.ok(second.speedKmh > 20_000);

    // 9 hours later in London -> ~618 km/h -> feasible flight
    const feasible = kin.evaluate('ACC-1', t0 + 9 * 3600_000, lon, 'US');
    assert.equal(feasible.impossibleTravel, false);
  });
});

describe('Welford Online Behavioral Stats Engine', () => {
  it('computes accurate running mean, std, and detects high Z-score spend spike', () => {
    const stats = new OnlineStatsEngine();
    const t0 = 1_750_000_000_000;
    for (const amt of [100, 110, 95, 105, 100, 98, 102]) {
      stats.record('ACC-WELFORD', amt);
    }
    const normal = stats.evaluate('ACC-WELFORD', 108, t0);
    assert.ok(normal.amountZScore < 1.0);
    assert.ok(Math.abs(normal.meanAmount - 101.43) < 1);

    const spike = stats.evaluate('ACC-WELFORD', 3500, t0);
    assert.ok(spike.amountZScore > 20, `Expected strong Z-score spike, got ${spike.amountZScore}`);
  });
});

describe('Sliding-Window Velocity & Cardinality Engine', () => {
  it('detects card-testing micro-probes, shared device farms, and AML beneficiary fan-in', () => {
    const vel = new VelocityEngine();
    const t0 = 1_750_000_000_000;

    for (let i = 0; i < 4; i++) {
      const tx = baseTx({
        accountId: `ACC-MULE-${i}`,
        deviceId: 'DEV-SHARED',
        beneficiaryId: 'BEN-OFFSHORE',
        amount: 9200,
        timestamp: t0 + i * 30_000,
      });
      vel.record(tx, tx.timestamp!, false);
    }

    const next = baseTx({
      accountId: 'ACC-MULE-4',
      deviceId: 'DEV-SHARED',
      beneficiaryId: 'BEN-OFFSHORE',
      amount: 9500,
      timestamp: t0 + 180_000,
    });
    const feat = vel.evaluate(next, next.timestamp!);
    assert.equal(feat.distinctAccountsOnDevice24h, 5);
    assert.equal(feat.beneficiaryFanIn24h, 5);
    assert.ok(feat.beneficiaryVolume24h > 45_000);
  });
});

describe('Multi-Partite Entity Graph & Fraud Ring Contagion', () => {
  it('computes 0-hop, 1-hop, and 2-hop fraud contagion and discovers connected fraud rings', () => {
    const graph = new EntityGraphEngine();
    const t0 = 1_750_000_000_000;

    // Account A uses Device X; Account B shares Device X and wires to Beneficiary Y; Account C wires to Beneficiary Y
    graph.recordTransaction(baseTx({ accountId: 'ACC-A', deviceId: 'DEV-X', ipAddress: '1.1.1.1', cardHash: 'C1', beneficiaryId: 'BEN-A', paymentMethod: 'WIRE' }), t0);
    graph.recordTransaction(baseTx({ accountId: 'ACC-B', deviceId: 'DEV-X', ipAddress: '1.1.1.2', cardHash: 'C2', beneficiaryId: 'BEN-Y', paymentMethod: 'WIRE' }), t0 + 1000);
    graph.recordTransaction(baseTx({ accountId: 'ACC-C', deviceId: 'DEV-Z', ipAddress: '1.1.1.3', cardHash: 'C3', beneficiaryId: 'BEN-Y', paymentMethod: 'WIRE' }), t0 + 2000);

    // Confirm ACC-A as fraudulent
    graph.setEntityFraudStatus('account', 'ACC-A', true);

    // New tx from ACC-B using DEV-X -> 1-hop from ACC-A (via DEV-X)
    const evalB = graph.evaluate(baseTx({ accountId: 'ACC-B', deviceId: 'DEV-X', ipAddress: '1.1.1.2', cardHash: 'C2', beneficiaryId: 'BEN-Y' }));
    assert.equal(evalB.fraudHops, 1);

    // New tx from ACC-C using BEN-Y -> connected through BEN-Y -> ACC-B -> DEV-X -> ACC-A
    const rings = graph.discoverFraudRings(10);
    assert.equal(rings.length, 1);
    assert.equal(rings[0].accountCount, 3);
    assert.equal(rings[0].confirmedFraudCount, 1);
    assert.equal(rings[0].severity, 'CRITICAL');
  });
});

describe('Calibrated ML Scorer & Counterfactual Backtester', () => {
  it('maintains exact additive score attribution and computes counterfactual policy flips', () => {
    const engine = new DecisionEngine();
    const rules: RiskRule[] = [
      {
        id: 'R1',
        name: 'Impossible Travel',
        description: '',
        expression: 'kinematics.impossibleTravel == true',
        action: 'BLOCK',
        mode: 'ACTIVE',
        priority: 10,
        createdAt: 0,
        updatedAt: 0,
      },
    ];
    engine.setRules(rules);

    const history = [];
    const t0 = 1_750_000_000_000;
    for (let i = 0; i < 10; i++) {
      history.push(engine.evaluateAndRecord(baseTx({ timestamp: t0 + i * 600_000, amount: 110 + i * 5 }), `TX-N-${i}`));
    }

    // Verify exact attribution sum equals final score minus base score (within 0.5 rounding)
    const sample = history[5];
    const sumImpacts = sample.ml.contributions.reduce((s, c) => s + c.scoreImpact, 0);
    assert.ok(Math.abs(sample.ml.baseScore + sumImpacts - sample.ml.score) < 0.6);

    // Inject an obvious high-ticket fraud that baseline misses (not impossible travel, just high amount on new account)
    history.push(
      engine.evaluateAndRecord(
        baseTx({
          accountId: 'ACC-NEW-FRAUD',
          accountAgeDays: 2,
          amount: 4500,
          paymentMethod: 'CRYPTO_ONRAMP',
          mcc: '6051',
          deviceId: 'DEV-FRESH',
          ipAddress: '9.9.9.9',
          beneficiaryId: 'BEN-FRESH',
          groundTruth: 'CONFIRMED_FRAUD',
        }),
        'TX-FRAUD-1'
      )
    );

    const bt = runBacktest(history, rules, DEFAULT_THRESHOLDS, {
      candidateExpression: 'tx.accountAgeDays <= 5 AND tx.amount >= 3000 AND tx.paymentMethod == "CRYPTO_ONRAMP"',
      candidateAction: 'BLOCK',
    });

    assert.equal(bt.candidateRuleHits, 1);
    assert.ok(bt.candidate.fraudDollarsBlocked >= 4500);
    assert.ok(bt.candidate.recall >= bt.baseline.recall);
  });
});

describe('Cryptographic SHA-256 Audit Ledger', () => {
  it('validates intact hash chain and detects payload tampering', () => {
    const entries: AuditEntry[] = [];
    let prev = GENESIS_HASH;
    for (let i = 1; i <= 4; i++) {
      const timestamp = 1_750_000_000_000 + i * 1000;
      const payload = { step: i, detail: `event-${i}` };
      const entryHash = computeAuditHash({
        prevHash: prev,
        timestamp,
        actor: 'auditor',
        action: 'TEST_ACTION',
        entityRef: `REF-${i}`,
        payload,
      });
      entries.push({
        id: i,
        timestamp,
        actor: 'auditor',
        action: 'TEST_ACTION',
        entityRef: `REF-${i}`,
        payload,
        prevHash: prev,
        entryHash,
      });
      prev = entryHash;
    }

    const ok = verifyAuditChain(entries);
    assert.equal(ok.valid, true);
    assert.equal(ok.checkedCount, 4);

    // Tamper with entry #2 payload
    entries[1].payload = { step: 2, detail: 'TAMPERED' };
    const tampered = verifyAuditChain(entries);
    assert.equal(tampered.valid, false);
    assert.equal(tampered.brokenAtId, 2);
  });
});
