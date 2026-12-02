/**
 * AegisCore Safe Policy DSL Compiler & Evaluator
 * Zero eval() / Zero Function() — pure Lexer + Recursive-Descent Parser + AST Evaluator.
 *
 * Supported grammar:
 *   expr       -> or_expr
 *   or_expr    -> and_expr ( "OR" and_expr )*
 *   and_expr   -> not_expr ( "AND" not_expr )*
 *   not_expr   -> "NOT" not_expr | comparison
 *   comparison -> primary ( ( "==" | "!=" | "<" | "<=" | ">" | ">=" | "IN" | "NOT IN" | "CONTAINS" | "STARTS_WITH" ) primary )?
 *   primary    -> NUMBER | STRING | BOOLEAN | IDENTIFIER ( "." IDENTIFIER )* | "[" list "]" | "(" expr ")"
 */

export type TokenType =
  | 'NUMBER'
  | 'STRING'
  | 'BOOLEAN'
  | 'IDENT'
  | 'AND'
  | 'OR'
  | 'NOT'
  | 'IN'
  | 'CONTAINS'
  | 'STARTS_WITH'
  | 'EQ'
  | 'NEQ'
  | 'LT'
  | 'LTE'
  | 'GT'
  | 'GTE'
  | 'LPAREN'
  | 'RPAREN'
  | 'LBRACKET'
  | 'RBRACKET'
  | 'COMMA'
  | 'DOT'
  | 'EOF';

export interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

export type ASTNode =
  | { kind: 'Literal'; value: number | string | boolean }
  | { kind: 'List'; items: ASTNode[] }
  | { kind: 'Path'; segments: string[] }
  | { kind: 'UnaryNot'; operand: ASTNode }
  | { kind: 'Logical'; op: 'AND' | 'OR'; left: ASTNode; right: ASTNode }
  | {
      kind: 'Compare';
      op: '==' | '!=' | '<' | '<=' | '>' | '>=' | 'IN' | 'NOT_IN' | 'CONTAINS' | 'STARTS_WITH';
      left: ASTNode;
      right: ASTNode;
    };

export class DslSyntaxError extends Error {
  public readonly position: number;

  constructor(message: string, position: number) {
    super(message);
    this.name = 'DslSyntaxError';
    this.position = position;
  }
}

export interface DslValidationResult {
  valid: boolean;
  error?: string;
  position?: number;
  referencedFields: string[];
}

export const KNOWN_DSL_FIELDS: ReadonlyArray<{
  path: string;
  type: 'number' | 'boolean' | 'string';
  description: string;
}> = [
  { path: 'tx.amount', type: 'number', description: 'Transaction amount in USD' },
  { path: 'tx.accountAgeDays', type: 'number', description: 'Age of customer account in days' },
  { path: 'tx.mcc', type: 'string', description: '4-digit Merchant Category Code' },
  { path: 'tx.paymentMethod', type: 'string', description: 'CARD | WIRE | ACH | CRYPTO_ONRAMP | WALLET' },
  { path: 'tx.country', type: 'string', description: 'IP/transaction geolocation ISO country code' },
  { path: 'tx.cardCountry', type: 'string', description: 'Card issuer ISO country code' },
  { path: 'tx.currency', type: 'string', description: 'ISO currency code' },
  { path: 'ml.score', type: 'number', description: 'Calibrated ML risk score (0-100)' },
  { path: 'velocity.tx1m', type: 'number', description: 'Account transactions in last 1 minute' },
  { path: 'velocity.tx10m', type: 'number', description: 'Account transactions in last 10 minutes' },
  { path: 'velocity.tx1h', type: 'number', description: 'Account transactions in last 1 hour' },
  { path: 'velocity.tx24h', type: 'number', description: 'Account transactions in last 24 hours' },
  { path: 'velocity.volume1h', type: 'number', description: 'Cumulative USD volume in last 1 hour' },
  { path: 'velocity.volume24h', type: 'number', description: 'Cumulative USD volume in last 24 hours' },
  { path: 'velocity.distinctCards24h', type: 'number', description: 'Distinct cards used by account in 24h' },
  { path: 'velocity.distinctDevices24h', type: 'number', description: 'Distinct devices used by account in 24h' },
  { path: 'velocity.distinctAccountsOnDevice24h', type: 'number', description: 'Distinct accounts seen on same device (24h)' },
  { path: 'velocity.distinctAccountsOnIp24h', type: 'number', description: 'Distinct accounts seen on same IP (24h)' },
  { path: 'velocity.smallProbeCount10m', type: 'number', description: 'Small <= $5 card-testing probes in last 10m' },
  { path: 'velocity.structuringCount24h', type: 'number', description: 'Transactions in $8,000-$9,999 CTR avoidance band (24h)' },
  { path: 'velocity.declines1h', type: 'number', description: 'Prior declines for account in last 1h' },
  { path: 'velocity.beneficiaryFanIn24h', type: 'number', description: 'Distinct accounts paying same beneficiary (24h)' },
  { path: 'velocity.beneficiaryVolume24h', type: 'number', description: 'Total volume received by beneficiary (24h)' },
  { path: 'velocity.isNewBeneficiaryForAccount', type: 'boolean', description: 'True if account never paid this beneficiary before' },
  { path: 'kinematics.distanceKm', type: 'number', description: 'Great-circle Haversine distance from prior tx (km)' },
  { path: 'kinematics.elapsedMinutes', type: 'number', description: 'Minutes since account prior transaction' },
  { path: 'kinematics.speedKmh', type: 'number', description: 'Implied travel velocity between transactions (km/h)' },
  { path: 'kinematics.impossibleTravel', type: 'boolean', description: 'True when speed > 900 km/h and distance > 100 km' },
  { path: 'kinematics.countryMismatch', type: 'boolean', description: 'True when IP country differs from card issuer country' },
  { path: 'stats.amountZScore', type: 'number', description: 'Welford online Z-score of amount vs account history' },
  { path: 'stats.priorTxCount', type: 'number', description: 'Total prior transactions for account' },
  { path: 'stats.isNightHourUtc', type: 'boolean', description: 'True if transaction occurs 01:00-05:00 UTC' },
  { path: 'graph.fraudHops', type: 'number', description: 'Shortest BFS hop distance to confirmed fraudster (0,1,2,99)' },
  { path: 'graph.pagerankRisk', type: 'number', description: 'Personalized PageRank diffused fraud contagion risk (0.0 - 1.0)' },
  { path: 'graph.componentSize', type: 'number', description: 'Connected entity graph component node count' },
  { path: 'graph.componentAccounts', type: 'number', description: 'Distinct accounts in connected component' },
  { path: 'graph.componentConfirmedFrauds', type: 'number', description: 'Confirmed fraudulent entities in connected component' },
  { path: 'graph.ringRiskDensity', type: 'number', description: 'Fraud density of entity ring (0.0 - 1.0)' },
];

const KNOWN_FIELD_SET = new Set(KNOWN_DSL_FIELDS.map((f) => f.path));

const KEYWORDS: Record<string, TokenType> = {
  AND: 'AND',
  OR: 'OR',
  NOT: 'NOT',
  IN: 'IN',
  CONTAINS: 'CONTAINS',
  STARTS_WITH: 'STARTS_WITH',
  TRUE: 'BOOLEAN',
  FALSE: 'BOOLEAN',
};

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < source.length) {
    const ch = source[i];

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Two-char operators
    const two = source.slice(i, i + 2);
    if (two === '==') {
      tokens.push({ type: 'EQ', value: '==', pos: i });
      i += 2;
      continue;
    }
    if (two === '!=') {
      tokens.push({ type: 'NEQ', value: '!=', pos: i });
      i += 2;
      continue;
    }
    if (two === '<=') {
      tokens.push({ type: 'LTE', value: '<=', pos: i });
      i += 2;
      continue;
    }
    if (two === '>=') {
      tokens.push({ type: 'GTE', value: '>=', pos: i });
      i += 2;
      continue;
    }
    if (two === '&&') {
      tokens.push({ type: 'AND', value: '&&', pos: i });
      i += 2;
      continue;
    }
    if (two === '||') {
      tokens.push({ type: 'OR', value: '||', pos: i });
      i += 2;
      continue;
    }

    // Single-char tokens
    if (ch === '<') {
      tokens.push({ type: 'LT', value: '<', pos: i++ });
      continue;
    }
    if (ch === '>') {
      tokens.push({ type: 'GT', value: '>', pos: i++ });
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: '(', pos: i++ });
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ')', pos: i++ });
      continue;
    }
    if (ch === '[') {
      tokens.push({ type: 'LBRACKET', value: '[', pos: i++ });
      continue;
    }
    if (ch === ']') {
      tokens.push({ type: 'RBRACKET', value: ']', pos: i++ });
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ',', pos: i++ });
      continue;
    }
    if (ch === '.') {
      tokens.push({ type: 'DOT', value: '.', pos: i++ });
      continue;
    }
    if (ch === '!') {
      tokens.push({ type: 'NOT', value: '!', pos: i++ });
      continue;
    }

    // String literal ('...' or "...")
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i++;
      let str = '';
      let closed = false;
      while (i < source.length) {
        if (source[i] === '\\' && i + 1 < source.length) {
          str += source[i + 1];
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i++;
          closed = true;
          break;
        }
        str += source[i++];
      }
      if (!closed) {
        throw new DslSyntaxError(`Unterminated string literal`, start);
      }
      tokens.push({ type: 'STRING', value: str, pos: start });
      continue;
    }

    // Number literal (supports optional leading minus)
    if (/[0-9]/.test(ch) || (ch === '-' && i + 1 < source.length && /[0-9]/.test(source[i + 1]))) {
      const start = i;
      if (ch === '-') i++;
      let dotSeen = false;
      while (i < source.length && (/[0-9]/.test(source[i]) || (!dotSeen && source[i] === '.'))) {
        if (source[i] === '.') dotSeen = true;
        i++;
      }
      tokens.push({ type: 'NUMBER', value: source.slice(start, i), pos: start });
      continue;
    }

    // Identifier / Keyword
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) {
        i++;
      }
      const raw = source.slice(start, i);
      const upper = raw.toUpperCase();
      const kw = KEYWORDS[upper];
      if (kw === 'BOOLEAN') {
        tokens.push({ type: 'BOOLEAN', value: upper === 'TRUE' ? 'true' : 'false', pos: start });
      } else if (kw) {
        tokens.push({ type: kw, value: upper, pos: start });
      } else {
        tokens.push({ type: 'IDENT', value: raw, pos: start });
      }
      continue;
    }

    throw new DslSyntaxError(`Unexpected character '${ch}'`, i);
  }

  tokens.push({ type: 'EOF', value: '', pos: source.length });
  return tokens;
}

class Parser {
  private readonly tokens: Token[];
  private cursor = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token {
    return this.tokens[this.cursor];
  }

  private advance(): Token {
    const tok = this.tokens[this.cursor];
    if (tok.type !== 'EOF') this.cursor++;
    return tok;
  }

  private expect(type: TokenType, message: string): Token {
    const tok = this.peek();
    if (tok.type !== type) {
      throw new DslSyntaxError(message, tok.pos);
    }
    return this.advance();
  }

  public parse(): ASTNode {
    const node = this.parseOr();
    if (this.peek().type !== 'EOF') {
      throw new DslSyntaxError(`Unexpected token '${this.peek().value}'`, this.peek().pos);
    }
    return node;
  }

  private parseOr(): ASTNode {
    let left = this.parseAnd();
    while (this.peek().type === 'OR') {
      this.advance();
      const right = this.parseAnd();
      left = { kind: 'Logical', op: 'OR', left, right };
    }
    return left;
  }

  private parseAnd(): ASTNode {
    let left = this.parseNot();
    while (this.peek().type === 'AND') {
      this.advance();
      const right = this.parseNot();
      left = { kind: 'Logical', op: 'AND', left, right };
    }
    return left;
  }

  private parseNot(): ASTNode {
    if (this.peek().type === 'NOT') {
      this.advance();
      return { kind: 'UnaryNot', operand: this.parseNot() };
    }
    return this.parseComparison();
  }

  private parseComparison(): ASTNode {
    const left = this.parsePrimary();
    const tok = this.peek();

    if (tok.type === 'NOT' && this.tokens[this.cursor + 1]?.type === 'IN') {
      this.advance();
      this.advance();
      const right = this.parsePrimary();
      return { kind: 'Compare', op: 'NOT_IN', left, right };
    }

    const opMap: Partial<
      Record<TokenType, '==' | '!=' | '<' | '<=' | '>' | '>=' | 'IN' | 'CONTAINS' | 'STARTS_WITH'>
    > = {
      EQ: '==',
      NEQ: '!=',
      LT: '<',
      LTE: '<=',
      GT: '>',
      GTE: '>=',
      IN: 'IN',
      CONTAINS: 'CONTAINS',
      STARTS_WITH: 'STARTS_WITH',
    };

    const op = opMap[tok.type];
    if (op) {
      this.advance();
      const right = this.parsePrimary();
      return { kind: 'Compare', op, left, right };
    }

    return left;
  }

  private parsePrimary(): ASTNode {
    const tok = this.peek();

    if (tok.type === 'NUMBER') {
      this.advance();
      return { kind: 'Literal', value: Number(tok.value) };
    }
    if (tok.type === 'STRING') {
      this.advance();
      return { kind: 'Literal', value: tok.value };
    }
    if (tok.type === 'BOOLEAN') {
      this.advance();
      return { kind: 'Literal', value: tok.value === 'true' };
    }
    if (tok.type === 'IDENT') {
      const segments: string[] = [this.advance().value];
      while (this.peek().type === 'DOT') {
        this.advance();
        const seg = this.expect('IDENT', 'Expected field name after "."');
        segments.push(seg.value);
      }
      return { kind: 'Path', segments };
    }
    if (tok.type === 'LBRACKET') {
      this.advance();
      const items: ASTNode[] = [];
      if (this.peek().type !== 'RBRACKET') {
        items.push(this.parsePrimary());
        while (this.peek().type === 'COMMA') {
          this.advance();
          items.push(this.parsePrimary());
        }
      }
      this.expect('RBRACKET', 'Expected "]" to close list literal');
      return { kind: 'List', items };
    }
    if (tok.type === 'LPAREN') {
      this.advance();
      const expr = this.parseOr();
      this.expect('RPAREN', 'Expected ")" to close parenthesized expression');
      return expr;
    }

    throw new DslSyntaxError(
      tok.type === 'EOF' ? 'Unexpected end of expression' : `Unexpected token '${tok.value}'`,
      tok.pos
    );
  }
}

export function compileDsl(expression: string): ASTNode {
  const trimmed = expression.trim();
  if (!trimmed) {
    throw new DslSyntaxError('Rule expression cannot be empty', 0);
  }
  const tokens = tokenize(trimmed);
  const parser = new Parser(tokens);
  return parser.parse();
}

function collectPaths(node: ASTNode, out: Set<string>): void {
  switch (node.kind) {
    case 'Path':
      out.add(node.segments.join('.'));
      break;
    case 'UnaryNot':
      collectPaths(node.operand, out);
      break;
    case 'Logical':
    case 'Compare':
      collectPaths(node.left, out);
      collectPaths(node.right, out);
      break;
    case 'List':
      for (const item of node.items) collectPaths(item, out);
      break;
    case 'Literal':
      break;
  }
}

export function validateDsl(expression: string): DslValidationResult {
  try {
    const ast = compileDsl(expression);
    const fields = new Set<string>();
    collectPaths(ast, fields);
    const referencedFields = Array.from(fields);

    const unknown = referencedFields.filter((f) => !KNOWN_FIELD_SET.has(f));
    if (unknown.length > 0) {
      return {
        valid: false,
        error: `Unknown field(s): ${unknown.join(', ')}`,
        position: expression.indexOf(unknown[0]),
        referencedFields,
      };
    }

    return { valid: true, referencedFields };
  } catch (err) {
    if (err instanceof DslSyntaxError) {
      return {
        valid: false,
        error: err.message,
        position: err.position,
        referencedFields: [],
      };
    }
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Invalid expression',
      position: 0,
      referencedFields: [],
    };
  }
}

function resolvePath(context: Record<string, unknown>, segments: string[]): unknown {
  let curr: unknown = context;
  for (const seg of segments) {
    if (curr === null || curr === undefined || typeof curr !== 'object') {
      return undefined;
    }
    curr = (curr as Record<string, unknown>)[seg];
  }
  return curr;
}

export function evaluateAst(node: ASTNode, context: Record<string, unknown>): unknown {
  switch (node.kind) {
    case 'Literal':
      return node.value;
    case 'List':
      return node.items.map((item) => evaluateAst(item, context));
    case 'Path':
      return resolvePath(context, node.segments);
    case 'UnaryNot':
      return !Boolean(evaluateAst(node.operand, context));
    case 'Logical':
      if (node.op === 'AND') {
        return Boolean(evaluateAst(node.left, context)) && Boolean(evaluateAst(node.right, context));
      }
      return Boolean(evaluateAst(node.left, context)) || Boolean(evaluateAst(node.right, context));
    case 'Compare': {
      const l = evaluateAst(node.left, context);
      const r = evaluateAst(node.right, context);
      switch (node.op) {
        case '==':
          return l === r;
        case '!=':
          return l !== r;
        case '<':
          return typeof l === 'number' && typeof r === 'number' && l < r;
        case '<=':
          return typeof l === 'number' && typeof r === 'number' && l <= r;
        case '>':
          return typeof l === 'number' && typeof r === 'number' && l > r;
        case '>=':
          return typeof l === 'number' && typeof r === 'number' && l >= r;
        case 'IN':
          return Array.isArray(r) && r.includes(l);
        case 'NOT_IN':
          return Array.isArray(r) && !r.includes(l);
        case 'CONTAINS':
          return typeof l === 'string' && typeof r === 'string' && l.toLowerCase().includes(r.toLowerCase());
        case 'STARTS_WITH':
          return typeof l === 'string' && typeof r === 'string' && l.toLowerCase().startsWith(r.toLowerCase());
      }
    }
  }
}

export function evaluateDsl(expression: string, context: Record<string, unknown>): boolean {
  const ast = compileDsl(expression);
  return Boolean(evaluateAst(ast, context));
}
