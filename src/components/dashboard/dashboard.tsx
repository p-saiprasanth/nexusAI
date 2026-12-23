"use client";

import { Activity, BarChart3, Bell, Boxes, ChevronDown, Cpu, DollarSign, FileText, FlaskConical, GitBranch, KeyRound, LayoutDashboard, ListTree, Menu, Route, ScrollText, Settings, Shield, Sparkles, Terminal, Users, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, ensureBootstrapped, hasStoredMode, setMode, useMode } from "@/lib/client";
import { Datasets, Experiments, Reports, Runs } from "./pages-eval";
import { Providers, Pricing, Prompts, Registry } from "./pages-models";
import { Alerts, Costs, Executions, Logs, Metrics, Overview, Traces } from "./pages-observe";
import { Decisions, Health, Policies, Selection } from "./pages-routing";
import { Keys, Members, Security, Usage, WorkspaceSettings } from "./pages-settings";
import { Badge, Btn, ErrorBox, Skeleton } from "./kit";

interface Item { id: string; label: string; icon: LucideIcon; render: (goto: (id: string) => void) => ReactNode }
interface Group { label: string; items: Item[] }

const GROUPS: Group[] = [
  { label: "", items: [{ id: "overview", label: "Overview", icon: LayoutDashboard, render: (g) => <Overview goto={g} /> }] },
  { label: "Observability", items: [
    { id: "observability/executions", label: "Executions", icon: Terminal, render: (g) => <Executions goto={g} /> },
    { id: "observability/traces", label: "Traces", icon: ListTree, render: () => <Traces /> },
    { id: "observability/logs", label: "Logs", icon: ScrollText, render: () => <Logs /> },
    { id: "observability/metrics", label: "Metrics", icon: BarChart3, render: () => <Metrics /> },
    { id: "observability/costs", label: "Costs", icon: DollarSign, render: (g) => <Costs goto={g} /> },
    { id: "observability/alerts", label: "Alerts", icon: Bell, render: () => <Alerts /> },
  ] },
  { label: "Evaluations", items: [
    { id: "evaluations/datasets", label: "Datasets", icon: FileText, render: () => <Datasets /> },
    { id: "evaluations/runs", label: "Evaluation runs", icon: FlaskConical, render: (g) => <Runs goto={g} /> },
    { id: "evaluations/experiments", label: "Experiments", icon: GitBranch, render: () => <Experiments /> },
    { id: "evaluations/reports", label: "Reports", icon: Sparkles, render: () => <Reports /> },
  ] },
  { label: "Routing", items: [
    { id: "routing/policies", label: "Routing policies", icon: Route, render: () => <Policies /> },
    { id: "routing/selection", label: "Model selection", icon: Cpu, render: () => <Selection /> },
    { id: "routing/decisions", label: "Routing decisions", icon: GitBranch, render: () => <Decisions /> },
    { id: "routing/health", label: "Provider health", icon: Activity, render: (g) => <Health goto={g} /> },
  ] },
  { label: "Models", items: [
    { id: "models/registry", label: "Model registry", icon: Boxes, render: (g) => <Registry goto={g} /> },
    { id: "models/providers", label: "Provider connections", icon: KeyRound, render: () => <Providers /> },
    { id: "models/pricing", label: "Pricing", icon: DollarSign, render: () => <Pricing /> },
  ] },
  { label: "Prompts", items: [
    { id: "prompts/templates", label: "Templates", icon: FileText, render: () => <Prompts key="t" tab="templates" /> },
    { id: "prompts/versions", label: "Versions", icon: ListTree, render: () => <Prompts key="v" tab="versions" /> },
    { id: "prompts/testing", label: "Testing", icon: FlaskConical, render: () => <Prompts key="x" tab="testing" /> },
  ] },
  { label: "Settings", items: [
    { id: "settings/workspace", label: "Workspace", icon: Settings, render: () => <WorkspaceSettings /> },
    { id: "settings/members", label: "Members", icon: Users, render: () => <Members /> },
    { id: "settings/keys", label: "API keys", icon: KeyRound, render: () => <Keys /> },
    { id: "settings/security", label: "Security", icon: Shield, render: () => <Security /> },
    { id: "settings/usage", label: "Usage", icon: BarChart3, render: () => <Usage /> },
  ] },
];
const ITEMS = GROUPS.flatMap((g) => g.items);
const LEGACY: Record<string, string> = { usage: "observability/metrics", models: "models/registry", routing: "routing/decisions", executions: "observability/executions", audit: "settings/workspace", about: "settings/workspace" };

interface Me { authenticated: boolean; kind?: string; user?: { name: string; email: string } | null; workspaceId?: string; role?: string; memberships?: { workspaceId: string; name: string; role: string }[]; guestAllowed?: boolean }

export function Dashboard() {
  const mode = useMode();
  const [route, setRoute] = useState("overview");
  const [me, setMe] = useState<Me | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const boot = useCallback(async () => {
    setErr(null);
    try {
      const m = await api<Me>("auth/me");
      if (!m.authenticated) { window.location.replace(`/login?next=${encodeURIComponent("/dashboard")}`); return; }
      await ensureBootstrapped(true);
      if (!hasStoredMode()) {
        const o = await api<{ liveExecutions: number; demoExecutions: number }>("overview?mode=live").catch(() => null);
        if (o && o.liveExecutions === 0 && o.demoExecutions > 0) setMode("demo");
      }
      setMe(m);
    } catch (e) { setErr((e as Error).message); }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    boot();
    const read = () => { const h = window.location.hash.slice(1); const id = LEGACY[h] ?? h; if (ITEMS.some((i) => i.id === id)) setRoute(id); };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [boot]);

  const goto = useCallback((id: string) => { window.history.replaceState(null, "", `#${id}`); setRoute(id); setOpen(false); window.scrollTo({ top: 0 }); }, []);
  const current = ITEMS.find((i) => i.id === route) ?? ITEMS[0];
  const group = GROUPS.find((g) => g.items.includes(current));

  async function logout() { await api("auth/logout", { method: "POST" }).catch(() => null); window.location.href = "/login"; }
  async function switchWs(workspaceId: string) { await api("auth/workspace", { method: "POST", json: { workspaceId } }); window.location.reload(); }
  async function newWs() { const name = prompt("New workspace name"); if (name?.trim()) { await api("auth/workspace", { method: "POST", json: { name: name.trim() } }); window.location.reload(); } }

  const nav = (
    <nav aria-label="Primary" className="space-y-5 px-3 pb-10">
      {GROUPS.map((g) => (
        <div key={g.label || "top"}>
          {g.label && <button onClick={() => setCollapsed({ ...collapsed, [g.label]: !collapsed[g.label] })} aria-expanded={!collapsed[g.label]} className="meta mb-1 flex w-full items-center justify-between px-3 text-[10px] text-neutral-500 hover:text-black">{g.label}<ChevronDown size={12} className={collapsed[g.label] ? "-rotate-90" : ""} /></button>}
          {!collapsed[g.label] && <ul>{g.items.map((i) => (
            <li key={i.id}><button onClick={() => goto(i.id)} aria-current={i.id === route ? "page" : undefined} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors duration-300 ${i.id === route ? "bg-black text-white" : "text-neutral-700 hover:bg-neutral-100"}`}><i.icon size={16} aria-hidden />{i.label}</button></li>
          ))}</ul>}
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen bg-white">
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-black/10 bg-white/90 px-4 py-3 backdrop-blur md:px-6">
        <div className="flex items-center gap-3">
          <button className="rounded-lg p-2 hover:bg-neutral-100 md:hidden" aria-label="Open navigation" onClick={() => setOpen(true)}><Menu size={18} /></button>
          <Link href="/" className="text-2xl font-bold tracking-tighter">nx<span className="text-gold">.</span></Link>
          <p className="meta hidden text-[11px] text-neutral-500 sm:block">{group?.label || "Workspace"} <span className="mx-1">›</span> <span className="text-black">{current.label}</span></p>
        </div>
        <div className="flex items-center gap-3">
          <div role="group" aria-label="Data mode" className="flex rounded-full border border-black/15 p-0.5 text-xs">
            {(["live", "demo"] as const).map((m) => <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)} className={`meta rounded-full px-3 py-1 text-[10px] transition-colors duration-300 ${mode === m ? (m === "demo" ? "bg-gold text-black" : "bg-black text-white") : "text-neutral-500"}`}>{m}</button>)}
          </div>
          {me && (
            <div className="flex items-center gap-2">
              {me.memberships && me.memberships.length > 1 && <select aria-label="Workspace" className="hidden max-w-[10rem] rounded-lg border border-black/15 px-2 py-1 text-xs md:block" value={me.workspaceId} onChange={(e) => switchWs(e.target.value)}>{me.memberships.map((m) => <option key={m.workspaceId} value={m.workspaceId}>{m.name}</option>)}</select>}
              <Badge>{me.role}</Badge>
              {me.kind === "guest" ? <Link href="/login" className="meta rounded-full border border-black/15 px-3 py-1 text-[10px] hover:bg-black hover:text-white">Sign in</Link> : <><Btn small kind="ghost" onClick={newWs}>New workspace</Btn><Btn small kind="ghost" onClick={logout}>Sign out</Btn></>}
            </div>
          )}
        </div>
      </header>
      {me?.kind === "guest" && <div className="border-b border-black/10 bg-gold/60 px-6 py-2 text-center text-xs">Guest workspace: tied to this browser only. <Link href="/login" className="underline">Create an account</Link> for secure, shareable workspaces.</div>}
      {mode === "demo" && <div className="border-b border-dashed border-black/30 bg-[repeating-linear-gradient(135deg,#fff,#fff_6px,#f4f4f4_6px,#f4f4f4_12px)] px-6 py-1.5 text-center text-xs"><b>DEMO MODE</b> — illustrative sample data, isolated from your live traffic.</div>}
      <div className="mx-auto flex max-w-[1500px]">
        <aside className="sticky top-[57px] hidden h-[calc(100vh-57px)] w-60 shrink-0 overflow-y-auto border-r border-black/10 pt-5 md:block">{nav}</aside>
        {open && <div className="fixed inset-0 z-50 md:hidden"><div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} /><aside className="absolute left-0 top-0 h-full w-72 overflow-y-auto bg-white pt-4"><button className="absolute right-3 top-3 rounded-lg p-2 hover:bg-neutral-100" aria-label="Close navigation" onClick={() => setOpen(false)}><X size={18} /></button><div className="mt-10">{nav}</div></aside></div>}
        <main className="min-w-0 flex-1 px-4 py-8 md:px-8" id="main">
          {err ? <ErrorBox error={{ message: err }} onRetry={boot} /> : !me ? <Skeleton rows={6} /> : <div key={`${route}-${mode}`}>{current.render(goto)}</div>}
        </main>
      </div>
    </div>
  );
}
