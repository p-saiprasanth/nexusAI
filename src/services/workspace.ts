/** Workspace settings, members, pricing registry and prompt management. */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { findModel } from "@/catalog";
import { db } from "@/db";
import { nxActivity, nxExecutions, nxKeys, nxMemberships, nxModelPricing, nxModels, nxPromptVersions, nxPrompts, nxUsers, nxWorkspaces, type Source } from "@/db/schema";
import { isRedactMode } from "@/engine/redact";
import { guestAllowed, type Ctx, type Role, ROLES } from "@/lib/auth";
import { HttpError } from "@/lib/http";
import { runExecution } from "@/execution";
import { CATALOG } from "@/catalog";

/* ───────── workspace ───────── */
async function ensureRow(ctx: Ctx) {
  const [w] = await db.select().from(nxWorkspaces).where(eq(nxWorkspaces.id, ctx.workspaceId));
  if (w) return w;
  if (ctx.kind !== "guest") throw new HttpError(404, "Workspace not found.", "not_found");
  const [row] = await db.insert(nxWorkspaces).values({ id: ctx.workspaceId, name: "Guest workspace" }).onConflictDoNothing().returning();
  return row ?? (await db.select().from(nxWorkspaces).where(eq(nxWorkspaces.id, ctx.workspaceId)))[0];
}

export async function getWorkspace(ctx: Ctx) {
  const w = await ensureRow(ctx);
  const [m] = await db.select({ n: sql<number>`count(*)::int` }).from(nxMemberships).where(eq(nxMemberships.workspaceId, ctx.workspaceId));
  return { id: w.id, name: w.name, monthlyBudgetUsd: w.monthlyBudgetUsd, redactMode: w.redactMode, retentionDays: w.retentionDays, createdAt: w.createdAt, members: m.n, role: ctx.role, kind: ctx.kind, user: ctx.user ?? null };
}

export async function updateWorkspace(ctx: Ctx, patch: { name?: string; monthlyBudgetUsd?: number | null; redactMode?: string; retentionDays?: number }) {
  await ensureRow(ctx);
  const set: Partial<typeof nxWorkspaces.$inferInsert> = {};
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.monthlyBudgetUsd !== undefined) set.monthlyBudgetUsd = patch.monthlyBudgetUsd == null ? null : String(patch.monthlyBudgetUsd);
  if (patch.redactMode !== undefined) { if (!isRedactMode(patch.redactMode)) throw new HttpError(400, "redactMode must be none, pii or full.", "validation_error"); set.redactMode = patch.redactMode; }
  if (patch.retentionDays !== undefined) set.retentionDays = patch.retentionDays;
  if (!Object.keys(set).length) throw new HttpError(400, "Nothing to update.", "validation_error");
  await db.update(nxWorkspaces).set(set).where(eq(nxWorkspaces.id, ctx.workspaceId));
  await db.insert(nxActivity).values({ project: ctx.workspaceId, type: "workspace.updated", actor: ctx.actor, message: `Workspace settings updated: ${Object.keys(set).join(", ")}.`, source: "live" });
  return getWorkspace(ctx);
}

/** Deletes LIVE telemetry older than the retention window (demo rows are untouched). */
export async function purgeExpired(ctx: Ctx) {
  const w = await ensureRow(ctx);
  const cutoff = new Date(Date.now() - w.retentionDays * 86_400_000);
  const r = await db.delete(nxExecutions).where(and(eq(nxExecutions.project, ctx.workspaceId), eq(nxExecutions.source, "live"), sql`${nxExecutions.createdAt} < ${cutoff}`)).returning({ id: nxExecutions.id });
  await db.insert(nxActivity).values({ project: ctx.workspaceId, type: "retention.purged", actor: ctx.actor, message: `Retention purge removed ${r.length} executions older than ${w.retentionDays} days (with their spans, logs, attempts).`, source: "live" });
  return { purged: r.length, cutoff };
}

export async function usageSummary(project: string) {
  const start = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const [[x], [k]] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int`, tokens: sql<number>`(coalesce(sum(${nxExecutions.inputTokens}),0)+coalesce(sum(${nxExecutions.outputTokens}),0))::bigint::float`, total: sql<number>`(select count(*)::int from nx_executions where project = ${project} and source = 'live')` }).from(nxExecutions).where(and(eq(nxExecutions.project, project), eq(nxExecutions.source, "live"), sql`${nxExecutions.createdAt} >= ${start}`)),
    db.select({ n: sql<number>`(count(*) filter (where ${nxKeys.revokedAt} is null))::int` }).from(nxKeys).where(eq(nxKeys.project, project)),
  ]);
  return { monthStart: start, executionsThisMonth: x.n, tokensThisMonth: x.tokens, liveExecutionsStored: x.total, activeApiKeys: k.n };
}

export function securityInfo() {
  return {
    guestWorkspaces: guestAllowed(), encryptionKeyConfigured: !!process.env.NX_ENCRYPTION_KEY, previousKeyConfigured: !!process.env.NX_ENCRYPTION_KEY_PREVIOUS,
    credentialEncryption: "AES-256-GCM, scrypt-derived key, versioned payloads (supports rotation)", sessions: "HttpOnly cookie, 14-day expiry, sha256-hashed token at rest", passwords: "scrypt (N=16384), 10+ chars with letters and digits, lockout after 5 failures",
    apiKeys: "sha256-hashed, scoped, revocable, rate-limited (per key per minute)", csrf: "Origin / Sec-Fetch-Site check on cookie-authenticated writes", emailVerification: "not implemented (no mail transport configured)",
  };
}

/* ───────── members ───────── */
export async function listMembers(project: string) {
  return { items: await db.select({ userId: nxMemberships.userId, role: nxMemberships.role, email: nxUsers.email, name: nxUsers.name, since: nxMemberships.createdAt }).from(nxMemberships).innerJoin(nxUsers, eq(nxUsers.id, nxMemberships.userId)).where(eq(nxMemberships.workspaceId, project)).orderBy(asc(nxMemberships.createdAt)), roles: ROLES };
}

async function ownerCount(project: string) {
  const [x] = await db.select({ n: sql<number>`count(*)::int` }).from(nxMemberships).where(and(eq(nxMemberships.workspaceId, project), eq(nxMemberships.role, "owner")));
  return x.n;
}

export async function addMember(ctx: Ctx, email: string, role: Role) {
  if (role === "owner" && ctx.role !== "owner") throw new HttpError(403, "Only an owner can grant the owner role.", "forbidden");
  const [u] = await db.select().from(nxUsers).where(eq(nxUsers.email, email.toLowerCase()));
  if (!u) throw new HttpError(404, "No account with that email. Ask them to sign up first (email invitations are not implemented).", "not_found");
  try { await db.insert(nxMemberships).values({ workspaceId: ctx.workspaceId, userId: u.id, role }); } catch (e) {
    if (((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code) === "23505") throw new HttpError(409, "Already a member.", "conflict");
    throw e;
  }
  await db.insert(nxActivity).values({ project: ctx.workspaceId, type: "member.added", actor: ctx.actor, message: `${u.email} added as ${role}.`, source: "live" });
  return { added: true };
}

export async function setMemberRole(ctx: Ctx, userId: string, role: Role) {
  const [m] = await db.select().from(nxMemberships).where(and(eq(nxMemberships.workspaceId, ctx.workspaceId), eq(nxMemberships.userId, userId)));
  if (!m) throw new HttpError(404, "Member not found.", "not_found");
  if ((role === "owner" || m.role === "owner") && ctx.role !== "owner") throw new HttpError(403, "Only an owner can change owner roles.", "forbidden");
  if (m.role === "owner" && role !== "owner" && (await ownerCount(ctx.workspaceId)) <= 1) throw new HttpError(409, "A workspace must keep at least one owner.", "conflict");
  await db.update(nxMemberships).set({ role }).where(eq(nxMemberships.id, m.id));
  return { updated: true };
}

export async function removeMember(ctx: Ctx, userId: string) {
  const [m] = await db.select().from(nxMemberships).where(and(eq(nxMemberships.workspaceId, ctx.workspaceId), eq(nxMemberships.userId, userId)));
  if (!m) throw new HttpError(404, "Member not found.", "not_found");
  if (m.role === "owner" && (await ownerCount(ctx.workspaceId)) <= 1) throw new HttpError(409, "A workspace must keep at least one owner.", "conflict");
  if (m.role === "owner" && ctx.role !== "owner") throw new HttpError(403, "Only an owner can remove an owner.", "forbidden");
  await db.delete(nxMemberships).where(eq(nxMemberships.id, m.id));
  return { removed: true };
}

/* ───────── pricing registry ───────── */
export async function listPricing(project: string, source: Source) {
  const rows = await db.select().from(nxModelPricing).where(and(eq(nxModelPricing.project, project), eq(nxModelPricing.source, source))).orderBy(nxModelPricing.provider, nxModelPricing.model, desc(nxModelPricing.effectiveFrom));
  const usage = await db.select({ provider: nxExecutions.provider, model: nxExecutions.model, n: sql<number>`count(*)::int` }).from(nxExecutions).where(and(eq(nxExecutions.project, project), eq(nxExecutions.source, source))).groupBy(nxExecutions.provider, nxExecutions.model);
  const coverage = CATALOG.map((m) => {
    const r = rows.find((x) => x.provider === m.provider && x.model === m.model && x.verification === "verified");
    const any = rows.find((x) => x.provider === m.provider && x.model === m.model);
    return { provider: m.provider, model: m.model, displayName: m.displayName, status: r ? "verified" : any ? any.verification : "missing", executions: usage.find((u) => u.provider === m.provider && u.model === m.model)?.n ?? 0 };
  });
  return { items: rows, coverage };
}

export interface PriceInput { provider: string; model: string; inputPerMtok: number; outputPerMtok: number; cachedInputPerMtok?: number | null; effectiveFrom?: string; sourceUrl?: string | null; verification: "verified" | "unverified"; notes?: string | null }

export async function addPrice(project: string, actor: string, i: PriceInput) {
  if (!findModel(i.provider, i.model)) throw new HttpError(400, "Unknown provider/model.", "validation_error");
  if (i.verification === "verified" && !/^https:\/\/\S+$/.test(i.sourceUrl ?? "")) throw new HttpError(400, "A verified price must cite an https:// source URL (the provider's pricing page).", "validation_error");
  const effectiveFrom = i.effectiveFrom ? new Date(i.effectiveFrom) : new Date();
  if (Number.isNaN(effectiveFrom.getTime())) throw new HttpError(400, "Invalid effectiveFrom date.", "validation_error");
  try {
    const [row] = await db.insert(nxModelPricing).values({ project, provider: i.provider, model: i.model, inputPerMtok: String(i.inputPerMtok), outputPerMtok: String(i.outputPerMtok), cachedInputPerMtok: i.cachedInputPerMtok == null ? null : String(i.cachedInputPerMtok), effectiveFrom, sourceUrl: i.sourceUrl ?? null, verification: i.verification, notes: i.notes ?? null, source: "live" }).returning();
    await db.insert(nxModels).values({ project, provider: i.provider, model: i.model, displayName: findModel(i.provider, i.model)!.displayName, contextWindow: 0, maxOutputTokens: 0, qualityScore: 0, source: "live", status: "inactive" }).onConflictDoNothing();
    await db.update(nxModels).set({ priceStatus: i.verification }).where(and(eq(nxModels.project, project), eq(nxModels.provider, i.provider), eq(nxModels.model, i.model), eq(nxModels.source, "live")));
    await db.insert(nxActivity).values({ project, type: "pricing.updated", actor, message: `Price for ${i.model} saved as ${i.verification} (effective ${effectiveFrom.toISOString().slice(0, 10)}).`, source: "live" });
    return row;
  } catch (e) {
    if (((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code) === "23505") throw new HttpError(409, "A price with that effective date already exists for this model.", "conflict");
    throw e;
  }
}

export async function deletePrice(project: string, id: string) {
  const r = await db.delete(nxModelPricing).where(and(eq(nxModelPricing.project, project), eq(nxModelPricing.id, id), eq(nxModelPricing.source, "live"))).returning({ id: nxModelPricing.id });
  if (!r.length) throw new HttpError(404, "Price not found (demo prices are read-only).", "not_found");
  return { deleted: true };
}

/* ───────── prompts ───────── */
export const extractVariables = (t: string) => [...new Set([...t.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]))];
export function renderPrompt(template: string, vars: Record<string, string>) {
  const missing = extractVariables(template).filter((v) => vars[v] == null || vars[v] === "");
  if (missing.length) throw new HttpError(400, `Missing variable(s): ${missing.join(", ")}.`, "validation_error");
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, k) => vars[k]);
}

export async function listPrompts(project: string, source: Source) {
  const p = nxPrompts;
  const items = await db.select({
    id: p.id, name: p.name, description: p.description, createdAt: p.createdAt,
    versions: sql<number>`(select count(*)::int from nx_prompt_versions v where v.prompt_id = nx_prompts.id)`,
    latest: sql<number | null>`(select max(version) from nx_prompt_versions v where v.prompt_id = nx_prompts.id)`,
    executions: sql<number>`(select count(*)::int from nx_executions x join nx_prompt_versions v on v.id = x.prompt_version_id where v.prompt_id = nx_prompts.id)`,
  }).from(p).where(and(eq(p.project, project), eq(p.source, source))).orderBy(desc(p.createdAt));
  return { items };
}

export async function getPrompt(project: string, id: string) {
  const [prompt] = await db.select().from(nxPrompts).where(and(eq(nxPrompts.project, project), eq(nxPrompts.id, id)));
  if (!prompt) throw new HttpError(404, "Prompt not found.", "not_found");
  const v = nxPromptVersions, x = nxExecutions;
  const [versions, stats] = await Promise.all([
    db.select().from(v).where(and(eq(v.project, project), eq(v.promptId, id))).orderBy(desc(v.version)),
    db.select({ versionId: x.promptVersionId, n: sql<number>`count(*)::int`, ok: sql<number>`(count(*) filter (where ${x.status} = 'success'))::int`, avgLatency: sql<number | null>`avg(${x.latencyMs})::float`, cost: sql<number | null>`sum(${x.costUsd})::float` }).from(x).where(and(eq(x.project, project), sql`${x.promptVersionId} in (select id from nx_prompt_versions where prompt_id = ${id})`)).groupBy(x.promptVersionId),
  ]);
  return { prompt, versions: versions.map((ver) => ({ ...ver, stats: stats.find((s) => s.versionId === ver.id) ?? null })) };
}

export async function createPrompt(project: string, actor: string, i: { name: string; description?: string; template: string; provider?: string; model?: string; note?: string }) {
  if ((i.provider || i.model) && (!i.provider || !i.model || !findModel(i.provider, i.model))) throw new HttpError(400, "Invalid model association.", "validation_error");
  try {
    return await db.transaction(async (tx) => {
      const [p] = await tx.insert(nxPrompts).values({ project, name: i.name, description: i.description ?? null, source: "live" }).returning();
      await tx.insert(nxPromptVersions).values({ project, promptId: p.id, version: 1, template: i.template, variables: extractVariables(i.template), provider: i.provider ?? null, model: i.model ?? null, note: i.note ?? "Initial version", source: "live" });
      await tx.insert(nxActivity).values({ project, type: "prompt.created", actor, message: `Prompt “${i.name}” created.`, source: "live" });
      return p;
    });
  } catch (e) {
    if (((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code) === "23505") throw new HttpError(409, "A prompt with that name already exists.", "conflict");
    throw e;
  }
}

export async function addPromptVersion(project: string, actor: string, promptId: string, i: { template: string; provider?: string; model?: string; note?: string }) {
  if ((i.provider || i.model) && (!i.provider || !i.model || !findModel(i.provider, i.model))) throw new HttpError(400, "Invalid model association.", "validation_error");
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(nxPrompts).where(and(eq(nxPrompts.project, project), eq(nxPrompts.id, promptId)));
    if (!p) throw new HttpError(404, "Prompt not found.", "not_found");
    await tx.execute(sql`select 1 from nx_prompts where id = ${promptId} for update`); // serialise concurrent version numbering
    const [{ m }] = await tx.select({ m: sql<number>`coalesce(max(${nxPromptVersions.version}),0)::int` }).from(nxPromptVersions).where(eq(nxPromptVersions.promptId, promptId));
    const [v] = await tx.insert(nxPromptVersions).values({ project, promptId, version: m + 1, template: i.template, variables: extractVariables(i.template), provider: i.provider ?? null, model: i.model ?? null, note: i.note ?? null, source: "live" }).returning();
    await tx.insert(nxActivity).values({ project, type: "prompt.versioned", actor, message: `Prompt “${p.name}” v${v.version} saved.`, source: "live" });
    return v;
  });
}

export function lineDiff(a: string, b: string) {
  const x = a.split("\n"), y = b.split("\n");
  const dp = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: { op: "same" | "add" | "del"; text: string }[] = [];
  let i = 0, j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) { out.push({ op: "same", text: x[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ op: "del", text: x[i++] });
    else out.push({ op: "add", text: y[j++] });
  }
  while (i < x.length) out.push({ op: "del", text: x[i++] });
  while (j < y.length) out.push({ op: "add", text: y[j++] });
  return out;
}

export async function comparePromptVersions(project: string, aId: string, bId: string) {
  const rows = await db.select().from(nxPromptVersions).where(and(eq(nxPromptVersions.project, project), sql`${nxPromptVersions.id} in (${aId}, ${bId})`));
  const a = rows.find((r) => r.id === aId), b = rows.find((r) => r.id === bId);
  if (!a || !b) throw new HttpError(404, "Prompt version not found.", "not_found");
  return { a: { id: a.id, version: a.version }, b: { id: b.id, version: b.version }, diff: lineDiff(a.template, b.template), variables: { a: a.variables, b: b.variables } };
}

export async function testPromptVersion(ctx: Ctx, versionId: string, vars: Record<string, string>, override?: { provider?: string; model?: string }) {
  const [v] = await db.select().from(nxPromptVersions).where(and(eq(nxPromptVersions.project, ctx.workspaceId), eq(nxPromptVersions.id, versionId)));
  if (!v) throw new HttpError(404, "Prompt version not found.", "not_found");
  const prompt = renderPrompt(v.template, vars);
  const provider = override?.provider ?? v.provider ?? undefined, model = override?.model ?? v.model ?? undefined;
  return runExecution(ctx.workspaceId, { prompt, provider, model, strictPin: !!(provider && model), promptVersionId: v.id, appName: "prompt-test", origin: "console", actor: ctx.actor });
}
