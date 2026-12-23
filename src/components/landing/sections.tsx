import { ArrowUpRight, CheckCircle2, X as XIcon } from "lucide-react";
import Link from "next/link";
import type { CSSProperties } from "react";
import { FlowingMenu } from "@/components/ui/flowing-menu";
import { ParallaxStars } from "@/components/ui/parallax-stars";
import { Letters, Words } from "@/components/ui/reveal";
import { OpenConsole } from "./client";

const IMG = {
  grid: "/images/neural-grid.jpg",
  route: "/images/route-lines.jpg",
  dc: "/images/datacenter.jpg",
  wave: "/images/signal-wave.jpg",
};
const d = (i: number, step = 70) => ({ "--d": `${i * step}ms` }) as CSSProperties;

export function Hero() {
  return (
    <ParallaxStars className="min-h-screen" speed={1}>
      <div className="flex min-h-screen flex-col items-center justify-center px-4 pb-24 pt-32 text-center text-white">
        <p className="meta mb-8 text-neutral-400" data-rev>
          LLM observability · Agent evals · Model routing
        </p>
        <h1 className="headline whitespace-nowrap text-[clamp(3.2rem,15vw,14rem)]">
          <Letters text="NEXUSAI" base={200} />
        </h1>
        <p className="mt-8 max-w-2xl text-xl text-neutral-300 md:text-2xl" data-rev style={d(4)}>
          One infrastructure layer to monitor, evaluate and route every model call, with a clear line between real traffic and sample data.
        </p>
        <div className="mt-12 flex flex-wrap items-center justify-center gap-4" data-rev style={d(6)}>
          <OpenConsole className="inline-flex items-center gap-2 rounded-full bg-gold px-8 py-4 text-base font-bold text-black transition-transform duration-500 hover:scale-105">
            Open the console
          </OpenConsole>
          <a href="#how" className="rounded-full border border-white/30 px-8 py-4 text-base font-medium text-white transition-colors duration-500 hover:bg-white hover:text-black">
            How it works
          </a>
        </div>
      </div>
    </ParallaxStars>
  );
}

const CARDS = [
  { img: IMG.grid, label: "claude-sonnet-4-5", sub: "Anthropic", r: "rounded-tl-[100px]" },
  { img: IMG.route, label: "gpt-4o-mini", sub: "OpenAI", r: "rounded-tr-[100px] rounded-bl-[40px]" },
  { img: IMG.dc, label: "gemini-2.5-flash", sub: "Google Gemini", r: "rounded-[40px]" },
  { img: IMG.wave, label: "deepseek-chat", sub: "DeepSeek", r: "rounded-tl-[100px]" },
  { img: IMG.route, label: "llama-3.3-70b", sub: "Groq", r: "rounded-tr-[100px] rounded-bl-[40px]" },
  { img: IMG.grid, label: "mistral-small", sub: "Mistral", r: "rounded-[40px]" },
];

export function Marquee() {
  const list = [...CARDS, ...CARDS];
  return (
    <section className="nx-marquee overflow-hidden bg-white py-20" aria-label="Supported models">
      <div className="nx-marquee-track flex w-max gap-6 pr-6">
        {list.map((c, i) => (
          <figure key={i} className={`img-gray relative aspect-[5/7] w-[240px] shrink-0 overflow-hidden md:w-[300px] ${c.r}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={c.img} alt="" className="h-full w-full object-cover" loading="lazy" />
            <figcaption className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-5 text-white">
              <p className="meta text-white/70">{c.sub}</p>
              <p className="text-xl font-bold tracking-tighter">{c.label}</p>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

export function Statement() {
  return (
    <section id="platform" className="bg-white px-6 py-24 md:px-10 md:py-40">
      <div className="mx-auto max-w-5xl text-center">
        <p className="meta mb-8 text-neutral-500" data-rev>
          What it is
        </p>
        <p className="headline text-[clamp(2.2rem,6vw,5.5rem)]">
          <Words text="AI apps shouldn’t be a black box. NexusAI makes every call visible, comparable and routable." />
        </p>
        <p className="mx-auto mt-10 max-w-xl text-lg text-neutral-600" data-rev style={d(2)}>
          Observability, evaluations and intelligent routing live in one workspace-scoped platform, built on Next.js and PostgreSQL.
        </p>
      </div>
    </section>
  );
}

const OLD = ["Logs scattered across five provider dashboards", "Hard-coded model choice in application code", "Outages mean manual hot-fixes", "Sample numbers mixed up with real traffic"];
const NEW = ["One audit trail for every attempt and decision", "Strategy-based routing with automatic fallbacks", "Failed attempts roll over to the next candidate", "Demo and live data separated at the schema level"];

export function ProblemSolution() {
  return (
    <section className="grid md:grid-cols-2">
      <div className="bg-charcoal px-6 py-24 text-white md:px-14">
        <h3 className="display mb-12 text-6xl text-sage md:text-7xl" data-rev>
          The old way
        </h3>
        <ul className="space-y-6">
          {OLD.map((t, i) => (
            <li key={t} data-rev style={d(i)} className="flex items-start gap-4 text-lg text-neutral-300">
              <XIcon className="mt-1 h-5 w-5 shrink-0 text-red-500" /> {t}
            </li>
          ))}
        </ul>
      </div>
      <div className="border-t-4 border-gold bg-graphite px-6 py-24 text-white md:border-l-4 md:border-t-0 md:px-14">
        <h3 className="display mb-12 text-6xl md:text-7xl" data-rev>
          The Nexus way
        </h3>
        <ul className="space-y-6">
          {NEW.map((t, i) => (
            <li key={t} data-rev style={d(i)} className="flex items-start gap-4 text-lg font-medium">
              <CheckCircle2 className="mt-1 h-5 w-5 shrink-0 text-gold" /> {t}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function Bento() {
  const card = "group relative overflow-hidden rounded-3xl border p-8 transition-all duration-300 hover:-translate-y-1 hover:shadow-2xl [transition-timing-function:cubic-bezier(0.4,0,0.2,1)]";
  return (
    <section className="grid-bg-light bg-white px-6 py-32 md:px-10">
      <div className="mx-auto max-w-7xl">
        <h2 className="display mb-16 text-[clamp(3.5rem,9vw,8rem)]" data-rev>
          Built for <span className="hl">builders</span>
        </h2>
        <div className="grid auto-rows-[400px] gap-6 md:grid-cols-3">
          <article data-rev className={`${card} border-black/10 bg-[#f8f9fa] md:col-span-2`}>
            <h3 className="display text-3xl">Observability</h3>
            <p className="mt-2 max-w-sm text-neutral-600">Executions, tokens and latency per model, per day.</p>
            <div className="absolute inset-x-8 bottom-8 flex h-40 items-end gap-2">
              {[40, 65, 50, 80, 60, 95, 70, 85, 55, 75, 90, 66].map((h, i) => (
                <div key={i} className="flex-1 rounded-t bg-charcoal" style={{ height: `${h}%`, animation: `nx-pulse-bar 2.4s ${i * 120}ms ease-in-out infinite` }} />
              ))}
            </div>
          </article>
          <article data-rev style={d(1)} className={`${card} border-charcoal bg-charcoal text-white`}>
            <h3 className="display text-3xl">Evaluations</h3>
            <pre className="mt-6 overflow-hidden rounded-xl bg-black/60 p-4 font-mono text-xs leading-6 text-sage">
{`POST /api/v1/executions
{
  "strategy": "quality",
  "prompt": "Summarise…"
}
→ 201 { status: "success",
        attempts: 1 }`}
            </pre>
          </article>
          <article data-rev className={`${card} border-black/10 bg-[#f8f9fa]`}>
            <h3 className="display text-3xl">Routing</h3>
            <p className="mt-2 text-neutral-600">Six providers, one policy.</p>
            <div className="mt-10 flex -space-x-3">
              {["OA", "AN", "GE", "MI", "DS", "GQ"].map((p) => (
                <span key={p} className="grid h-12 w-12 place-items-center rounded-full border-2 border-white bg-charcoal text-xs font-bold text-gold grayscale">
                  {p}
                </span>
              ))}
            </div>
          </article>
          <article data-rev style={d(1)} className={`${card} border-black/10 bg-gold md:col-span-2`}>
            <h3 className="display text-3xl">Honest data</h3>
            <p className="mt-2 max-w-md text-black/70">Sample rows carry a DEMO flag in the database. Live metrics never include them.</p>
            <div className="mt-10 grid max-w-md gap-3">
              {[
                ["LIVE", "Real provider executions", "bg-black text-gold"],
                ["DEMO", "Illustrative sample records", "border border-black/30 bg-transparent text-black"],
              ].map(([tag, text, cls]) => (
                <div key={tag} className="flex items-center gap-4 rounded-xl bg-white/60 p-4">
                  <span className={`meta rounded-full px-3 py-1 ${cls}`}>{tag}</span>
                  <span className="font-medium">{text}</span>
                </div>
              ))}
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}

const STEPS = [
  ["01", "Connect", "Add a provider API key. It’s encrypted with AES-256-GCM before it touches the database."],
  ["02", "Route", "Pick a strategy. NexusAI ranks the connected models and falls back automatically."],
  ["03", "Observe", "Every decision, attempt and token count lands in the dashboard and the audit log."],
];

export function HowItWorks() {
  return (
    <section className="bg-charcoal px-6 py-32 text-white md:px-10">
      <div className="mx-auto grid max-w-7xl gap-16 md:grid-cols-3">
        <div>
          <h2 className="display sticky top-32 text-[clamp(3.5rem,7vw,6rem)]" data-rev>
            How it <span className="text-gold">works</span>
          </h2>
        </div>
        <div className="space-y-20 md:col-span-2">
          {STEPS.map(([n, t, body], i) => (
            <div key={n} data-rev style={d(i)} className="group flex items-start gap-8 border-t border-sage/10 pt-10">
              <span className="display text-[clamp(5rem,10vw,8rem)] text-gold/20 transition-colors duration-500 group-hover:text-gold">{n}</span>
              <div>
                <h3 className="display mb-3 text-4xl">{t}</h3>
                <p className="max-w-md text-lg text-neutral-300">{body}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const MODULES = [
  ["Usage", "Analytics", "2025", IMG.wave, "usage"],
  ["Model registry", "Catalog", "2025", IMG.dc, "models"],
  ["Routing", "Policy", "2025", IMG.route, "routing"],
  ["Audit logs", "Compliance", "2025", IMG.grid, "audit"],
];

export function Modules() {
  return (
    <section className="bg-white px-6 py-32 md:px-10">
      <div className="mx-auto max-w-7xl">
        <div className="mb-16 flex items-end justify-between">
          <h2 className="headline text-[clamp(3rem,8vw,7rem)]">
            <Words text="Platform modules" />
          </h2>
          <span className="meta hidden text-neutral-500 md:block">04 / Console</span>
        </div>
        <div className="grid gap-x-8 gap-y-16 md:grid-cols-2">
          {MODULES.map(([title, cat, year, img, hash], i) => (
            <Link key={title} href={`/dashboard#${hash}`} data-rev style={d(i % 2)} className="group block">
              <div className="img-gray relative aspect-[4/3] overflow-hidden rounded-xl">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img} alt={title} className="h-full w-full object-cover" loading="lazy" />
                <div className="absolute inset-0 bg-black/0 transition-colors duration-500 group-hover:bg-black/10" />
                <ArrowUpRight className="absolute right-5 top-5 h-8 w-8 text-white opacity-0 transition-all duration-500 group-hover:opacity-100" />
              </div>
              <div className="mt-4 flex items-baseline justify-between border-t border-black/10 pt-4">
                <h3 className="text-2xl font-bold tracking-tighter">{title}</h3>
                <span className="meta text-neutral-500">
                  {cat} · {year}
                </span>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Explore() {
  const items = [
    { link: "/dashboard#overview", text: "Overview", image: IMG.grid },
    { link: "/dashboard#executions", text: "Executions", image: IMG.route },
    { link: "/dashboard#models", text: "Models", image: IMG.dc },
    { link: "/dashboard#about", text: "About", image: IMG.wave },
  ];
  return (
    <section className="bg-black">
      <p className="meta px-6 pt-16 text-neutral-500 md:px-10">Jump into the console</p>
      <div className="h-[520px]">
        <FlowingMenu items={items} />
      </div>
    </section>
  );
}

export function FinalCta() {
  return (
    <section className="relative overflow-hidden bg-gold px-6 py-40 text-center md:px-10">
      <span aria-hidden className="display pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 whitespace-nowrap text-[28vw] text-black/10">
        NEXUS
      </span>
      <div className="relative mx-auto max-w-4xl">
        <h2 className="display text-[clamp(3.5rem,10vw,8.5rem)]" data-rev>
          See your AI stack clearly
        </h2>
        <p className="mx-auto mt-8 max-w-2xl text-xl md:text-2xl" data-rev style={d(2)}>
          Your workspace is created automatically. Open the console and everything is already there.
        </p>
        <div className="mt-12" data-rev style={d(4)}>
          <OpenConsole className="inline-flex items-center gap-3 rounded-full bg-charcoal px-10 py-5 text-xl font-bold text-white shadow-xl transition-transform duration-300 hover:scale-105">
            Open the console
          </OpenConsole>
        </div>
      </div>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="bg-foot px-6 pt-24 text-white md:px-10">
      <div className="mx-auto grid max-w-7xl gap-12 md:grid-cols-4">
        <div className="md:col-span-2">
          <p className="headline text-[clamp(4rem,10vw,9rem)]">nexusai</p>
          <p className="mt-6 max-w-md text-neutral-400">Unified AI infrastructure: observability, evaluations and intelligent routing in one platform.</p>
        </div>
        <div>
          <p className="meta mb-5 text-neutral-500">Console</p>
          <ul className="space-y-3 text-neutral-300">
            {[["Overview", "overview"], ["Usage", "usage"], ["Routing", "routing"], ["Audit logs", "audit"]].map(([l, h]) => (
              <li key={h}>
                <Link href={`/dashboard#${h}`} className="transition-colors duration-500 hover:text-gold">
                  {l}
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="meta mb-5 text-neutral-500">Project</p>
          <ul className="space-y-3 text-neutral-300">
            <li><a href="#founder" className="transition-colors duration-500 hover:text-gold">Founder</a></li>
            <li><a href="#how" className="transition-colors duration-500 hover:text-gold">How it works</a></li>
            <li><Link href="/api/health" className="transition-colors duration-500 hover:text-gold">API health</Link></li>
          </ul>
        </div>
      </div>
      <div className="mx-auto mt-20 flex max-w-7xl flex-wrap justify-between gap-4 border-t border-white/10 py-8 text-sm text-neutral-500">
        <span>© {new Date().getFullYear()} NexusAI. Built by K Sai Sanjit Reddy.</span>
        <span>Next.js · Drizzle · PostgreSQL</span>
      </div>
    </footer>
  );
}
