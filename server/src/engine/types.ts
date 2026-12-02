export type DecisionAction = 'APPROVE' | 'CHALLENGE_3DS' | 'REVIEW' | 'BLOCK';

export type RuleMode = 'ACTIVE' | 'SHADOW' | 'DISABLED';

export type EntityType = 'account' | 'device' | 'ip' | 'card' | 'beneficiary';

export type GroundTruthLabel = 'UNKNOWN' | 'CONFIRMED_FRAUD' | 'LEGITIMATE';

export type CaseStatus = 'OPEN' | 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE' | 'ESCALATED';

export interface GeoPoint {
  lat: number;
  lon: number;
  country: string;
  city: string;
}

export interface TransactionInput {
  id?: string;
  timestamp?: number; // unix ms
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
  isPriorDecline?: boolean;
  scenarioTag?: string;
  groundTruth?: GroundTruthLabel;
}

export interface KinematicsFeatures {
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
}

export interface VelocityFeatures {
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
  smallProbeCount10m: number; // <= $5 card-testing probes
  structuringCount24h: number; // $8,000-$9,999 CTR avoidance band
  declines1h: number;
  beneficiaryFanIn24h: number; // distinct accounts paying same beneficiary
  beneficiaryVolume24h: number;
  isNewBeneficiaryForAccount: boolean;
}

export interface BehavioralStatsFeatures {
  priorTxCount: number;
  meanAmount: number;
  stdAmount: number;
  amountZScore: number;
  isNightHourUtc: boolean;
}

export interface GraphFeatures {
  fraudHops: number; // 0 = direct confirmed fraud entity, 1 = 1-hop shared, 2 = 2-hop, 99 = none
  pagerankRisk: number; // 0..1 Personalized PageRank diffused fraud risk
  componentSize: number;
  componentAccounts: number;
  componentConfirmedFrauds: number;
  ringRiskDensity: number; // 0..1
  sharedEntityLinks: number;
  nearestFraudEntity: string | null;
  shortestFraudPath: string[];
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
  kinematics: KinematicsFeatures;
  velocity: VelocityFeatures;
  stats: BehavioralStatsFeatures;
  graph: GraphFeatures;
}

export interface FeatureContribution {
  feature: string;
  label: string;
  rawValue: number | boolean | string;
  logOddsDelta: number;
  scoreImpact: number; // approximate point contribution to 0-100 score
  direction: 'RISK' | 'SAFE';
}

export interface ModelScoreResult {
  score: number; // 0..100 calibrated probability * 100
  rawLogOdds: number;
  baseScore: number;
  contributions: FeatureContribution[];
}

export interface RiskRule {
  id: string;
  name: string;
  description: string;
  expression: string;
  action: DecisionAction;
  mode: RuleMode;
  priority: number; // lower runs first
  createdAt: number;
  updatedAt: number;
}

export interface RuleMatch {
  ruleId: string;
  ruleName: string;
  action: DecisionAction;
  mode: RuleMode;
  expression: string;
}

export interface DecisionThresholds {
  challenge: number;
  review: number;
  block: number;
}

export interface EvaluatedTransaction {
  id: string;
  timestamp: number;
  input: TransactionInput;
  features: FeatureSnapshot;
  ml: ModelScoreResult;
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

export interface BacktestRequest {
  candidateExpression?: string;
  candidateAction?: DecisionAction;
  thresholds?: DecisionThresholds;
  disableRuleIds?: string[];
  falseDeclineCostRatio?: number; // default 0.15 (margin + LTV impact)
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

export interface BacktestFlip {
  txId: string;
  timestamp: number;
  accountId: string;
  amount: number;
  merchantName: string;
  groundTruth: GroundTruthLabel;
  mlScore: number;
  baselineDecision: DecisionAction;
  candidateDecision: DecisionAction;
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
  flips: BacktestFlip[];
  candidateRuleHits: number;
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
