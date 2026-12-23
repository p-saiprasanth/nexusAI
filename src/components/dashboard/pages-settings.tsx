"use client";

import { useState } from "react";
import { ApiError, api, useApi, useMode } from "@/lib/client";
import { Badge, Btn, Card, Col, Empty, Field, Gate, KPI, PageHead, Table, compact, inputCls, num, usd, useToast, when } from "./kit";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
const ROLES = ["viewer", "developer", "admin", "owner"];

export function WorkspaceSettings() {
  const mode = useMode();
  const s = useApi<Row>("workspace");
  const profile = useApi<Row>("profile");
  const [fEdit, setF] = useState<Row | null>(null);
  const [pEdit, setP] = useState<Row | null>(null);
  const toast = useToast();
  // Form state is derived from the server value until the user edits it (no setState-in-effect).
  const f: Row | null = fEdit ?? (s.data ? { name: s.data.name, budget: s.data.monthlyBudgetUsd ?? "", redactMode: s.data.redactMode, retentionDays: s.data.retentionDays } : null);
  const p: Row | null = pEdit ?? profile.data?.profile ?? null;
  const act = async (fn: () => Promise<any>, ok: string) => { try { await fn(); toast.show(ok); s.reload(); } catch (e: any) { toast.show(e.message, true); } };
  return (
    <>
      <PageHead title="Workspace" blurb="Tenant boundary for all data, keys and members. Redaction and retention apply to stored prompts, responses and telemetry." />
      <Gate s={s}>{(w) => f && (
        <div className="space-y-5">
          <Card title="General">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Name"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
              <Field label="Monthly budget (USD)" hint="Used for budget utilization and threshold alerts. Empty = no budget."><input type="number" min={0} className={inputCls} value={f.budget} onChange={(e) => setF({ ...f, budget: e.target.value })} /></Field>
              <Field label="Prompt / response redaction" hint="Applied before storage. Secrets are always scrubbed."><select className={inputCls} value={f.redactMode} onChange={(e) => setF({ ...f, redactMode: e.target.value })}><option value="none">None (secrets only)</option><option value="pii">PII (emails, phones, cards, SSNs)</option><option value="full">Full (store no content)</option></select></Field>
              <Field label="Retention (days)" hint="Live telemetry older than this can be purged."><input type="number" min={1} className={inputCls} value={f.retentionDays} onChange={(e) => setF({ ...f, retentionDays: e.target.value })} /></Field>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-neutral-500">ID <code>{w.id}</code> · role <b>{w.role}</b> · {w.kind === "guest" ? "guest workspace (sign in to keep it safe)" : `${w.members} member(s)`}</p>
              <div className="flex gap-2"><Btn kind="ghost" onClick={() => confirm("Delete live telemetry older than the retention window?") && act(async () => { const r = await api<Row>("workspace/purge", { method: "POST" }); toast.show(`Purged ${r.purged} executions`); }, "Retention purge complete")}>Purge expired</Btn>
                <Btn onClick={() => act(() => api("workspace", { method: "PATCH", json: { name: f.name, monthlyBudgetUsd: f.budget === "" ? null : Number(f.budget), redactMode: f.redactMode, retentionDays: Number(f.retentionDays) } }), "Workspace saved")}>Save</Btn></div></div>
          </Card>
          <Card title="Demo data"><p className="mb-3 text-sm text-neutral-600">Sample executions, datasets, runs, alerts and prompts flagged <Badge tone="demo">demo</Badge>. They are shown only in Demo mode and never counted in Live metrics. Removing them deletes only demo rows.</p>
            <div className="flex gap-2"><Btn kind="ghost" onClick={() => act(() => api("seed", { method: "POST" }), "Sample data loaded")}>Load sample data</Btn><Btn kind="danger" onClick={() => confirm("Remove all sample data?") && act(() => api("seed", { method: "DELETE" }), "Sample data removed")}>Remove sample data</Btn></div>{mode === "demo" && <p className="mt-2 text-xs text-neutral-500">You are viewing Demo mode.</p>}</Card>
          {p && <Card title="Founder profile (shown on the landing page)"><div className="grid gap-3 md:grid-cols-2">{[["name", "Name"], ["role", "Role"], ["headline", "Headline"]].map(([k, l]) => <Field key={k} label={l}><input className={inputCls} value={p[k] ?? ""} onChange={(e) => setP({ ...p, [k]: e.target.value })} /></Field>)}<div className="md:col-span-2"><Field label="Bio"><textarea className={inputCls} rows={3} value={p.bio ?? ""} onChange={(e) => setP({ ...p, bio: e.target.value })} /></Field></div><div className="md:col-span-2"><Field label="Vision"><textarea className={inputCls} rows={2} value={p.vision ?? ""} onChange={(e) => setP({ ...p, vision: e.target.value })} /></Field></div></div>
            <div className="mt-3 flex justify-end"><Btn onClick={() => act(() => api("profile", { method: "PUT", json: { name: p.name, role: p.role, headline: p.headline, bio: p.bio, vision: p.vision } }), "Profile saved")}>Save profile</Btn></div></Card>}
          {toast.node}
        </div>
      )}</Gate>
    </>
  );
}

export function Members() {
  const s = useApi<Row>("members");
  const [f, setF] = useState({ email: "", role: "developer" });
  const toast = useToast();
  const act = async (fn: () => Promise<any>, ok: string) => { try { await fn(); toast.show(ok); s.reload(); } catch (e: any) { toast.show(e.message, true); } };
  return (
    <>
      <PageHead title="Members" blurb="Owner · Admin · Developer · Viewer. Viewers read; developers run executions, datasets and evaluations; admins manage providers, keys, pricing and policies; owners manage owners." />
      <Gate s={s}>{(d) => (
        <div className="space-y-4">
          <Table rows={d.items as Row[]} id={(m) => m.userId} cols={[{ h: "Member", r: (m) => <span><b>{m.name}</b><span className="block text-xs text-neutral-500">{m.email}</span></span> }, { h: "Role", r: (m) => <select aria-label="Role" className={`${inputCls} !w-auto !py-1`} value={m.role} onChange={(e) => act(() => api(`members/${m.userId}`, { method: "PATCH", json: { role: e.target.value } }), "Role updated")}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select> }, { h: "Since", r: (m) => when(m.since) }, { h: "", r: (m) => <Btn small kind="danger" onClick={() => confirm(`Remove ${m.email}?`) && act(() => api(`members/${m.userId}`, { method: "DELETE" }), "Member removed")}>Remove</Btn> }] as Col<Row>[]} />
          <Card title="Add member"><div className="grid gap-3 md:grid-cols-[1fr_160px_auto] md:items-end"><Field label="Email of an existing account"><input type="email" className={inputCls} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field><Field label="Role"><select className={inputCls} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></Field><Btn disabled={!f.email} onClick={() => act(async () => { await api("members", { method: "POST", json: f }); setF({ email: "", role: "developer" }); }, "Member added")}>Add</Btn></div><p className="mt-2 text-xs text-neutral-500">Email invitations are not implemented: the person must sign up first.</p></Card>
          {toast.node}
        </div>
      )}</Gate>
    </>
  );
}

export function Keys() {
  const s = useApi<Row>("keys");
  const [f, setF] = useState<{ name: string; scopes: string[] }>({ name: "", scopes: ["executions:write", "executions:read"] });
  const [secret, setSecret] = useState<Row | null>(null);
  const toast = useToast();
  const act = async (fn: () => Promise<any>, ok: string) => { try { const r = await fn(); if (r?.secret) setSecret(r); toast.show(ok); s.reload(); } catch (e: any) { toast.show(e.message, true); } };
  return (
    <>
      <PageHead title="API keys" blurb="Authenticate your applications and the SDK with Authorization: Bearer nx_live_… Keys are hashed at rest, scoped, rate-limited, revocable and rotatable." />
      {secret && <div role="alert" className="mb-5 rounded-2xl border-2 border-black bg-gold p-5"><p className="font-semibold">Copy your key now — it is shown once.</p><code className="mt-2 block break-all rounded-lg bg-white p-3 text-sm">{secret.secret}</code><div className="mt-3 flex gap-2"><Btn small onClick={() => navigator.clipboard?.writeText(secret.secret).then(() => toast.show("Copied"))}>Copy</Btn><Btn small kind="ghost" onClick={() => setSecret(null)}>I saved it</Btn></div></div>}
      <Gate s={s} isEmpty={(d) => d.items.length === 0} empty={{ title: "No API keys", body: "Create a key below to send executions from your application." }}>{(d) => (
        <Table rows={d.items as Row[]} id={(k) => k.id} cols={[{ h: "Name", r: (k) => <b>{k.name}</b> }, { h: "Key", r: (k) => <code className="text-xs">{k.prefix}…</code> }, { h: "Scopes", r: (k) => (k.scopes as string[]).join(", ") }, { h: "Last used", r: (k) => (k.lastUsedAt ? when(k.lastUsedAt) : "never") }, { h: "Status", r: (k) => (k.revokedAt ? <Badge tone="bad">revoked</Badge> : <Badge tone="ok">active</Badge>) }, { h: "", r: (k) => !k.revokedAt && <div className="flex gap-1"><Btn small kind="ghost" onClick={() => confirm("Rotate: a new key is issued and this one is revoked immediately.") && act(() => api(`keys/${k.id}/rotate`, { method: "POST" }), "Key rotated")}>Rotate</Btn><Btn small kind="danger" onClick={() => confirm("Revoke this key?") && act(() => api(`keys/${k.id}`, { method: "DELETE" }), "Key revoked")}>Revoke</Btn></div> }] as Col<Row>[]} />
      )}</Gate>
      <Card title="Create key" className="mt-5"><div className="grid gap-3 md:grid-cols-2"><Field label="Name"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="production-backend" /></Field>
        <div><p className="meta mb-1 text-[11px] text-neutral-500">Scopes</p><div className="flex flex-wrap gap-3 text-sm">{(s.data?.scopes as string[] | undefined ?? ["executions:write", "executions:read", "evaluations:write", "metrics:read"]).map((sc) => <label key={sc} className="flex items-center gap-1"><input type="checkbox" checked={f.scopes.includes(sc)} onChange={(e) => setF({ ...f, scopes: e.target.checked ? [...f.scopes, sc] : f.scopes.filter((x) => x !== sc) })} />{sc}</label>)}</div></div></div>
        <div className="mt-3 flex justify-end"><Btn disabled={!f.name.trim() || !f.scopes.length} onClick={() => act(async () => { const r = await api<Row>("keys", { method: "POST", json: f }); setF({ ...f, name: "" }); return r; }, "Key created")}>Create key</Btn></div></Card>
      {toast.node}
    </>
  );
}

export function Security() {
  const s = useApi<Row>("workspace/security");
  return (
    <>
      <PageHead title="Security" blurb="How credentials, sessions and tenant data are protected in this deployment." />
      <Gate s={s}>{(d) => (
        <div className="space-y-4">
          <Table rows={Object.entries(d).map(([k, v]) => ({ k, v }))} id={(r: Row) => r.k} cols={[{ h: "Control", r: (r: Row) => <b>{r.k.replace(/([A-Z])/g, " $1").toLowerCase()}</b> }, { h: "Setting", r: (r: Row) => (typeof r.v === "boolean" ? <Badge tone={r.k === "guestWorkspaces" ? (r.v ? "warn" : "ok") : r.v ? "ok" : "bad"}>{r.v ? "yes" : "no"}</Badge> : String(r.v)) }]} />
          {d.guestWorkspaces && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Guest workspaces are enabled (NX_ALLOW_GUEST=true). Anyone with the browser cookie owns that workspace. Disable this in production so every workspace requires an account.</p>}
          {!d.encryptionKeyConfigured && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-900">NX_ENCRYPTION_KEY is not set: a development-only key is in use. Production refuses to store provider keys without it.</p>}
        </div>
      )}</Gate>
    </>
  );
}

export function Usage() {
  const s = useApi<Row>("workspace/usage");
  const sec = useApi<Row>("workspace");
  return (
    <>
      <PageHead title="Usage" blurb="Platform usage for the current calendar month (live data only)." />
      <Gate s={s} isEmpty={(d) => d.executionsThisMonth === 0 && d.liveExecutionsStored === 0} empty={{ title: "No live usage yet", body: "Usage appears once you run or record live executions." }}>{(d) => (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><KPI label="Executions this month" value={num(d.executionsThisMonth)} /><KPI label="Tokens this month" value={compact(d.tokensThisMonth)} /><KPI label="Stored live executions" value={num(d.liveExecutionsStored)} hint={`retention ${sec.data?.retentionDays ?? "—"} days`} /><KPI label="Active API keys" value={d.activeApiKeys} /></div>
      )}</Gate>
    </>
  );
}

export { ApiError, Empty, usd };
