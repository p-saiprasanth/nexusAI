"use client";

import { useState } from "react";
import { api, useApi, useMode } from "@/lib/client";
import { Badge, Btn, Card, Col, DemoNote, Empty, Field, Gate, KPI, Modal, PageHead, Pager, Table, compact, inputCls, ms, num, pct, statusTone, usd, useToast, when } from "./kit";
import type { PageProps } from "./pages-observe";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
const MODELS = [["openai", "gpt-4o-mini"], ["anthropic", "claude-sonnet-4-5"], ["gemini", "gemini-2.5-flash"], ["mistral", "mistral-small-latest"], ["deepseek", "deepseek-chat"], ["groq", "llama-3.3-70b-versatile"]];

/* ───────────────────────── Datasets ───────────────────────── */
function DatasetDetail({ id, onClose, onChange }: { id: string | null; onClose: () => void; onChange: () => void }) {
  const mode = useMode();
  const [page, setPage] = useState(1);
  const s = useApi<Row>(id ? `datasets/${id}?page=${page}&pageSize=10` : null);
  const [edit, setEdit] = useState<Row | null>(null);
  const [imp, setImp] = useState<{ format: string; content: string } | null>(null);
  const [errs, setErrs] = useState<{ line: number; message: string }[]>([]);
  const toast = useToast();
  const act = async (fn: () => Promise<any>, ok: string) => { try { const r = await fn(); toast.show(typeof ok === "string" ? ok : "Done"); s.reload(); onChange(); return r; } catch (e: any) { if (e.details) setErrs(e.details); toast.show(e.message, true); } };
  const live = mode === "live";
  return (
    <Modal open={!!id} onClose={onClose} title="Dataset" wide>
      <Gate s={s} rows={4}>{(d) => (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-lg font-semibold">{d.dataset.name}</p><p className="text-sm text-neutral-600">{d.dataset.description}</p></div>
            {live && <div className="flex gap-2"><Btn small kind="ghost" onClick={() => setEdit({ input: "", expectedOutput: "", referenceContext: "", criteria: "", tags: "" })}>Add case</Btn><Btn small kind="ghost" onClick={() => setImp({ format: "csv", content: "" })}>Import</Btn><Btn small onClick={() => act(() => api(`datasets/${d.dataset.id}/versions`, { method: "POST" }), "Version snapshot saved")}>Snapshot version</Btn><Btn small kind="danger" onClick={() => confirm("Delete this dataset, its versions and runs?") && act(async () => { await api(`datasets/${d.dataset.id}`, { method: "DELETE" }); onClose(); }, "Dataset deleted")}>Delete</Btn></div>}</div>
          <p className="text-xs text-neutral-500">Versions: {(d.versions as Row[]).map((v) => `v${v.version} (${v.caseCount} cases)`).join(" · ") || "none yet — a version is frozen automatically when you start an evaluation."} · Edits apply to the working head, never to frozen versions.</p>
          {d.total === 0 ? <Empty title="No cases yet" body="Add a case manually or import CSV / JSONL / JSON. Columns: input (or question/prompt), expected_output, reference_context, criteria, tags; extra columns become metadata (e.g. expected_tools)." /> : <>
            <Table rows={d.cases as Row[]} id={(r) => r.id} onRow={live ? (r) => setEdit({ ...r, tags: (r.tags ?? []).join(", "), metadata: r.metadata }) : undefined} cols={[{ h: "Input", r: (r: Row) => <span className="line-clamp-2">{r.input}</span> }, { h: "Expected", r: (r: Row) => <span className="line-clamp-2 text-neutral-600">{r.expectedOutput ?? "—"}</span> }, { h: "Context", r: (r: Row) => (r.referenceContext ? "yes" : "—") }, { h: "Tags", r: (r: Row) => (r.tags ?? []).join(", ") }] as Col<Row>[]} />
            <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} /></>}
          <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Edit case" : "New case"}>
            {edit && <div className="space-y-3">
              <Field label="Input"><textarea className={inputCls} rows={3} value={edit.input} onChange={(e) => setEdit({ ...edit, input: e.target.value })} /></Field>
              <Field label="Expected output"><textarea className={inputCls} rows={2} value={edit.expectedOutput ?? ""} onChange={(e) => setEdit({ ...edit, expectedOutput: e.target.value })} /></Field>
              <Field label="Reference context"><textarea className={inputCls} rows={2} value={edit.referenceContext ?? ""} onChange={(e) => setEdit({ ...edit, referenceContext: e.target.value })} /></Field>
              <Field label="Evaluation criteria"><input className={inputCls} value={edit.criteria ?? ""} onChange={(e) => setEdit({ ...edit, criteria: e.target.value })} /></Field>
              <Field label="Tags (comma separated)"><input className={inputCls} value={edit.tags ?? ""} onChange={(e) => setEdit({ ...edit, tags: e.target.value })} /></Field>
              <div className="flex justify-between">{edit.id ? <Btn kind="danger" onClick={() => act(async () => { await api(`cases/${edit.id}`, { method: "DELETE" }); setEdit(null); }, "Case deleted")}>Delete</Btn> : <span />}
                <Btn disabled={!edit.input?.trim()} onClick={() => act(async () => { const body = { input: edit.input, expectedOutput: edit.expectedOutput || null, referenceContext: edit.referenceContext || null, criteria: edit.criteria || null, tags: String(edit.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean), metadata: edit.metadata ?? null }; await (edit.id ? api(`cases/${edit.id}`, { method: "PUT", json: body }) : api(`datasets/${d.dataset.id}/cases`, { method: "POST", json: body })); setEdit(null); }, "Case saved")}>Save</Btn></div></div>}
          </Modal>
          <Modal open={!!imp} onClose={() => { setImp(null); setErrs([]); }} title="Import cases">
            {imp && <div className="space-y-3">
              <Field label="Format"><select className={inputCls} value={imp.format} onChange={(e) => setImp({ ...imp, format: e.target.value })}><option value="csv">CSV (header row)</option><option value="jsonl">JSONL (one object per line)</option><option value="json">JSON (array or {"{cases:[…]}"})</option></select></Field>
              <Field label="File"><input type="file" accept=".csv,.jsonl,.json,.txt" className={inputCls} onChange={async (e) => { const f = e.target.files?.[0]; if (f) { const ext = f.name.split(".").pop(); setImp({ format: ext === "jsonl" ? "jsonl" : ext === "json" ? "json" : "csv", content: await f.text() }); } }} /></Field>
              <Field label="…or paste content"><textarea className={`${inputCls} font-mono`} rows={6} value={imp.content} onChange={(e) => setImp({ ...imp, content: e.target.value })} /></Field>
              {errs.length > 0 && <ul role="alert" className="max-h-40 overflow-auto rounded-lg bg-red-50 p-3 text-xs text-red-800">{errs.map((e, i) => <li key={i}>{e.line ? `Line ${e.line}: ` : ""}{e.message}</li>)}</ul>}
              <div className="flex justify-end"><Btn disabled={!imp.content.trim()} onClick={() => act(async () => { setErrs([]); const r = await api<Row>(`datasets/${d.dataset.id}/import`, { method: "POST", json: imp }); if (r.errors?.length) setErrs(r.errors); else setImp(null); toast.show(`Imported ${r.inserted} case(s)${r.skipped ? `, skipped ${r.skipped}` : ""}`); }, "")}>Import</Btn></div></div>}
          </Modal>
          {toast.node}
        </div>
      )}</Gate>
    </Modal>
  );
}

export function Datasets() {
  const mode = useMode();
  const s = useApi<Row>("datasets");
  const [open, setOpen] = useState<string | null>(null);
  const [neu, setNeu] = useState<{ name: string; description: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <PageHead title="Datasets" blurb="Versioned test cases with expected outputs, reference context, criteria, metadata and tags. Runs always use an immutable snapshot." right={mode === "live" ? <Btn onClick={() => setNeu({ name: "", description: "" })}>New dataset</Btn> : <Badge tone="demo">Demo data</Badge>} />
      <DemoNote mode={mode} />
      <Gate s={s} isEmpty={(d) => d.items.length === 0} empty={{ title: "No datasets yet", body: "Create a dataset, then add cases manually or import a CSV/JSONL/JSON file.", action: mode === "live" ? <Btn onClick={() => setNeu({ name: "", description: "" })}>Create dataset</Btn> : undefined }}>{(d) => (
        <Table rows={d.items as Row[]} id={(r) => r.id} onRow={(r) => setOpen(r.id)} cols={[{ h: "Name", r: (r) => <b>{r.name}</b> }, { h: "Description", r: (r) => <span className="text-neutral-600">{r.description}</span> }, { h: "Cases", r: (r) => r.cases }, { h: "Versions", r: (r) => r.versions }, { h: "Runs", r: (r) => r.runs }, { h: "Updated", r: (r) => when(r.updatedAt) }] as Col<Row>[]} />
      )}</Gate>
      <Modal open={!!neu} onClose={() => setNeu(null)} title="New dataset">
        {neu && <div className="space-y-3"><Field label="Name"><input className={inputCls} value={neu.name} onChange={(e) => setNeu({ ...neu, name: e.target.value })} /></Field><Field label="Description"><input className={inputCls} value={neu.description} onChange={(e) => setNeu({ ...neu, description: e.target.value })} /></Field>{err && <p role="alert" className="text-sm text-red-700">{err}</p>}
          <div className="flex justify-end"><Btn disabled={!neu.name.trim()} onClick={async () => { try { const r = await api<Row>("datasets", { method: "POST", json: neu }); setNeu(null); setErr(null); s.reload(); setOpen(r.id); } catch (e: any) { setErr(e.message); } }}>Create</Btn></div></div>}
      </Modal>
      <DatasetDetail id={open} onClose={() => setOpen(null)} onChange={s.reload} />
    </>
  );
}

/* ───────────────────────── Run report ───────────────────────── */
export function RunReport({ id, onClose }: { id: string | null; onClose: () => void }) {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const s = useApi<Row>(id ? `evaluations/${id}?page=${page}&pageSize=10${status ? `&status=${status}` : ""}` : null, { poll: 3000 });
  return (
    <Modal open={!!id} onClose={onClose} title="Evaluation report" wide>
      <Gate s={s} rows={5}>{(d) => {
        const r = d.run as Row, sum = (r.summary ?? {}) as Row, active = r.status === "queued" || r.status === "running";
        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-lg font-semibold">{r.name}</p><p className="text-xs text-neutral-500">{r.targetProvider}/{r.targetModel} · dataset {d.datasetName} v{d.datasetVersion} · {when(r.createdAt)}</p></div>
              <div className="flex gap-2">{!active && <><a className="rounded-full border border-black/15 px-3 py-1 text-xs hover:bg-black hover:text-white" href={`/api/v1/evaluations/${r.id}/export`}>Export CSV</a><Btn small kind="ghost" onClick={() => { const b = new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `evaluation-${r.id}.json`; a.click(); }}>Export JSON</Btn></>}{active && <Btn small kind="danger" onClick={() => api(`evaluations/${r.id}/cancel`, { method: "POST" }).then(s.reload)}>Cancel</Btn>}</div></div>
            <div><div className="mb-1 flex justify-between text-xs"><Badge tone={statusTone(r.status)}>{r.status}</Badge><span>{r.completed}/{r.total} cases{r.failed ? ` · ${r.failed} errored` : ""}</span></div><div className="h-2 rounded-full bg-neutral-100"><div className="h-2 rounded-full bg-black transition-all" style={{ width: `${r.total ? (r.completed / r.total) * 100 : 0}%` }} /></div>{r.error && <p className="mt-2 text-sm text-red-700">{r.error}</p>}</div>
            {!active && <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><KPI label="Overall score" value={sum.overall != null ? pct(sum.overall) : "—"} hint="mean of per-case scores" /><KPI label="Pass rate" value={pct(sum.passRate)} hint="case score ≥ 60%" /><KPI label="Avg / P95 latency" value={ms(sum.avgLatencyMs)} hint={`p95 ${ms(sum.p95LatencyMs)}`} /><KPI label="Cost" value={sum.costUsd != null ? usd(sum.costUsd) : "unknown"} hint={sum.costNote} /></div>}
            {d.recommendations?.length > 0 && !active && <Card title="Recommendations"><ul className="list-disc space-y-1 pl-5 text-sm">{(d.recommendations as string[]).map((x) => <li key={x}>{x}</li>)}</ul></Card>}
            {d.metrics.length > 0 && <Card title="Metrics and methodology"><Table rows={d.metrics as Row[]} id={(m) => m.metric} cols={[{ h: "Metric", r: (m: Row) => <span><b>{m.def?.label ?? m.metric}</b><Badge tone={m.def?.kind === "judge" ? "warn" : "ok"}>{m.def?.kind ?? ""}</Badge></span> }, { h: "Avg", r: (m: Row) => (m.avgScore != null ? pct(m.avgScore) : "—") }, { h: "Min–Max", r: (m: Row) => (m.minScore != null ? `${pct(m.minScore)}–${pct(m.maxScore)}` : "—") }, { h: "n", r: (m: Row) => m.samples }, { h: "How it is scored", r: (m: Row) => <span className="text-xs text-neutral-600">{m.method}<br />Limits: {m.def?.limitations}</span> }]} />
              {d.judge && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900"><b>Evaluator:</b> {d.judge.provider}/{d.judge.model} ({d.judge.name}). {d.judge.disclaimer}</p>}
              {sum.failureCategories && Object.keys(sum.failureCategories).length > 0 && <p className="mt-2 text-xs text-neutral-600">Failure categories: {Object.entries(sum.failureCategories).map(([k, v]) => `${k} ×${v}`).join(" · ")}</p>}</Card>}
            <Card title="Test cases" right={<select aria-label="Filter" className={`${inputCls} !w-auto !py-1 text-xs`} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All</option><option value="failed">Failed</option><option value="error">Errors</option><option value="passed">Passed</option></select>}>
              {d.results.length === 0 ? <p className="text-sm text-neutral-500">No results yet.</p> : <><div className="space-y-2">{(d.results as Row[]).map((x) => (
                <details key={x.id} className="rounded-xl border border-black/10 p-3 text-sm"><summary className="flex cursor-pointer items-center justify-between gap-3"><span className="line-clamp-1">{x.input}</span><span className="flex shrink-0 items-center gap-2"><Badge tone={statusTone(x.status)}>{x.status}</Badge><b>{x.overallScore != null ? pct(x.overallScore) : "—"}</b></span></summary>
                  <div className="mt-3 space-y-2 text-xs"><p><b>Expected:</b> {x.expected ?? "—"}</p><p><b>Output:</b> {x.output ?? x.error ?? "—"}</p><p className="text-neutral-500">{ms(x.latencyMs)} · {num(x.inputTokens)}→{num(x.outputTokens)} tokens · cost {x.costUsd != null ? usd(x.costUsd) : "unknown"} ({x.costKind}) · attempts {x.attempts}{x.executionId ? <> · exec <code>{x.executionId.slice(0, 8)}</code></> : null}</p>
                    <ul className="space-y-1">{Object.entries(x.scores as Row).map(([k, v]) => <li key={k}><b>{k}</b>: {(v as Row).score != null ? pct((v as Row).score) : "n/a"} {(v as Row).reasoning && <span className="text-neutral-500">— {(v as Row).reasoning}</span>} {((v as Row).failureCategories ?? []).map((c: string) => <Badge key={c} tone="warn">{c}</Badge>)}</li>)}</ul></div></details>))}</div>
                <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} /></>}
            </Card>
          </div>
        );
      }}</Gate>
    </Modal>
  );
}

/* ───────────────────────── Evaluation runs ───────────────────────── */
export function Runs({ goto }: PageProps) {
  const mode = useMode();
  const s = useApi<Row>("evaluations", { poll: 4000 });
  const [open, setOpen] = useState<string | null>(null);
  const [neu, setNeu] = useState(false);
  return (
    <>
      <PageHead title="Evaluation runs" blurb="Select a dataset and a model, choose metrics and an evaluator, then run asynchronously. Progress is persisted and runs resume if the worker restarts." right={mode === "live" ? <Btn onClick={() => setNeu(true)}>New evaluation</Btn> : <Badge tone="demo">Demo data</Badge>} />
      <DemoNote mode={mode} />
      <Gate s={s} isEmpty={(d) => d.items.length === 0} empty={{ title: "No evaluation runs", body: "Create a dataset first, then start a run. Runs call your connected provider for real, and are recorded as executions.", action: <div className="flex gap-2"><Btn kind="ghost" onClick={() => goto("evaluations/datasets")}>Datasets</Btn>{mode === "live" && <Btn onClick={() => setNeu(true)}>New evaluation</Btn>}</div> }}>{(d) => (
        <Table rows={d.items as Row[]} id={(r) => r.id} onRow={(r) => setOpen(r.id)} cols={[{ h: "Run", r: (r) => <b>{r.name}</b> }, { h: "Model", r: (r) => `${r.targetProvider}/${r.targetModel}` }, { h: "Status", r: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> }, { h: "Progress", r: (r) => `${r.completed}/${r.total}` }, { h: "Overall", r: (r) => (r.summary?.overall != null ? <b>{pct(r.summary.overall)}</b> : "—") }, { h: "Created", r: (r) => when(r.createdAt) }] as Col<Row>[]} />
      )}</Gate>
      {neu && <NewRun onClose={() => setNeu(false)} onCreated={(id) => { setNeu(false); s.reload(); setOpen(id); }} />}
      <RunReport id={open} onClose={() => setOpen(null)} />
    </>
  );
}

function NewRun({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const ds = useApi<Row>("datasets"), metrics = useApi<Row>("eval-metrics"), judges = useApi<Row>("judges"), providers = useApi<Row>("providers");
  const [f, setF] = useState<Row>({ name: "", datasetId: "", model: "openai|gpt-4o-mini", judgeId: "", metrics: ["answer_correctness"], systemPrompt: "", concurrency: 2, maxRetries: 1 });
  const [j, setJ] = useState<Row | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const connected = new Set(((providers.data?.items as Row[]) ?? []).filter((p) => p.connected).map((p) => p.id));
  const needsJudge = (metrics.data?.items as Row[] | undefined)?.some((m) => f.metrics.includes(m.id) && m.kind === "judge");
  async function go() {
    setBusy(true); setErr(null);
    const [provider, model] = String(f.model).split("|");
    try { const r = await api<Row>("evaluations", { method: "POST", json: { name: f.name, datasetId: f.datasetId, provider, model, metrics: f.metrics, judgeId: needsJudge ? f.judgeId || null : null, systemPrompt: f.systemPrompt || null, concurrency: Number(f.concurrency), maxRetries: Number(f.maxRetries) } }); onCreated(r.id); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="New evaluation" wide>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Run name"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Dataset"><select className={inputCls} value={f.datasetId} onChange={(e) => setF({ ...f, datasetId: e.target.value })}><option value="">Select…</option>{((ds.data?.items as Row[]) ?? []).map((d) => <option key={d.id} value={d.id}>{d.name} ({d.cases} cases)</option>)}</select></Field>
        <Field label="Model under test" hint={connected.size ? "Only models of connected providers can run." : "No provider connected yet."}><select className={inputCls} value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })}>{MODELS.map(([p, m]) => <option key={m} value={`${p}|${m}`} disabled={!connected.has(p)}>{p}/{m}{connected.has(p) ? "" : " (not connected)"}</option>)}</select></Field>
        <div className="md:col-span-2"><p className="meta mb-2 text-[11px] text-neutral-500">Metrics</p>
          <div className="grid gap-2 md:grid-cols-2">{((metrics.data?.items as Row[]) ?? []).map((m) => (
            <label key={m.id} className="flex items-start gap-2 rounded-xl border border-black/10 p-3 text-sm"><input type="checkbox" checked={f.metrics.includes(m.id)} onChange={(e) => setF({ ...f, metrics: e.target.checked ? [...f.metrics, m.id] : f.metrics.filter((x: string) => x !== m.id) })} />
              <span><b>{m.label}</b> <Badge tone={m.kind === "judge" ? "warn" : "ok"}>{m.kind}</Badge><span className="block text-xs text-neutral-500">{m.method}</span><span className="block text-xs text-neutral-400">Limits: {m.limitations}</span></span></label>))}</div></div>
        {needsJudge && <div className="md:col-span-2 rounded-xl border border-amber-200 bg-amber-50 p-3"><Field label="Evaluator (LLM judge)" hint="Judge scores are model opinions guided by the rubric, not verified truth."><div className="flex gap-2"><select className={inputCls} value={f.judgeId} onChange={(e) => setF({ ...f, judgeId: e.target.value })}><option value="">Select…</option>{((judges.data?.items as Row[]) ?? []).map((x) => <option key={x.id} value={x.id}>{x.name} — {x.provider}/{x.model}</option>)}</select><Btn kind="ghost" small onClick={() => setJ({ name: "", model: "openai|gpt-4o-mini", rubric: "" })}>New judge</Btn></div></Field></div>}
        <Field label="System prompt (optional)"><input className={inputCls} value={f.systemPrompt} onChange={(e) => setF({ ...f, systemPrompt: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Concurrency (1–5)"><input type="number" min={1} max={5} className={inputCls} value={f.concurrency} onChange={(e) => setF({ ...f, concurrency: e.target.value })} /></Field><Field label="Retries per case (0–3)"><input type="number" min={0} max={3} className={inputCls} value={f.maxRetries} onChange={(e) => setF({ ...f, maxRetries: e.target.value })} /></Field></div>
      </div>
      {err && <p role="alert" className="mt-3 text-sm text-red-700">{err}</p>}
      <div className="mt-5 flex justify-end gap-2"><Btn kind="ghost" onClick={onClose}>Cancel</Btn><Btn disabled={busy || !f.name.trim() || !f.datasetId || !f.metrics.length} onClick={go}>{busy ? "Starting…" : "Start evaluation"}</Btn></div>
      <Modal open={!!j} onClose={() => setJ(null)} title="New judge">
        {j && <div className="space-y-3"><Field label="Name"><input className={inputCls} value={j.name} onChange={(e) => setJ({ ...j, name: e.target.value })} /></Field><Field label="Evaluator model"><select className={inputCls} value={j.model} onChange={(e) => setJ({ ...j, model: e.target.value })}>{MODELS.map(([p, m]) => <option key={m} value={`${p}|${m}`}>{p}/{m}</option>)}</select></Field><Field label="Rubric (blank = default rubric)"><textarea className={inputCls} rows={4} value={j.rubric} onChange={(e) => setJ({ ...j, rubric: e.target.value })} /></Field>
          <div className="flex justify-end"><Btn disabled={!j.name.trim()} onClick={async () => { const [provider, model] = j.model.split("|"); try { const r = await api<Row>("judges", { method: "POST", json: { name: j.name, provider, model, rubric: j.rubric || undefined } }); setJ(null); judges.reload(); setF({ ...f, judgeId: r.id }); } catch (e: any) { setErr(e.message); setJ(null); } }}>Create judge</Btn></div></div>}
      </Modal>
    </Modal>
  );
}

/* ───────────────────────── Experiments (comparison) ───────────────────────── */
export function Experiments() {
  const mode = useMode();
  const runs = useApi<Row>("evaluations");
  const [a, setA] = useState(""), [b, setB] = useState("");
  const cmp = useApi<Row>(a && b && a !== b ? `evaluations/compare?a=${a}&b=${b}` : null);
  const done = ((runs.data?.items as Row[]) ?? []).filter((r) => r.status === "completed" || r.status === "partial");
  const sel = (v: string, set: (x: string) => void, label: string) => <Field label={label}><select className={inputCls} value={v} onChange={(e) => set(e.target.value)}><option value="">Select a finished run…</option>{done.map((r) => <option key={r.id} value={r.id}>{r.name} — {r.datasetName} ({r.summary?.overall != null ? pct(r.summary.overall) : "—"})</option>)}</select></Field>;
  const delta = (v: number | null, inv = false, f: (x: number) => string = (x) => pct(x, 1)) => v == null ? "—" : <span className={(inv ? v > 0 : v < 0) ? "text-red-700" : v === 0 ? "" : "text-emerald-700"}>{v > 0 ? "+" : ""}{f(v)}</span>;
  return (
    <>
      <PageHead title="Experiments" blurb="Compare two finished runs on the same dataset version: models, prompt versions or routing setups. Metrics, cost, latency, regressions and failures are paired per test case." />
      <DemoNote mode={mode} />
      <Gate s={runs} isEmpty={() => done.length < 2} empty={{ title: "Need two finished runs", body: "Run the same dataset against two models or prompt versions, then compare them here." }}>{() => (
        <div className="space-y-5">
          <div className="grid gap-3 md:grid-cols-2">{sel(a, setA, "Baseline (A)")}{sel(b, setB, "Candidate (B)")}</div>
          {a && b && a === b && <p className="text-sm text-red-700">Pick two different runs.</p>}
          {(a && b && a !== b) && <Gate s={cmp} rows={4}>{(c) => (
            <div className="space-y-5">
              {(c.notes as string[]).map((n) => <p key={n} className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{n}</p>)}
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><KPI label="Overall A → B" value={<span className="text-2xl">{pct(c.overall.a)} → {pct(c.overall.b)}</span>} hint={delta(c.overall.delta)} /><KPI label="Avg latency" value={<span className="text-2xl">{ms(c.latency.a)} → {ms(c.latency.b)}</span>} hint={delta(c.latency.delta, true, ms)} /><KPI label="Cost" value={<span className="text-2xl">{c.cost.a != null ? usd(c.cost.a) : "?"} → {c.cost.b != null ? usd(c.cost.b) : "?"}</span>} hint={c.cost.delta != null ? delta(c.cost.delta, true, usd) : "needs verified pricing for both"} /><KPI label="Paired cases" value={c.pairedCases} hint={`${c.regressions.length} regressions · ${c.improvements.length} improvements`} /></div>
              <Card title="Metric-wise"><Table rows={c.metrics as Row[]} id={(m) => m.metric} cols={[{ h: "Metric", r: (m: Row) => m.label }, { h: `A · ${c.a.model}`, r: (m: Row) => pct(m.a, 1) }, { h: `B · ${c.b.model}`, r: (m: Row) => pct(m.b, 1) }, { h: "Δ (B−A)", r: (m: Row) => delta(m.delta) }]} /></Card>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card title="Regression analysis (B worse by ≥10 pts)">{c.regressions.length ? <ul className="space-y-2 text-sm">{(c.regressions as Row[]).map((r) => <li key={r.caseId}><span className="line-clamp-1">{r.input}</span><span className="text-xs text-neutral-500">{pct(r.a)} → {pct(r.b)} ({delta(r.delta)})</span></li>)}</ul> : <p className="text-sm text-neutral-500">No regressions.</p>}</Card>
                <Card title="Improvements (B better by ≥10 pts)">{c.improvements.length ? <ul className="space-y-2 text-sm">{(c.improvements as Row[]).map((r) => <li key={r.caseId}><span className="line-clamp-1">{r.input}</span><span className="text-xs text-neutral-500">{pct(r.a)} → {pct(r.b)} ({delta(r.delta)})</span></li>)}</ul> : <p className="text-sm text-neutral-500">None.</p>}</Card>
              </div>
              <Card title="Failed cases in B">{c.failedInB.length ? <ul className="space-y-1 text-sm">{(c.failedInB as Row[]).map((r) => <li key={r.caseId}><Badge tone={statusTone(r.bStatus)}>{r.bStatus}</Badge> {r.input}</li>)}</ul> : <p className="text-sm text-neutral-500">All cases passed.</p>}</Card>
            </div>
          )}</Gate>}
        </div>
      )}</Gate>
    </>
  );
}

/* ───────────────────────── Reports ───────────────────────── */
export function Reports() {
  const mode = useMode();
  const s = useApi<Row>("evaluations");
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <PageHead title="Reports" blurb="Full evaluation reports: summary, metric methodology, evaluator disclaimer, per-case results, cost and latency analysis, recommendations. Export as CSV or JSON." />
      <DemoNote mode={mode} />
      <Gate s={s} isEmpty={(d) => d.items.filter((r: Row) => r.status !== "queued" && r.status !== "running").length === 0} empty={{ title: "No finished runs", body: "Reports appear here when an evaluation finishes." }}>{(d) => (
        <Table rows={(d.items as Row[]).filter((r) => r.status !== "queued" && r.status !== "running")} id={(r) => r.id} onRow={(r) => setOpen(r.id)} cols={[{ h: "Report", r: (r) => <b>{r.name}</b> }, { h: "Dataset", r: (r) => r.datasetName }, { h: "Model", r: (r) => r.targetModel }, { h: "Overall", r: (r) => (r.summary?.overall != null ? pct(r.summary.overall) : "—") }, { h: "Pass rate", r: (r) => pct(r.summary?.passRate) }, { h: "Tokens", r: (r) => compact((r.summary?.inputTokens ?? 0) + (r.summary?.outputTokens ?? 0)) }, { h: "Status", r: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> }] as Col<Row>[]} />
      )}</Gate>
      <RunReport id={open} onClose={() => setOpen(null)} />
    </>
  );
}
