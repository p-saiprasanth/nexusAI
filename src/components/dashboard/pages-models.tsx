"use client";

import { useState } from "react";
import { api, useApi, useMode } from "@/lib/client";
import { Badge, Btn, Card, Col, DemoNote, Empty, Field, Gate, KPI, Modal, PageHead, Table, Tabs, compact, inputCls, ms, num, pct, statusTone, usd, useToast, when } from "./kit";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
const MODELS = [["openai", "gpt-4o-mini"], ["anthropic", "claude-sonnet-4-5"], ["gemini", "gemini-2.5-flash"], ["mistral", "mistral-small-latest"], ["deepseek", "deepseek-chat"], ["groq", "llama-3.3-70b-versatile"]];

export function Registry({ goto }: { goto: (id: string) => void }) {
  const mode = useMode();
  const s = useApi<Row>("models");
  return (
    <>
      <PageHead title="Model registry" blurb="Models available to the router, with context limits, the internal quality prior, capability flags and pricing status. Capability flags are NexusAI catalog settings — verify against provider docs." />
      <DemoNote mode={mode} />
      <Gate s={s} isEmpty={(d) => d.items.length === 0} empty={{ title: "No models registered", body: "Models are registered when you connect a provider.", action: <Btn onClick={() => goto("models/providers")}>Connect a provider</Btn> }}>{(d) => (
        <Table rows={d.items as Row[]} id={(m) => m.id} cols={[{ h: "Model", r: (m) => <span><b>{m.displayName}</b><span className="block text-xs text-neutral-500">{m.provider}/{m.model}</span></span> }, { h: "Status", r: (m) => <Badge tone={statusTone(m.status === "active" ? "connected" : "unverified")}>{m.status}</Badge> }, { h: "Context", r: (m) => compact(m.contextWindow) }, { h: "Max output", r: (m) => compact(m.maxOutputTokens) }, { h: "Quality prior", r: (m) => m.qualityScore || "—" }, { h: "Capabilities", r: (m) => Object.entries(m.capabilities ?? {}).filter(([, v]) => v).map(([k]) => k).join(", ") || "—" }, { h: "Pricing", r: (m) => <Badge tone={statusTone(m.pricing?.verification ?? "missing")}>{m.pricing?.verification ?? "no price"}</Badge> }] as Col<Row>[]} />
      )}</Gate>
      <p className="mt-3 text-xs text-neutral-500">“Quality prior” is an internal editorial rating (0–100), not a public benchmark. The router blends it with your measured evaluation scores when adaptive mode is on.</p>
    </>
  );
}

export function Providers() {
  const s = useApi<Row>("providers");
  const [key, setKey] = useState<{ id: string; label: string; value: string } | null>(null);
  const toast = useToast();
  const act = async (fn: () => Promise<any>, ok: (r: any) => string) => { try { const r = await fn(); toast.show(ok(r), r?.ok === false); s.reload(); setKey(null); } catch (e: any) { toast.show(e.message, true); } };
  return (
    <>
      <PageHead title="Provider connections" blurb="Keys are encrypted with AES-256-GCM on the server, never returned to the browser, and only decrypted at call time. Only the last 4 characters are shown." />
      <Gate s={s}>{(d) => (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">{(d.items as Row[]).map((p) => (
          <Card key={p.id} title={p.label} right={<Badge tone={p.connected ? "ok" : "neutral"}>{p.connected ? "connected" : "not connected"}</Badge>}>
            <p className="text-xs text-neutral-500">Protocol: {p.protocol === "anthropic" ? "Anthropic Messages" : "OpenAI-compatible"}{p.keyHint ? ` · key ${p.keyHint}` : ""}</p>
            {p.lastTest?.at && <p className={`mt-1 text-xs ${p.lastTest.ok ? "text-emerald-700" : "text-red-700"}`}>Test {when(p.lastTest.at)}: {p.lastTest.message}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              <Btn small onClick={() => setKey({ id: p.id, label: p.label, value: "" })}>{p.connected ? "Replace key" : "Connect"}</Btn>
              {p.connected && <><Btn small kind="ghost" onClick={() => act(() => api("providers/test", { method: "POST", json: { provider: p.id } }), (r) => (r.ok ? `Connection OK (${ms(r.latencyMs)})` : `Test failed: ${r.message}`))}>Test connection</Btn><Btn small kind="danger" onClick={() => confirm(`Delete the stored ${p.label} credential?`) && act(() => api(`providers?provider=${p.id}`, { method: "DELETE" }), () => "Disconnected")}>Disconnect</Btn></>}
            </div>
          </Card>))}</div>
      )}</Gate>
      <Modal open={!!key} onClose={() => setKey(null)} title={`Connect ${key?.label ?? ""}`}>
        {key && <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); act(() => api("providers", { method: "POST", json: { provider: key.id, apiKey: key.value } }), () => "Provider connected"); }}>
          <Field label="API key" hint="Stored encrypted. Use “Test connection” afterwards to verify it with the provider."><input type="password" autoComplete="off" className={inputCls} value={key.value} onChange={(e) => setKey({ ...key, value: e.target.value })} /></Field>
          <div className="flex justify-end"><Btn type="submit" disabled={key.value.trim().length < 8}>Save key</Btn></div></form>}
      </Modal>
      {toast.node}
    </>
  );
}

export function Pricing() {
  const mode = useMode();
  const s = useApi<Row>("pricing");
  const [f, setF] = useState<Row | null>(null);
  const toast = useToast();
  return (
    <>
      <PageHead title="Pricing registry" blurb="Cost is computed only from verified prices. A verified price must cite the provider's pricing page. NexusAI ships no official prices — enter them from the source and keep the effective date." right={mode === "live" ? <Btn onClick={() => setF({ model: "openai|gpt-4o-mini", inputPerMtok: "", outputPerMtok: "", cachedInputPerMtok: "", effectiveFrom: new Date().toISOString().slice(0, 10), sourceUrl: "", verified: true, notes: "" })}>Add price</Btn> : <Badge tone="demo">Illustrative</Badge>} />
      <DemoNote mode={mode} />
      <Gate s={s}>{(d) => (
        <div className="space-y-5">
          <Card title="Coverage"><Table rows={d.coverage as Row[]} id={(r) => `${r.provider}/${r.model}`} cols={[{ h: "Model", r: (r: Row) => `${r.provider}/${r.model}` }, { h: "Status", r: (r: Row) => <Badge tone={statusTone(r.status)}>{r.status === "missing" ? "no price" : r.status}</Badge> }, { h: "Executions", r: (r: Row) => num(r.executions) }, { h: "Effect", r: (r: Row) => (r.status === "verified" ? "Cost is calculated" : r.status === "illustrative" ? "Demo only — not an official rate" : "Cost stays unknown") }]} /></Card>
          <Card title="Price history">{d.items.length === 0 ? <Empty title="No prices entered" body="Until you add a verified price, cost analytics show “unknown” instead of guessing." /> : <Table rows={d.items as Row[]} id={(r) => r.id} cols={[{ h: "Model", r: (r: Row) => `${r.provider}/${r.model}` }, { h: "Input $/Mtok", r: (r: Row) => Number(r.inputPerMtok) }, { h: "Output $/Mtok", r: (r: Row) => Number(r.outputPerMtok) }, { h: "Cached $/Mtok", r: (r: Row) => (r.cachedInputPerMtok != null ? Number(r.cachedInputPerMtok) : "—") }, { h: "Effective", r: (r: Row) => String(r.effectiveFrom).slice(0, 10) }, { h: "Status", r: (r: Row) => <Badge tone={statusTone(r.verification)}>{r.verification}</Badge> }, { h: "Source", r: (r: Row) => (r.sourceUrl ? <a className="underline" href={r.sourceUrl} target="_blank" rel="noopener noreferrer">link</a> : "—") }, { h: "", r: (r: Row) => (mode === "live" ? <Btn small kind="danger" onClick={async () => { try { await api(`pricing/${r.id}`, { method: "DELETE" }); s.reload(); } catch (e: any) { toast.show(e.message, true); } }}>Delete</Btn> : null) }]} />}</Card>
          <Modal open={!!f} onClose={() => setF(null)} title="Add price">
            {f && <div className="space-y-3">
              <Field label="Model"><select className={inputCls} value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })}>{MODELS.map(([p, m]) => <option key={m} value={`${p}|${m}`}>{p}/{m}</option>)}</select></Field>
              <div className="grid grid-cols-3 gap-3">{[["inputPerMtok", "Input $/Mtok"], ["outputPerMtok", "Output $/Mtok"], ["cachedInputPerMtok", "Cached input (opt.)"]].map(([k, l]) => <Field key={k} label={l}><input type="number" step="any" min={0} className={inputCls} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}</div>
              <Field label="Effective from"><input type="date" className={inputCls} value={f.effectiveFrom} onChange={(e) => setF({ ...f, effectiveFrom: e.target.value })} /></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.verified} onChange={(e) => setF({ ...f, verified: e.target.checked })} /> I verified this price on the provider&apos;s pricing page</label>
              <Field label="Source URL (https, required when verified)"><input className={inputCls} value={f.sourceUrl} onChange={(e) => setF({ ...f, sourceUrl: e.target.value })} /></Field>
              <div className="flex justify-end"><Btn disabled={f.inputPerMtok === "" || f.outputPerMtok === ""} onClick={async () => { const [provider, model] = f.model.split("|"); try { await api("pricing", { method: "POST", json: { provider, model, inputPerMtok: Number(f.inputPerMtok), outputPerMtok: Number(f.outputPerMtok), cachedInputPerMtok: f.cachedInputPerMtok === "" ? null : Number(f.cachedInputPerMtok), effectiveFrom: f.effectiveFrom, sourceUrl: f.sourceUrl || null, verification: f.verified ? "verified" : "unverified" } }); setF(null); s.reload(); toast.show("Price saved"); } catch (e: any) { toast.show(e.message, true); } }}>Save</Btn></div></div>}
          </Modal>
          {toast.node}
        </div>
      )}</Gate>
    </>
  );
}

/* ───────────────────────── Prompts ───────────────────────── */
export function Prompts({ tab: initial }: { tab: "templates" | "versions" | "testing" }) {
  const mode = useMode();
  const [tab, setTab] = useState(initial);
  const list = useApi<Row>("prompts");
  const [sel, setSel] = useState("");
  const detail = useApi<Row>(sel ? `prompts/${sel}` : null);
  const [neu, setNeu] = useState<Row | null>(null);
  const [ver, setVer] = useState<Row | null>(null);
  const [cmp, setCmp] = useState<{ a: string; b: string }>({ a: "", b: "" });
  const diff = useApi<Row>(cmp.a && cmp.b && cmp.a !== cmp.b ? `prompts/compare?a=${cmp.a}&b=${cmp.b}` : null);
  const [t, setT] = useState<{ versionId: string; vars: Row; model: string }>({ versionId: "", vars: {}, model: "" });
  const [res, setRes] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const versions = (detail.data?.versions as Row[]) ?? [];
  const tv = versions.find((v) => v.id === t.versionId);
  const live = mode === "live";
  const err = (e: any) => toast.show(e.message, true);
  return (
    <>
      <PageHead title="Prompts" blurb="Versioned templates with {{variables}}, model association, execution statistics per version, side-by-side diff and live testing." right={<Tabs value={tab} onChange={setTab} options={[{ v: "templates", label: "Templates" }, { v: "versions", label: "Versions" }, { v: "testing", label: "Testing" }]} />} />
      <DemoNote mode={mode} />
      {tab === "templates" ? (
        <Gate s={list} isEmpty={(d) => d.items.length === 0} empty={{ title: "No prompt templates", body: "Create a template to version it and track which version produced each execution.", action: live ? <Btn onClick={() => setNeu({ name: "", description: "", template: "", model: "" })}>New template</Btn> : undefined }}>{(d) => (
          <div className="space-y-3">{live && <div className="flex justify-end"><Btn onClick={() => setNeu({ name: "", description: "", template: "", model: "" })}>New template</Btn></div>}
            <Table rows={d.items as Row[]} id={(r) => r.id} onRow={(r) => { setSel(r.id); setTab("versions"); }} cols={[{ h: "Name", r: (r) => <b>{r.name}</b> }, { h: "Description", r: (r) => r.description }, { h: "Versions", r: (r) => `${r.versions} (latest v${r.latest})` }, { h: "Executions", r: (r) => num(r.executions) }, { h: "Created", r: (r) => when(r.createdAt) }] as Col<Row>[]} /></div>
        )}</Gate>
      ) : (
        <div className="space-y-4">
          <Field label="Prompt"><select className={`${inputCls} max-w-sm`} value={sel} onChange={(e) => { setSel(e.target.value); setT({ versionId: "", vars: {}, model: "" }); setRes(null); }}><option value="">Select…</option>{((list.data?.items as Row[]) ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          {!sel ? <Empty title="Choose a prompt" body="Pick a template to see versions or run a test." /> : (
            <Gate s={detail} rows={3}>{() => tab === "versions" ? (
              <div className="space-y-4">
                {live && <div className="flex justify-end"><Btn onClick={() => setVer({ template: versions[0]?.template ?? "", note: "", model: "" })}>New version</Btn></div>}
                <Table rows={versions} id={(v) => v.id} cols={[{ h: "Version", r: (v) => <b>v{v.version}</b> }, { h: "Template", r: (v) => <pre className="max-w-md whitespace-pre-wrap text-xs">{v.template}</pre> }, { h: "Variables", r: (v) => (v.variables as string[]).join(", ") || "—" }, { h: "Model", r: (v) => (v.model ? `${v.provider}/${v.model}` : "routed") }, { h: "Runs", r: (v) => v.stats?.n ?? 0 }, { h: "Success", r: (v) => (v.stats ? pct(v.stats.ok / v.stats.n) : "—") }, { h: "Avg latency", r: (v) => ms(v.stats?.avgLatency) }, { h: "Note", r: (v) => v.note ?? "" }] as Col<Row>[]} />
                {versions.length >= 2 && <Card title="Compare versions"><div className="mb-3 grid grid-cols-2 gap-3 md:max-w-md">{(["a", "b"] as const).map((k) => <select key={k} aria-label={`Version ${k}`} className={inputCls} value={cmp[k]} onChange={(e) => setCmp({ ...cmp, [k]: e.target.value })}><option value="">{k === "a" ? "From…" : "To…"}</option>{versions.map((v) => <option key={v.id} value={v.id}>v{v.version}</option>)}</select>)}</div>
                  {diff.data && <pre className="overflow-auto rounded-xl bg-neutral-50 p-3 text-xs">{(diff.data.diff as Row[]).map((l, i) => <div key={i} className={l.op === "add" ? "bg-emerald-100" : l.op === "del" ? "bg-red-100 line-through" : ""}>{l.op === "add" ? "+ " : l.op === "del" ? "- " : "  "}{l.text}</div>)}</pre>}</Card>}
              </div>
            ) : (
              <Card title="Test a version (runs a real execution)">{!live ? <p className="text-sm text-neutral-600">Switch to Live mode to run tests against your connected providers.</p> : (
                <div className="space-y-3">
                  <Field label="Version"><select className={`${inputCls} max-w-xs`} value={t.versionId} onChange={(e) => setT({ versionId: e.target.value, vars: {}, model: "" })}><option value="">Select…</option>{versions.map((v) => <option key={v.id} value={v.id}>v{v.version}</option>)}</select></Field>
                  {tv && <>{(tv.variables as string[]).map((v) => <Field key={v} label={`{{${v}}}`}><textarea className={inputCls} rows={2} value={t.vars[v] ?? ""} onChange={(e) => setT({ ...t, vars: { ...t.vars, [v]: e.target.value } })} /></Field>)}
                    <Field label="Model" hint={tv.model ? `Defaults to the associated ${tv.model}.` : "Leave empty to let the router choose."}><select className={`${inputCls} max-w-xs`} value={t.model} onChange={(e) => setT({ ...t, model: e.target.value })}><option value="">{tv.model ? "Associated model" : "Auto-route"}</option>{MODELS.map(([p, m]) => <option key={m} value={`${p}|${m}`}>{p}/{m}</option>)}</select></Field>
                    <Btn disabled={busy} onClick={async () => { setBusy(true); setRes(null); try { const [provider, model] = t.model ? t.model.split("|") : [undefined, undefined]; setRes(await api<Row>("prompts/test", { method: "POST", json: { versionId: tv.id, variables: t.vars, provider, model } })); detail.reload(); } catch (e: any) { err(e); } finally { setBusy(false); } }}>{busy ? "Running…" : "Run test"}</Btn></>}
                  {res && <div className="rounded-xl border border-black/10 p-4 text-sm"><div className="mb-2 flex items-center gap-2"><Badge tone={statusTone(res.status)}>{res.status}</Badge><b>{res.provider}/{res.model}</b><span className="text-neutral-500">{ms(res.latencyMs)} · {res.costUsd != null ? usd(res.costUsd) : "cost unknown"}</span></div><p className="whitespace-pre-wrap">{res.response ?? res.error}</p></div>}
                </div>)}</Card>
            )}</Gate>
          )}
        </div>
      )}
      <Modal open={!!neu} onClose={() => setNeu(null)} title="New prompt template">
        {neu && <div className="space-y-3"><Field label="Name"><input className={inputCls} value={neu.name} onChange={(e) => setNeu({ ...neu, name: e.target.value })} /></Field><Field label="Description"><input className={inputCls} value={neu.description} onChange={(e) => setNeu({ ...neu, description: e.target.value })} /></Field><Field label="Template" hint="Use {{variable}} placeholders."><textarea className={`${inputCls} font-mono`} rows={5} value={neu.template} onChange={(e) => setNeu({ ...neu, template: e.target.value })} /></Field><Field label="Associated model (optional)"><select className={inputCls} value={neu.model} onChange={(e) => setNeu({ ...neu, model: e.target.value })}><option value="">None (routed)</option>{MODELS.map(([p, m]) => <option key={m} value={`${p}|${m}`}>{p}/{m}</option>)}</select></Field>
          <div className="flex justify-end"><Btn disabled={!neu.name.trim() || !neu.template.trim()} onClick={async () => { const [provider, model] = neu.model ? neu.model.split("|") : [undefined, undefined]; try { const p = await api<Row>("prompts", { method: "POST", json: { name: neu.name, description: neu.description || undefined, template: neu.template, provider, model } }); setNeu(null); list.reload(); setSel(p.id); setTab("versions"); } catch (e: any) { err(e); } }}>Create</Btn></div></div>}
      </Modal>
      <Modal open={!!ver} onClose={() => setVer(null)} title="New version">
        {ver && <div className="space-y-3"><Field label="Template"><textarea className={`${inputCls} font-mono`} rows={6} value={ver.template} onChange={(e) => setVer({ ...ver, template: e.target.value })} /></Field><Field label="Change note"><input className={inputCls} value={ver.note} onChange={(e) => setVer({ ...ver, note: e.target.value })} /></Field><Field label="Associated model (optional)"><select className={inputCls} value={ver.model} onChange={(e) => setVer({ ...ver, model: e.target.value })}><option value="">None (routed)</option>{MODELS.map(([p, m]) => <option key={m} value={`${p}|${m}`}>{p}/{m}</option>)}</select></Field>
          <div className="flex justify-end"><Btn disabled={!ver.template.trim()} onClick={async () => { const [provider, model] = ver.model ? ver.model.split("|") : [undefined, undefined]; try { await api(`prompts/${sel}/versions`, { method: "POST", json: { template: ver.template, note: ver.note || undefined, provider, model } }); setVer(null); detail.reload(); list.reload(); } catch (e: any) { err(e); } }}>Save version</Btn></div></div>}
      </Modal>
      {toast.node}
      <div className="hidden"><KPI label="" value="" /></div>
    </>
  );
}
