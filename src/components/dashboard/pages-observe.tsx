"use client";

import { useState, type ReactNode } from "react";
import { ApiError, api, useApi, useMode } from "@/lib/client";
import { Badge, Btn, Card, Col, DemoNote, Empty, Field, Gate, HBars, KPI, Modal, PageHead, Pager, RangeSelect, SeriesChart, Table, Tabs, compact, inputCls, ms, num, pct, short, statusTone, usd, useToast, when, Json } from "./kit";

export interface PageProps { goto: (id: string) => void }

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

/* ───────────────────────── shared: waterfall + execution/trace detail ───────────────────────── */
export function Waterfall({ spans }: { spans: Row[] }) {
  if (!spans.length) return <p className="text-sm text-neutral-500">No spans recorded.</p>;
  const t0 = Math.min(...spans.map((s) => +new Date(s.startedAt)));
  const t1 = Math.max(...spans.map((s) => +new Date(s.startedAt) + s.durationMs), t0 + 1);
  const total = t1 - t0;
  const depth = (s: Row): number => { let d = 0, p = spans.find((x) => x.spanId === s.parentSpanId); while (p && d < 6) { d++; p = spans.find((x) => x.spanId === p!.parentSpanId); } return d; };
  return (
    <div className="space-y-1" role="list" aria-label="Span waterfall">
      {spans.map((s) => (
        <div key={s.spanId} role="listitem" className="grid grid-cols-[minmax(120px,220px)_1fr_60px] items-center gap-2 text-xs" title={JSON.stringify(s.attributes ?? {})}>
          <span className="truncate" style={{ paddingLeft: depth(s) * 12 }}>{s.name}{s.attributes?.model ? <span className="text-neutral-400"> · {String(s.attributes.model)}</span> : null}</span>
          <div className="relative h-4 rounded bg-neutral-100"><div className={`absolute h-4 rounded ${s.status === "error" ? "bg-red-600" : "bg-black"}`} style={{ left: `${((+new Date(s.startedAt) - t0) / total) * 100}%`, width: `${Math.max(1, (s.durationMs / total) * 100)}%` }} /></div>
          <span className="text-right text-neutral-500">{ms(s.durationMs)}</span>
        </div>
      ))}
    </div>
  );
}

const lvl = (l: string) => (l === "error" ? "bad" : l === "warn" ? "warn" : "neutral") as "bad" | "warn" | "neutral";

export function ExecDetail({ id, onClose, goto }: { id: string | null; onClose: () => void; goto?: (id: string) => void }) {
  const s = useApi<Row>(id ? `executions/${id}` : null);
  return (
    <Modal open={!!id} onClose={onClose} title="Execution" wide>
      <Gate s={s} rows={5}>{(d) => {
        const x = d.execution as Row;
        return (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <KPI label="Status" value={<Badge tone={statusTone(x.status)}>{x.status}</Badge>} hint={`${x.provider}/${x.model}`} />
              <KPI label="Latency" value={ms(x.latencyMs)} hint={x.ttftMs != null ? `TTFT ${ms(x.ttftMs)}` : "TTFT not measured"} />
              <KPI label="Tokens" value={num((x.inputTokens ?? 0) + (x.outputTokens ?? 0))} hint={`${num(x.inputTokens)} in · ${num(x.outputTokens)} out`} />
              <KPI label="Cost" value={usd(x.costUsd)} hint={x.costKind === "unknown" ? "unknown (no verified price)" : x.costKind} />
            </div>
            <p className="text-xs text-neutral-500">ID <code>{x.id}</code> · Trace <code>{x.traceId ?? "—"}</code> · {x.origin} · app {x.appName ?? "—"} · task {x.taskType ?? "—"} · retries {x.retryCount} · fallback {x.fallbackUsed ? "yes" : "no"} · {when(x.createdAt)}{d.promptVersion ? ` · prompt ${d.promptVersion.name} v${d.promptVersion.version}` : ""}</p>
            <div className="grid gap-4 md:grid-cols-2">
              <Card title="Input (stored preview, redacted per workspace policy)"><p className="whitespace-pre-wrap text-sm">{x.promptPreview || "—"}</p></Card>
              <Card title="Output (stored preview)"><p className="whitespace-pre-wrap text-sm">{x.responsePreview ?? x.errorMessage ?? "—"}</p>{x.errorCode && <p className="mt-2 text-xs text-red-700">error code: {x.errorCode}</p>}</Card>
            </div>
            {d.decision && (
              <Card title="Routing decision" right={<Badge>{d.decision.strategy}{d.decision.adaptive ? " · adaptive" : ""}</Badge>}>
                <p className="mb-3 text-sm">{d.decision.reason}</p>
                <Table cols={[
                  { h: "Candidate", r: (c: Row) => <span>{c.provider}/{c.model}{c.excluded && <span className="block text-xs text-red-700">excluded: {c.excluded}</span>}</span> },
                  { h: "Score", r: (c: Row) => (c.excluded ? "—" : c.score) }, { h: "Quality", r: (c: Row) => c.breakdown?.quality ?? "—" }, { h: "Latency", r: (c: Row) => c.breakdown?.latency ?? "—" }, { h: "Cost", r: (c: Row) => c.breakdown?.cost ?? "—" }, { h: "Reliab.", r: (c: Row) => c.breakdown?.reliability ?? "—" },
                ]} rows={d.decision.candidates as Row[]} />
                <p className="mt-2 text-xs text-neutral-500">Est. cost {usd(d.decision.estimatedCostUsd)} · baseline cost {usd(d.decision.baselineCostUsd)}</p>
              </Card>
            )}
            <Card title="Attempts (transport retries and fallbacks)"><Table cols={[
              { h: "#", r: (a: Row) => a.attemptNo }, { h: "Kind", r: (a: Row) => <Badge>{a.kind}</Badge> }, { h: "Model", r: (a: Row) => `${a.provider}/${a.model}` },
              { h: "Status", r: (a: Row) => <Badge tone={statusTone(a.status)}>{a.status}</Badge> }, { h: "Latency", r: (a: Row) => ms(a.latencyMs) }, { h: "Error", r: (a: Row) => a.errorMessage ?? "—", cls: "max-w-xs truncate" },
            ]} rows={d.attempts as Row[]} /></Card>
            <Card title="Trace" right={x.traceId && goto ? <Btn small kind="ghost" onClick={() => { onClose(); goto("observability/traces"); }}>Open traces</Btn> : null}><Waterfall spans={d.spans as Row[]} /></Card>
            {(d.evaluations as Row[]).length > 0 && <Card title="Evaluation results">{(d.evaluations as Row[]).map((e) => <div key={e.id} className="mb-2 text-sm"><Badge tone={statusTone(e.status)}>{e.status}</Badge> overall {e.overall != null ? pct(e.overall) : "—"} · {Object.entries(e.scores as Row).map(([k, v]) => `${k} ${(v as Row).score != null ? pct((v as Row).score) : "—"}`).join(" · ")}</div>)}</Card>}
            <Card title="Logs"><ul className="space-y-1 text-xs">{(d.logs as Row[]).map((l) => <li key={l.id} className="flex gap-2"><Badge tone={lvl(l.level)}>{l.level}</Badge><span className="meta text-[10px] text-neutral-500">{l.event}</span><span>{l.message}</span></li>)}{!(d.logs as Row[]).length && <li className="text-neutral-500">No logs.</li>}</ul></Card>
          </div>
        );
      }}</Gate>
    </Modal>
  );
}

/* ───────────────────────── Overview ───────────────────────── */
export function Overview({ goto }: PageProps) {
  const mode = useMode();
  const s = useApi<Row>("overview", { poll: 15000 });
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <PageHead title="Overview" blurb="Observe → Evaluate → Optimize. Every figure below is aggregated from stored executions, routing decisions and evaluation results." right={<Btn kind="ghost" onClick={s.reload}>Refresh</Btn>} />
      <DemoNote mode={mode} />
      <Gate s={s} rows={6}>{(d) => {
        const t = d.totals as Row;
        const none = t.total === 0;
        return (
          <div className="space-y-6">
            {none && mode === "live" && (
              <Empty title="No live executions yet" body={d.connectedProviders.length ? "Run a routed execution from the Executions page, or send events from your application with the SDK / ingest API." : "Start by connecting a provider with a real API key, then run an execution. Nothing is simulated in live mode."} action={<div className="flex gap-2"><Btn onClick={() => goto(d.connectedProviders.length ? "observability/executions" : "models/providers")}>{d.connectedProviders.length ? "Run an execution" : "Connect a provider"}</Btn>{d.demoExecutions > 0 && <Btn kind="ghost" onClick={() => { localStorage.setItem("nx_mode", "demo"); location.reload(); }}>Explore demo data</Btn>}</div>} />
            )}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <KPI label="AI executions (30d)" value={num(t.total)} hint={`${num(t.retries)} retries · ${num(t.fallbacks)} fallbacks`} />
              <KPI label="Success rate" value={pct(t.successRate, 1)} hint={`${num(t.success)} ok`} />
              <KPI label="Failure rate" value={t.total ? pct(t.failed / t.total, 1) : "—"} hint={`${num(t.failed)} failed`} tone={t.failed ? "bad" : undefined} />
              <KPI label="Avg latency" value={ms(t.avg)} hint={`p95 ${ms(t.p95)}`} />
              <KPI label="Tokens" value={compact(t.tokens)} hint={`${compact(t.inTok)} in · ${compact(t.outTok)} out`} />
              <KPI label="Estimated cost" value={t.cost != null ? usd(t.cost) : "—"} hint={t.costUnknown ? `${num(t.costUnknown)} executions without a price` : t.total ? "all priced" : ""} />
              <KPI label="Active providers" value={mode === "live" ? d.connectedProviders.length : d.byProvider.length} hint={mode === "live" ? "connected with a key" : "with sample traffic"} />
              <KPI label="Open alerts" value={d.openAlerts} hint={<button className="underline" onClick={() => goto("observability/alerts")}>View alerts</button>} tone={d.openAlerts ? "bad" : undefined} />
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              <Card title="Request volume (30d)" className="lg:col-span-2"><SeriesChart data={(d.series as Row[]).map((p) => ({ label: p.t.slice(0, 10), value: p.n }))} /></Card>
              <Card title="Model usage distribution"><HBars rows={(d.byModel as Row[]).slice(0, 6).map((m) => ({ label: m.model, value: m.n }))} /></Card>
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card title="Recent executions" right={<Btn small kind="ghost" onClick={() => goto("observability/executions")}>All</Btn>}>
                {d.recent.length ? <Table cols={[{ h: "When", r: (r: Row) => when(r.createdAt) }, { h: "Model", r: (r: Row) => r.model }, { h: "Status", r: (r: Row) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> }, { h: "Latency", r: (r: Row) => ms(r.latencyMs) }]} rows={d.recent as Row[]} onRow={(r) => setOpen(r.id)} /> : <p className="text-sm text-neutral-500">None yet.</p>}
              </Card>
              <Card title="Recent errors">{d.recentErrors.length ? <ul className="space-y-2 text-sm">{(d.recentErrors as Row[]).map((e) => <li key={e.id}><button className="text-left hover:underline" onClick={() => setOpen(e.id)}><Badge tone="bad">{e.errorCode ?? "error"}</Badge> {e.model} <span className="text-neutral-500">— {String(e.error ?? "").slice(0, 80)}</span></button></li>)}</ul> : <p className="text-sm text-neutral-500">No errors in this period.</p>}</Card>
              <Card title="Routing activity" right={<Btn small kind="ghost" onClick={() => goto("routing/decisions")}>All</Btn>}>{d.decisions.length ? <ul className="space-y-1 text-sm">{(d.decisions as Row[]).map((r) => <li key={r.id}>{when(r.createdAt)} · <b>{r.model}</b> <span className="text-neutral-500">via {r.strategy}{r.taskType ? ` · ${r.taskType}` : ""}</span></li>)}</ul> : <p className="text-sm text-neutral-500">No routing decisions yet.</p>}</Card>
              <Card title="Evaluation performance" right={<Btn small kind="ghost" onClick={() => goto("evaluations/runs")}>All</Btn>}>{d.evalRuns.length ? <ul className="space-y-2 text-sm">{(d.evalRuns as Row[]).map((r) => <li key={r.id} className="flex items-center justify-between gap-2"><span className="truncate">{r.name}</span><span className="flex items-center gap-2"><Badge tone={statusTone(r.status)}>{r.status}</Badge><b>{r.summary?.overall != null ? pct(r.summary.overall) : "—"}</b></span></li>)}</ul> : <p className="text-sm text-neutral-500">No evaluation runs yet.</p>}</Card>
            </div>
            <Card title="Budget utilization (this month)">
              {d.budget.budgetUsd == null ? <p className="text-sm text-neutral-600">No monthly budget set. <button className="underline" onClick={() => goto("settings/workspace")}>Set a budget</button> to get utilization and threshold alerts.</p> : (
                <div><div className="h-3 rounded-full bg-neutral-100"><div className={`h-3 rounded-full ${d.budget.utilization >= 1 ? "bg-red-600" : "bg-black"}`} style={{ width: `${Math.min(100, (d.budget.utilization ?? 0) * 100)}%` }} /></div>
                  <p className="mt-2 text-sm">{usd(d.budget.monthToDateUsd)} of {usd(d.budget.budgetUsd)} ({pct(d.budget.utilization, 1)}) · projected {usd(d.budget.projectedMonthUsd)}</p><p className="text-xs text-neutral-500">{d.budget.projectionNote}</p></div>
              )}
            </Card>
          </div>
        );
      }}</Gate>
      <ExecDetail id={open} onClose={() => setOpen(null)} goto={goto} />
    </>
  );
}

/* ───────────────────────── Executions explorer ───────────────────────── */
function RunModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const providers = useApi<{ items: Row[] }>(open ? "providers" : null);
  const policies = useApi<Row>(open ? "routing/policies" : null);
  const [prompt, setPrompt] = useState("");
  const [strategy, setStrategy] = useState("balanced");
  const [policyId, setPolicyId] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Row | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const connected = (providers.data?.items ?? []).filter((p) => p.connected);
  async function run() {
    setBusy(true); setErr(null); setRes(null);
    try { setRes(await api<Row>("executions", { method: "POST", json: { prompt, ...(policyId ? { policyId } : { strategy }), app: "console" } })); onDone(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Modal open={open} onClose={onClose} title="Run a live execution">
      {providers.data && connected.length === 0 ? <Empty title="No provider connected" body="Add a real API key under Models → Provider connections. NexusAI never fakes a provider response." /> : (
        <div className="space-y-4">
          <Field label="Prompt"><textarea className={inputCls} rows={4} maxLength={16000} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="e.g. Explain what an LLM router does in two sentences." /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Strategy"><select className={inputCls} value={strategy} onChange={(e) => setStrategy(e.target.value)} disabled={!!policyId}>{["balanced", "quality", "speed", "cost"].map((s) => <option key={s}>{s}</option>)}</select></Field>
            <Field label="…or routing policy"><select className={inputCls} value={policyId} onChange={(e) => setPolicyId(e.target.value)}><option value="">(use strategy)</option>{((policies.data?.items as Row[]) ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          </div>
          <p className="text-xs text-neutral-500">Sends a real request through the unified pipeline (classify → rank → call → retry/fallback → record). Connected: {connected.map((c) => c.label).join(", ") || "…"}.</p>
          {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
          {res && (
            <div className="rounded-xl border border-black/10 p-4 text-sm">
              <div className="mb-2 flex flex-wrap items-center gap-2"><Badge tone={statusTone(res.status)}>{res.status}</Badge><b>{res.provider}/{res.model}</b><span className="text-neutral-500">{ms(res.latencyMs)} · {res.attempts} attempt(s) · cost {res.costUsd != null ? usd(res.costUsd) : "unknown"} ({res.costKind})</span></div>
              <p className="max-h-40 overflow-auto whitespace-pre-wrap">{res.response ?? res.error}</p><p className="mt-2 text-xs text-neutral-500">{res.routing?.reason}</p>
            </div>
          )}
          <div className="flex justify-end gap-2"><Btn kind="ghost" onClick={onClose}>Close</Btn><Btn onClick={run} disabled={busy || !prompt.trim() || !connected.length}>{busy ? "Running…" : "Run"}</Btn></div>
        </div>
      )}
    </Modal>
  );
}

export function Executions({ goto }: PageProps) {
  const mode = useMode();
  const [f, setF] = useState({ q: "", provider: "", model: "", status: "", app: "", sort: "created", dir: "desc", from: "", to: "", page: 1 });
  const set = (k: string, v: string | number) => setF((x) => ({ ...x, [k]: v, page: k === "page" ? Number(v) : 1 }));
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== "" && v !== 0).map(([k, v]) => [k, String(v)])).toString();
  const s = useApi<Row>(`executions?${qs}&pageSize=20`, { poll: 20000 });
  const [open, setOpen] = useState<string | null>(null);
  const [run, setRun] = useState(false);
  const facets = (s.data?.facets ?? { models: [], providers: [], apps: [] }) as { models: string[]; providers: string[]; apps: string[] };
  return (
    <>
      <PageHead title="Executions" blurb="Search every AI call with its tokens, latency, cost, retries, routing decision, trace and evaluation results." right={mode === "live" ? <Btn onClick={() => setRun(true)}>Run execution</Btn> : <Badge tone="demo">Demo data</Badge>} />
      <DemoNote mode={mode} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-8">
        <input aria-label="Search" className={`${inputCls} col-span-2`} placeholder="Search prompt / response / error" value={f.q} onChange={(e) => set("q", e.target.value)} />
        <select aria-label="Provider" className={inputCls} value={f.provider} onChange={(e) => set("provider", e.target.value)}><option value="">All providers</option>{facets.providers.map((p) => <option key={p}>{p}</option>)}</select>
        <select aria-label="Model" className={inputCls} value={f.model} onChange={(e) => set("model", e.target.value)}><option value="">All models</option>{facets.models.map((m) => <option key={m} value={m.split("/")[1]}>{m}</option>)}</select>
        <select aria-label="Status" className={inputCls} value={f.status} onChange={(e) => set("status", e.target.value)}><option value="">Any status</option><option>success</option><option>failed</option></select>
        <select aria-label="Application" className={inputCls} value={f.app} onChange={(e) => set("app", e.target.value)}><option value="">All apps</option>{facets.apps.map((a) => <option key={a}>{a}</option>)}</select>
        <select aria-label="Sort" className={inputCls} value={`${f.sort}:${f.dir}`} onChange={(e) => { const [a, b] = e.target.value.split(":"); setF((x) => ({ ...x, sort: a, dir: b, page: 1 })); }}>
          {[["created:desc", "Newest"], ["created:asc", "Oldest"], ["latency:desc", "Slowest"], ["cost:desc", "Most expensive"], ["tokens:desc", "Most tokens"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <input aria-label="From" type="datetime-local" className={inputCls} value={f.from} onChange={(e) => set("from", e.target.value ? new Date(e.target.value).toISOString() : "")} />
        <input aria-label="To" type="datetime-local" className={inputCls} onChange={(e) => set("to", e.target.value ? new Date(e.target.value).toISOString() : "")} />
      </div>
      <Gate s={s} rows={6} isEmpty={(d) => d.total === 0 && !qs.replace(/page=\d+|sort=\w+|dir=\w+/g, "").replace(/&/g, "")} empty={{ title: mode === "live" ? "No live executions yet" : "No sample executions", body: mode === "live" ? "Run one with the button above, or record executions from your app via the ingest API / SDK." : "Load sample data from Settings → Workspace.", action: mode === "live" ? <Btn onClick={() => setRun(true)}>Run execution</Btn> : undefined }}>{(d) => (
        <>
          {d.total === 0 ? <Empty title="No executions match these filters" body="Clear a filter or widen the date range." action={<Btn kind="ghost" onClick={() => setF({ q: "", provider: "", model: "", status: "", app: "", sort: "created", dir: "desc", from: "", to: "", page: 1 })}>Reset filters</Btn>} /> : (
            <Table rows={d.items as Row[]} onRow={(r) => setOpen(r.id)} id={(r) => r.id} cols={[
              { h: "When", r: (r) => when(r.createdAt) }, { h: "App", r: (r) => r.appName ?? "—" }, { h: "Model", r: (r) => <span>{r.model}<span className="block text-xs text-neutral-500">{r.provider} · {r.taskType ?? "—"}</span></span> },
              { h: "Status", r: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> }, { h: "Tokens", r: (r) => num((r.inputTokens ?? 0) + (r.outputTokens ?? 0) || null) }, { h: "Latency", r: (r) => ms(r.latencyMs) },
              { h: "Cost", r: (r) => <span title={r.costKind}>{usd(r.costUsd)}{r.costKind === "illustrative" ? "*" : ""}</span> }, { h: "Retry/Fallback", r: (r) => `${r.retryCount}/${r.fallbackUsed ? "yes" : "no"}` },
              { h: "Prompt", r: (r) => <span className="line-clamp-1 max-w-[220px] text-neutral-600">{r.promptPreview}</span> },
            ] as Col<Row>[]} />
          )}
          <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={(p) => set("page", p)} />
          {mode === "demo" && <p className="mt-2 text-xs text-neutral-500">* illustrative price, not an official rate.</p>}
        </>
      )}</Gate>
      <ExecDetail id={open} onClose={() => setOpen(null)} goto={goto} />
      <RunModal open={run} onClose={() => setRun(false)} onDone={s.reload} />
    </>
  );
}

/* ───────────────────────── Traces ───────────────────────── */
export function Traces() {
  const mode = useMode();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const s = useApi<Row>(`traces?page=${page}&pageSize=20${q ? `&q=${q}` : ""}`);
  const [open, setOpen] = useState<string | null>(null);
  const t = useApi<Row>(open ? `traces/${open}` : null);
  return (
    <>
      <PageHead title="Traces" blurb="Each trace links the request, routing decision, provider attempts (retries and fallbacks) and evaluation outcome. IDs follow OpenTelemetry sizes." />
      <DemoNote mode={mode} />
      <input aria-label="Trace id prefix" className={`${inputCls} mb-4 max-w-sm`} placeholder="Filter by trace id prefix (hex)" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
      <Gate s={s} rows={5} isEmpty={(d) => d.total === 0} empty={{ title: "No traces", body: "Traces are created for every execution. Run one or ingest events from your app." }}>{(d) => (
        <>
          <Table rows={d.items as Row[]} onRow={(r) => setOpen(r.traceId)} id={(r) => r.traceId} cols={[
            { h: "Trace", r: (r) => <code className="text-xs">{short(r.traceId, 12)}…</code> }, { h: "Root span", r: (r) => r.root }, { h: "Spans", r: (r) => r.spans }, { h: "Errors", r: (r) => (r.errors ? <Badge tone="bad">{r.errors}</Badge> : "0") },
            { h: "Duration", r: (r) => ms(r.durationMs) }, { h: "Started", r: (r) => when(r.startedAt) },
          ] as Col<Row>[]} />
          <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
        </>
      )}</Gate>
      <Modal open={!!open} onClose={() => setOpen(null)} title="Trace" wide>
        <Gate s={t} rows={4}>{(d) => (
          <div className="space-y-5">
            <p className="text-xs text-neutral-500"><code>{d.traceId}</code></p>
            <Card title="Span waterfall"><Waterfall spans={d.spans as Row[]} /></Card>
            <Card title="Executions in this trace"><Table rows={d.executions as Row[]} cols={[{ h: "Model", r: (r: Row) => `${r.provider}/${r.model}` }, { h: "Origin", r: (r: Row) => r.origin }, { h: "Status", r: (r: Row) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> }, { h: "Latency", r: (r: Row) => ms(r.latencyMs) }, { h: "Cost", r: (r: Row) => usd(r.costUsd) }]} /></Card>
            <Card title="Span attributes"><Json v={(d.spans as Row[]).map((x) => ({ name: x.name, status: x.status, durationMs: x.durationMs, attributes: x.attributes }))} /></Card>
            <p className="text-xs text-neutral-500">{d.format}</p>
          </div>
        )}</Gate>
      </Modal>
    </>
  );
}

/* ───────────────────────── Logs ───────────────────────── */
export function Logs() {
  const mode = useMode();
  const [f, setF] = useState({ level: "", event: "", provider: "", q: "", traceId: "", executionId: "", page: 1 });
  const set = (k: string, v: string | number) => setF((x) => ({ ...x, [k]: v, page: k === "page" ? Number(v) : 1 }));
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== "").map(([k, v]) => [k, String(v)])).toString();
  const s = useApi<Row>(`logs?${qs}&pageSize=50`, { poll: 20000 });
  return (
    <>
      <PageHead title="Logs" blurb="Structured, secret-scrubbed events: requests, responses, provider errors, routing, retries, fallbacks and evaluations." />
      <DemoNote mode={mode} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-6">
        <select aria-label="Level" className={inputCls} value={f.level} onChange={(e) => set("level", e.target.value)}><option value="">All levels</option>{["debug", "info", "warn", "error"].map((l) => <option key={l}>{l}</option>)}</select>
        <select aria-label="Event" className={inputCls} value={f.event} onChange={(e) => set("event", e.target.value)}><option value="">All events</option>{["request", "response", "provider_error", "routing", "retry", "fallback", "evaluation", "system"].map((l) => <option key={l}>{l}</option>)}</select>
        <input aria-label="Provider" className={inputCls} placeholder="Provider" value={f.provider} onChange={(e) => set("provider", e.target.value)} />
        <input aria-label="Search" className={inputCls} placeholder="Message contains…" value={f.q} onChange={(e) => set("q", e.target.value)} />
        <input aria-label="Trace id" className={inputCls} placeholder="Trace ID" value={f.traceId} onChange={(e) => set("traceId", e.target.value.trim())} />
        <input aria-label="Execution id" className={inputCls} placeholder="Execution ID" value={f.executionId} onChange={(e) => set("executionId", e.target.value.trim())} />
      </div>
      <Gate s={s} rows={6} isEmpty={(d) => d.total === 0} empty={{ title: "No log events match", body: "Logs appear as executions run. Adjust the filters if you expected results." }}>{(d) => (
        <>
          <Table rows={d.items as Row[]} id={(r) => r.id} cols={[
            { h: "Time", r: (r) => when(r.createdAt) }, { h: "Level", r: (r) => <Badge tone={lvl(r.level)}>{r.level}</Badge> }, { h: "Event", r: (r) => <span className="meta text-[10px]">{r.event}</span> },
            { h: "Message", r: (r) => <details><summary className="cursor-pointer">{r.message}</summary><div className="mt-2 text-xs text-neutral-500">{r.provider}/{r.model} · trace {short(r.traceId, 12)} · exec {short(r.executionId, 8)}<Json v={r.attributes ?? {}} /></div></details> },
          ] as Col<Row>[]} />
          <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={(p) => set("page", p)} />
        </>
      )}</Gate>
    </>
  );
}

/* ───────────────────────── Metrics ───────────────────────── */
export function Metrics() {
  const mode = useMode();
  const [range, setRange] = useState("7d");
  const s = useApi<Row>(`metrics?range=${range}`, { poll: 20000 });
  return (
    <>
      <PageHead title="Metrics" blurb="Latency percentiles, throughput, tokens and error distribution computed in SQL from stored executions." right={<RangeSelect value={range} onChange={setRange} />} />
      <DemoNote mode={mode} />
      <Gate s={s} rows={6} isEmpty={(d) => d.totals.total === 0} empty={{ title: "No executions in this range", body: mode === "live" ? "Nothing has been recorded yet for this window. Try a wider range or run an execution." : "Try a wider range." }}>{(d) => {
        const t = d.totals as Row;
        const lab = (p: Row) => (range === "30d" || range === "7d" ? p.t.slice(5, 10) + (range === "7d" ? ` ${p.t.slice(11, 13)}h` : "") : p.t.slice(11, 16));
        return (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-6">
              <KPI label="Requests" value={num(t.total)} /><KPI label="Success rate" value={pct(t.successRate, 1)} hint={`${num(t.failed)} failed`} /><KPI label="Avg latency" value={ms(t.avg)} />
              <KPI label="P50" value={ms(t.p50)} /><KPI label="P95" value={ms(t.p95)} /><KPI label="P99" value={ms(t.p99)} />
              <KPI label="Input tokens" value={compact(t.inTok)} /><KPI label="Output tokens" value={compact(t.outTok)} /><KPI label="Avg TTFT" value={ms(t.ttft)} hint={t.ttft == null ? "not measured" : ""} />
              <KPI label="Retries" value={num(t.retries)} /><KPI label="Fallbacks" value={num(t.fallbacks)} /><KPI label="Cost (known)" value={t.cost != null ? usd(t.cost) : "—"} />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card title="Request volume"><SeriesChart data={(d.series as Row[]).map((p) => ({ label: lab(p), value: p.n }))} /></Card>
              <Card title="Average latency (successful)"><SeriesChart kind="line" fmt={ms} data={(d.series as Row[]).map((p) => ({ label: lab(p), value: p.avgLatency }))} /></Card>
              <Card title="Token consumption"><SeriesChart fmt={compact} data={(d.series as Row[]).map((p) => ({ label: lab(p), value: p.tokens }))} /></Card>
              <Card title="Error distribution"><HBars rows={(d.errors as Row[]).map((e) => ({ label: e.code, value: e.n }))} /></Card>
            </div>
            <Card title="By provider"><Table rows={d.byProvider as Row[]} cols={[{ h: "Provider", r: (r: Row) => r.provider }, { h: "Requests", r: (r: Row) => num(r.n) }, { h: "Failed", r: (r: Row) => num(r.failed) }, { h: "Avg latency", r: (r: Row) => ms(r.avgLatency) }, { h: "Tokens", r: (r: Row) => compact(r.tokens) }, { h: "Cost", r: (r: Row) => usd(r.cost) }]} /></Card>
            <Card title="Model utilization"><Table rows={d.byModel as Row[]} cols={[{ h: "Model", r: (r: Row) => `${r.provider}/${r.model}` }, { h: "Share", r: (r: Row) => pct(r.n / t.total, 0) }, { h: "Requests", r: (r: Row) => num(r.n) }, { h: "Fail %", r: (r: Row) => pct(r.failed / r.n, 1) }, { h: "Avg", r: (r: Row) => ms(r.avgLatency) }, { h: "P95", r: (r: Row) => ms(r.p95) }, { h: "Tokens", r: (r: Row) => compact(r.tokens) }, { h: "Cost", r: (r: Row) => (r.costKnown ? usd(r.cost) : "unknown") }]} /></Card>
          </div>
        );
      }}</Gate>
    </>
  );
}

/* ───────────────────────── Costs ───────────────────────── */
export function Costs({ goto }: PageProps) {
  const mode = useMode();
  const [range, setRange] = useState("30d");
  const s = useApi<Row>(`costs?range=${range}`);
  return (
    <>
      <PageHead title="Costs" blurb="Cost = uncached input × input rate + cached input × cached rate + output × output rate, using the pricing registry. Unknown prices stay unknown." right={<RangeSelect value={range} onChange={setRange} />} />
      <DemoNote mode={mode} />
      <Gate s={s} rows={6}>{(d) => (
        <div className="space-y-6">
          {d.unpricedModels.length > 0 && <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm"><b>{d.unpricedModels.length} model(s) have executions but no usable price</b> ({(d.unpricedModels as Row[]).map((m) => m.model).join(", ")}). Their cost is excluded, not estimated. <button className="underline" onClick={() => goto("models/pricing")}>Add verified pricing</button></div>}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <KPI label={`Total (${d.range})`} value={d.totalUsd != null ? usd(d.totalUsd) : "—"} hint={d.trendPct != null ? `${d.trendPct >= 0 ? "▲" : "▼"} ${Math.abs(d.trendPct).toFixed(0)}% vs previous period` : "no prior-period data"} />
            <KPI label="Month to date" value={d.budget.monthToDateUsd != null ? usd(d.budget.monthToDateUsd) : "—"} hint={d.budget.projectedMonthUsd != null ? `projected ${usd(d.budget.projectedMonthUsd)}` : ""} />
            <KPI label="Budget" value={d.budget.budgetUsd != null ? usd(d.budget.budgetUsd) : "not set"} hint={d.budget.utilization != null ? `${pct(d.budget.utilization, 1)} used` : <button className="underline" onClick={() => goto("settings/workspace")}>set budget</button>} />
            <KPI label="Cost basis" value={(d.kinds as Row[]).filter((k) => k.kind !== "unknown").reduce((a, k) => a + k.n, 0)} hint={`${(d.kinds as Row[]).map((k) => `${k.n} ${k.kind}`).join(" · ")}`} />
          </div>
          <Card title="Daily cost"><SeriesChart fmt={usd} data={(d.daily as Row[]).map((p) => ({ label: p.day.slice(5), value: p.cost }))} /></Card>
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="By model"><HBars fmt={usd} rows={(d.byModel as Row[]).filter((m) => m.cost != null).map((m) => ({ label: m.model, value: m.cost, sub: `${m.n} runs` }))} /></Card>
            <Card title="By provider"><HBars fmt={usd} rows={(d.byProvider as Row[]).filter((m) => m.cost != null).map((m) => ({ label: m.provider, value: m.cost }))} /></Card>
            <Card title="By application"><HBars fmt={usd} rows={(d.byApp as Row[]).filter((m) => m.cost != null).map((m) => ({ label: m.app, value: m.cost }))} /></Card>
          </div>
          <Card title="Most expensive executions"><Table rows={d.topExecutions as Row[]} cols={[{ h: "When", r: (r: Row) => when(r.createdAt) }, { h: "Model", r: (r: Row) => `${r.provider}/${r.model}` }, { h: "Cost", r: (r: Row) => usd(r.cost) }, { h: "Basis", r: (r: Row) => <Badge tone={statusTone(r.kind === "estimated" ? "verified" : r.kind)}>{r.kind}</Badge> }]} /></Card>
          <ul className="list-disc pl-5 text-xs text-neutral-500">{(d.notes as string[]).map((n) => <li key={n}>{n}</li>)}</ul>
        </div>
      )}</Gate>
    </>
  );
}

/* ───────────────────────── Alerts ───────────────────────── */
export function Alerts() {
  const mode = useMode();
  const [tab, setTab] = useState<"alerts" | "rules">("alerts");
  const alerts = useApi<Row>(tab === "alerts" ? "alerts" : null, { poll: 30000 });
  const rules = useApi<Row>(tab === "rules" ? "alert-rules" : null);
  const [edit, setEdit] = useState<Row | null>(null);
  const toast = useToast();
  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast.show(ok); alerts.reload(); rules.reload(); setEdit(null); } catch (e) { toast.show((e as Error).message, true); } };
  return (
    <>
      <PageHead title="Alerts" blurb="Threshold rules over live data. An alert is raised once per condition, stays visible until acknowledged or resolved, and auto-resolves when the condition clears." right={<Tabs value={tab} onChange={setTab} options={[{ v: "alerts", label: "History" }, { v: "rules", label: "Rules" }]} />} />
      <DemoNote mode={mode} />
      {tab === "alerts" ? (
        <Gate s={alerts} isEmpty={(d) => d.items.length === 0} empty={{ title: "No alerts", body: "Nothing has crossed a threshold. Rules are evaluated on every execution and whenever this page loads." }}>{(d) => (
          <Table rows={d.items as Row[]} id={(r) => r.id} cols={[
            { h: "When", r: (r) => when(r.createdAt) }, { h: "Severity", r: (r) => <Badge tone={r.severity === "critical" ? "bad" : "warn"}>{r.severity}</Badge> }, { h: "Kind", r: (r) => r.kind }, { h: "Message", r: (r) => r.message },
            { h: "Status", r: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> },
            { h: "", r: (r) => mode === "live" && r.status !== "resolved" ? <div className="flex gap-1">{r.status === "open" && <Btn small kind="ghost" onClick={() => act(() => api(`alerts/${r.id}/ack`, { method: "POST" }), "Acknowledged")}>Ack</Btn>}<Btn small kind="ghost" onClick={() => act(() => api(`alerts/${r.id}/resolve`, { method: "POST" }), "Resolved")}>Resolve</Btn></div> : null },
          ] as Col<Row>[]} />
        )}</Gate>
      ) : (
        <Gate s={rules} isEmpty={(d) => d.items.length === 0} empty={{ title: "No rules", body: "Create a rule to get alerted." }}>{(d) => (
          <>
            <div className="mb-3 flex justify-end">{mode === "live" && <Btn onClick={() => setEdit({ name: "", kind: "error_rate", threshold: 0.2, windowMinutes: 60, minSamples: 10, enabled: true })}>New rule</Btn>}</div>
            <Table rows={d.items as Row[]} id={(r) => r.id} onRow={mode === "live" ? setEdit : undefined} cols={[{ h: "Name", r: (r) => r.name }, { h: "Kind", r: (r) => r.kind }, { h: "Threshold", r: (r) => r.threshold }, { h: "Window", r: (r) => `${r.windowMinutes} min` }, { h: "Min samples", r: (r) => r.minSamples }, { h: "Enabled", r: (r) => (r.enabled ? "yes" : "no") }] as Col<Row>[]} />
            <p className="mt-2 text-xs text-neutral-500">Thresholds: error_rate = fraction (0.2 = 20%) · latency_p95 = ms · cost_spike / token_anomaly = multiple of the 7-day per-window average · budget = fraction of monthly budget · provider_down = circuit breaker open.</p>
            <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Edit rule" : "New rule"}>
              {edit && <RuleForm rule={edit} kinds={d.kinds as string[]} onSave={(r) => act(() => api(r.id ? `alert-rules/${r.id}` : "alert-rules", { method: r.id ? "PUT" : "POST", json: { name: r.name, kind: r.kind, threshold: Number(r.threshold), windowMinutes: Number(r.windowMinutes), minSamples: Number(r.minSamples), enabled: !!r.enabled } }), "Rule saved")} onDelete={edit.id ? () => act(() => api(`alert-rules/${edit.id}`, { method: "DELETE" }), "Rule deleted") : undefined} />}
            </Modal>
          </>
        )}</Gate>
      )}
      {toast.node}
    </>
  );
}

function RuleForm({ rule, kinds, onSave, onDelete }: { rule: Row; kinds: string[]; onSave: (r: Row) => void; onDelete?: () => void }) {
  const [r, setR] = useState<Row>(rule);
  const f = (k: string): ReactNode => <input className={inputCls} value={r[k]} onChange={(e) => setR({ ...r, [k]: e.target.value })} />;
  return (
    <div className="space-y-3">
      <Field label="Name">{f("name")}</Field>
      <Field label="Kind"><select className={inputCls} value={r.kind} onChange={(e) => setR({ ...r, kind: e.target.value })}>{kinds.map((k) => <option key={k}>{k}</option>)}</select></Field>
      <div className="grid grid-cols-3 gap-3"><Field label="Threshold">{f("threshold")}</Field><Field label="Window (min)">{f("windowMinutes")}</Field><Field label="Min samples">{f("minSamples")}</Field></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!r.enabled} onChange={(e) => setR({ ...r, enabled: e.target.checked })} /> Enabled</label>
      <div className="flex justify-between">{onDelete ? <Btn kind="danger" onClick={onDelete}>Delete</Btn> : <span />}<Btn onClick={() => onSave(r)}>Save</Btn></div>
    </div>
  );
}

export { ApiError };
