import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApp } from '../src/api/app.js';
import { AegisStore } from '../src/db/store.js';
import { TokenBucketRateLimiter } from '../src/engine/auth.js';
import { EntityGraphEngine } from '../src/engine/graph.js';
import { signWebhookPayload, verifyWebhookSignature } from '../src/engine/webhooks.js';
import { seedInitialDataset } from '../src/sim/simulator.js';

describe('V2 Personalized PageRank Contagion & Shortest Fraud Path', () => {
  it('propagates risk scores through multi-hop mule chains and returns exact shortest path', () => {
    const graph = new EntityGraphEngine();
    const t0 = 1_750_000_000_000;
    const mk = (acc: string, dev: string, ben: string) => ({
      timestamp: t0,
      accountId: acc,
      accountAgeDays: 10,
      amount: 3200,
      currency: 'USD',
      merchantId: 'M1',
      merchantName: 'Wire',
      mcc: '4829',
      paymentMethod: 'WIRE' as const,
      cardHash: `C-${acc}`,
      cardCountry: 'US',
      deviceId: dev,
      ipAddress: `10.0.0.${acc.slice(-1)}`,
      geo: { lat: 40.7, lon: -74.0, country: 'US', city: 'New York' },
      beneficiaryId: ben,
    });

    graph.recordTransaction(mk('ACC-1', 'DEV-1', 'BEN-A'), t0);
    graph.recordTransaction(mk('ACC-2', 'DEV-1', 'BEN-B'), t0 + 1000);
    graph.recordTransaction(mk('ACC-3', 'DEV-3', 'BEN-B'), t0 + 2000);
    graph.setEntityFraudStatus('account', 'ACC-1', true);

    const eval2 = graph.evaluate(mk('ACC-2', 'DEV-1', 'BEN-B'));
    assert.equal(eval2.fraudHops, 1);
    assert.ok(eval2.pagerankRisk > 0.25, `Expected diffused PageRank risk > 0.25, got ${eval2.pagerankRisk}`);
    assert.ok(eval2.shortestFraudPath.length >= 2);
    assert.equal(eval2.shortestFraudPath[eval2.shortestFraudPath.length - 1], 'account:ACC-1');

    const sg = graph.getSubgraph('account', 'ACC-2', 2);
    assert.ok(sg.shortestFraudPath.includes('account:ACC-1'));
    assert.ok(sg.nodes.every((n) => typeof n.pagerankRisk === 'number'));
  });
});

describe('V2 HMAC-SHA256 Webhook Signatures & Token-Bucket Rate Limiter', () => {
  it('verifies valid signatures and rejects tampered payloads', () => {
    const secret = 'whsec_test_secret_12345';
    const ts = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ event: 'TX_BLOCKED', amount: 5000 });
    const sig = signWebhookPayload(secret, ts, body);

    assert.equal(verifyWebhookSignature(secret, sig, body), true);
    assert.equal(verifyWebhookSignature(secret, sig, body + ' '), false);
    assert.equal(verifyWebhookSignature('wrong_secret', sig, body), false);
  });

  it('enforces token bucket limit and rejects burst overflow', () => {
    const rl = new TokenBucketRateLimiter();
    for (let i = 0; i < 5; i++) {
      assert.equal(rl.consume('k1', 5).allowed, true);
    }
    const denied = rl.consume('k1', 5);
    assert.equal(denied.allowed, false);
    assert.equal(denied.remaining, 0);
  });
});

describe('V2 Full End-to-End API: ML Training, Champion Promotion, Webhooks, API Keys, Batch, SAR & Geo', () => {
  it('trains challenger SGD model, promotes it, enforces API key auth/rate limits, exports CSV & SAR', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegiscore-v2-'));
    const dbPath = path.join(tmpDir, 'v2.db');
    const store = new AegisStore(dbPath);
    seedInitialDataset(store);

    const { app, stopStreamLoop } = createApp(store);
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. Train real Challenger ML model via SGD
      const trainRes = await fetch(`${baseUrl}/v1/models/train`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'SGD Challenger Test', epochs: 40, learningRate: 0.08 }),
      });
      assert.equal(trainRes.status, 201);
      const trainJson = (await trainRes.json()) as {
        model: { id: string; role: string; metrics: { aucRoc: number; rocCurve: unknown[] } };
      };
      assert.equal(trainJson.model.role, 'CHALLENGER');
      assert.ok(trainJson.model.metrics.aucRoc > 0.7, `Expected AUC > 0.7, got ${trainJson.model.metrics.aucRoc}`);
      assert.ok(trainJson.model.metrics.rocCurve.length >= 10);

      // 2. Promote Challenger -> Champion
      const promRes = await fetch(`${baseUrl}/v1/models/${trainJson.model.id}/promote`, { method: 'POST' });
      assert.equal(promRes.status, 200);

      // 3. Create Scoped API Key & test auth + rate limit headers
      const keyRes = await fetch(`${baseUrl}/v1/apikeys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Checkout Key',
          env: 'test',
          scopes: ['evaluate:write', 'read:all'],
          rateLimitPerMin: 120,
        }),
      });
      assert.equal(keyRes.status, 201);
      const keyJson = (await keyRes.json()) as { rawKey: string; record: { id: string } };
      assert.ok(keyJson.rawKey.startsWith('sk_test_'));

      // Invalid API key must return 401
      const badAuth = await fetch(`${baseUrl}/v1/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': 'sk_test_invalid' },
        body: JSON.stringify({}),
      });
      assert.equal(badAuth.status, 401);

      // Valid API key on batch evaluation
      const batchRes = await fetch(`${baseUrl}/v1/evaluate/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': keyJson.rawKey },
        body: JSON.stringify({
          transactions: [
            {
              accountId: 'ACC-BATCH-1',
              accountAgeDays: 400,
              amount: 85,
              currency: 'USD',
              merchantName: 'Blue Bottle Coffee',
              mcc: '5814',
              paymentMethod: 'CARD',
              deviceId: 'DEV-B1',
              ipAddress: '198.51.100.1',
              geo: { lat: 37.77, lon: -122.41, country: 'US', city: 'San Francisco' },
              beneficiaryId: 'BEN-COFFEE',
            },
            {
              accountId: 'ACC-BATCH-2',
              accountAgeDays: 2,
              amount: 9500,
              currency: 'USD',
              merchantName: 'Offshore Crypto Exit',
              mcc: '6051',
              paymentMethod: 'CRYPTO_ONRAMP',
              deviceId: 'DEV-SHARED-RING-ALPHA',
              ipAddress: '185.199.44.12',
              geo: { lat: 25.2, lon: 55.27, country: 'AE', city: 'Dubai' },
              beneficiaryId: 'BEN-RING-ALPHA-EXIT',
            },
          ],
        }),
      });
      assert.equal(batchRes.status, 200);
      assert.ok(batchRes.headers.get('x-ratelimit-remaining'));
      const batchJson = (await batchRes.json()) as { processed: number; decisions: { BLOCK: number } };
      assert.equal(batchJson.processed, 2);
      assert.ok(batchJson.decisions.BLOCK >= 1);

      // 4. Geo Telemetry (points + impossible travel flight arcs)
      const geoRes = await fetch(`${baseUrl}/v1/geo/telemetry`);
      assert.equal(geoRes.status, 200);
      const geoJson = (await geoRes.json()) as { points: unknown[]; arcs: Array<{ impossibleTravel: boolean }> };
      assert.ok(geoJson.points.length >= 100);
      assert.ok(geoJson.arcs.some((a) => a.impossibleTravel));

      // 5. FinCEN SAR Dossier Export
      const casesJson = (await (await fetch(`${baseUrl}/v1/cases?status=ALL`)).json()) as { cases: Array<{ id: string }> };
      assert.ok(casesJson.cases.length > 0);
      const sarRes = await fetch(`${baseUrl}/v1/cases/${casesJson.cases[0].id}/sar`);
      assert.equal(sarRes.status, 200);
      const sarJson = (await sarRes.json()) as { filingId: string; narrative: string; auditIntegrityProof: { valid: boolean } };
      assert.ok(sarJson.filingId.startsWith('SAR-'));
      assert.ok(sarJson.narrative.length > 80);
      assert.equal(sarJson.auditIntegrityProof.valid, true);

      // 6. Webhooks delivery log & CSV export & Global Search
      const whRes = await fetch(`${baseUrl}/v1/webhooks`);
      assert.equal(whRes.status, 200);
      const whJson = (await whRes.json()) as { endpoints: unknown[]; deliveries: Array<{ status: string }> };
      assert.ok(whJson.endpoints.length >= 1);
      assert.ok(whJson.deliveries.some((d) => d.status === 'DELIVERED'));

      const csvRes = await fetch(`${baseUrl}/v1/transactions/export/csv`);
      assert.equal(csvRes.status, 200);
      const csvText = await csvRes.text();
      assert.ok(csvText.startsWith('id,timestamp_iso,account_id'));

      const searchRes = await fetch(`${baseUrl}/v1/search?q=ALPHA`);
      assert.equal(searchRes.status, 200);
      const searchJson = (await searchRes.json()) as { entities: unknown[]; transactions: unknown[] };
      assert.ok(searchJson.entities.length > 0);

      // Audit chain remains cryptographically intact after all mutations
      const verify = store.verifyAuditIntegrity();
      assert.equal(verify.valid, true);
    } finally {
      stopStreamLoop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
