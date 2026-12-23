"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";

export default function LoginPage() {
  const [mode, setMode] = useState<"signin" | "signup" | "forgot">("signin");
  const [f, setF] = useState({ name: "", email: "", password: "", workspaceName: "" });
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [guest, setGuest] = useState(false);
  useEffect(() => { api<{ authenticated: boolean; guestAllowed: boolean }>("auth/me").then((m) => { if (m.authenticated) window.location.replace("/dashboard"); setGuest(m.guestAllowed); }).catch(() => null); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null); setInfo(null);
    try {
      if (mode === "forgot") { await api("auth/forgot", { method: "POST", json: { email: f.email } }); setInfo("If that account exists, a reset link has been issued. (Email delivery is not configured in this deployment; operators can retrieve the link from server logs.)"); }
      else {
        await api(mode === "signup" ? "auth/signup" : "auth/login", { method: "POST", json: mode === "signup" ? { name: f.name, email: f.email, password: f.password, workspaceName: f.workspaceName || undefined } : { email: f.email, password: f.password } });
        const next = new URLSearchParams(window.location.search).get("next");
        window.location.href = next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
      }
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  const input = "w-full rounded-lg border border-black/20 px-3 py-2.5 text-sm outline-none transition-colors focus:border-black";
  return (
    <main className="grid min-h-screen place-items-center bg-white px-4 py-12">
      <div className="w-full max-w-md">
        <Link href="/" className="text-4xl font-bold tracking-tighter">nx<span className="text-gold">.</span></Link>
        <h1 className="headline mt-6 text-5xl">{mode === "signup" ? "Create your workspace" : mode === "forgot" ? "Reset password" : "Sign in"}</h1>
        <p className="mt-2 text-neutral-600">NexusAI — Observe. Evaluate. Optimize.</p>
        <form onSubmit={submit} className="mt-8 space-y-4">
          {mode === "signup" && <><label className="block text-sm"><span className="meta mb-1 block text-[11px] text-neutral-500">Your name</span><input className={input} required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" /></label>
            <label className="block text-sm"><span className="meta mb-1 block text-[11px] text-neutral-500">Workspace name (optional)</span><input className={input} value={f.workspaceName} onChange={(e) => setF({ ...f, workspaceName: e.target.value })} /></label></>}
          <label className="block text-sm"><span className="meta mb-1 block text-[11px] text-neutral-500">Email</span><input className={input} type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" /></label>
          {mode !== "forgot" && <label className="block text-sm"><span className="meta mb-1 block text-[11px] text-neutral-500">Password{mode === "signup" ? " (10+ characters, letters and numbers)" : ""}</span><input className={input} type="password" required minLength={mode === "signup" ? 10 : 1} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete={mode === "signup" ? "new-password" : "current-password"} /></label>}
          {err && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{err}</p>}
          {info && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{info}</p>}
          <button disabled={busy} className="w-full rounded-full bg-black px-6 py-3 text-sm font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-50">{busy ? "Please wait…" : mode === "signup" ? "Create account" : mode === "forgot" ? "Send reset link" : "Sign in"}</button>
        </form>
        <div className="mt-5 flex flex-wrap justify-between gap-2 text-sm">
          {mode === "signin" ? <button className="underline" onClick={() => setMode("signup")}>Create an account</button> : <button className="underline" onClick={() => setMode("signin")}>Back to sign in</button>}
          {mode === "signin" && <button className="underline" onClick={() => setMode("forgot")}>Forgot password?</button>}
        </div>
        {guest && <p className="mt-8 border-t border-black/10 pt-4 text-xs text-neutral-500">Guest workspaces are enabled on this deployment. <Link className="underline" href="/dashboard">Continue as guest</Link> (data is tied to this browser).</p>}
      </div>
    </main>
  );
}
