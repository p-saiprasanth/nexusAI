"use client";

import { ArrowUpRight, Plus, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Words } from "@/components/ui/reveal";
import { api, ensureBootstrapped, useApi, type Profile } from "@/lib/client";

const LINKS = [
  ["Overview", "/dashboard#overview"],
  ["Usage", "/dashboard#usage"],
  ["Model registry", "/dashboard#models"],
  ["Routing", "/dashboard#routing"],
  ["Executions", "/dashboard#executions"],
  ["Audit logs", "/dashboard#audit"],
  ["About", "/dashboard#about"],
];

/** Fixed difference-blend header + full-screen menu. */
export function Nav() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <header className="fixed inset-x-0 top-0 z-50 flex items-center justify-between p-6 text-white mix-blend-difference md:px-10">
        <Link href="/" className="text-2xl font-bold tracking-tighter">
          nx
        </Link>
        <nav className="hidden items-center gap-8 text-sm font-medium md:flex">
          <a href="#platform">Platform</a>
          <a href="#how">How it works</a>
          <a href="#founder">Founder</a>
          <Link href="/dashboard">Console</Link>
        </nav>
        <button
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => setOpen((o) => !o)}
          className="grid h-10 w-10 place-items-center"
        >
          <Plus
            className="h-7 w-7 transition-transform duration-500"
            style={{ transform: open ? "rotate(135deg)" : "none", transitionTimingFunction: "var(--ease)" }}
          />
        </button>
      </header>
      <div
        className={`fixed inset-0 z-40 flex flex-col justify-center bg-black px-6 transition-[clip-path] duration-[900ms] md:px-10 ${
          open ? "[clip-path:inset(0_0_0_0)]" : "[clip-path:inset(0_0_100%_0)]"
        }`}
        style={{ transitionTimingFunction: "var(--ease)" }}
        aria-hidden={!open}
      >
        <p className="meta mb-6 text-neutral-500">Console</p>
        <ul>
          {LINKS.map(([label, href], i) => (
            <li key={href} className="overflow-hidden border-b border-white/10">
              <Link
                href={href}
                onClick={() => setOpen(false)}
                tabIndex={open ? 0 : -1}
                className="group flex items-baseline justify-between py-2 text-[clamp(2rem,7vw,5rem)] font-bold leading-none tracking-tighter text-white transition-colors duration-500 hover:text-gold"
                style={{
                  transform: open ? "none" : "translateY(100%)",
                  transition: `transform 1s var(--ease) ${i * 45}ms, color 500ms`,
                }}
              >
                {label}
                <span className="meta text-neutral-500">0{i + 1}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

const ROWS = [
  ["01", "Ingest", "capture"],
  ["02", "Score", "rank"],
  ["03", "Route", "dispatch"],
  ["04", "Observe", "record"],
];
const ROW_COPY = [
  "Every request is captured with prompt, tokens and latency.",
  "Candidates are ranked by your strategy: quality, speed, cost or balanced.",
  "The best model goes first. Fallbacks wait in the queue.",
  "Attempts, decisions and outcomes land in your audit trail.",
];

/** 360svh pinned stage on near-black: rows light cumulatively as floor(p*4) advances. */
export function PinnedStage() {
  const stage = useRef<HTMLDivElement>(null);
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    let raf = 0;
    let last = -1;
    const update = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - window.innerHeight)));
      el.style.setProperty("--p", p.toFixed(4));
      const i = Math.min(3, Math.floor(p * 4));
      if (i !== last) {
        last = i;
        setIdx(i);
      }
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <section ref={stage} id="how" className="relative bg-[#070707] text-white" style={{ height: "360svh", "--p": 0 } as CSSProperties}>
      <div className="sticky top-0 grid h-[100svh] items-center gap-10 overflow-hidden px-6 md:grid-cols-2 md:px-10">
        <div>
          <p className="meta mb-6 text-neutral-500">The routing pipeline</p>
          <h2 className="headline mb-10 text-[clamp(2.6rem,6vw,5.5rem)]">
            <Words text="Four steps. Every request." /> <span className="text-gold">Accounted for.</span>
          </h2>
          <ul>
            {ROWS.map(([n, name, tag], i) => (
              <li
                key={n}
                className="flex items-baseline gap-5 border-t border-white/10 py-4 transition-opacity duration-700"
                style={{ opacity: i <= idx ? 1 : 0.28, transitionTimingFunction: "var(--ease)" }}
              >
                <span className="font-mono text-sm text-gold">{n}</span>
                <div className="flex-1">
                  <p className="text-2xl font-bold tracking-tighter md:text-3xl">{name}</p>
                  <p className="hidden text-sm text-neutral-400 md:block">{ROW_COPY[i]}</p>
                </div>
                <span className="meta text-neutral-500">{tag}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="relative mx-auto hidden aspect-[4/5] w-full max-w-md overflow-hidden rounded-[2rem] md:block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/route-lines.jpg"
            alt="Light trails converging like network routes"
            className="h-full w-full object-cover"
            style={{ transform: "scale(calc(1.08 - var(--p) * 0.08))" }}
          />
          <span className="meta absolute bottom-5 left-5 rounded-full bg-gold px-4 py-1.5 text-black">Routing · step 0{idx + 1}</span>
        </div>
      </div>
    </section>
  );
}

/** Founder profile, persisted in PostgreSQL (nx_profiles) and fetched via the scoped API. */
export function FounderSection() {
  const { data, error, loading, reload } = useApi<{ profile: Profile | null }>("profile");
  const [busy, setBusy] = useState(false);
  const p = data?.profile;

  async function init() {
    setBusy(true);
    try {
      await ensureBootstrapped();
      await api("seed", { method: "POST" });
      reload();
    } finally {
      setBusy(false);
    }
  }

  const initials = p?.name
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("");

  return (
    <section id="founder" className="bg-white px-6 py-32 md:px-10">
      <div className="mx-auto grid max-w-7xl gap-16 md:grid-cols-[1fr_2fr]">
        <div>
          <p className="meta mb-4 text-neutral-500">About NexusAI</p>
          <h2 className="headline text-[clamp(3rem,7vw,6rem)]">
            <Words text="The person behind the platform." />
          </h2>
        </div>
        <div data-rev className="rounded-[2rem] border border-black/10 p-8 md:p-12">
          {loading && (
            <div className="space-y-4" aria-busy>
              <div className="skeleton h-6 w-40" />
              <div className="skeleton h-12 w-3/4" />
              <div className="skeleton h-24 w-full" />
            </div>
          )}
          {error && (
            <div className="flex flex-wrap items-center gap-4">
              <p className="text-neutral-600">Couldn’t load the founder profile: {error.message}</p>
              <button onClick={reload} className="inline-flex items-center gap-2 rounded-full border border-black/10 px-4 py-2 text-sm font-medium">
                <RefreshCw className="h-4 w-4" /> Retry
              </button>
            </div>
          )}
          {!loading && !error && !p && (
            <div className="flex flex-wrap items-center gap-4">
              <p className="text-neutral-600">No founder profile stored in this workspace yet.</p>
              <button
                disabled={busy}
                onClick={init}
                className="rounded-full bg-black px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-500 hover:bg-gold hover:text-black disabled:opacity-40"
              >
                {busy ? "Loading…" : "Load founder profile"}
              </button>
            </div>
          )}
          {p && (
            <>
              <div className="mb-8 flex items-center gap-5">
                <div className="grid h-20 w-20 place-items-center rounded-full bg-black text-2xl font-bold tracking-tighter text-gold">{initials}</div>
                <div>
                  <p className="text-3xl font-bold tracking-tighter">{p.name}</p>
                  <p className="meta text-neutral-500">{p.role}</p>
                </div>
              </div>
              <p className="headline mb-8 text-[clamp(1.8rem,3.4vw,3rem)] !leading-[1]">{p.headline}</p>
              <p className="mb-8 max-w-2xl text-lg text-neutral-600">{p.bio}</p>
              <div className="border-t border-black/10 pt-6">
                <p className="meta mb-2 text-neutral-500">Vision</p>
                <p className="max-w-2xl text-xl font-medium tracking-tight">{p.vision}</p>
              </div>
              <p className="meta mt-8 text-neutral-400">Stored in PostgreSQL · nx_profiles · served by /api/v1/profile</p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export function OpenConsole({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return (
    <Link href="/dashboard" className={className}>
      {children}
      <ArrowUpRight className="h-5 w-5" />
    </Link>
  );
}

