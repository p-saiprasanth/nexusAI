"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { ApiState } from "@/lib/client";

/* ───────── formatting ───────── */
export const num = (v: number | null | undefined) => (v == null ? "—" : new Intl.NumberFormat("en").format(Math.round(v)));
export const compact = (v: number | null | undefined) => (v == null ? "—" : new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v));
export const ms = (v: number | null | undefined) => (v == null ? "—" : v >= 1000 ? `${(v / 1000).toFixed(2)}s` : `${Math.round(v)}ms`);
export const usd = (v: number | string | null | undefined) => {
  if (v == null) return "—";
  const n = Number(v);
  return n === 0 ? "$0" : n < 0.01 ? `$${n.toFixed(6)}` : `$${n.toFixed(n < 1 ? 4 : 2)}`;
};
export const pct = (v: number | null | undefined, d = 0) => (v == null ? "—" : `${(v * 100).toFixed(d)}%`);
export const when = (iso: string | Date | null | undefined) => (iso ? new Date(iso).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
export const short = (s: string | null | undefined, n = 8) => (s ? s.slice(0, n) : "—");

/* ───────── primitives ───────── */
export const inputCls = "w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm outline-none transition-colors duration-300 focus:border-black disabled:opacity-50";
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="block text-sm"><span className="meta mb-1 block text-[11px] text-neutral-500">{label}</span>{children}{hint && <span className="mt-1 block text-xs text-neutral-500">{hint}</span>}</label>
);

type Tone = "ok" | "bad" | "warn" | "neutral" | "gold" | "demo";
const TONES: Record<Tone, string> = {
  ok: "bg-emerald-50 text-emerald-800 border-emerald-200", bad: "bg-red-50 text-red-800 border-red-200", warn: "bg-amber-50 text-amber-900 border-amber-200",
  neutral: "bg-neutral-100 text-neutral-700 border-neutral-200", gold: "bg-gold text-black border-black/10", demo: "bg-[repeating-linear-gradient(135deg,#fff,#fff_4px,#f1f1f1_4px,#f1f1f1_8px)] text-neutral-700 border-black/20",
};
export const Badge = ({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) => (
  <span className={`meta inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] ${TONES[tone]}`}>{children}</span>
);
export const statusTone = (s: string): Tone => (["success", "passed", "completed", "connected", "closed", "ok", "resolved", "verified"].includes(s) ? "ok" : ["failed", "error", "open", "critical", "missing"].includes(s) ? "bad" : ["partial", "running", "queued", "warning", "acknowledged", "half_open", "illustrative", "unverified"].includes(s) ? "warn" : "neutral");

export function Btn({ children, onClick, kind = "solid", disabled, type = "button", small, title }: { children: ReactNode; onClick?: () => void; kind?: "solid" | "ghost" | "danger"; disabled?: boolean; type?: "button" | "submit"; small?: boolean; title?: string }) {
  const k = kind === "solid" ? "bg-black text-white hover:bg-neutral-800" : kind === "danger" ? "border border-red-300 text-red-700 hover:bg-red-50" : "border border-black/15 hover:bg-black hover:text-white";
  return <button type={type} title={title} onClick={onClick} disabled={disabled} className={`rounded-full ${small ? "px-3 py-1 text-xs" : "px-5 py-2 text-sm"} font-medium transition-colors duration-300 disabled:cursor-not-allowed disabled:opacity-40 ${k}`}>{children}</button>;
}

export function Card({ title, right, children, className = "" }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-black/10 bg-white p-5 ${className}`}>
      {(title || right) && <header className="mb-4 flex items-center justify-between gap-3"><h3 className="meta text-[11px] text-neutral-500">{title}</h3><div className="flex items-center gap-2">{right}</div></header>}
      {children}
    </section>
  );
}

export function KPI({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "bad" | "ok" }) {
  return (
    <div className="rounded-2xl border border-black/10 bg-white p-4">
      <p className="meta text-[10px] text-neutral-500">{label}</p>
      <p className={`mt-2 text-3xl font-semibold tracking-tighter ${tone === "bad" ? "text-red-700" : ""}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-neutral-500">{hint}</p>}
    </div>
  );
}

export function PageHead({ title, blurb, right }: { title: string; blurb: string; right?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div><h1 className="headline text-[clamp(2.2rem,5vw,4rem)]">{title}</h1><p className="mt-2 max-w-2xl text-neutral-600">{blurb}</p></div>
      <div className="flex flex-wrap items-center gap-2">{right}</div>
    </div>
  );
}

export function Skeleton({ rows = 4 }: { rows?: number }) {
  return <div className="space-y-3" role="status" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <div key={i} className="h-12 animate-pulse rounded-xl bg-neutral-100" />)}</div>;
}
export function ErrorBox({ error, onRetry }: { error: { message: string; status?: number }; onRetry?: () => void }) {
  const hint = error.status === 401 ? "Your session has expired. Sign in again." : error.status === 403 ? "Your role does not allow this action." : error.status === 503 || error.status === 500 ? "The server or database may be unavailable. Retry in a moment." : error.status === 0 ? "Check your connection." : "";
  return (
    <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-900">
      <p className="font-semibold">Something went wrong</p><p className="mt-1">{error.message}</p>{hint && <p className="mt-1 text-red-700">{hint}</p>}
      <div className="mt-3 flex gap-2">{onRetry && <Btn kind="ghost" small onClick={onRetry}>Retry</Btn>}{error.status === 401 && <a href="/login" className="rounded-full border border-black/15 px-3 py-1 text-xs">Sign in</a>}</div>
    </div>
  );
}
export function Empty({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-black/20 p-8 text-center"><p className="font-semibold tracking-tight">{title}</p><p className="mx-auto mt-1 max-w-md text-sm text-neutral-600">{body}</p>{action && <div className="mt-4 flex justify-center">{action}</div>}</div>;
}

/** Wraps any ApiState with loading / error / empty handling. Never substitutes sample data. */
export function Gate<T>({ s, isEmpty, empty, children, rows }: { s: ApiState<T>; isEmpty?: (d: T) => boolean; empty?: { title: string; body: string; action?: ReactNode }; children: (d: T) => ReactNode; rows?: number }) {
  if (s.loading && !s.data) return <Skeleton rows={rows} />;
  if (s.error) return <ErrorBox error={s.error} onRetry={s.reload} />;
  if (!s.data) return <Skeleton rows={rows} />;
  if (isEmpty?.(s.data) && empty) return <Empty {...empty} />;
  return <>{children(s.data)}</>;
}

export interface Col<T> { h: string; r: (row: T) => ReactNode; cls?: string }
export function Table<T>({ cols, rows, onRow, id }: { cols: Col<T>[]; rows: T[]; onRow?: (r: T) => void; id?: (r: T) => string }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-black/10">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead className="bg-neutral-50"><tr>{cols.map((c) => <th key={c.h} scope="col" className={`meta px-4 py-3 text-[10px] font-normal text-neutral-500 ${c.cls ?? ""}`}>{c.h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={id ? id(r) : i} onClick={onRow ? () => onRow(r) : undefined} onKeyDown={onRow ? (e) => e.key === "Enter" && onRow(r) : undefined} tabIndex={onRow ? 0 : undefined} className={`border-t border-black/5 align-top ${onRow ? "cursor-pointer outline-none transition-colors hover:bg-neutral-50 focus:bg-neutral-50" : ""}`}>
              {cols.map((c) => <td key={c.h} className={`px-4 py-3 ${c.cls ?? ""}`}>{c.r(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="mt-3 flex items-center justify-between text-xs text-neutral-500">
      <span>{total === 0 ? "0 results" : `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)} of ${num(total)}`}</span>
      <div className="flex items-center gap-2"><Btn kind="ghost" small disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Btn><span>Page {page} / {pages}</span><Btn kind="ghost" small disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Btn></div>
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 pt-16" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`w-full ${wide ? "max-w-4xl" : "max-w-lg"} rounded-3xl bg-white p-6 shadow-2xl`}>
        <div className="mb-4 flex items-center justify-between"><h2 className="text-xl font-semibold tracking-tight">{title}</h2><button aria-label="Close" onClick={onClose} className="rounded-full px-3 py-1 text-lg hover:bg-neutral-100">×</button></div>
        {children}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { v: T; label: string }[] }) {
  return <div role="tablist" className="inline-flex flex-wrap gap-1 rounded-full border border-black/10 p-1">{options.map((o) => <button key={o.v} role="tab" aria-selected={o.v === value} onClick={() => onChange(o.v)} className={`rounded-full px-3 py-1 text-xs transition-colors duration-300 ${o.v === value ? "bg-black text-white" : "hover:bg-neutral-100"}`}>{o.label}</button>)}</div>;
}

export function useToast() {
  const [t, setT] = useState<{ msg: string; bad?: boolean } | null>(null);
  useEffect(() => { if (!t) return; const x = setTimeout(() => setT(null), 4000); return () => clearTimeout(x); }, [t]);
  return { show: (msg: string, bad?: boolean) => setT({ msg, bad }), node: t && <div role="status" className={`fixed bottom-6 right-6 z-[60] max-w-sm rounded-xl px-4 py-3 text-sm shadow-xl ${t.bad ? "bg-red-700 text-white" : "bg-black text-white"}`}>{t.msg}</div> };
}

/* ───────── charts (SVG, with tooltips) ───────── */
export function SeriesChart({ data, kind = "bar", fmt = num, height = 170, color = "#000" }: { data: { label: string; value: number | null }[]; kind?: "bar" | "line"; fmt?: (v: number) => string; height?: number; color?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const vals = data.map((d) => d.value ?? 0);
  const max = Math.max(...vals, 1e-9);
  if (!data.length || data.every((d) => d.value == null)) return <p className="py-10 text-center text-sm text-neutral-500">No data in this range.</p>;
  const W = 600, H = height, pad = 18, step = (W - pad * 2) / Math.max(data.length - (kind === "line" ? 1 : 0), 1);
  const x = (i: number) => pad + (kind === "line" ? i * step : i * step + step / 2);
  const y = (v: number) => H - pad - (v / max) * (H - pad * 2);
  const path = data.map((d, i) => (d.value == null ? "" : `${i === 0 || data[i - 1].value == null ? "M" : "L"}${x(i)},${y(d.value)}`)).join(" ");
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="chart" onMouseLeave={() => setHover(null)}>
        <line x1={pad} x2={W - pad} y1={H - pad} y2={H - pad} stroke="#0001" />
        {kind === "bar" ? data.map((d, i) => <rect key={i} x={x(i) - Math.max(step * 0.35, 1)} width={Math.max(step * 0.7, 2)} y={y(d.value ?? 0)} height={H - pad - y(d.value ?? 0)} fill={hover === i ? "#ffe17c" : color} rx={2} onMouseEnter={() => setHover(i)} />)
          : <><path d={path} fill="none" stroke={color} strokeWidth={2} />{data.map((d, i) => d.value != null && <circle key={i} cx={x(i)} cy={y(d.value)} r={hover === i ? 5 : 3} fill={hover === i ? "#ffe17c" : color} stroke="#000" onMouseEnter={() => setHover(i)} />)}</>}
        {kind === "line" && data.map((_, i) => <rect key={`h${i}`} x={x(i) - step / 2} width={step} y={0} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />)}
      </svg>
      <div className="meta flex justify-between text-[10px] text-neutral-500"><span>{data[0].label}</span><span>max {fmt(max)}</span><span>{data[data.length - 1].label}</span></div>
      {hover != null && <div className="pointer-events-none absolute right-0 top-0 rounded-lg bg-black px-3 py-2 text-xs text-white"><p className="meta text-[10px] text-neutral-400">{data[hover].label}</p><p>{data[hover].value == null ? "no data" : fmt(data[hover].value!)}</p></div>}
    </div>
  );
}

export function HBars({ rows, fmt = num }: { rows: { label: string; value: number; sub?: string }[]; fmt?: (v: number) => string }) {
  const max = Math.max(...rows.map((r) => r.value), 1e-9);
  if (!rows.length) return <p className="py-6 text-center text-sm text-neutral-500">Nothing to show yet.</p>;
  return (
    <ul className="space-y-2">{rows.map((r) => (
      <li key={r.label} title={`${r.label}: ${fmt(r.value)}`}>
        <div className="flex justify-between text-xs"><span className="truncate pr-2">{r.label}</span><span className="text-neutral-500">{fmt(r.value)}{r.sub ? ` · ${r.sub}` : ""}</span></div>
        <div className="mt-1 h-2 rounded-full bg-neutral-100"><div className="h-2 rounded-full bg-black" style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} /></div>
      </li>
    ))}</ul>
  );
}

export const Json = ({ v }: { v: unknown }) => <pre className="max-h-64 overflow-auto rounded-xl bg-neutral-50 p-3 text-xs">{JSON.stringify(v, null, 2)}</pre>;

export function RangeSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <Tabs value={value} onChange={onChange} options={[{ v: "1h", label: "1h" }, { v: "24h", label: "24h" }, { v: "7d", label: "7d" }, { v: "30d", label: "30d" }]} />;
}

export function DemoNote({ mode }: { mode: string }) {
  return mode === "demo" ? <div className="mb-6 rounded-xl border border-dashed border-black/30 bg-[repeating-linear-gradient(135deg,#fff,#fff_6px,#f6f6f6_6px,#f6f6f6_12px)] px-4 py-3 text-sm"><b>Demo mode.</b> You are looking at illustrative sample data, kept separate from live traffic. Prices are illustrative, outputs are synthetic.</div> : null;
}
