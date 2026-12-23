"use client";

import { useState } from "react";
import { api, useApi, useMode } from "@/lib/client";
import { Badge, Btn, Card, Col, DemoNote, Empty, Field, Gate, HBars, KPI, Modal, PageHead, Pager, Table, inputCls, ms, num, pct, statusTone, usd, useToast, when } from "./kit";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
const PROVIDERS = ["openai", "anthropic", "gemini", "mistral", "deepseek", "groq"];

/* ───────────────────────── Routing policies ───────────────────────── */
export function Policies() {
  const mode = useMode();
  const s = useApi<Row>("routing/policies");
  const [edit, setEdit] = useState<Row | null>(null);
  const toast = useToast();
  const save = async () => {
    const p = edit!;
    const body = { name: p.name, strategy: p.strategy, weights: Object.fromEntries(Object.entries(p.weights).map(([k, v]) => [k, Number(v)])), constraints: { maxLatencyMs: p.maxLatencyMs ? Number(p.maxLatencyMs) : null, maxInputPricePerMtok: p.maxPrice ? Number(p.maxPrice) : null, allowedProviders: p.allowed.length ? p.allowed : null, requireVerifiedPricing: !!p.requireVerified }, adaptive: !!p.adaptive, maxFallbacks: Number(p.maxFallbacks), maxRetries: Number(p.maxRetries), qualityRetry: { enabled: !!p.qrEnabled, minScore: Number(p.qrMin), maxRetries: Number(p.qrMax) }, isDefault: !!p.isDefault };
    try { await api(p.id ? `routing/policies/${p.id}` : "routing/policies", { method: p.id ? "PUT" : "POST", json: body }); toast.show("Policy saved"); setEdit(null); s.reload(); } catch (e: any) { toast.show(e.message, true); }
  };
  const open = (p?: Row, presets?: Row) => setEdit(p ? { id: p.id, name: p.name, strategy: p.strategy, weights: p.weights, maxLatencyMs: p.constraints.maxLatencyMs ?? "", maxPrice: p.constraints.maxInputPricePerMtok ?? "", allowed: p.constraints.allowedProviders ?? [], requireVerified: p.constraints.requireVerifiedPricing, adaptive: p.adaptive, maxFallbacks: p.maxFallbacks, maxRetries: p.maxRetries, qrEnabled: p.qualityRetry.enabled, qrMin: p.qualityRetry.minScore, qrMax: p.qualityRetry.maxRetries, isDefault: p.isDefault } : { name: "", strategy: "balanced", weights: presets!.balanced, maxLatencyMs: "", maxPrice: "", allowed: [], requireVerified: false, adaptive: true, maxFallbacks: 2, maxRetries: 1, qrEnabled: false, qrMin: 0.6, qrMax: 1, isDefault: false });
  return (
    <>
      <PageHead title="Routing policies" blurb="A policy decides how candidates are ranked (weights), what is allowed (constraints), whether measured history is used (adaptive), and how failures are handled (retries, fallbacks, optional quality retry)." right={mode === "live" ? <Btn onClick={() => s.data && open(undefined, s.data.strategyWeights)}>New policy</Btn> : <Badge tone="demo">Demo data</Badge>} />
      <DemoNote mode={mode} />
      <Gate s={s}>{(d) => (
        <div className="space-y-4">
          <Card title="Built-in strategies (weights over quality / latency / cost / reliability)"><Table rows={Object.entries(d.strategyWeights as Row).map(([k, w]) => ({ k, ...(w as Row) }))} id={(r) => r.k} cols={[{ h: "Strategy", r: (r: Row) => <b>{r.k}</b> }, { h: "Quality", r: (r: Row) => r.quality }, { h: "Latency", r: (r: Row) => r.latency }, { h: "Cost", r: (r: Row) => r.cost }, { h: "Reliability", r: (r: Row) => r.reliability }]} /><p className="mt-2 text-xs text-neutral-500">Scoring is a transparent weighted formula (not machine learning). With adaptive on, measured latency, success rate and evaluation scores replace static priors once enough samples exist.</p></Card>
          <Card title="Your policies">{d.items.length === 0 ? <Empty title="No custom policies" body="Without one, requests use the built-in balanced strategy (adaptive). Create a policy to set weights, constraints and a default." /> : <Table rows={d.items as Row[]} id={(r) => r.id} onRow={mode === "live" ? (r) => open(r) : undefined} cols={[{ h: "Name", r: (r) => <span><b>{r.name}</b> {r.isDefault && <Badge tone="gold">default</Badge>}</span> }, { h: "Strategy", r: (r) => r.strategy }, { h: "Adaptive", r: (r) => (r.adaptive ? "yes" : "no") }, { h: "Fallbacks / retries", r: (r) => `${r.maxFallbacks} / ${r.maxRetries}` }, { h: "Quality retry", r: (r) => (r.qualityRetry.enabled ? `≥${r.qualityRetry.minScore}` : "off") }] as Col<Row>[]} />}</Card>
          <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Edit policy" : "New policy"} wide>
            {edit && <div className="grid gap-4 md:grid-cols-2">
              <Field label="Name"><input className={inputCls} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Field label="Strategy"><select className={inputCls} value={edit.strategy} onChange={(e) => setEdit({ ...edit, strategy: e.target.value, weights: e.target.value === "custom" ? edit.weights : d.strategyWeights[e.target.value] })}>{["balanced", "quality", "speed", "cost", "custom"].map((x) => <option key={x}>{x}</option>)}</select></Field>
              <div className="md:col-span-2 grid grid-cols-4 gap-2">{["quality", "latency", "cost", "reliability"].map((k) => <Field key={k} label={`${k} weight`}><input type="number" step="0.05" min={0} max={1} disabled={edit.strategy !== "custom"} className={inputCls} value={edit.weights[k]} onChange={(e) => setEdit({ ...edit, weights: { ...edit.weights, [k]: e.target.value } })} /></Field>)}<p className="col-span-4 text-xs text-neutral-500">Weights are normalised to sum to 1. Edit them by choosing “custom”.</p></div>
              <Field label="Max expected latency (ms)"><input className={inputCls} value={edit.maxLatencyMs} onChange={(e) => setEdit({ ...edit, maxLatencyMs: e.target.value })} /></Field>
              <Field label="Max input price ($/Mtok, verified prices only)"><input className={inputCls} value={edit.maxPrice} onChange={(e) => setEdit({ ...edit, maxPrice: e.target.value })} /></Field>
              <div className="md:col-span-2"><p className="meta mb-1 text-[11px] text-neutral-500">Allowed providers (none = all)</p><div className="flex flex-wrap gap-3 text-sm">{PROVIDERS.map((p) => <label key={p} className="flex items-center gap-1"><input type="checkbox" checked={edit.allowed.includes(p)} onChange={(e) => setEdit({ ...edit, allowed: e.target.checked ? [...edit.allowed, p] : edit.allowed.filter((x: string) => x !== p) })} />{p}</label>)}</div></div>
              <div className="md:col-span-2 flex flex-wrap gap-5 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" checked={edit.adaptive} onChange={(e) => setEdit({ ...edit, adaptive: e.target.checked })} />Adaptive (use measured history)</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={edit.requireVerified} onChange={(e) => setEdit({ ...edit, requireVerified: e.target.checked })} />Require verified pricing</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={edit.isDefault} onChange={(e) => setEdit({ ...edit, isDefault: e.target.checked })} />Default policy</label></div>
              <Field label="Max fallback models (0–4)"><input type="number" min={0} max={4} className={inputCls} value={edit.maxFallbacks} onChange={(e) => setEdit({ ...edit, maxFallbacks: e.target.value })} /></Field>
              <Field label="Transport retries per model (0–3)"><input type="number" min={0} max={3} className={inputCls} value={edit.maxRetries} onChange={(e) => setEdit({ ...edit, maxRetries: e.target.value })} /></Field>
              <div className="md:col-span-2 rounded-xl border border-black/10 p-3"><label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={edit.qrEnabled} onChange={(e) => setEdit({ ...edit, qrEnabled: e.target.checked })} />Quality-based retry (optional)</label><p className="mb-2 text-xs text-neutral-500">Separate from transport fallback: scores the answer with your first evaluator (relevance) and tries the next candidate if below the threshold. Costs extra calls; hard-capped at 2.</p>
                <div className="grid grid-cols-2 gap-3"><Field label="Minimum score (0–1)"><input type="number" step="0.05" className={inputCls} value={edit.qrMin} onChange={(e) => setEdit({ ...edit, qrMin: e.target.value })} /></Field><Field label="Max quality retries (0–2)"><input type="number" min={0} max={2} className={inputCls} value={edit.qrMax} onChange={(e) => setEdit({ ...edit, qrMax: e.target.value })} /></Field></div></div>
              <div className="md:col-span-2 flex justify-between">{edit.id ? <Btn kind="danger" onClick={async () => { try { await api(`routing/policies/${edit.id}`, { method: "DELETE" }); setEdit(null); s.reload(); } catch (e: any) { toast.show(e.message, true); } }}>Delete</Btn> : <span />}<Btn disabled={!edit.name.trim()} onClick={save}>Save policy</Btn></div></div>}
          </Modal>
          {toast.node}
        </div>
      )}</Gate>
    </>
  );
}

/* ───────────────────────── Model selection (dry run) ───────────────────────── */
export function Selection() {
  const mode = useMode();
  const policies = useApi<Row>("routing/policies");
  const [prompt, setPrompt] = useState("");
  const [policyId, setPolicyId] = useState("");
  const [strategy, setStrategy] = useState("balanced");
  const [res, setRes] = useState<Row | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true); setErr(null);
    try { setRes(await api<Row>(`routing/preview?mode=${mode}`, { method: "POST", json: { prompt, ...(policyId ? { policyId } : { strategy }) } })); } catch (e: any) { setErr(e.message); setRes(null); } finally { setBusy(false); }
  }
  return (
    <>
      <PageHead title="Model selection" blurb="Dry-run the router: see how a query is classified and why each model ranks where it does. No provider is called." />
      <DemoNote mode={mode} />
      <Card><div className="grid gap-3 md:grid-cols-3">
        <div className="md:col-span-3"><Field label="Query"><textarea className={inputCls} rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Try: Analyze the trade-offs of event sourcing, step by step." /></Field></div>
        <Field label="Strategy"><select className={inputCls} disabled={!!policyId} value={strategy} onChange={(e) => setStrategy(e.target.value)}>{["balanced", "quality", "speed", "cost"].map((x) => <option key={x}>{x}</option>)}</select></Field>
        <Field label="…or policy"><select className={inputCls} value={policyId} onChange={(e) => setPolicyId(e.target.value)}><option value="">(use strategy)</option>{((policies.data?.items as Row[]) ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <div className="flex items-end"><Btn onClick={go} disabled={busy || !prompt.trim()}>{busy ? "Ranking…" : "Explain routing"}</Btn></div></div></Card>
      {err && <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">{err}</div>}
      {res && (
        <div className="mt-5 space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><KPI label="Task type" value={<span className="text-2xl">{res.classification.taskType}</span>} hint={`confidence ${res.classification.confidence}`} /><KPI label="Complexity" value={<span className="text-2xl">{res.classification.complexity}</span>} hint={res.classification.needsReasoning ? "needs reasoning" : ""} /><KPI label="Est. tokens" value={<span className="text-2xl">{num(res.classification.estInputTokens)} → {num(res.classification.estOutputTokens)}</span>} /><KPI label="Selected" value={<span className="text-xl">{res.selected?.model ?? "none"}</span>} hint={res.selected ? `score ${res.selected.score}` : ""} /></div>
          <Card title="Why"><p className="text-sm">{res.reason}</p><p className="mt-2 text-xs text-neutral-500">Classifier signals: {res.classification.signals.join("; ")}</p></Card>
          <Card title="Candidate ranking and scoring breakdown"><Table rows={res.candidates as Row[]} id={(c) => `${c.provider}/${c.model}`} cols={[{ h: "Model", r: (c: Row) => <span><b>{c.model}</b><span className="block text-xs text-neutral-500">{c.provider}</span>{c.excluded && <span className="block text-xs text-red-700">excluded: {c.excluded}</span>}</span> }, { h: "Score", r: (c: Row) => (c.excluded ? "—" : <b>{c.score}</b>) }, { h: "Quality", r: (c: Row) => c.breakdown?.quality ?? "—", cls: "" }, { h: "Latency", r: (c: Row) => c.breakdown?.latency ?? "—" }, { h: "Cost", r: (c: Row) => c.breakdown?.cost ?? "—" }, { h: "Reliab.", r: (c: Row) => c.breakdown?.reliability ?? "—" }, { h: "Est. cost", r: (c: Row) => (c.breakdown?.estCostUsd != null ? usd(c.breakdown.estCostUsd) : "unknown") }, { h: "Basis", r: (c: Row) => c.excluded ? "" : <span className="text-xs text-neutral-500">q: {c.breakdown.qualityBasis}<br />l: {c.breakdown.latencyBasis}<br />c: {c.breakdown.costBasis}<br />r: {c.breakdown.reliabilityBasis}</span> }]} /></Card>
        </div>
      )}
    </>
  );
}

/* ───────────────────────── Decisions + analytics ───────────────────────── */
export function Decisions() {
  const mode = useMode();
  const [page, setPage] = useState(1);
  const a = useApi<Row>("routing/analytics?days=30");
  const s = useApi<Row>(`routing/decisions?page=${page}&pageSize=15`);
  return (
    <>
      <PageHead title="Routing decisions" blurb="Every decision with its strategy, task type, candidates and outcome. Savings are measured against an explicit baseline." />
      <DemoNote mode={mode} />
      <Gate s={a} rows={3}>{(d) => (
        <div className="mb-6 space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><KPI label="Decisions (30d)" value={num(d.decisions)} /><KPI label="Fallback frequency" value={d.fallback.total ? pct(d.fallback.fallbacks / d.fallback.total, 1) : "—"} hint={`${d.fallback.fallbacks} of ${d.fallback.total} · ${d.fallback.retries} retries`} /><KPI label="Realised savings vs baseline" value={d.savings.savedUsd != null ? usd(d.savings.savedUsd) : "n/a"} hint={`${d.savings.comparableExecutions} comparable executions`} /><KPI label="Actual vs baseline" value={<span className="text-xl">{d.savings.actualUsd != null ? `${usd(d.savings.actualUsd)} / ${usd(d.savings.baselineUsd)}` : "—"}</span>} /></div>
          <p className="text-xs text-neutral-500">{d.savings.baselineDefinition} Executions without verified (or, in demo mode, illustrative) pricing are excluded; no hypothetical savings are shown.</p>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Selected models"><HBars rows={(d.bySelected as Row[]).slice(0, 8).map((m) => ({ label: m.model, value: m.n, sub: `${pct(m.n ? m.success / m.n : null)} ok · ${ms(m.avgLatency)}` }))} /></Card>
            <Card title="Strategy performance"><Table rows={d.byStrategy as Row[]} id={(r) => r.strategy} cols={[{ h: "Strategy", r: (r: Row) => r.strategy }, { h: "Decisions", r: (r: Row) => r.n }, { h: "Success", r: (r: Row) => pct(r.n ? r.success / r.n : null) }, { h: "Avg latency", r: (r: Row) => ms(r.avgLatency) }]} /></Card>
          </div>
        </div>
      )}</Gate>
      <Gate s={s} isEmpty={(d) => d.total === 0} empty={{ title: "No routing decisions yet", body: mode === "live" ? "Decisions are recorded for every gateway execution." : "Load sample data from Settings." }}>{(d) => (
        <><Table rows={d.items as Row[]} id={(r) => r.id} cols={[{ h: "When", r: (r) => when(r.createdAt) }, { h: "Task", r: (r) => r.taskType ?? "—" }, { h: "Strategy", r: (r) => <span>{r.strategy}{r.adaptive ? " · adaptive" : ""}</span> }, { h: "Selected", r: (r) => <b>{r.model}</b> }, { h: "Outcome", r: (r) => <span><Badge tone={statusTone(r.status)}>{r.status}</Badge>{r.fallbackUsed && <Badge tone="warn">fallback</Badge>}</span> }, { h: "Reason", r: (r) => <details><summary className="cursor-pointer text-xs text-neutral-600">{String(r.reason).slice(0, 70)}…</summary><p className="mt-1 text-xs">{r.reason}</p></details> }] as Col<Row>[]} />
          <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} /></>
      )}</Gate>
    </>
  );
}

/* ───────────────────────── Provider health ───────────────────────── */
export function Health({ goto }: { goto: (id: string) => void }) {
  const mode = useMode();
  const s = useApi<Row>("routing/health", { poll: 15000 });
  return (
    <>
      <PageHead title="Provider health" blurb="Last 24h of real attempts per provider, the circuit-breaker state used by the router (opens after 3 consecutive failures, half-opens after 60s), and the last connection test." />
      <DemoNote mode={mode} />
      <Gate s={s} isEmpty={(d) => d.items.length === 0} empty={{ title: "No providers to show", body: "Connect a provider to start tracking its health.", action: <Btn onClick={() => goto("models/providers")}>Connect a provider</Btn> }}>{(d) => (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">{(d.items as Row[]).map((p) => (
          <Card key={p.provider} title={p.label} right={<Badge tone={statusTone(p.circuit)}>circuit {p.circuit}</Badge>}>
            <div className="grid grid-cols-3 gap-2 text-center"><div><p className="text-2xl font-semibold">{p.attempts24h}</p><p className="meta text-[10px] text-neutral-500">attempts</p></div><div><p className="text-2xl font-semibold">{p.successRate24h != null ? pct(p.successRate24h) : "—"}</p><p className="meta text-[10px] text-neutral-500">success</p></div><div><p className="text-2xl font-semibold">{ms(p.p50Ms)}</p><p className="meta text-[10px] text-neutral-500">p50 · p95 {ms(p.p95Ms)}</p></div></div>
            <p className="mt-3 text-xs text-neutral-500">{p.lastError ? `Last error: ${String(p.lastError).slice(0, 120)}` : "No recent errors."}</p>
            <p className="mt-1 text-xs text-neutral-500">Connection test: {p.connectionTest?.at ? `${p.connectionTest.ok ? "passed" : "failed"} ${when(p.connectionTest.at)}` : p.connected ? "not run yet" : "not connected"}</p>
          </Card>))}</div>
      )}</Gate>
    </>
  );
}
