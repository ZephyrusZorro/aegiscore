import { createHash } from 'node:crypto';
import type { AuditEntry, AuditVerificationResult } from './types.js';

export const GENESIS_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

/**
 * Deterministic canonical JSON serialization (recursively sorted keys)
 * so cryptographic hashes are invariant to property insertion order.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((v) => canonicalJson(v)).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(obj[k])).join(',') + '}';
}

export function computeAuditHash(params: {
  prevHash: string;
  timestamp: number;
  actor: string;
  action: string;
  entityRef: string;
  payload: Record<string, unknown>;
}): string {
  const preimage = [
    params.prevHash,
    String(params.timestamp),
    params.actor,
    params.action,
    params.entityRef,
    canonicalJson(params.payload),
  ].join('|');

  return createHash('sha256').update(preimage).digest('hex');
}

/**
 * Walks an ordered sequence of audit ledger entries and verifies
 * that every link in the SHA-256 hash chain matches its recomputed hash.
 */
export function verifyAuditChain(entries: AuditEntry[]): AuditVerificationResult {
  let expectedPrev = GENESIS_HASH;
  let headHash = GENESIS_HASH;

  for (const entry of entries) {
    if (entry.prevHash !== expectedPrev) {
      return {
        valid: false,
        checkedCount: entries.length,
        brokenAtId: entry.id,
        headHash,
      };
    }

    const recomputed = computeAuditHash({
      prevHash: entry.prevHash,
      timestamp: entry.timestamp,
      actor: entry.actor,
      action: entry.action,
      entityRef: entry.entityRef,
      payload: entry.payload,
    });

    if (recomputed !== entry.entryHash) {
      return {
        valid: false,
        checkedCount: entries.length,
        brokenAtId: entry.id,
        headHash,
      };
    }

    expectedPrev = entry.entryHash;
    headHash = entry.entryHash;
  }

  return {
    valid: true,
    checkedCount: entries.length,
    brokenAtId: null,
    headHash,
  };
}
