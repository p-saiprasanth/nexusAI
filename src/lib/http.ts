import { ZodError, type ZodType } from "zod";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "error",
    public headers?: Record<string, string>,
  ) {
    super(message);
  }
}

export const MAX_BODY_BYTES = 2_000_000;

export async function readJson(req: Request, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new HttpError(413, `Request body exceeds ${maxBytes} bytes.`, "payload_too_large");
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, `Request body exceeds ${maxBytes} bytes.`, "payload_too_large");
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "Body must be valid JSON.", "invalid_json");
  }
}

export function parse<T>(schema: ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw zodToHttp(r.error);
  return r.data;
}

export function zodToHttp(e: ZodError) {
  const i = e.issues[0];
  return new HttpError(400, `${i.path.join(".") || "body"}: ${i.message}`, "validation_error");
}

/** Fixed-window in-memory limiter. Per-instance: use a shared store (Redis) when running >1 replica. */
const buckets = new Map<string, { n: number; reset: number }>();
export function rateLimit(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset <= now) {
    b = { n: 0, reset: now + windowMs };
    buckets.set(key, b);
    if (buckets.size > 20_000) for (const [k, v] of buckets) if (v.reset <= now) buckets.delete(k);
  }
  b.n++;
  if (b.n > limit) {
    const retry = Math.max(1, Math.ceil((b.reset - now) / 1000));
    throw new HttpError(429, "Rate limit exceeded.", "rate_limited", { "retry-after": String(retry), "x-ratelimit-limit": String(limit), "x-ratelimit-remaining": "0" });
  }
  return { limit, remaining: limit - b.n };
}
export const __resetRateLimits = () => buckets.clear();

export function clientIp(req: Request) {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}
