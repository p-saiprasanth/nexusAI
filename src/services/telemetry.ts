/** Trace/span/log recording shared by the gateway, ingest API and evaluation runner. */
import { randomBytes } from "node:crypto";
import { scrubAttributes, scrubSecrets } from "@/engine/redact";
import type { nxLogs, nxSpans } from "@/db/schema";

export const newTraceId = () => randomBytes(16).toString("hex");
export const newSpanId = () => randomBytes(8).toString("hex");

/** W3C traceparent: 00-<32 hex trace>-<16 hex parent>-<flags>. Returns null when invalid or all-zero. */
export function parseTraceparent(h: string | null | undefined): { traceId: string; parentSpanId: string } | null {
  const m = h?.trim().match(/^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i);
  if (!m || /^0+$/.test(m[1]) || /^0+$/.test(m[2])) return null;
  return { traceId: m[1].toLowerCase(), parentSpanId: m[2].toLowerCase() };
}
export const isTraceId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{32}$/i.test(v) && !/^0+$/.test(v);

type Source = "demo" | "live";

export class Recorder {
  spans: (typeof nxSpans.$inferInsert)[] = [];
  logs: (typeof nxLogs.$inferInsert)[] = [];
  constructor(
    public project: string,
    public traceId: string,
    public executionId: string,
    public source: Source = "live",
  ) {}

  span(name: string, startedAt: Date, durationMs: number, opts: { parent?: string | null; kind?: string; status?: "ok" | "error"; attributes?: Record<string, unknown>; id?: string } = {}) {
    const spanId = opts.id ?? newSpanId();
    this.spans.push({
      project: this.project, traceId: this.traceId, spanId, parentSpanId: opts.parent ?? null, executionId: this.executionId,
      name, kind: opts.kind ?? "internal", status: opts.status ?? "ok", startedAt, durationMs: Math.max(0, Math.round(durationMs)),
      attributes: opts.attributes ? scrubAttributes(opts.attributes) : null, source: this.source,
    });
    return spanId;
  }

  log(level: "debug" | "info" | "warn" | "error", event: string, message: string, extra: { provider?: string; model?: string; attributes?: Record<string, unknown>; at?: Date } = {}) {
    this.logs.push({
      project: this.project, level, event, message: scrubSecrets(message).slice(0, 1000), executionId: this.executionId, traceId: this.traceId,
      provider: extra.provider ?? null, model: extra.model ?? null, attributes: extra.attributes ? scrubAttributes(extra.attributes) : null,
      source: this.source, createdAt: extra.at ?? new Date(),
    });
  }
}
