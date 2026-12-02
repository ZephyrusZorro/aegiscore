import { useEffect, useState } from 'react';
import { CheckCircle2, Code2, Pencil, Plus, Shield, Sliders, Trash2, X, XCircle } from 'lucide-react';
import { api, decisionPillClass } from '../lib/api';
import type { DecisionAction, DecisionThresholds, DslFieldSpec, RuleMode, RuleStats } from '../lib/types';

interface Props {
  thresholds: DecisionThresholds;
  onUpdated: () => void;
}

export function RulesPage({ thresholds, onUpdated }: Props) {
  const [rules, setRules] = useState<RuleStats[]>([]);
  const [fields, setFields] = useState<DslFieldSpec[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [expression, setExpression] = useState(
    'tx.amount >= 2000 AND kinematics.countryMismatch == true AND tx.accountAgeDays < 30'
  );
  const [action, setAction] = useState<DecisionAction>('BLOCK');
  const [mode, setMode] = useState<RuleMode>('ACTIVE');
  const [priority, setPriority] = useState(70);
  const [validation, setValidation] = useState<{ valid: boolean; error?: string; referencedFields: string[] }>({
    valid: true,
    referencedFields: [],
  });
  const [submitting, setSubmitting] = useState(false);

  const [draftThresh, setDraftThresh] = useState<DecisionThresholds>(thresholds);
  const [threshSaved, setThreshSaved] = useState(false);

  const load = async () => {
    const res = await api.listRules();
    setRules(res.rules);
    setFields(res.dslFields);
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    setDraftThresh(thresholds);
  }, [thresholds]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (!expression.trim()) {
        setValidation({ valid: false, error: 'Expression cannot be empty', referencedFields: [] });
        return;
      }
      try {
        const v = await api.validateDsl(expression);
        if (!cancelled) setValidation(v);
      } catch {
        // ignore transient error
      }
    }, 160);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [expression]);

  const handleSaveRule = async () => {
    if (!name.trim() || !validation.valid) return;
    setSubmitting(true);
    try {
      const payload = { name: name.trim(), description: description.trim(), expression, action, mode, priority };
      if (editingId) {
        await api.updateRule(editingId, payload);
        setEditingId(null);
      } else {
        await api.createRule(payload);
      }
      setName('');
      setDescription('');
      await load();
      onUpdated();
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (r: RuleStats) => {
    setEditingId(r.rule.id);
    setName(r.rule.name);
    setDescription(r.rule.description);
    setExpression(r.rule.expression);
    setAction(r.rule.action);
    setMode(r.rule.mode);
    setPriority(r.rule.priority);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setName('');
    setDescription('');
  };

  const cycleMode = async (r: RuleStats) => {
    const next: RuleMode = r.rule.mode === 'ACTIVE' ? 'SHADOW' : r.rule.mode === 'SHADOW' ? 'DISABLED' : 'ACTIVE';
    await api.updateRule(r.rule.id, { mode: next });
    await load();
    onUpdated();
  };

  const handleDelete = async (id: string) => {
    await api.deleteRule(id);
    await load();
    onUpdated();
  };

  const saveThresholds = async () => {
    await api.updateThresholds(draftThresh);
    setThreshSaved(true);
    setTimeout(() => setThreshSaved(false), 2000);
    onUpdated();
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left 8 Cols */}
      <div className="space-y-5 lg:col-span-8">
        <div className="surface-card rounded-xl p-5">
          <div className="mb-3.5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <Code2 className="h-4 w-4 text-[var(--accent-cobalt)]" />
              Zero-Eval Safe Policy DSL Compiler
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Rules compile to a sandboxed AST with real-time field &amp; syntax verification; deploy to SHADOW canary before enforcing
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Policy Rule Name (e.g. High-Risk Cross-Border Crypto)"
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-cobalt)] focus:outline-none"
            />
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Compliance rationale / policy note"
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-cobalt)] focus:outline-none"
            />
          </div>

          <div className="mt-3">
            <textarea
              rows={2}
              value={expression}
              onChange={(e) => setExpression(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 font-mono text-xs text-[var(--accent-cobalt)] focus:border-[var(--accent-cobalt)] focus:outline-none"
            />
            <div className="mt-1.5 flex items-center text-xs">
              {validation.valid ? (
                <span className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  AST Valid · References {validation.referencedFields.length} telemetry field(s)
                </span>
              ) : (
                <span className="flex items-center gap-1.5 font-medium text-rose-600 dark:text-rose-400">
                  <XCircle className="h-3.5 w-3.5" />
                  {validation.error}
                </span>
              )}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={action}
                onChange={(e) => setAction(e.target.value as DecisionAction)}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 font-mono text-[var(--text-primary)]"
              >
                <option value="BLOCK">Action: BLOCK</option>
                <option value="REVIEW">Action: REVIEW</option>
                <option value="CHALLENGE_3DS">Action: CHALLENGE_3DS</option>
                <option value="APPROVE">Action: APPROVE</option>
              </select>

              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as RuleMode)}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 font-mono text-[var(--text-primary)]"
              >
                <option value="ACTIVE">Mode: ACTIVE</option>
                <option value="SHADOW">Mode: SHADOW (Canary)</option>
                <option value="DISABLED">Mode: DISABLED</option>
              </select>

              <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5">
                <span className="text-[var(--text-muted)]">Priority</span>
                <input
                  type="number"
                  value={priority}
                  onChange={(e) => setPriority(Number(e.target.value))}
                  className="w-12 bg-transparent font-mono text-[var(--text-primary)] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              {editingId && (
                <button onClick={cancelEdit} className="btn-secondary flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium">
                  <X className="h-3.5 w-3.5" /> Cancel
                </button>
              )}
              <button
                disabled={submitting || !validation.valid || !name.trim()}
                onClick={handleSaveRule}
                className="btn-primary flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" /> {editingId ? 'Update Policy Rule' : 'Deploy Policy Rule'}
              </button>
            </div>
          </div>
        </div>

        {/* Deployed Rules */}
        <div className="surface-card overflow-hidden rounded-xl">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <Shield className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
              Deployed Policy Rules ({rules.length})
            </h2>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">Click mode pill to cycle ACTIVE → SHADOW → DISABLED</span>
          </div>

          <div className="divide-y divide-[var(--border-hairline)]">
            {rules.map((item) => {
              const { rule } = item;
              const modePill =
                rule.mode === 'ACTIVE'
                  ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300 border-emerald-500/35'
                  : rule.mode === 'SHADOW'
                    ? 'bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/35'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-muted)] border-[var(--border-hairline)]';

              return (
                <div key={rule.id} className="p-4 transition hover:bg-[var(--bg-hover)]">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] text-[var(--text-muted)]">P{rule.priority}</span>
                        <span className="text-sm font-semibold text-[var(--text-primary)]">{rule.name}</span>
                        <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${decisionPillClass(rule.action)}`}>
                          {rule.action}
                        </span>
                      </div>
                      {rule.description && <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{rule.description}</p>}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        onClick={() => cycleMode(item)}
                        className={`rounded-md border px-2.5 py-0.5 font-mono text-[10px] font-semibold transition ${modePill}`}
                      >
                        {rule.mode}
                      </button>
                      <button
                        onClick={() => startEdit(item)}
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                        title="Edit rule"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => handleDelete(rule.id)}
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600"
                        title="Delete rule"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <code className="mt-2 block rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--accent-cobalt)]">
                    {rule.expression}
                  </code>

                  <div className="mt-2 flex flex-wrap items-center gap-4 font-mono text-[11px] text-[var(--text-secondary)]">
                    <span>Hits: {item.totalHits}</span>
                    <span className="text-rose-700 dark:text-rose-400">Fraud Caught: {item.confirmedFraudHits}</span>
                    <span className="text-amber-800 dark:text-amber-300">False Positives: {item.falsePositiveHits}</span>
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      Precision: {item.precision !== null ? `${(item.precision * 100).toFixed(1)}%` : 'N/A'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Right 4 Cols */}
      <div className="space-y-5 lg:col-span-4">
        <div className="surface-card rounded-xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <Sliders className="h-4 w-4 text-[var(--accent-cobalt)]" />
              ML Model Cutoffs
            </h3>
            {threshSaved && <span className="font-mono text-xs font-medium text-emerald-700 dark:text-emerald-400">Saved &amp; Audited</span>}
          </div>
          <p className="mb-4 text-xs text-[var(--text-muted)]">
            Live Champion model score thresholds when no deterministic rule overrides.
          </p>

          <div className="space-y-3.5 text-xs">
            {(
              [
                ['challenge', '3DS Step-Up Challenge', 'text-blue-700 dark:text-blue-400'],
                ['review', 'Analyst Review Queue', 'text-amber-800 dark:text-amber-400'],
                ['block', 'Auto-Block Cutoff', 'text-rose-700 dark:text-rose-400'],
              ] as const
            ).map(([key, label, color]) => (
              <div key={key}>
                <div className="mb-1 flex justify-between">
                  <span className="font-medium text-[var(--text-secondary)]">{label}</span>
                  <span className={`font-mono font-bold ${color}`}>{draftThresh[key]}</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={98}
                  value={draftThresh[key]}
                  onChange={(e) => setDraftThresh({ ...draftThresh, [key]: Number(e.target.value) })}
                  className="w-full accent-blue-700"
                />
              </div>
            ))}
          </div>

          <button
            onClick={saveThresholds}
            disabled={!(draftThresh.challenge < draftThresh.review && draftThresh.review < draftThresh.block)}
            className="btn-primary mt-4 w-full rounded-lg py-2 text-xs font-semibold"
          >
            Save Production Thresholds
          </button>
        </div>

        <div className="surface-card rounded-xl p-4">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
            DSL Telemetry Schema
          </h3>
          <p className="mb-2.5 text-[11px] text-[var(--text-muted)]">Click any field to insert into the expression editor.</p>
          <div className="max-h-[430px] space-y-1.5 overflow-y-auto pr-1">
            {fields.map((f) => (
              <button
                key={f.path}
                onClick={() => setExpression((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${f.path}`)}
                className="flex w-full flex-col rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-left transition hover:border-[var(--accent-cobalt)]"
              >
                <div className="flex w-full items-center justify-between">
                  <code className="text-[11px] font-medium text-[var(--accent-cobalt)]">{f.path}</code>
                  <span className="font-mono text-[9px] uppercase text-[var(--text-muted)]">{f.type}</span>
                </div>
                <span className="text-[10px] text-[var(--text-secondary)]">{f.description}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
