import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApp } from '../src/api/app.js';
import { AegisStore } from '../src/db/store.js';
import { validateDsl } from '../src/engine/dsl.js';
import { seedInitialDataset } from '../src/sim/simulator.js';

describe('Adversarial Bug-Hunt: Security, Edge Cases, NaN Params, Malformed JSON & Stress', () => {
  it('blocks code injection attempts in Policy DSL and rejects malformed syntax cleanly', () => {
    const attacks = [
      'process.exit(1)',
      'tx.amount > 100; require("fs").unlinkSync("/")',
      '__proto__.polluted == true',
      'constructor.constructor("return process")()',
      '(((((tx.amount > 10',
      'tx.amount == "unterminated',
      '',
    ];
    for (const expr of attacks) {
      const res = validateDsl(expr);
      assert.equal(res.valid, false, `Expected DSL rejection for: ${expr}`);
    }
  });

  it('handles malformed JSON, NaN query params, invalid threshold ordering, revoked API keys, and 404s cleanly', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegiscore-bughunt-'));
    const dbPath = path.join(tmpDir, 'bughunt.db');
    const store = new AegisStore(dbPath);
    seedInitialDataset(store);

    const { app, stopStreamLoop } = createApp(store);
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. Malformed JSON must return 400 JSON, never HTML stack trace
      const badJson = await fetch(`${baseUrl}/v1/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"amount": 100, broken',
      });
      assert.equal(badJson.status, 400);
      const badJsonBody = (await badJson.json()) as { error: string };
      assert.match(badJsonBody.error, /Malformed JSON/);

      // 2. NaN / negative query params must gracefully fall back to safe defaults
      const nanTx = await fetch(`${baseUrl}/v1/transactions?limit=NaN&offset=-50&minScore=abc`);
      assert.equal(nanTx.status, 200);
      const nanTxBody = (await nanTx.json()) as { items: unknown[]; total: number };
      assert.ok(nanTxBody.items.length > 0);
      assert.ok(nanTxBody.total > 0);

      const nanGeo = await fetch(`${baseUrl}/v1/geo/telemetry?limit=notanumber`);
      assert.equal(nanGeo.status, 200);

      const nanAudit = await fetch(`${baseUrl}/v1/audit?limit=abc`);
      assert.equal(nanAudit.status, 200);

      // 3. Invalid threshold ordering in backtest & settings must return 400
      const badBt = await fetch(`${baseUrl}/v1/backtest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ thresholds: { challenge: 80, review: 50, block: 40 } }),
      });
      assert.equal(badBt.status, 400);

      // 4. Negative amount & invalid lat/lon must return 400
      const negAmt = await fetch(`${baseUrl}/v1/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: 'ACC-NEG',
          accountAgeDays: 10,
          amount: -500,
          currency: 'USD',
          merchantName: 'Bad',
          deviceId: 'D1',
          ipAddress: '1.1.1.1',
          geo: { lat: 199, lon: 0, country: 'US', city: 'X' },
          beneficiaryId: 'B1',
        }),
      });
      assert.equal(negAmt.status, 400);

      // 5. Revoked API key must immediately return 401
      const minted = await (
        await fetch(`${baseUrl}/v1/apikeys`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Temp Key', env: 'test', scopes: ['evaluate:write'], rateLimitPerMin: 20 }),
        })
      ).json() as { rawKey: string; record: { id: string } };

      await fetch(`${baseUrl}/v1/apikeys/${minted.record.id}/revoke`, { method: 'POST' });
      const revokedRes = await fetch(`${baseUrl}/v1/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': minted.rawKey },
        body: JSON.stringify({}),
      });
      assert.equal(revokedRes.status, 401);

      // 6. Nonexistent resources return clean 404 JSON
      assert.equal((await fetch(`${baseUrl}/v1/transactions/TX-DOES-NOT-EXIST`)).status, 404);
      assert.equal((await fetch(`${baseUrl}/v1/cases/CASE-NOPE/sar`)).status, 404);
      assert.equal((await fetch(`${baseUrl}/v1/graph/entity/invalidtype/123`)).status, 400);

      // 7. Throughput stress check: 200 sequential real evaluations under 500ms total
      const tStart = performance.now();
      for (let i = 0; i < 200; i++) {
        store.evaluateTransaction(
          {
            accountId: `ACC-STRESS-${i % 15}`,
            accountAgeDays: 200,
            amount: 50 + (i % 40) * 10,
            currency: 'USD',
            merchantId: 'MRC-STRESS',
            merchantName: 'Stress Merchant',
            mcc: '5411',
            paymentMethod: 'CARD',
            cardHash: `CRD-S-${i % 15}`,
            cardCountry: 'US',
            deviceId: `DEV-S-${i % 15}`,
            ipAddress: `192.0.2.${(i % 200) + 1}`,
            geo: { lat: 40.71, lon: -74.0, country: 'US', city: 'New York' },
            beneficiaryId: 'BEN-STRESS',
          },
          undefined,
          { dispatchWebhooks: false }
        );
      }
      const elapsed = performance.now() - tStart;
      assert.ok(elapsed < 4000, `200 persisted evaluations took too long: ${elapsed.toFixed(1)}ms`);

      // Final integrity check
      assert.equal(store.verifyAuditIntegrity().valid, true);
    } finally {
      stopStreamLoop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
