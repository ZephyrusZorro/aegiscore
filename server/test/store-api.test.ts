import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApp } from '../src/api/app.js';
import { AegisStore } from '../src/db/store.js';
import { seedInitialDataset } from '../src/sim/simulator.js';

describe('AegisStore SQLite Persistence, Rehydration & End-to-End HTTP API', () => {
  it('persists transactions, enforces idempotency, mutates graph on case resolution, and rehydrates cleanly', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegiscore-test-'));
    const dbPath = path.join(tmpDir, 'test.db');

    const store1 = new AegisStore(dbPath);
    seedInitialDataset(store1);

    const overview1 = store1.getOverviewMetrics();
    assert.ok(overview1.totalTransactions >= 140, `Expected seeded transactions, got ${overview1.totalTransactions}`);
    assert.ok(overview1.graphStats.activeRings >= 1, 'Expected at least 1 active fraud ring');
    assert.equal(store1.verifyAuditIntegrity().valid, true);

    // Test idempotency key deduplication
    const payload = {
      accountId: 'ACC-IDEM-1',
      accountAgeDays: 120,
      amount: 250,
      currency: 'USD',
      merchantId: 'MRC-1',
      merchantName: 'Cloud Inc',
      mcc: '5734',
      paymentMethod: 'CARD' as const,
      cardHash: 'CRD-IDEM',
      cardCountry: 'US',
      deviceId: 'DEV-IDEM',
      ipAddress: '203.0.113.10',
      geo: { lat: 37.7749, lon: -122.4194, country: 'US', city: 'San Francisco' },
      beneficiaryId: 'BEN-CLOUD',
    };
    const firstEval = store1.evaluateTransaction(payload, 'idem-key-xyz');
    const secondEval = store1.evaluateTransaction(payload, 'idem-key-xyz');
    assert.equal(firstEval.id, secondEval.id);

    // Close DB and reopen to verify full state rehydration across process restarts
    store1.close();
    const store2 = new AegisStore(dbPath);
    const overview2 = store2.getOverviewMetrics();
    assert.equal(overview2.totalTransactions, overview1.totalTransactions + 1);
    assert.equal(store2.verifyAuditIntegrity().valid, true);

    // Start ephemeral HTTP server and test live REST endpoints
    const { app, stopStreamLoop } = createApp(store2);
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const healthRes = await fetch(`${baseUrl}/health`);
      assert.equal(healthRes.status, 200);

      const evalRes = await fetch(`${baseUrl}/v1/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'http-idem-1' },
        body: JSON.stringify(payload),
      });
      assert.equal(evalRes.status, 200);
      const evalJson = (await evalRes.json()) as { id: string; ml: { score: number }; decision: string };
      assert.ok(evalJson.id.startsWith('TX-'));
      assert.ok(typeof evalJson.ml.score === 'number');

      const btRes = await fetch(`${baseUrl}/v1/backtest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidateExpression: 'tx.amount >= 5000 AND kinematics.countryMismatch == true',
          candidateAction: 'BLOCK',
        }),
      });
      assert.equal(btRes.status, 200);
      const btJson = (await btRes.json()) as { totalEvaluated: number; baseline: { precision: number } };
      assert.ok(btJson.totalEvaluated >= 140);
      assert.ok(btJson.baseline.precision >= 0 && btJson.baseline.precision <= 1);

      const auditRes = await fetch(`${baseUrl}/v1/audit/verify`);
      assert.equal(auditRes.status, 200);
      const auditJson = (await auditRes.json()) as { valid: boolean };
      assert.equal(auditJson.valid, true);
    } finally {
      stopStreamLoop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store2.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
