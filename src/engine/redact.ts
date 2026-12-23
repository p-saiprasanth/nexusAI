/** Prompt/response redaction + log-attribute scrubbing. Secrets are always removed, whatever the mode. */
export type RedactMode = "none" | "pii" | "full";
export const isRedactMode = (v: unknown): v is RedactMode => v === "none" || v === "pii" || v === "full";

const SECRET_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bnx_live_[A-Za-z0-9_-]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\bgsk_[A-Za-z0-9]{20,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
];
const PII_PATTERNS: [RegExp, string][] = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  [/\b(?:\d[ -]?){13,16}\b/g, "[card]"],
  [/\b\d{3}-\d{2}-\d{4}\b/g, "[ssn]"],
  [/(?<!\w)\+?\d[\d\s().-]{8,}\d(?!\w)/g, "[phone]"],
];

export function scrubSecrets(text: string): string {
  return SECRET_PATTERNS.reduce((t, re) => t.replace(re, "[secret]"), text);
}

export function redactText(text: string | null | undefined, mode: RedactMode, maxLen = 600): string | null {
  if (text == null) return null;
  if (mode === "full") return `[redacted: ${text.length} chars]`;
  let t = scrubSecrets(text);
  if (mode === "pii") for (const [re, rep] of PII_PATTERNS) t = t.replace(re, rep);
  return t.length > maxLen ? `${t.slice(0, maxLen)}…` : t;
}

const SENSITIVE_KEY = /authorization|api[-_]?key|password|passwd|secret|token|cookie|credential/i;

export function scrubAttributes<T>(value: T, depth = 0): T {
  if (depth > 5 || value == null) return value;
  if (typeof value === "string") return scrubSecrets(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => scrubAttributes(v, depth + 1)) as unknown as T;
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = SENSITIVE_KEY.test(k) ? "[redacted]" : scrubAttributes(v, depth + 1);
    return out as T;
  }
  return value;
}
