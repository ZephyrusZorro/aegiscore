import type { TransactionInput, VelocityFeatures } from './types.js';

interface AccountEvent {
  ts: number;
  amount: number;
  cardHash: string;
  deviceId: string;
  beneficiaryId: string;
  isDecline: boolean;
}

interface EntityAccountEvent {
  ts: number;
  accountId: string;
  amount: number;
}

const MS_1M = 60_000;
const MS_10M = 10 * 60_000;
const MS_1H = 60 * 60_000;
const MS_24H = 24 * 60 * 60_000;

/**
 * Exact Sliding-Window Velocity & Cardinality Engine.
 * Tracks rolling 1m / 10m / 1h / 24h transaction counts, USD volume,
 * device/IP account sharing cardinality, card-testing probes, CTR structuring bands,
 * and AML beneficiary fan-in.
 */
export class VelocityEngine {
  private readonly accountEvents = new Map<string, AccountEvent[]>();
  private readonly deviceEvents = new Map<string, EntityAccountEvent[]>();
  private readonly ipEvents = new Map<string, EntityAccountEvent[]>();
  private readonly beneficiaryEvents = new Map<string, EntityAccountEvent[]>();
  private readonly accountBeneficiaries = new Map<string, Set<string>>();

  private prune<T extends { ts: number }>(list: T[], now: number): T[] {
    const cutoff = now - MS_24H;
    let firstValid = 0;
    while (firstValid < list.length && list[firstValid].ts < cutoff) {
      firstValid++;
    }
    return firstValid > 0 ? list.slice(firstValid) : list;
  }

  public evaluate(input: TransactionInput, timestamp: number): VelocityFeatures {
    const accList = this.accountEvents.get(input.accountId) ?? [];
    const devList = this.deviceEvents.get(input.deviceId) ?? [];
    const ipList = this.ipEvents.get(input.ipAddress) ?? [];
    const benList = this.beneficiaryEvents.get(input.beneficiaryId) ?? [];

    let tx1m = 0;
    let tx10m = 0;
    let tx1h = 0;
    let tx24h = 0;
    let volume1h = 0;
    let volume24h = 0;
    let smallProbeCount10m = 0;
    let structuringCount24h = 0;
    let declines1h = 0;

    const cards24h = new Set<string>([input.cardHash]);
    const devices24h = new Set<string>([input.deviceId]);

    for (const ev of accList) {
      const age = timestamp - ev.ts;
      if (age < 0 || age > MS_24H) continue;
      tx24h++;
      volume24h += ev.amount;
      cards24h.add(ev.cardHash);
      devices24h.add(ev.deviceId);
      if (ev.amount >= 8000 && ev.amount <= 9999.99) {
        structuringCount24h++;
      }
      if (age <= MS_1H) {
        tx1h++;
        volume1h += ev.amount;
        if (ev.isDecline) declines1h++;
      }
      if (age <= MS_10M) {
        tx10m++;
        if (ev.amount <= 5) smallProbeCount10m++;
      }
      if (age <= MS_1M) {
        tx1m++;
      }
    }

    // Include current transaction in structuring / probe awareness
    if (input.amount >= 8000 && input.amount <= 9999.99) {
      structuringCount24h++;
    }
    if (input.amount <= 5) {
      smallProbeCount10m++;
    }

    const accountsOnDevice = new Set<string>([input.accountId]);
    for (const ev of devList) {
      const age = timestamp - ev.ts;
      if (age >= 0 && age <= MS_24H) {
        accountsOnDevice.add(ev.accountId);
      }
    }

    const accountsOnIp = new Set<string>([input.accountId]);
    for (const ev of ipList) {
      const age = timestamp - ev.ts;
      if (age >= 0 && age <= MS_24H) {
        accountsOnIp.add(ev.accountId);
      }
    }

    const fanInAccounts = new Set<string>([input.accountId]);
    let beneficiaryVolume24h = input.amount;
    for (const ev of benList) {
      const age = timestamp - ev.ts;
      if (age >= 0 && age <= MS_24H) {
        fanInAccounts.add(ev.accountId);
        beneficiaryVolume24h += ev.amount;
      }
    }

    const seenBens = this.accountBeneficiaries.get(input.accountId);
    const isNewBeneficiaryForAccount = !seenBens || !seenBens.has(input.beneficiaryId);

    return {
      tx1m,
      tx10m,
      tx1h,
      tx24h,
      volume1h: Math.round(volume1h * 100) / 100,
      volume24h: Math.round(volume24h * 100) / 100,
      distinctCards24h: cards24h.size,
      distinctDevices24h: devices24h.size,
      distinctAccountsOnDevice24h: accountsOnDevice.size,
      distinctAccountsOnIp24h: accountsOnIp.size,
      smallProbeCount10m,
      structuringCount24h,
      declines1h,
      beneficiaryFanIn24h: fanInAccounts.size,
      beneficiaryVolume24h: Math.round(beneficiaryVolume24h * 100) / 100,
      isNewBeneficiaryForAccount,
    };
  }

  public record(input: TransactionInput, timestamp: number, wasBlockedOrDeclined: boolean): void {
    const accList = this.prune(this.accountEvents.get(input.accountId) ?? [], timestamp);
    accList.push({
      ts: timestamp,
      amount: input.amount,
      cardHash: input.cardHash,
      deviceId: input.deviceId,
      beneficiaryId: input.beneficiaryId,
      isDecline: wasBlockedOrDeclined || Boolean(input.isPriorDecline),
    });
    this.accountEvents.set(input.accountId, accList);

    const devList = this.prune(this.deviceEvents.get(input.deviceId) ?? [], timestamp);
    devList.push({ ts: timestamp, accountId: input.accountId, amount: input.amount });
    this.deviceEvents.set(input.deviceId, devList);

    const ipList = this.prune(this.ipEvents.get(input.ipAddress) ?? [], timestamp);
    ipList.push({ ts: timestamp, accountId: input.accountId, amount: input.amount });
    this.ipEvents.set(input.ipAddress, ipList);

    const benList = this.prune(this.beneficiaryEvents.get(input.beneficiaryId) ?? [], timestamp);
    benList.push({ ts: timestamp, accountId: input.accountId, amount: input.amount });
    this.beneficiaryEvents.set(input.beneficiaryId, benList);

    let bens = this.accountBeneficiaries.get(input.accountId);
    if (!bens) {
      bens = new Set<string>();
      this.accountBeneficiaries.set(input.accountId, bens);
    }
    bens.add(input.beneficiaryId);
  }

  public clear(): void {
    this.accountEvents.clear();
    this.deviceEvents.clear();
    this.ipEvents.clear();
    this.beneficiaryEvents.clear();
    this.accountBeneficiaries.clear();
  }
}
