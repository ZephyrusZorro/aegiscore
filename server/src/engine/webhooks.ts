import { createHmac, randomBytes, randomUUID } from 'node:crypto';

export type WebhookEventType = 'TX_BLOCKED' | 'TX_REVIEW' | 'CASE_RESOLVED' | 'MODEL_PROMOTED' | 'RING_CRITICAL';

export interface WebhookEndpoint {
  id: string;
  name: string;
  url: string;
  secret: string;
  events: WebhookEventType[];
  enabled: boolean;
  createdAt: number;
}

export interface WebhookDelivery {
  id: string;
  endpointId: string;
  endpointName: string;
  url: string;
  event: WebhookEventType;
  status: 'DELIVERED' | 'FAILED';
  httpStatus: number | null;
  latencyMs: number;
  attempts: number;
  signature: string;
  payload: Record<string, unknown>;
  errorMessage: string | null;
  createdAt: number;
}

export function signWebhookPayload(secret: string, timestampSec: number, rawBody: string): string {
  const sig = createHmac('sha256', secret).update(`${timestampSec}.${rawBody}`).digest('hex');
  return `t=${timestampSec},v1=${sig}`;
}

export function verifyWebhookSignature(
  secret: string,
  header: string,
  rawBody: string,
  toleranceSec = 300
): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const ts = Number(parts.t);
  const v1 = parts.v1;
  if (!ts || !v1) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  return expected === v1;
}

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(20).toString('hex')}`;
}

/**
 * Dispatches an HMAC-SHA256 signed JSON webhook with timeout and retry support.
 * For local internal sink URLs ("internal://sink"), executes cleanly in-process
 * without blocking or network dependency while still performing full cryptographic signing.
 */
export async function deliverWebhook(
  endpoint: WebhookEndpoint,
  event: WebhookEventType,
  payload: Record<string, unknown>
): Promise<WebhookDelivery> {
  const id = `WH-${randomUUID().slice(0, 10).toUpperCase()}`;
  const createdAt = Date.now();
  const timestampSec = Math.floor(createdAt / 1000);
  const bodyObj = { id, event, timestamp: createdAt, data: payload };
  const rawBody = JSON.stringify(bodyObj);
  const signature = signWebhookPayload(endpoint.secret, timestampSec, rawBody);

  const start = performance.now();

  // Internal test sink (verifies HMAC signature end-to-end with zero external network risk)
  if (endpoint.url.startsWith('internal://')) {
    const valid = verifyWebhookSignature(endpoint.secret, signature, rawBody);
    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    return {
      id,
      endpointId: endpoint.id,
      endpointName: endpoint.name,
      url: endpoint.url,
      event,
      status: valid ? 'DELIVERED' : 'FAILED',
      httpStatus: valid ? 200 : 401,
      latencyMs,
      attempts: 1,
      signature,
      payload: bodyObj,
      errorMessage: valid ? null : 'HMAC verification failed',
      createdAt,
    };
  }

  // Real HTTP delivery with up to 2 attempts and 2.5s timeout
  let lastStatus: number | null = null;
  let lastError: string | null = null;
  let attempts = 0;

  for (let i = 0; i < 2; i++) {
    attempts++;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      const res = await fetch(endpoint.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Aegis-Event': event,
          'X-Aegis-Delivery': id,
          'X-Aegis-Signature': signature,
        },
        body: rawBody,
        signal: controller.signal,
      });
      clearTimeout(timeout);
      lastStatus = res.status;
      if (res.ok) {
        const latencyMs = Math.round((performance.now() - start) * 100) / 100;
        return {
          id,
          endpointId: endpoint.id,
          endpointName: endpoint.name,
          url: endpoint.url,
          event,
          status: 'DELIVERED',
          httpStatus: res.status,
          latencyMs,
          attempts,
          signature,
          payload: bodyObj,
          errorMessage: null,
          createdAt,
        };
      }
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Network error';
    }
  }

  return {
    id,
    endpointId: endpoint.id,
    endpointName: endpoint.name,
    url: endpoint.url,
    event,
    status: 'FAILED',
    httpStatus: lastStatus,
    latencyMs: Math.round((performance.now() - start) * 100) / 100,
    attempts,
    signature,
    payload: bodyObj,
    errorMessage: lastError,
    createdAt,
  };
}
