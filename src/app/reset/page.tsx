"use client";

import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client";

export default function ResetPage() {
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const token = new URLSearchParams(window.location.search).get("token") ?? "";
    if (!token) { setMsg({ ok: false, text: "This page needs the reset link you were sent." }); return; }
    try { await api("auth/reset", { method: "POST", json: { token, password } }); setMsg({ ok: true, text: "Password updated. All sessions were signed out." }); }
    catch (err) { setMsg({ ok: false, text: (err as Error).message }); }
  }
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <form onSubmit={submit} className="w-full max-w-md space-y-4">
        <h1 className="headline text-5xl">New password</h1>
        <label className="block text-sm"><span className="meta mb-1 block text-[11px] text-neutral-500">New password (10+ characters, letters and numbers)</span><input type="password" required minLength={10} autoComplete="new-password" className="w-full rounded-lg border border-black/20 px-3 py-2.5 text-sm" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {msg && <p role={msg.ok ? "status" : "alert"} className={`rounded-lg p-3 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800"}`}>{msg.text}</p>}
        <button className="w-full rounded-full bg-black px-6 py-3 text-sm text-white">Update password</button>
        <Link href="/login" className="block text-center text-sm underline">Back to sign in</Link>
      </form>
    </main>
  );
}
