export type DecisionAction = 'APPROVE' | 'CHALLENGE_3DS' | 'REVIEW' | 'BLOCK';
export type RuleMode = 'ACTIVE' | 'SHADOW' | 'DISABLED';
export type EntityType = 'account' | 'device' | 'ip' | 'card' | 'beneficiary';
export type GroundTruthLabel = 'UNKNOWN' | 'CONFIRMED_FRAUD' | 'LEGITIMATE';
export type CaseStatus = 'OPEN' | 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE' | 'ESCALATED';
export type WebhookEventType = 'TX_BLOCKED' | 'TX_REVIEW' | 'CASE_RESOLVED' | 'MODEL_PROMOTED' | 'RING_CRITICAL';
export type ApiKeyScope = 'evaluate:write' | 'rules:write' | 'cases:write' | 'read:all';

export interface GeoPoint {
  lat: number;
  lon: number;
  country: string;
  city: string;
}

export interface TransactionInput {
  id?: string;
  timestamp?: number;
  accountId: string;
  accountAgeDays: number;
  amount: number;
  currency: string;
  merchantId: string;
  merchantName: string;
  mcc: string;
  paymentMethod: 'CARD' | 'WIRE' | 'ACH' | 'CRYPTO_ONRAMP' | 'WALLET';
  cardHash: string;
  cardCountry: string;
  deviceId: string;
  ipAddress: string;
  geo: GeoPoint;
  beneficiaryId: string;
  scenarioTag?: string;
  groundTruth?: GroundTruthLabel;
}

export interface FeatureContribution {
  feature: string;
  label: string;
  rawValue: number | boolean | string;
  logOddsDelta: number;
  scoreImpact: number;
  direction: 'RISK' | 'SAFE';
}

export interface FeatureSnapshot {
  tx: {
    amount: number;
    accountAgeDays: number;
    mcc: string;
    paymentMethod: string;
    country: string;
    cardCountry: string;
    currency: string;
  };
  kinematics: {
    hasPriorEvent: boolean;
    distanceKm: number;
    elapsedMinutes: number;
    speedKmh: number;
    impossibleTravel: boolean;
    countryMismatch: boolean;
    prevCity: string | null;
    prevCountry: string | null;
    prevLat: number | null;
    prevLon: number | null;
  };
  velocity: {
    tx1m: number;
    tx10m: number;
    tx1h: number;
    tx24h: number;
    volume1h: number;
    volume24h: number;
    distinctCards24h: number;
    distinctDevices24h: number;
    distinctAccountsOnDevice24h: number;
    distinctAccountsOnIp24h: number;
    smallProbeCount10m: number;
    structuringCount24h: number;
    declines1h: number;
    beneficiaryFanIn24h: number;
    beneficiaryVolume24h: number;
    isNewBeneficiaryForAccount: boolean;
  };
  stats: {
    priorTxCount: number;
    meanAmount: number;
    stdAmount: number;
    amountZScore: number;
    isNightHourUtc: boolean;
  };
  graph: {
    fraudHops: number;
    pagerankRisk: number;
    componentSize: number;
    componentAccounts: number;
    componentConfirmedFrauds: number;
    ringRiskDensity: number;
    sharedEntityLinks: number;
    nearestFraudEntity: string | null;
    shortestFraudPath: string[];
  };
}

export interface RuleMatch {
  ruleId: string;
  ruleName: string;
  action: DecisionAction;
  mode: RuleMode;
  expression: string;
}

export interface EvaluatedTransaction {
  id: string;
  timestamp: number;
  input: TransactionInput;
  features: FeatureSnapshot;
  ml: {
    score: number;
    rawLogOdds: number;
    baseScore: number;
    contributions: FeatureContribution[];
  };
  challengerScore?: number | null;
  modelVersion?: string;
  decision: DecisionAction;
  decisionSource: 'BLOCKLIST' | 'ALLOWLIST' | 'RULE' | 'ML_MODEL';
  matchedRules: RuleMatch[];
  shadowMatches: RuleMatch[];
  latencyMs: number;
  groundTruth: GroundTruthLabel;
  scenarioTag: string | null;
}

export interface DecisionThresholds {
  challenge: number;
  review: number;
  block: number;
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
  liveStreamRunning?: boolean;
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

export interface ModelArtifact {
  id: string;
  name: string;
  version: string;
  role: 'CHAMPION' | 'CHALLENGER' | 'ARCHIVED';
  intercept: number;
  weights: Record<string, number>;
  createdAt: number;
  trainedSamples: number;
  metrics: {
    aucRoc: number;
    prAuc: number;
    logLoss: number;
    brierScore: number;
    rocCurve: Array<{ fpr: number; tpr: number; threshold: number }>;
    scoreHistogram: Array<{ bin: string; fraud: number; legit: number }>;
  };
}

export interface RiskRule {
  id: string;
  name: string;
  description: string;
  expression: string;
  action: DecisionAction;
  mode: RuleMode;
  priority: number;
  createdAt: number;
  updatedAt: number;
}

export interface RuleStats {
  rule: RiskRule;
  totalHits: number;
  confirmedFraudHits: number;
  falsePositiveHits: number;
  precision: number | null;
}

export interface DslFieldSpec {
  path: string;
  type: 'number' | 'boolean' | 'string';
  description: string;
}

export interface FraudRingSummary {
  ringId: string;
  nodeCount: number;
  accountCount: number;
  confirmedFraudCount: number;
  totalVolume: number;
  riskDensity: number;
  accounts: string[];
  sharedDevices: string[];
  sharedIps: string[];
  sharedBeneficiaries: string[];
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
}

export interface GraphNodeDTO {
  id: string;
  type: EntityType;
  label: string;
  confirmedFraud: boolean;
  allowlisted: boolean;
  txCount: number;
  totalVolume: number;
  pagerankRisk: number;
  hopDistance?: number;
}

export interface GraphEdgeDTO {
  source: string;
  target: string;
  weight: number;
  totalVolume: number;
  lastSeen: number;
}

export interface SubgraphDTO {
  centerId: string;
  nodes: GraphNodeDTO[];
  edges: GraphEdgeDTO[];
  shortestFraudPath: string[];
}

export interface ConfusionMatrix {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  precision: number;
  recall: number;
  f1: number;
  fpr: number;
  fraudDollarsBlocked: number;
  fraudDollarsMissed: number;
  falseDeclineDollars: number;
  netFinancialImpact: number;
}

export interface BacktestResult {
  totalEvaluated: number;
  labeledCount: number;
  baseline: ConfusionMatrix;
  candidate: ConfusionMatrix;
  deltas: {
    precision: number;
    recall: number;
    f1: number;
    fpr: number;
    fraudDollarsBlocked: number;
    falseDeclineDollars: number;
    netFinancialImpact: number;
  };
  flipsCount: number;
  flips: Array<{
    txId: string;
    timestamp: number;
    accountId: string;
    amount: number;
    merchantName: string;
    groundTruth: GroundTruthLabel;
    mlScore: number;
    baselineDecision: DecisionAction;
    candidateDecision: DecisionAction;
  }>;
  candidateRuleHits: number;
}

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

export interface SarDossier {
  filingId: string;
  generatedAt: string;
  regulatoryFramework: string;
  caseSummary: CaseRecord;
  subjectAccount: string;
  suspiciousAmountUsd: number;
  narrative: string;
  transactionEvidence: EvaluatedTransaction;
  linkedFraudRing: FraudRingSummary | null;
  auditIntegrityProof: AuditVerificationResult;
}

export interface AuditEntry {
  id: number;
  timestamp: number;
  actor: string;
  action: string;
  entityRef: string;
  payload: Record<string, unknown>;
  prevHash: string;
  entryHash: string;
}

export interface AuditVerificationResult {
  valid: boolean;
  checkedCount: number;
  brokenAtId: number | null;
  headHash: string;
}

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

export interface ApiKeySummary {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiKeyScope[];
  rateLimitPerMin: number;
  revoked: boolean;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface GlobalSearchResult {
  transactions: EvaluatedTransaction[];
  entities: GraphNodeDTO[];
  rules: RiskRule[];
  cases: CaseRecord[];
}
