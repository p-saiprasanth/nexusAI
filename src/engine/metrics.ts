/**
 * Evaluation metric registry. Every metric declares HOW it is scored so reports can show methodology.
 *  - kind "deterministic": computed locally, reproducible, no model involved.
 *  - kind "judge": scored by an LLM judge. Subjective, can be wrong or biased; never ground truth.
 */
export interface MetricDef {
  id: string;
  label: string;
  kind: "deterministic" | "judge";
  method: string;
  needs: ("expected" | "context" | "tools")[];
  limitations: string;
}

export const METRICS: MetricDef[] = [
  { id: "answer_correctness", label: "Answer correctness", kind: "deterministic", method: "Token-level F1 between normalised output and expected output (1.0 on exact match).", needs: ["expected"], limitations: "Lexical only: correct paraphrases score lower; verbose answers lose precision." },
  { id: "lexical_similarity", label: "Lexical similarity", kind: "deterministic", method: "Cosine similarity of unigram+bigram term-frequency vectors, output vs expected output.", needs: ["expected"], limitations: "Not embedding-based, so it is NOT semantic similarity; synonyms are not matched." },
  { id: "groundedness", label: "Groundedness (lexical)", kind: "deterministic", method: "Share of the output's content words that also appear in the reference context.", needs: ["context"], limitations: "Word overlap proxy; cannot detect subtly wrong claims built from context words." },
  { id: "context_recall", label: "Context recall", kind: "deterministic", method: "Share of the expected answer's content words present in the reference context.", needs: ["expected", "context"], limitations: "Measures dataset/context quality, not the model. Lexical proxy." },
  { id: "tool_selection", label: "Tool selection", kind: "deterministic", method: "F1 of tool names the model chose vs case.metadata.expected_tools (multiset). Extra calls reduce precision.", needs: ["tools"], limitations: "Single-step planning only: the model proposes calls as JSON; tools are NOT executed." },
  { id: "relevance", label: "Relevance", kind: "judge", method: "LLM judge rates how directly the response addresses the input (0–1) against a rubric.", needs: [], limitations: "Judge bias, position/length bias and non-determinism apply." },
  { id: "faithfulness", label: "Faithfulness", kind: "judge", method: "LLM judge checks each claim against the reference context (0–1).", needs: ["context"], limitations: "Judge can miss unsupported claims; not verified truth." },
  { id: "hallucination", label: "Hallucination-free", kind: "judge", method: "LLM judge flags fabricated facts; score 1 = none detected, 0 = severe.", needs: [], limitations: "An indicator, not proof; judge may share the target model's blind spots." },
  { id: "instruction_following", label: "Instruction following", kind: "judge", method: "LLM judge checks adherence to explicit instructions and the case criteria.", needs: [], limitations: "Depends on clarity of criteria." },
  { id: "task_completion", label: "Task completion", kind: "judge", method: "LLM judge decides whether the task was fully accomplished.", needs: [], limitations: "Subjective for open-ended tasks." },
];

export const METRIC_IDS = METRICS.map((m) => m.id);
export const metricDef = (id: string) => METRICS.find((m) => m.id === id);
export const judgeMetricIds = () => METRICS.filter((m) => m.kind === "judge").map((m) => m.id);

/* ───────── text helpers ───────── */
const STOP = new Set("a an the and or but of to in on at for with by from is are was were be been being it its this that these those as if then than so such not no do does did have has had will would can could should may might i you he she we they them his her our your their what which who whom whose how when where why".split(" "));

export const normalise = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
export const tokens = (s: string) => normalise(s).split(" ").filter(Boolean);
export const contentTokens = (s: string) => tokens(s).filter((t) => !STOP.has(t) && t.length > 1);

export function tokenF1(output: string, expected: string): number {
  const a = tokens(output);
  const b = tokens(expected);
  if (!a.length || !b.length) return a.length === b.length ? 1 : 0;
  if (normalise(output) === normalise(expected)) return 1;
  const bag = new Map<string, number>();
  for (const t of b) bag.set(t, (bag.get(t) ?? 0) + 1);
  let common = 0;
  for (const t of a) {
    const n = bag.get(t) ?? 0;
    if (n > 0) { common++; bag.set(t, n - 1); }
  }
  if (!common) return 0;
  const p = common / a.length;
  const r = common / b.length;
  return (2 * p * r) / (p + r);
}

function tfVector(s: string): Map<string, number> {
  const t = tokens(s);
  const v = new Map<string, number>();
  for (let i = 0; i < t.length; i++) {
    v.set(t[i], (v.get(t[i]) ?? 0) + 1);
    if (i < t.length - 1) { const bg = `${t[i]} ${t[i + 1]}`; v.set(bg, (v.get(bg) ?? 0) + 1); }
  }
  return v;
}

export function lexicalSimilarity(a: string, b: string): number {
  const va = tfVector(a), vb = tfVector(b);
  if (!va.size || !vb.size) return 0;
  let dot = 0, na = 0, nb = 0;
  for (const [k, x] of va) { na += x * x; const y = vb.get(k); if (y) dot += x * y; }
  for (const y of vb.values()) nb += y * y;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function overlap(source: string, reference: string): number {
  const src = contentTokens(source);
  if (!src.length) return 0;
  const ref = new Set(contentTokens(reference));
  return src.filter((t) => ref.has(t)).length / src.length;
}

export function extractJson(text: string): unknown | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1], text];
  for (const c of candidates) {
    if (!c) continue;
    const start = c.search(/[{[]/);
    if (start < 0) continue;
    for (let end = c.length; end > start; end--) {
      const ch = c[end - 1];
      if (ch !== "}" && ch !== "]") continue;
      try { return JSON.parse(c.slice(start, end)); } catch { /* try shorter */ }
    }
  }
  return null;
}

export function toolSelectionScore(output: string, expectedTools: string[]): { score: number; reasoning: string } {
  const parsed = extractJson(output) as { tool_calls?: { name?: string }[] } | { name?: string }[] | null;
  const calls = Array.isArray(parsed) ? parsed : parsed?.tool_calls;
  if (!Array.isArray(calls)) return { score: 0, reasoning: "Output was not a JSON tool-call plan." };
  const chosen = calls.map((c) => String(c?.name ?? "")).filter(Boolean);
  if (!expectedTools.length) return { score: chosen.length === 0 ? 1 : 0, reasoning: chosen.length ? `Called unnecessary tools: ${chosen.join(", ")}` : "Correctly called no tools." };
  const bag = new Map<string, number>();
  for (const t of expectedTools) bag.set(t, (bag.get(t) ?? 0) + 1);
  let hit = 0;
  for (const t of chosen) { const n = bag.get(t) ?? 0; if (n > 0) { hit++; bag.set(t, n - 1); } }
  if (!hit) return { score: 0, reasoning: `Chose [${chosen.join(", ")}], expected [${expectedTools.join(", ")}].` };
  const p = hit / chosen.length, r = hit / expectedTools.length;
  return { score: (2 * p * r) / (p + r), reasoning: `Chose [${chosen.join(", ")}], expected [${expectedTools.join(", ")}]; precision ${p.toFixed(2)}, recall ${r.toFixed(2)}.` };
}

export interface CaseForScoring { input: string; expectedOutput: string | null; referenceContext: string | null; metadata: Record<string, unknown> | null }
export interface DetScore { score: number | null; method: string; reasoning?: string }

/** Deterministic metrics only. Returns null for a metric if its inputs are missing (skipped, never faked). */
export function scoreDeterministic(metric: string, output: string, c: CaseForScoring): DetScore | null {
  const def = metricDef(metric);
  if (!def || def.kind !== "deterministic") return null;
  switch (metric) {
    case "answer_correctness": return c.expectedOutput ? { score: tokenF1(output, c.expectedOutput), method: def.method } : null;
    case "lexical_similarity": return c.expectedOutput ? { score: lexicalSimilarity(output, c.expectedOutput), method: def.method } : null;
    case "groundedness": return c.referenceContext ? { score: overlap(output, c.referenceContext), method: def.method } : null;
    case "context_recall": return c.expectedOutput && c.referenceContext ? { score: overlap(c.expectedOutput, c.referenceContext), method: def.method } : null;
    case "tool_selection": {
      const exp = c.metadata?.expected_tools;
      if (!Array.isArray(exp)) return null;
      const r = toolSelectionScore(output, exp.map(String));
      return { score: r.score, method: def.method, reasoning: r.reasoning };
    }
    default: return null;
  }
}

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export const PASS_THRESHOLD = 0.6;
