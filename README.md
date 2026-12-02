# AegisCore v2.0 — Institutional Real-Time Fraud, Graph AML & ML Risk Decisioning Platform

**AegisCore v2.0** is an institutional-grade real-time payment risk decisioning, Personalized PageRank entity-resolution graph AML, online ML training, and compliance platform engineered with zero mocks and sub-millisecond scoring latency.

## Architecture & V2 Capabilities

### 1. Real-Time Risk & Graph Intelligence Core (`server/src/engine/`)
- **Online-Trainable L2-Regularized Logistic Ensemble (`mlEnsemble.ts`)**: Champion/Challenger model registry with real in-engine batch gradient descent training (`POST /v1/models/train`), live ROC Curve / AUC-ROC / PR-AUC / Log-Loss / Brier Score evaluation, decile class-separation histograms, exact additive SHAP-style feature attribution, and 1-click Champion promotion.
- **Personalized PageRank Entity Resolution & Fraud Ring Graph (`graph.ts`)**: Multi-partite `Account ↔ Device ↔ IP ↔ Card ↔ Beneficiary` graph with **super-node filtering** (retail merchants excluded from false consumer rings), iterative PageRank fraud diffusion (`0–100%`), shortest BFS fraud contagion paths, and ranked multi-account ring discovery.
- **Haversine Geo-Kinematics (`kinematics.ts`)**: Great-circle distance, implied travel velocity (km/h), impossible travel detection (>900 km/h over >100 km), and live trajectory export for the Global Threat Map.
- **Sliding-Window Velocity & Welford Online Stats (`velocity.ts`, `onlineStats.ts`)**: Rolling 1m/10m/1h/24h counts & volumes, card-testing micro-probes (`≤$5`), BSA/AML CTR structuring bands (`$8k–$9.99k`), device/IP cardinality, beneficiary fan-in, and Welford one-pass spend anomaly Z-scores.
- **Zero-Eval Safe Policy DSL Compiler (`dsl.ts`)**: Recursive-descent Lexer + Parser + AST Field Validator supporting `ACTIVE`, `SHADOW` (canary), and `DISABLED` rules with inline syntax diagnostics.
- **Counterfactual Policy & Threshold Backtester (`backtest.ts`)**: Replays candidate DSL expressions and score cutoffs across stored point-in-time feature snapshots to compute exact Precision, Recall, F1, FPR, Net Financial Impact ($), and transaction decision flips.
- **Cryptographic SHA-256 Audit Ledger (`audit.ts`)**: Tamper-evident hash-chained governance log with live verification (`/v1/audit/verify`).
- **HMAC-SHA256 Webhooks, Scoped API Keys & Token-Bucket Rate Limiter (`webhooks.ts`, `auth.ts`)**: Signed event delivery with retry/replay, SHA-256 hashed `sk_live_`/`sk_test_` credentials, and per-key `X-RateLimit-*` enforcement.

### 2. Revamped Swiss Institutional Frontend (`client/src/`)
- Dual-theme **Swiss Alabaster Light** (default) & **Precision Obsidian** toggle with architectural sidebar navigation and global **`Ctrl+K` Command Palette**.
- **10 Full Operational Views**: Command Overview, Transaction Ledger (+ RFC-4180 CSV export), Global Threat Map (animated Haversine attack arcs), Interactive Physics Force-Directed Fraud Graph (drag, zoom, pan, PageRank halos, crimson contagion paths), ML Model Lab (ROC Curve, Histogram, Weight Diff, SGD Trainer), Counterfactual Backtest Simulator, Policy DSL Studio (full CRUD), Case Queue + FinCEN SAR Dossier Modal/Export, SHA-256 Audit Ledger, and Developers Hub (Single/Batch API Playground, Signed Webhooks, Scoped API Keys).

## Quick Start

```bash
cd C:\Users\faris\.gemini\antigravity\scratch\aegiscore
npm test       # Run all 15 unit, integration, security & stress tests
npm run build  # Compile server (tsc) & client (tsc + Vite)
npm start      # Run unified production server at http://127.0.0.1:4040
npm run dev    # Hot-reloading dev servers (API :4040 + Vite :5173)
```
