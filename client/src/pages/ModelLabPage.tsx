import { useEffect, useState } from 'react';
import { Award, Cpu, Play, Sparkles, TrendingUp } from 'lucide-react';
import { api } from '../lib/api';
import type { ModelArtifact } from '../lib/types';

interface Props {
  onMutated: () => void;
}

export function ModelLabPage({ onMutated }: Props) {
  const [models, setModels] = useState<ModelArtifact[]>([]);
  const [name, setName] = useState('');
  const [learningRate, setLearningRate] = useState(0.08);
  const [l2Lambda, setL2Lambda] = useState(0.08);
  const [epochs, setEpochs] = useState(60);
  const [posWeight, setPosWeight] = useState(2.5);
  const [training, setTraining] = useState(false);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const res = await api.listModels();
    setModels(res.models);
  };

  useEffect(() => {
    load();
  }, []);

  const champion = models.find((m) => m.role === 'CHAMPION') ?? models[0] ?? null;
  const challenger = models.find((m) => m.role === 'CHALLENGER') ?? null;

  const handleTrain = async () => {
    setTraining(true);
    setError(null);
    try {
      const res = await api.trainModel({
        name: name.trim() || undefined,
        learningRate,
        l2Lambda,
        epochs,
        positiveClassWeight: posWeight,
      });
      setModels(res.models);
      setName('');
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Training failed');
    } finally {
      setTraining(false);
    }
  };

  const handlePromote = async (id: string) => {
    setPromotingId(id);
    try {
      const res = await api.promoteModel(id);
      setModels(res.models);
      onMutated();
    } finally {
      setPromotingId(null);
    }
  };

  const rocPath = (pts: Array<{ fpr: number; tpr: number }>) =>
    pts.map((p) => `${36 + p.fpr * 260},${224 - p.tpr * 196}`).join(' ');

  const hist = (challenger ?? champion)?.metrics.scoreHistogram ?? [];
  const maxHistVal = Math.max(1, ...hist.map((h) => Math.max(h.fraud, h.legit)));

  const weightKeys = champion ? Object.keys(champion.weights) : [];

  return (
    <div className="space-y-5">
      {/* Top Row: Champion vs Challenger + Online Trainer */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Champion & Challenger Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-7">
          {champion && (
            <div className="surface-card flex flex-col justify-between rounded-xl p-5">
              <div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                    <Award className="h-3 w-3" /> CHAMPION (LIVE)
                  </span>
                  <span className="font-mono text-xs text-[var(--text-muted)]">{champion.version}</span>
                </div>
                <h3 className="mt-2.5 text-sm font-semibold text-[var(--text-primary)]">{champion.name}</h3>
                <div className="mt-4 grid grid-cols-2 gap-2.5 font-mono text-xs">
                  <div className="surface-subtle rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--text-muted)]">AUC-ROC</div>
                    <div className="mt-0.5 text-lg font-bold text-[var(--text-primary)]">
                      {champion.metrics.aucRoc.toFixed(4)}
                    </div>
                  </div>
                  <div className="surface-subtle rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--text-muted)]">PR-AUC</div>
                    <div className="mt-0.5 text-lg font-bold text-[var(--text-primary)]">
                      {champion.metrics.prAuc.toFixed(4)}
                    </div>
                  </div>
                  <div className="surface-subtle rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--text-muted)]">Log-Loss</div>
                    <div className="mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                      {champion.metrics.logLoss.toFixed(4)}
                    </div>
                  </div>
                  <div className="surface-subtle rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--text-muted)]">Brier Score</div>
                    <div className="mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                      {champion.metrics.brierScore.toFixed(4)}
                    </div>
                  </div>
                </div>
              </div>
              <div className="mt-4 border-t border-[var(--border-hairline)] pt-3 font-mono text-[11px] text-[var(--text-muted)]">
                Intercept β₀ = {champion.intercept.toFixed(3)} · {Object.keys(champion.weights).length} calibrated features
              </div>
            </div>
          )}

          {challenger ? (
            <div className="surface-card flex flex-col justify-between rounded-xl border-[var(--accent-cobalt)]/40 p-5">
              <div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 rounded-full border border-blue-500/35 bg-blue-500/12 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                    <Sparkles className="h-3 w-3" /> CHALLENGER (SHADOW)
                  </span>
                  <span className="font-mono text-xs text-[var(--text-muted)]">{challenger.version}</span>
                </div>
                <h3 className="mt-2.5 text-sm font-semibold text-[var(--text-primary)]">{challenger.name}</h3>
                <div className="mt-4 grid grid-cols-2 gap-2.5 font-mono text-xs">
                  <div className="surface-subtle rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--text-muted)]">AUC-ROC</div>
                    <div className="mt-0.5 text-lg font-bold text-[var(--accent-cobalt)]">
                      {challenger.metrics.aucRoc.toFixed(4)}
                    </div>
                  </div>
                  <div className="surface-subtle rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--text-muted)]">PR-AUC</div>
                    <div className="mt-0.5 text-lg font-bold text-[var(--accent-cobalt)]">
                      {challenger.metrics.prAuc.toFixed(4)}
                    </div>
                  </div>
                  <div className="surface-subtle rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--text-muted)]">Log-Loss</div>
                    <div className="mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                      {challenger.metrics.logLoss.toFixed(4)}
                    </div>
                  </div>
                  <div className="surface-subtle rounded-lg p-2.5">
                    <div className="text-[10px] text-[var(--text-muted)]">Trained Samples</div>
                    <div className="mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                      {challenger.trainedSamples}
                    </div>
                  </div>
                </div>
              </div>
              <button
                disabled={promotingId !== null}
                onClick={() => handlePromote(challenger.id)}
                className="btn-primary mt-4 flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold"
              >
                <TrendingUp className="h-3.5 w-3.5" />
                {promotingId === challenger.id ? 'Promoting…' : 'Promote Challenger to Production Champion'}
              </button>
            </div>
          ) : (
            <div className="surface-subtle flex flex-col items-center justify-center rounded-xl border-dashed p-6 text-center">
              <Cpu className="h-7 w-7 text-[var(--text-muted)]" />
              <div className="mt-2.5 text-sm font-semibold text-[var(--text-primary)]">No Active Challenger</div>
              <p className="mt-1 max-w-xs text-xs text-[var(--text-muted)]">
                Train a new L2-regularized Logistic Regression challenger from labeled SQLite history on the right to compare ROC &amp; log-odds weights.
              </p>
            </div>
          )}
        </div>

        {/* Real L2-SGD Online Trainer */}
        <div className="surface-card rounded-xl p-5 lg:col-span-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Cpu className="h-4 w-4 text-[var(--accent-cobalt)]" />
            Online L2-Regularized SGD Trainer
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Fits a new challenger logistic model on all labeled fraud &amp; legitimate outcomes with Bayesian shrinkage toward the Champion prior.
          </p>

          <div className="mt-4 space-y-3 text-xs">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Challenger label (e.g. Q4 Fraud-Ring Tuned)"
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-cobalt)] focus:outline-none"
            />
            <div className="grid grid-cols-2 gap-3 font-mono">
              <div>
                <label className="text-[10px] uppercase text-[var(--text-muted)]">
                  Learning Rate <span className="normal-case">(η)</span>
                </label>
                <input
                  type="number"
                  step={0.01}
                  min={0.01}
                  max={0.4}
                  value={learningRate}
                  onChange={(e) => setLearningRate(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="text-[10px] uppercase text-[var(--text-muted)]">
                  L2 Penalty <span className="normal-case">(λ)</span>
                </label>
                <input
                  type="number"
                  step={0.02}
                  min={0}
                  max={1}
                  value={l2Lambda}
                  onChange={(e) => setL2Lambda(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="text-[10px] uppercase text-[var(--text-muted)]">SGD Epochs</label>
                <input
                  type="number"
                  step={10}
                  min={10}
                  max={200}
                  value={epochs}
                  onChange={(e) => setEpochs(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="text-[10px] uppercase text-[var(--text-muted)]">Fraud Class Weight</label>
                <input
                  type="number"
                  step={0.5}
                  min={1}
                  max={8}
                  value={posWeight}
                  onChange={(e) => setPosWeight(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            <button
              disabled={training}
              onClick={handleTrain}
              className="btn-primary flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {training ? 'Running Gradient Descent…' : 'Train Challenger Model on Labeled History'}
            </button>
          </div>
        </div>
      </div>

      {/* Middle Row: ROC Curve SVG + Score Separation Histogram */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* ROC Curve */}
        <div className="surface-card rounded-xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Receiver Operating Characteristic (ROC)</h3>
              <p className="text-xs text-[var(--text-muted)]">True Positive Rate vs False Positive Rate across thresholds</p>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px]">
              <span className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                <span className="h-0.5 w-3 bg-emerald-600" /> Champion
              </span>
              {challenger && (
                <span className="flex items-center gap-1.5 text-blue-700 dark:text-blue-400">
                  <span className="h-0.5 w-3 bg-blue-600" /> Challenger
                </span>
              )}
            </div>
          </div>

          <svg viewBox="0 0 320 250" className="h-64 w-full">
            {[0, 0.25, 0.5, 0.75, 1].map((g) => (
              <g key={g}>
                <line x1="36" y1={224 - g * 196} x2="296" y2={224 - g * 196} stroke="var(--border-hairline)" strokeDasharray="3 3" />
                <line x1={36 + g * 260} y1="28" x2={36 + g * 260} y2="224" stroke="var(--border-hairline)" strokeDasharray="3 3" />
                <text x="28" y={228 - g * 196} textAnchor="end" className="fill-[var(--text-muted)] font-mono text-[9px]">
                  {g.toFixed(1)}
                </text>
                <text x={36 + g * 260} y="240" textAnchor="middle" className="fill-[var(--text-muted)] font-mono text-[9px]">
                  {g.toFixed(1)}
                </text>
              </g>
            ))}
            {/* Random baseline diagonal */}
            <line x1="36" y1="224" x2="296" y2="28" stroke="var(--border-strong)" strokeDasharray="4 4" strokeWidth="1" />

            {champion && (
              <polyline
                fill="none"
                stroke="#059669"
                strokeWidth="2.4"
                strokeLinejoin="round"
                points={rocPath(champion.metrics.rocCurve)}
              />
            )}
            {challenger && (
              <polyline
                fill="none"
                stroke="#1d4ed8"
                strokeWidth="2.4"
                strokeDasharray="5 3"
                strokeLinejoin="round"
                points={rocPath(challenger.metrics.rocCurve)}
              />
            )}
          </svg>
        </div>

        {/* Score Separation Histogram */}
        <div className="surface-card rounded-xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Score Class Separation Histogram</h3>
              <p className="text-xs text-[var(--text-muted)]">Legitimate vs Confirmed Fraud decile separation (0–100)</p>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px]">
              <span className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                <span className="h-2.5 w-2.5 rounded-xs bg-emerald-600/75" /> Legit
              </span>
              <span className="flex items-center gap-1.5 text-rose-700 dark:text-rose-400">
                <span className="h-2.5 w-2.5 rounded-xs bg-rose-600/85" /> Fraud
              </span>
            </div>
          </div>

          <svg viewBox="0 0 420 250" className="h-64 w-full">
            {[0, 0.25, 0.5, 0.75, 1].map((g) => (
              <line key={g} x1="20" y1={216 - g * 185} x2="410" y2={216 - g * 185} stroke="var(--border-hairline)" strokeDasharray="3 3" />
            ))}
            {hist.map((b, idx) => {
              const slotW = 390 / Math.max(1, hist.length);
              const x = 20 + idx * slotW;
              const hLegit = (b.legit / maxHistVal) * 180;
              const hFraud = (b.fraud / maxHistVal) * 180;
              return (
                <g key={b.bin}>
                  <rect x={x + 4} y={216 - hLegit} width={slotW * 0.38} height={hLegit} fill="#059669" fillOpacity="0.7" rx="2" />
                  <rect x={x + 4 + slotW * 0.4} y={216 - hFraud} width={slotW * 0.38} height={hFraud} fill="#be123c" fillOpacity="0.88" rx="2" />
                  <text x={x + slotW / 2} y="234" textAnchor="middle" className="fill-[var(--text-muted)] font-mono text-[8.5px]">
                    {b.bin.split('-')[0]}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Feature Weight Comparison Table */}
      {champion && (
        <div className="surface-card overflow-hidden rounded-xl">
          <div className="border-b border-[var(--border-hairline)] px-5 py-3.5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Learned Log-Odds Feature Weights ({weightKeys.length} Features)
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] font-mono text-[10px] uppercase text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-2.5">Feature Identifier</th>
                  <th className="px-4 py-2.5 text-right">Champion Weight</th>
                  {challenger && <th className="px-4 py-2.5 text-right">Challenger Weight</th>}
                  {challenger && <th className="px-4 py-2.5 text-right">Δ Weight</th>}
                  <th className="px-4 py-2.5">Magnitude</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)] font-mono">
                {weightKeys.map((k) => {
                  const cw = champion.weights[k] ?? 0;
                  const nw = challenger ? (challenger.weights[k] ?? 0) : cw;
                  const diff = nw - cw;
                  return (
                    <tr key={k} className="hover:bg-[var(--bg-hover)]">
                      <td className="px-4 py-2 font-medium text-[var(--text-primary)]">{k}</td>
                      <td className="px-4 py-2 text-right text-[var(--text-secondary)]">{cw.toFixed(3)}</td>
                      {challenger && <td className="px-4 py-2 text-right font-semibold text-[var(--accent-cobalt)]">{nw.toFixed(3)}</td>}
                      {challenger && (
                        <td
                          className={`px-4 py-2 text-right font-semibold ${
                            Math.abs(diff) < 0.001
                              ? 'text-[var(--text-muted)]'
                              : diff > 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {diff >= 0 ? '+' : ''}
                          {diff.toFixed(3)}
                        </td>
                      )}
                      <td className="w-48 px-4 py-2">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                          <div
                            className={`h-full rounded-full ${nw >= 0 ? 'bg-rose-600' : 'bg-emerald-600'}`}
                            style={{ width: `${Math.min(100, (Math.abs(nw) / 5.5) * 100)}%` }}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
