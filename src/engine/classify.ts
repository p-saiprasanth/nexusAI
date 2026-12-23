/**
 * Deterministic query classifier (no model call). Rules are explicit and inspectable;
 * the returned `signals` list says exactly why a class was chosen.
 */
export const TASK_TYPES = ["qa", "summarization", "coding", "math", "creative", "classification", "extraction", "long_context", "reasoning"] as const;
export type TaskType = (typeof TASK_TYPES)[number];

export interface Classification {
  taskType: TaskType;
  complexity: "low" | "medium" | "high";
  estInputTokens: number;
  estOutputTokens: number;
  needsReasoning: boolean;
  confidence: number; // 0..1, fraction of rule weight that fired for the winning class
  signals: string[];
}

export interface ClassifierConfig {
  longContextTokens: number; // above this → long_context
  extraRules?: { pattern: string; taskType: TaskType }[]; // workspace-configurable
}

export const DEFAULT_CLASSIFIER: ClassifierConfig = { longContextTokens: 12_000 };

const RULES: { type: TaskType; re: RegExp; w: number; label: string }[] = [
  { type: "coding", re: /```|\b(function|stack trace|exception|compile|refactor|regex|sql query|typescript|python|javascript|bug|unit test|api endpoint)\b/i, w: 3, label: "code vocabulary" },
  { type: "math", re: /\b(solve|equation|integral|derivative|probability|calculate|compute|how many|prove)\b|\d+\s*[-+*/^]\s*\d+/i, w: 3, label: "math vocabulary" },
  { type: "summarization", re: /\b(summari[sz]e|tl;?dr|key points|bullet points|condense|recap)\b/i, w: 3, label: "summarization verbs" },
  { type: "classification", re: /\b(classify|categori[sz]e|sentiment|label (this|the)|which category|spam or)\b/i, w: 3, label: "classification verbs" },
  { type: "extraction", re: /\b(extract|parse|pull out|return (as )?json|find all|list the (names|dates|numbers))\b/i, w: 3, label: "extraction verbs" },
  { type: "creative", re: /\b(write (a|an) (poem|story|email|essay|tweet|slogan)|brainstorm|creative|rewrite|tone|ad copy)\b/i, w: 3, label: "creative-writing verbs" },
  { type: "reasoning", re: /\b(step by step|analy[sz]e|trade-?offs?|compare and contrast|why does|plan|strategy|evaluate|reason about|root cause)\b/i, w: 2, label: "reasoning vocabulary" },
];

export const estimateTokens = (s: string) => Math.ceil(s.length / 4);

export function classifyQuery(prompt: string, config: ClassifierConfig = DEFAULT_CLASSIFIER, contextTokens = 0): Classification {
  const estInputTokens = estimateTokens(prompt) + contextTokens;
  const signals: string[] = [];
  const scores = new Map<TaskType, number>();
  for (const r of config.extraRules ?? []) {
    try {
      if (new RegExp(r.pattern, "i").test(prompt)) {
        scores.set(r.taskType, (scores.get(r.taskType) ?? 0) + 4);
        signals.push(`custom rule /${r.pattern}/ → ${r.taskType}`);
      }
    } catch {
      /* invalid custom pattern is ignored here and rejected at save time */
    }
  }
  for (const r of RULES) {
    if (r.re.test(prompt)) {
      scores.set(r.type, (scores.get(r.type) ?? 0) + r.w);
      signals.push(`${r.label} → ${r.type}`);
    }
  }
  let taskType: TaskType = "qa";
  let confidence = 0.5;
  if (estInputTokens >= config.longContextTokens) {
    taskType = "long_context";
    confidence = 0.95;
    signals.push(`~${estInputTokens} input tokens ≥ ${config.longContextTokens}`);
  } else if (scores.size) {
    const total = [...scores.values()].reduce((a, b) => a + b, 0);
    const [best, bestScore] = [...scores.entries()].sort((a, b) => b[1] - a[1])[0];
    taskType = best;
    confidence = Math.round((bestScore / total) * 100) / 100;
  } else {
    signals.push("no specialised signal → simple question answering");
  }
  const needsReasoning = taskType === "reasoning" || taskType === "math" || /\bstep by step\b/i.test(prompt);
  const lengthScore = estInputTokens > 2000 ? 2 : estInputTokens > 400 ? 1 : 0;
  const taskScore = taskType === "reasoning" || taskType === "math" ? 2 : taskType === "coding" || taskType === "long_context" ? 1 : 0;
  const total = lengthScore + taskScore;
  const complexity = total >= 3 ? "high" : total >= 1 ? "medium" : "low";
  const estOutputTokens = taskType === "classification" ? 40 : taskType === "extraction" ? 200 : taskType === "summarization" ? 300 : taskType === "creative" || taskType === "coding" ? 700 : 350;
  return { taskType, complexity, estInputTokens, estOutputTokens, needsReasoning, confidence, signals };
}
