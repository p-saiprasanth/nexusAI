/** CSV / JSONL / JSON dataset import with line-accurate validation errors. */
export interface ParsedCase {
  input: string;
  expectedOutput: string | null;
  referenceContext: string | null;
  criteria: string | null;
  tags: string[];
  metadata: Record<string, unknown> | null;
}
export interface ParseResult { cases: ParsedCase[]; errors: { line: number; message: string }[] }

export const MAX_CASES = 2000;
export const MAX_FIELD = 20_000;
const ALIASES: Record<string, string[]> = {
  input: ["input", "question", "prompt", "query"],
  expectedOutput: ["expected_output", "expected", "answer", "output", "ground_truth", "reference_answer"],
  referenceContext: ["reference_context", "context", "reference", "contexts"],
  criteria: ["criteria", "rubric", "evaluation_criteria"],
  tags: ["tags", "tag", "labels"],
};

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

function toTags(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean).slice(0, 20);
  if (typeof v === "string") return v.split(/[;,|]/).map((x) => x.trim()).filter(Boolean).slice(0, 20);
  return [];
}

function fromObject(o: Record<string, unknown>, line: number, errors: ParseResult["errors"]): ParsedCase | null {
  const lower = new Map(Object.entries(o).map(([k, v]) => [k.trim().toLowerCase(), v]));
  const used = new Set<string>();
  const pick = (names: string[]) => {
    for (const n of names) if (lower.has(n) && lower.get(n) != null && lower.get(n) !== "") { used.add(n); return lower.get(n); }
    return undefined;
  };
  const str = (v: unknown) => (v == null ? null : typeof v === "string" ? v : JSON.stringify(v));
  const input = str(pick(ALIASES.input));
  if (!input || !input.trim()) { errors.push({ line, message: `Missing required "input" (accepted columns: ${ALIASES.input.join(", ")}).` }); return null; }
  const expectedOutput = str(pick(ALIASES.expectedOutput));
  const referenceContext = str(pick(ALIASES.referenceContext));
  const criteria = str(pick(ALIASES.criteria));
  const tags = toTags(pick(ALIASES.tags));
  for (const [k, v] of [["input", input], ["expected_output", expectedOutput], ["reference_context", referenceContext], ["criteria", criteria]] as const) {
    if (v && v.length > MAX_FIELD) { errors.push({ line, message: `"${k}" exceeds ${MAX_FIELD} characters.` }); return null; }
  }
  const all = Object.keys(ALIASES).flatMap((k) => ALIASES[k]);
  const meta: Record<string, unknown> = {};
  for (const [k, v] of lower) {
    if (all.includes(k) && used.has(k)) continue;
    if (k === "metadata" && v && typeof v === "object") Object.assign(meta, v);
    else if (k === "metadata" && typeof v === "string" && v) { try { Object.assign(meta, JSON.parse(v)); } catch { meta.metadata = v; } }
    else if (!all.includes(k) && v !== "" && v != null) {
      if (k === "expected_tools" && typeof v === "string") meta[k] = v.split(/[;,|]/).map((x) => x.trim()).filter(Boolean);
      else meta[k] = v;
    }
  }
  return { input: input.trim(), expectedOutput: expectedOutput?.trim() || null, referenceContext: referenceContext?.trim() || null, criteria: criteria?.trim() || null, tags, metadata: Object.keys(meta).length ? meta : null };
}

export function parseDataset(format: "csv" | "jsonl" | "json", text: string): ParseResult {
  const errors: ParseResult["errors"] = [];
  const cases: ParsedCase[] = [];
  const clean = text.replace(/^\uFEFF/, "");
  if (!clean.trim()) return { cases, errors: [{ line: 0, message: "File is empty." }] };
  const push = (c: ParsedCase | null) => { if (c) cases.push(c); };
  if (format === "csv") {
    const rows = parseCsv(clean);
    if (rows.length < 2) return { cases, errors: [{ line: 1, message: "CSV needs a header row and at least one data row." }] };
    const header = rows[0].map((h) => h.trim());
    if (new Set(header.map((h) => h.toLowerCase())).size !== header.length) errors.push({ line: 1, message: "Duplicate column names in header." });
    rows.slice(1).forEach((r, i) => {
      if (r.length > header.length) { errors.push({ line: i + 2, message: `Row has ${r.length} fields but header has ${header.length}.` }); return; }
      push(fromObject(Object.fromEntries(header.map((h, j) => [h, r[j] ?? ""])), i + 2, errors));
    });
  } else if (format === "jsonl") {
    clean.split(/\r?\n/).forEach((l, i) => {
      if (!l.trim()) return;
      try {
        const o = JSON.parse(l);
        if (!o || typeof o !== "object" || Array.isArray(o)) errors.push({ line: i + 1, message: "Each line must be a JSON object." });
        else push(fromObject(o as Record<string, unknown>, i + 1, errors));
      } catch (e) { errors.push({ line: i + 1, message: `Invalid JSON: ${(e as Error).message}` }); }
    });
  } else {
    try {
      const j = JSON.parse(clean);
      const arr = Array.isArray(j) ? j : Array.isArray(j?.cases) ? j.cases : null;
      if (!arr) errors.push({ line: 1, message: 'JSON must be an array of cases or {"cases": [...]}.' });
      else arr.forEach((o: unknown, i: number) => {
        if (!o || typeof o !== "object" || Array.isArray(o)) errors.push({ line: i + 1, message: "Case must be an object." });
        else push(fromObject(o as Record<string, unknown>, i + 1, errors));
      });
    } catch (e) { errors.push({ line: 1, message: `Invalid JSON: ${(e as Error).message}` }); }
  }
  if (cases.length > MAX_CASES) { errors.push({ line: 0, message: `Too many cases (${cases.length}); the limit is ${MAX_CASES} per import.` }); return { cases: [], errors }; }
  if (!cases.length && !errors.length) errors.push({ line: 0, message: "No cases found." });
  return { cases, errors: errors.slice(0, 50) };
}
