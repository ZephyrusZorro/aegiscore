import type { AegisStore } from '../db/store.js';
import type { EvaluatedTransaction, GeoPoint, TransactionInput } from '../engine/types.js';

interface CustomerPersona {
  accountId: string;
  accountAgeDays: number;
  homeGeo: GeoPoint;
  deviceId: string;
  ipAddress: string;
  cardHash: string;
  cardCountry: string;
  typicalAmount: number;
  favoriteMerchants: Array<{ id: string; name: string; mcc: string; beneficiaryId: string }>;
}

const CITIES: Record<string, GeoPoint> = {
  NYC: { lat: 40.7128, lon: -74.006, country: 'US', city: 'New York' },
  SFO: { lat: 37.7749, lon: -122.4194, country: 'US', city: 'San Francisco' },
  LON: { lat: 51.5074, lon: -0.1278, country: 'GB', city: 'London' },
  BER: { lat: 52.52, lon: 13.405, country: 'DE', city: 'Berlin' },
  SGP: { lat: 1.3521, lon: 103.8198, country: 'SG', city: 'Singapore' },
  TYO: { lat: 35.6762, lon: 139.6503, country: 'JP', city: 'Tokyo' },
  TOR: { lat: 43.6532, lon: -79.3832, country: 'CA', city: 'Toronto' },
  LOS: { lat: 6.5244, lon: 3.3792, country: 'NG', city: 'Lagos' },
  MOW: { lat: 55.7558, lon: 37.6173, country: 'RU', city: 'Moscow' },
  DXB: { lat: 25.2048, lon: 55.2708, country: 'AE', city: 'Dubai' },
};

const CLEAN_MERCHANTS = [
  { id: 'MRC-AWS', name: 'Amazon Web Services', mcc: '5734', beneficiaryId: 'BEN-AWS-CLOUD' },
  { id: 'MRC-WFM', name: 'Whole Foods Market', mcc: '5411', beneficiaryId: 'BEN-WHOLEFOODS' },
  { id: 'MRC-DLT', name: 'Delta Air Lines', mcc: '4511', beneficiaryId: 'BEN-DELTA-AIR' },
  { id: 'MRC-APL', name: 'Apple Store Online', mcc: '5732', beneficiaryId: 'BEN-APPLE-INC' },
  { id: 'MRC-STR', name: 'Stripe SaaS Billing', mcc: '7372', beneficiaryId: 'BEN-STRIPE-SAAS' },
  { id: 'MRC-UBR', name: 'Uber Technologies', mcc: '4121', beneficiaryId: 'BEN-UBER-TRIP' },
  { id: 'MRC-FIG', name: 'Figma Enterprise', mcc: '5734', beneficiaryId: 'BEN-FIGMA-INC' },
  { id: 'MRC-MAR', name: 'Marriott International', mcc: '7011', beneficiaryId: 'BEN-MARRIOTT' },
];

const PERSONAS: CustomerPersona[] = [
  {
    accountId: 'ACC-1001',
    accountAgeDays: 842,
    homeGeo: CITIES.NYC,
    deviceId: 'DEV-MAC-1001',
    ipAddress: '72.14.201.18',
    cardHash: 'CRD-4111-A101',
    cardCountry: 'US',
    typicalAmount: 185,
    favoriteMerchants: [CLEAN_MERCHANTS[0], CLEAN_MERCHANTS[1], CLEAN_MERCHANTS[4]],
  },
  {
    accountId: 'ACC-1002',
    accountAgeDays: 615,
    homeGeo: CITIES.SFO,
    deviceId: 'DEV-IPH-1002',
    ipAddress: '64.233.160.44',
    cardHash: 'CRD-4242-B202',
    cardCountry: 'US',
    typicalAmount: 320,
    favoriteMerchants: [CLEAN_MERCHANTS[3], CLEAN_MERCHANTS[5], CLEAN_MERCHANTS[6]],
  },
  {
    accountId: 'ACC-1003',
    accountAgeDays: 1120,
    homeGeo: CITIES.LON,
    deviceId: 'DEV-WIN-1003',
    ipAddress: '81.2.69.142',
    cardHash: 'CRD-5500-C303',
    cardCountry: 'GB',
    typicalAmount: 240,
    favoriteMerchants: [CLEAN_MERCHANTS[2], CLEAN_MERCHANTS[7], CLEAN_MERCHANTS[4]],
  },
  {
    accountId: 'ACC-1004',
    accountAgeDays: 490,
    homeGeo: CITIES.BER,
    deviceId: 'DEV-LNX-1004',
    ipAddress: '91.64.112.9',
    cardHash: 'CRD-5105-D404',
    cardCountry: 'DE',
    typicalAmount: 145,
    favoriteMerchants: [CLEAN_MERCHANTS[0], CLEAN_MERCHANTS[6], CLEAN_MERCHANTS[1]],
  },
  {
    accountId: 'ACC-1005',
    accountAgeDays: 730,
    homeGeo: CITIES.SGP,
    deviceId: 'DEV-IPH-1005',
    ipAddress: '118.200.88.21',
    cardHash: 'CRD-3782-E505',
    cardCountry: 'SG',
    typicalAmount: 410,
    favoriteMerchants: [CLEAN_MERCHANTS[2], CLEAN_MERCHANTS[3], CLEAN_MERCHANTS[7]],
  },
  {
    accountId: 'ACC-1006',
    accountAgeDays: 510,
    homeGeo: CITIES.TOR,
    deviceId: 'DEV-MAC-1006',
    ipAddress: '99.224.45.77',
    cardHash: 'CRD-4000-F606',
    cardCountry: 'CA',
    typicalAmount: 160,
    favoriteMerchants: [CLEAN_MERCHANTS[1], CLEAN_MERCHANTS[5], CLEAN_MERCHANTS[4]],
  },
  {
    accountId: 'ACC-1007',
    accountAgeDays: 940,
    homeGeo: CITIES.TYO,
    deviceId: 'DEV-AND-1007',
    ipAddress: '126.15.92.114',
    cardHash: 'CRD-3530-G707',
    cardCountry: 'JP',
    typicalAmount: 290,
    favoriteMerchants: [CLEAN_MERCHANTS[3], CLEAN_MERCHANTS[7], CLEAN_MERCHANTS[0]],
  },
  {
    accountId: 'ACC-1008',
    accountAgeDays: 410,
    homeGeo: CITIES.NYC,
    deviceId: 'DEV-IPH-1008',
    ipAddress: '74.125.19.83',
    cardHash: 'CRD-4532-H808',
    cardCountry: 'US',
    typicalAmount: 215,
    favoriteMerchants: [CLEAN_MERCHANTS[1], CLEAN_MERCHANTS[4], CLEAN_MERCHANTS[5]],
  },
];

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export type ScenarioType =
  | 'NORMAL_TRAFFIC'
  | 'CARD_TESTING'
  | 'IMPOSSIBLE_TRAVEL_ATO'
  | 'AML_MULE_RING'
  | 'SYNTHETIC_COLLUSION';

export function buildNormalTransaction(timestamp: number, persona?: CustomerPersona): TransactionInput {
  const p = persona ?? pick(PERSONAS);
  const m = pick(p.favoriteMerchants);
  const amount = Math.round(Math.max(12, p.typicalAmount * rand(0.55, 1.45)) * 100) / 100;
  return {
    timestamp,
    accountId: p.accountId,
    accountAgeDays: p.accountAgeDays,
    amount,
    currency: 'USD',
    merchantId: m.id,
    merchantName: m.name,
    mcc: m.mcc,
    paymentMethod: 'CARD',
    cardHash: p.cardHash,
    cardCountry: p.cardCountry,
    deviceId: p.deviceId,
    ipAddress: p.ipAddress,
    geo: p.homeGeo,
    beneficiaryId: m.beneficiaryId,
    groundTruth: 'LEGITIMATE',
    scenarioTag: 'NORMAL_TRAFFIC',
  };
}

export function runScenario(
  store: AegisStore,
  scenario: ScenarioType,
  baseTimestamp = Date.now()
): EvaluatedTransaction[] {
  const results: EvaluatedTransaction[] = [];

  if (scenario === 'NORMAL_TRAFFIC') {
    for (let i = 0; i < 6; i++) {
      const tx = buildNormalTransaction(baseTimestamp + i * 1500);
      results.push(store.evaluateTransaction(tx));
    }
    return results;
  }

  if (scenario === 'CARD_TESTING') {
    const suffix = String(Math.floor(rand(100, 999)));
    const botAccount = `ACC-BOT-${suffix}`;
    const botDevice = `DEV-HEADLESS-${suffix}`;
    const botIp = `185.220.101.${Math.floor(rand(10, 240))}`;
    // 5 rapid micro-probes ($1-$3) across rotated stolen cards, followed by a $2,490 liquidation attempt
    for (let i = 0; i < 5; i++) {
      results.push(
        store.evaluateTransaction({
          timestamp: baseTimestamp + i * 18_000,
          accountId: botAccount,
          accountAgeDays: 4,
          amount: Math.round(rand(1.0, 3.95) * 100) / 100,
          currency: 'USD',
          merchantId: 'MRC-DONATE',
          merchantName: 'QuickCheck Charity Probe',
          mcc: '8398',
          paymentMethod: 'CARD',
          cardHash: `CRD-STOLEN-${suffix}-${i}`,
          cardCountry: 'US',
          deviceId: botDevice,
          ipAddress: botIp,
          geo: CITIES.MOW,
          beneficiaryId: 'BEN-PROBE-GW',
          isPriorDecline: i < 3,
          groundTruth: 'CONFIRMED_FRAUD',
          scenarioTag: 'CARD_TESTING',
        })
      );
    }
    results.push(
      store.evaluateTransaction({
        timestamp: baseTimestamp + 110_000,
        accountId: botAccount,
        accountAgeDays: 4,
        amount: 2490.0,
        currency: 'USD',
        merchantId: 'MRC-GIFT',
        merchantName: 'Digital GiftCard Vault',
        mcc: '5967',
        paymentMethod: 'CARD',
        cardHash: `CRD-STOLEN-${suffix}-4`,
        cardCountry: 'US',
        deviceId: botDevice,
        ipAddress: botIp,
        geo: CITIES.MOW,
        beneficiaryId: `BEN-CASHOUT-${suffix}`,
        groundTruth: 'CONFIRMED_FRAUD',
        scenarioTag: 'CARD_TESTING',
      })
    );
    return results;
  }

  if (scenario === 'IMPOSSIBLE_TRAVEL_ATO') {
    const victim = pick(PERSONAS.slice(0, 4));
    // Step 1: Genuine transaction at home city
    results.push(store.evaluateTransaction(buildNormalTransaction(baseTimestamp - 600_000, victim)));
    // Step 2: 10 minutes later, attacker logs in from Lagos or Moscow on unknown device and wires $4,850 to crypto on-ramp
    const attackCity = victim.homeGeo.country === 'US' ? CITIES.LOS : CITIES.MOW;
    const attackSuffix = String(Math.floor(rand(10, 99)));
    results.push(
      store.evaluateTransaction({
        timestamp: baseTimestamp,
        accountId: victim.accountId,
        accountAgeDays: victim.accountAgeDays,
        amount: Math.round(rand(3600, 6200) * 100) / 100,
        currency: 'USD',
        merchantId: 'MRC-CRYPTX',
        merchantName: 'FastSwap Crypto On-Ramp',
        mcc: '6051',
        paymentMethod: 'CRYPTO_ONRAMP',
        cardHash: victim.cardHash,
        cardCountry: victim.cardCountry,
        deviceId: `DEV-ATO-PROXY-${attackSuffix}`,
        ipAddress: `41.190.2.${Math.floor(rand(20, 220))}`,
        geo: attackCity,
        beneficiaryId: `BEN-WALLET-0X${attackSuffix}F9`,
        groundTruth: 'CONFIRMED_FRAUD',
        scenarioTag: 'IMPOSSIBLE_TRAVEL_ATO',
      })
    );
    return results;
  }

  if (scenario === 'AML_MULE_RING') {
    const ringTag = String(Math.floor(rand(10, 99)));
    const sharedMuleBeneficiary = `BEN-OFFSHORE-MULE-${ringTag}`;
    const sharedDeviceA = `DEV-MULE-FARM-${ringTag}A`;
    const sharedIp = `194.26.135.${Math.floor(rand(10, 240))}`;

    // 4 coordinated mule accounts structuring $8,600 - $9,850 (just below $10k BSA CTR threshold!) into one offshore beneficiary
    for (let i = 1; i <= 4; i++) {
      results.push(
        store.evaluateTransaction({
          timestamp: baseTimestamp + i * 45_000,
          accountId: `ACC-MULE-${ringTag}-${i}`,
          accountAgeDays: Math.floor(rand(8, 28)),
          amount: Math.round(rand(8600, 9890) * 100) / 100,
          currency: 'USD',
          merchantId: 'MRC-WIRE-INTL',
          merchantName: 'Global Trade Settlement Wire',
          mcc: '4829',
          paymentMethod: 'WIRE',
          cardHash: `WIRE-IBAN-${ringTag}-${i}`,
          cardCountry: 'AE',
          deviceId: i <= 3 ? sharedDeviceA : `DEV-MULE-FARM-${ringTag}B`,
          ipAddress: sharedIp,
          geo: CITIES.DXB,
          beneficiaryId: sharedMuleBeneficiary,
          groundTruth: 'CONFIRMED_FRAUD',
          scenarioTag: 'AML_MULE_RING',
        })
      );
    }
    return results;
  }

  // SYNTHETIC_COLLUSION: Ring of newly minted synthetic identities sharing device + IP + cross-linked beneficiary
  const synTag = String(Math.floor(rand(10, 99)));
  const sharedDevice = `DEV-EMULATOR-${synTag}`;
  const sharedIp = `91.219.236.${Math.floor(rand(15, 230))}`;
  const sharedBen = `BEN-SHELL-LLC-${synTag}`;

  for (let i = 1; i <= 4; i++) {
    results.push(
      store.evaluateTransaction({
        timestamp: baseTimestamp + i * 30_000,
        accountId: `ACC-SYN-${synTag}-${i}`,
        accountAgeDays: Math.floor(rand(1, 9)),
        amount: Math.round(rand(1450, 3200) * 100) / 100,
        currency: 'USD',
        merchantId: 'MRC-B2B-INV',
        merchantName: 'Apex Shell Invoice Payout',
        mcc: '6051',
        paymentMethod: 'CRYPTO_ONRAMP',
        cardHash: `CRD-SYN-${synTag}-${i}`,
        cardCountry: 'US',
        deviceId: sharedDevice,
        ipAddress: sharedIp,
        geo: CITIES.NYC,
        beneficiaryId: sharedBen,
        groundTruth: 'CONFIRMED_FRAUD',
        scenarioTag: 'SYNTHETIC_COLLUSION',
      })
    );
  }

  return results;
}

/**
 * Seeds a realistic, chronological baseline dataset on first boot (only if DB is empty).
 * Every single seeded transaction runs through the real DecisionEngine pipeline — zero mocked outputs.
 */
export function seedInitialDataset(store: AegisStore): void {
  const existing = store.listTransactions({ limit: 1 }).total;
  if (existing > 0) return;

  const now = Date.now();
  const sixHoursAgo = now - 6 * 60 * 60 * 1000;

  // 1. Establish normal behavioral baselines for all 8 customer personas over 5 hours
  for (let i = 0; i < 96; i++) {
    const ts = sixHoursAgo + i * 185_000;
    const persona = PERSONAS[i % PERSONAS.length];
    store.evaluateTransaction(buildNormalTransaction(ts, persona));
  }

  // 2. Seed an earlier confirmed fraudster entity so 1-hop/2-hop graph contagion is demonstrated on real ring nodes
  const seedFraudRingTs = now - 95 * 60 * 1000;
  const seedFraudTx = store.evaluateTransaction({
    timestamp: seedFraudRingTs,
    accountId: 'ACC-RING-ALPHA-1',
    accountAgeDays: 5,
    amount: 4250,
    currency: 'USD',
    merchantId: 'MRC-CRYPTX',
    merchantName: 'FastSwap Crypto On-Ramp',
    mcc: '6051',
    paymentMethod: 'CRYPTO_ONRAMP',
    cardHash: 'CRD-RING-A1',
    cardCountry: 'US',
    deviceId: 'DEV-SHARED-RING-ALPHA',
    ipAddress: '185.199.44.12',
    geo: CITIES.DXB,
    beneficiaryId: 'BEN-RING-ALPHA-EXIT',
    groundTruth: 'CONFIRMED_FRAUD',
    scenarioTag: 'SYNTHETIC_COLLUSION',
  });
  // Analyst previously confirmed this fraud, poisoning the shared device & account
  store.setEntityLabel('account', 'ACC-RING-ALPHA-1', 'CONFIRMED_FRAUD', 'Chargeback confirmed (TC40/SAFE)', 'fraud-ops');
  store.setEntityLabel('device', 'DEV-SHARED-RING-ALPHA', 'CONFIRMED_FRAUD', 'Device linked to confirmed fraud ring Alpha', 'fraud-ops');

  // Linked mule accomplice accounts attempting transactions via shared device / beneficiary (triggers 1-hop contagion!)
  for (let k = 2; k <= 4; k++) {
    store.evaluateTransaction({
      timestamp: seedFraudRingTs + k * 90_000,
      accountId: `ACC-RING-ALPHA-${k}`,
      accountAgeDays: 7 + k,
      amount: Math.round((2100 + k * 640) * 100) / 100,
      currency: 'USD',
      merchantId: 'MRC-WIRE-INTL',
      merchantName: 'Global Trade Settlement Wire',
      mcc: '4829',
      paymentMethod: 'WIRE',
      cardHash: `CRD-RING-A${k}`,
      cardCountry: 'US',
      deviceId: k <= 3 ? 'DEV-SHARED-RING-ALPHA' : 'DEV-RING-ALPHA-AUX',
      ipAddress: '185.199.44.12',
      geo: CITIES.DXB,
      beneficiaryId: 'BEN-RING-ALPHA-EXIT',
      groundTruth: 'CONFIRMED_FRAUD',
      scenarioTag: 'SYNTHETIC_COLLUSION',
    });
  }

  // 3. Inject realistic recent attacks interspersed with legitimate traffic
  runScenario(store, 'CARD_TESTING', now - 52 * 60 * 1000);
  for (let i = 0; i < 14; i++) {
    store.evaluateTransaction(buildNormalTransaction(now - (48 - i) * 60 * 1000));
  }
  runScenario(store, 'IMPOSSIBLE_TRAVEL_ATO', now - 28 * 60 * 1000);
  for (let i = 0; i < 12; i++) {
    store.evaluateTransaction(buildNormalTransaction(now - (25 - i) * 60 * 1000));
  }
  runScenario(store, 'AML_MULE_RING', now - 12 * 60 * 1000);
  for (let i = 0; i < 10; i++) {
    store.evaluateTransaction(buildNormalTransaction(now - (8 - i * 0.7) * 60 * 1000));
  }

  // Resolve the earliest seed fraud case so the audit log + resolved cases show real history
  const firstCaseId = `CASE-${seedFraudTx.id.replace('TX-', '')}`;
  store.resolveCase(firstCaseId, 'CONFIRMED_FRAUD', 'Confirmed via Visa TC40 chargeback alert; ring device poisoned.', 'sarah.chen');
}
