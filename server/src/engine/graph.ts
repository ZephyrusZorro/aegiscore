import type {
  EntityType,
  FraudRingSummary,
  GraphEdgeDTO,
  GraphFeatures,
  GraphNodeDTO,
  SubgraphDTO,
  TransactionInput,
} from './types.js';

interface InternalNode {
  id: string;
  type: EntityType;
  label: string;
  confirmedFraud: boolean;
  allowlisted: boolean;
  txCount: number;
  totalVolume: number;
  pagerankRisk: number;
  neighbors: Map<string, { weight: number; totalVolume: number; lastSeen: number }>;
}

const HIGH_RISK_MCCS = new Set(['6051', '7995', '4829', '5967', '6011', '6211']);

function isSuperNodeSafeBeneficiary(input: TransactionInput): boolean {
  // Super-node filtering: exclude low-risk retail card merchants (e.g. Whole Foods, AWS)
  // from collapsing unrelated consumers into false fraud rings; keep all transfer/high-risk payout beneficiaries.
  return input.paymentMethod !== 'CARD' || HIGH_RISK_MCCS.has(input.mcc);
}

export function makeEntityKey(type: EntityType, value: string): string {
  return `${type}:${value}`;
}

/**
 * Live Multi-Partite Entity Resolution & Fraud Ring Graph Engine (V2).
 * Connects Account <-> Device, IP, Card, and Transfer-Rail Beneficiary nodes.
 * Supports:
 *  - Real-time BFS shortest-hop distance & exact shortest path to nearest confirmed fraudster
 *  - Iterative Personalized PageRank Fraud Risk Diffusion (r^(t+1) = (1-alpha)*seed + alpha*D^-1*A*r^(t))
 *  - Super-node filtering to prevent retail mega-merchants from polluting rings
 *  - Connected Component discovery & Fraud Ring ranking
 *  - 2-hop / 3-hop subgraph extraction with shortest fraud path overlay
 */
export class EntityGraphEngine {
  private readonly nodes = new Map<string, InternalNode>();
  private pagerankDirty = true;

  private getOrCreate(type: EntityType, value: string): InternalNode {
    const id = makeEntityKey(type, value);
    let node = this.nodes.get(id);
    if (!node) {
      node = {
        id,
        type,
        label: value,
        confirmedFraud: false,
        allowlisted: false,
        txCount: 0,
        totalVolume: 0,
        pagerankRisk: 0,
        neighbors: new Map(),
      };
      this.nodes.set(id, node);
    }
    return node;
  }

  private link(a: InternalNode, b: InternalNode, amount: number, timestamp: number): void {
    const updateEdge = (from: InternalNode, to: InternalNode) => {
      const existing = from.neighbors.get(to.id);
      if (existing) {
        existing.weight += 1;
        existing.totalVolume = Math.round((existing.totalVolume + amount) * 100) / 100;
        existing.lastSeen = Math.max(existing.lastSeen, timestamp);
      } else {
        from.neighbors.set(to.id, {
          weight: 1,
          totalVolume: Math.round(amount * 100) / 100,
          lastSeen: timestamp,
        });
      }
    };
    updateEdge(a, b);
    updateEdge(b, a);
    this.pagerankDirty = true;
  }

  /**
   * Computes Personalized PageRank risk diffusion from all confirmed fraud seed entities.
   * Confirmed fraud nodes anchor at 1.0; risk diffuses across weighted edges with damping alpha = 0.68.
   */
  public recomputePageRankRisk(iterations = 14, damping = 0.68): void {
    if (!this.pagerankDirty) return;
    this.pagerankDirty = false;

    const scores = new Map<string, number>();
    let hasSeed = false;

    for (const [id, node] of this.nodes.entries()) {
      const seed = node.confirmedFraud ? 1.0 : 0.0;
      if (seed > 0) hasSeed = true;
      scores.set(id, seed);
    }

    if (!hasSeed) {
      for (const node of this.nodes.values()) node.pagerankRisk = 0;
      return;
    }

    for (let iter = 0; iter < iterations; iter++) {
      const next = new Map<string, number>();
      for (const [id, node] of this.nodes.entries()) {
        if (node.confirmedFraud) {
          next.set(id, 1.0);
          continue;
        }
        if (node.allowlisted || node.neighbors.size === 0) {
          next.set(id, 0.0);
          continue;
        }
        let sumWeighted = 0;
        let totalWeight = 0;
        for (const [neighborId, meta] of node.neighbors.entries()) {
          const w = Math.log1p(meta.weight);
          sumWeighted += (scores.get(neighborId) ?? 0) * w;
          totalWeight += w;
        }
        const diffused = totalWeight > 0 ? damping * (sumWeighted / totalWeight) : 0;
        next.set(id, Math.min(0.99, diffused));
      }
      for (const [id, val] of next.entries()) scores.set(id, val);
    }

    for (const [id, node] of this.nodes.entries()) {
      node.pagerankRisk = Math.round((scores.get(id) ?? 0) * 1000) / 1000;
    }
  }

  public setEntityFraudStatus(type: EntityType, value: string, confirmedFraud: boolean): void {
    const node = this.getOrCreate(type, value);
    node.confirmedFraud = confirmedFraud;
    if (confirmedFraud) node.allowlisted = false;
    this.pagerankDirty = true;
  }

  public setEntityAllowlistStatus(type: EntityType, value: string, allowlisted: boolean): void {
    const node = this.getOrCreate(type, value);
    node.allowlisted = allowlisted;
    if (allowlisted) node.confirmedFraud = false;
    this.pagerankDirty = true;
  }

  public isBlocklisted(input: TransactionInput): { blocked: boolean; entity: string | null } {
    const keys: Array<[EntityType, string]> = [
      ['account', input.accountId],
      ['device', input.deviceId],
      ['card', input.cardHash],
      ['beneficiary', input.beneficiaryId],
    ];
    for (const [type, val] of keys) {
      const node = this.nodes.get(makeEntityKey(type, val));
      if (node?.confirmedFraud) {
        return { blocked: true, entity: node.id };
      }
    }
    return { blocked: false, entity: null };
  }

  public isAllowlisted(input: TransactionInput): boolean {
    const acc = this.nodes.get(makeEntityKey('account', input.accountId));
    return Boolean(acc?.allowlisted);
  }

  /**
   * Finds the exact shortest BFS path from `startId` to any confirmed fraud entity.
   */
  public findShortestFraudPath(startIds: string[], maxDepth = 4): { hops: number; path: string[]; target: string | null } {
    for (const id of startIds) {
      const n = this.nodes.get(id);
      if (n?.confirmedFraud) {
        return { hops: 0, path: [id], target: id };
      }
    }

    const parent = new Map<string, string | null>();
    const depth = new Map<string, number>();
    const queue: string[] = [];

    for (const id of startIds) {
      if (this.nodes.has(id) && !parent.has(id)) {
        parent.set(id, null);
        depth.set(id, 0);
        queue.push(id);
      }
    }

    while (queue.length > 0) {
      const currId = queue.shift()!;
      const currDepth = depth.get(currId) ?? 0;
      if (currDepth >= maxDepth) continue;
      const node = this.nodes.get(currId);
      if (!node) continue;

      for (const nextId of node.neighbors.keys()) {
        if (parent.has(nextId)) continue;
        parent.set(nextId, currId);
        const nextDepth = currDepth + 1;
        depth.set(nextId, nextDepth);
        const nextNode = this.nodes.get(nextId);
        if (nextNode?.confirmedFraud) {
          const path: string[] = [];
          let cursor: string | null | undefined = nextId;
          while (cursor) {
            path.unshift(cursor);
            cursor = parent.get(cursor);
          }
          return { hops: nextDepth, path, target: nextId };
        }
        queue.push(nextId);
      }
    }

    return { hops: 99, path: [], target: null };
  }

  public evaluate(input: TransactionInput): GraphFeatures {
    this.recomputePageRankRisk();

    const seedIds = [
      makeEntityKey('account', input.accountId),
      makeEntityKey('device', input.deviceId),
      makeEntityKey('ip', input.ipAddress),
      makeEntityKey('card', input.cardHash),
    ];
    if (isSuperNodeSafeBeneficiary(input)) {
      seedIds.push(makeEntityKey('beneficiary', input.beneficiaryId));
    }

    const shortest = this.findShortestFraudPath(seedIds, 3);
    let maxPr = 0;
    for (const id of seedIds) {
      const n = this.nodes.get(id);
      if (n && n.pagerankRisk > maxPr) maxPr = n.pagerankRisk;
    }

    return this.buildComponentFeatures(seedIds, shortest.hops, shortest.target, shortest.path, maxPr);
  }

  private buildComponentFeatures(
    seedIds: string[],
    fraudHops: number,
    nearestFraudEntity: string | null,
    shortestFraudPath: string[],
    pagerankRisk: number
  ): GraphFeatures {
    const visited = new Set<string>();
    const queue: string[] = [];

    for (const id of seedIds) {
      if (this.nodes.has(id) && !visited.has(id)) {
        visited.add(id);
        queue.push(id);
      }
    }

    let accounts = 0;
    let confirmedFrauds = 0;
    let sharedEntityLinks = 0;
    const MAX_EXPLORE = 200;

    while (queue.length > 0 && visited.size < MAX_EXPLORE) {
      const currId = queue.shift()!;
      const node = this.nodes.get(currId);
      if (!node) continue;
      if (node.type === 'account') accounts++;
      if (node.confirmedFraud) confirmedFrauds++;
      if (node.type !== 'account' && node.neighbors.size >= 2) {
        sharedEntityLinks++;
      }

      for (const nextId of node.neighbors.keys()) {
        if (!visited.has(nextId)) {
          visited.add(nextId);
          queue.push(nextId);
        }
      }
    }

    const componentSize = Math.max(visited.size, 1);
    const effectiveAccounts = Math.max(accounts, 1);
    const ringRiskDensity =
      effectiveAccounts >= 2
        ? Math.min(1, Math.round(((confirmedFrauds * 1.5 + sharedEntityLinks * 0.35) / (effectiveAccounts + 2)) * 100) / 100)
        : confirmedFrauds > 0
          ? 0.85
          : 0;

    return {
      fraudHops,
      pagerankRisk: Math.round(pagerankRisk * 1000) / 1000,
      componentSize,
      componentAccounts: effectiveAccounts,
      componentConfirmedFrauds: confirmedFrauds,
      ringRiskDensity,
      sharedEntityLinks,
      nearestFraudEntity,
      shortestFraudPath,
    };
  }

  public recordTransaction(input: TransactionInput, timestamp: number): void {
    const acc = this.getOrCreate('account', input.accountId);
    const dev = this.getOrCreate('device', input.deviceId);
    const ip = this.getOrCreate('ip', input.ipAddress);
    const card = this.getOrCreate('card', input.cardHash);

    const touched = [acc, dev, ip, card];
    let ben: InternalNode | null = null;
    if (isSuperNodeSafeBeneficiary(input)) {
      ben = this.getOrCreate('beneficiary', input.beneficiaryId);
      touched.push(ben);
    }

    for (const n of touched) {
      n.txCount += 1;
      n.totalVolume = Math.round((n.totalVolume + input.amount) * 100) / 100;
    }

    this.link(acc, dev, input.amount, timestamp);
    this.link(acc, ip, input.amount, timestamp);
    this.link(acc, card, input.amount, timestamp);
    if (ben) {
      this.link(acc, ben, input.amount, timestamp);
    }
  }

  public discoverFraudRings(limit = 25): FraudRingSummary[] {
    this.recomputePageRankRisk();
    const visited = new Set<string>();
    const rings: FraudRingSummary[] = [];

    for (const [id, startNode] of this.nodes.entries()) {
      if (visited.has(id)) continue;

      const compNodes: InternalNode[] = [];
      const queue: InternalNode[] = [startNode];
      visited.add(id);

      while (queue.length > 0) {
        const curr = queue.shift()!;
        compNodes.push(curr);
        for (const neighborId of curr.neighbors.keys()) {
          if (!visited.has(neighborId)) {
            visited.add(neighborId);
            const nextNode = this.nodes.get(neighborId);
            if (nextNode) queue.push(nextNode);
          }
        }
      }

      const accounts = compNodes.filter((n) => n.type === 'account');
      const confirmedFrauds = compNodes.filter((n) => n.confirmedFraud);
      const sharedDevices = compNodes.filter((n) => n.type === 'device' && n.neighbors.size >= 2);
      const sharedIps = compNodes.filter((n) => n.type === 'ip' && n.neighbors.size >= 2);
      const sharedBeneficiaries = compNodes.filter((n) => n.type === 'beneficiary' && n.neighbors.size >= 2);

      if (accounts.length < 2 && confirmedFrauds.length === 0) continue;

      const totalVolume = Math.round(accounts.reduce((sum, a) => sum + a.totalVolume, 0) * 100) / 100;
      const sharedCount = sharedDevices.length + sharedIps.length + sharedBeneficiaries.length;
      const riskDensity = Math.min(
        1,
        Math.round(((confirmedFrauds.length * 1.4 + sharedCount * 0.45) / (accounts.length + 1.5)) * 100) / 100
      );

      let severity: FraudRingSummary['severity'] = 'LOW';
      if (confirmedFrauds.length >= 2 || (confirmedFrauds.length >= 1 && accounts.length >= 3) || riskDensity >= 0.75) {
        severity = 'CRITICAL';
      } else if (confirmedFrauds.length >= 1 || accounts.length >= 4 || sharedBeneficiaries.length >= 1) {
        severity = 'HIGH';
      } else if (accounts.length >= 2 && sharedCount >= 1) {
        severity = 'MEDIUM';
      }

      const sortedAccountIds = accounts.map((a) => a.label).sort();
      rings.push({
        ringId: `RING-${sortedAccountIds[0] ?? compNodes[0].label}`,
        nodeCount: compNodes.length,
        accountCount: accounts.length,
        confirmedFraudCount: confirmedFrauds.length,
        totalVolume,
        riskDensity,
        accounts: sortedAccountIds,
        sharedDevices: sharedDevices.map((d) => d.label),
        sharedIps: sharedIps.map((i) => i.label),
        sharedBeneficiaries: sharedBeneficiaries.map((b) => b.label),
        severity,
      });
    }

    const sevRank: Record<FraudRingSummary['severity'], number> = {
      CRITICAL: 4,
      HIGH: 3,
      MEDIUM: 2,
      LOW: 1,
    };

    rings.sort((a, b) => {
      if (sevRank[b.severity] !== sevRank[a.severity]) return sevRank[b.severity] - sevRank[a.severity];
      if (b.confirmedFraudCount !== a.confirmedFraudCount) return b.confirmedFraudCount - a.confirmedFraudCount;
      if (b.accountCount !== a.accountCount) return b.accountCount - a.accountCount;
      return b.totalVolume - a.totalVolume;
    });

    return rings.slice(0, limit);
  }

  public getSubgraph(type: EntityType, value: string, maxDepth = 2, maxNodes = 54): SubgraphDTO {
    this.recomputePageRankRisk();
    const centerId = makeEntityKey(type, value);
    const center = this.nodes.get(centerId);
    if (!center) {
      return { centerId, nodes: [], edges: [], shortestFraudPath: [] };
    }

    const hopMap = new Map<string, number>([[centerId, 0]]);
    const queue: Array<{ id: string; depth: number }> = [{ id: centerId, depth: 0 }];

    while (queue.length > 0 && hopMap.size < maxNodes) {
      const curr = queue.shift()!;
      if (curr.depth >= maxDepth) continue;
      const node = this.nodes.get(curr.id);
      if (!node) continue;

      for (const nextId of node.neighbors.keys()) {
        if (!hopMap.has(nextId) && hopMap.size < maxNodes) {
          hopMap.set(nextId, curr.depth + 1);
          queue.push({ id: nextId, depth: curr.depth + 1 });
        }
      }
    }

    const nodes: GraphNodeDTO[] = [];
    const edges: GraphEdgeDTO[] = [];
    const seenEdges = new Set<string>();

    for (const [id, hop] of hopMap.entries()) {
      const n = this.nodes.get(id)!;
      nodes.push({
        id: n.id,
        type: n.type,
        label: n.label,
        confirmedFraud: n.confirmedFraud,
        allowlisted: n.allowlisted,
        txCount: n.txCount,
        totalVolume: n.totalVolume,
        pagerankRisk: n.pagerankRisk,
        hopDistance: hop,
      });

      for (const [neighborId, meta] of n.neighbors.entries()) {
        if (!hopMap.has(neighborId)) continue;
        const edgeKey = id < neighborId ? `${id}--${neighborId}` : `${neighborId}--${id}`;
        if (seenEdges.has(edgeKey)) continue;
        seenEdges.add(edgeKey);
        edges.push({
          source: id,
          target: neighborId,
          weight: meta.weight,
          totalVolume: meta.totalVolume,
          lastSeen: meta.lastSeen,
        });
      }
    }

    const shortest = this.findShortestFraudPath([centerId], maxDepth + 1);
    return { centerId, nodes, edges, shortestFraudPath: shortest.path };
  }

  public searchEntities(query: string, limit = 12): GraphNodeDTO[] {
    this.recomputePageRankRisk();
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const results: GraphNodeDTO[] = [];
    for (const n of this.nodes.values()) {
      if (n.label.toLowerCase().includes(q) || n.id.toLowerCase().includes(q)) {
        results.push({
          id: n.id,
          type: n.type,
          label: n.label,
          confirmedFraud: n.confirmedFraud,
          allowlisted: n.allowlisted,
          txCount: n.txCount,
          totalVolume: n.totalVolume,
          pagerankRisk: n.pagerankRisk,
        });
        if (results.length >= limit) break;
      }
    }
    return results;
  }

  public getStats(): { totalNodes: number; totalEdges: number; confirmedFraudEntities: number } {
    let edgeDoubleCount = 0;
    let confirmedFraudEntities = 0;
    for (const node of this.nodes.values()) {
      edgeDoubleCount += node.neighbors.size;
      if (node.confirmedFraud) confirmedFraudEntities++;
    }
    return {
      totalNodes: this.nodes.size,
      totalEdges: Math.floor(edgeDoubleCount / 2),
      confirmedFraudEntities,
    };
  }

  public clear(): void {
    this.nodes.clear();
    this.pagerankDirty = true;
  }
}
