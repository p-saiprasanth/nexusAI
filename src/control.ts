/** Control plane: provider connections, API keys, founder profile, model registry. Every query filters on `project`. */
import { randomBytes } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { API_SCOPES } from "./lib/auth";
import { CATALOG, PROVIDER_IDS, PROVIDERS, capabilitiesOf, isProviderId } from "./catalog";
import { decryptSecret, encryptSecret, sha256 } from "./crypto";
import { db } from "./db";
import { nxActivity, nxKeys, nxModelPricing, nxModels, nxProfiles, nxProviders } from "./db/schema";
import { HttpError } from "./lib/http";
import { testConnection } from "./providers";
import { seedDemo } from "./seed";

export { HttpError };

export async function listProviders(project: string) {
  const rows = await db.select().from(nxProviders).where(eq(nxProviders.project, project));
  const by = new Map(rows.map((r) => [r.provider, r]));
  return PROVIDER_IDS.map((id) => {
    const r = by.get(id);
    return { id, label: PROVIDERS[id].label, protocol: PROVIDERS[id].protocol, connected: r?.status === "connected", keyHint: r?.keyHint ?? null, updatedAt: r?.updatedAt ?? null, lastTest: r ? { ok: r.lastTestOk, at: r.lastTestedAt, message: r.lastTestMessage } : null };
  });
}

export async function connectProvider(project: string, actor: string, provider: unknown, apiKey: unknown) {
  if (!isProviderId(provider)) throw new HttpError(400, "Unknown provider.", "validation_error");
  if (typeof apiKey !== "string" || apiKey.trim().length < 8 || apiKey.length > 400 || /\s/.test(apiKey.trim())) throw new HttpError(400, "API key looks invalid (8–400 characters, no whitespace).", "validation_error");
  const key = apiKey.trim();
  const encryptedKey = encryptSecret(key);
  const keyHint = `…${key.slice(-4)}`;
  await db.insert(nxProviders).values({ project, provider, encryptedKey, keyHint, status: "connected" }).onConflictDoUpdate({
    target: [nxProviders.project, nxProviders.provider],
    set: { encryptedKey, keyHint, status: "connected", updatedAt: new Date(), lastTestOk: null, lastTestedAt: null, lastTestMessage: null },
  });
  const rows = CATALOG.filter((m) => m.provider === provider).map((m) => ({
    project, provider: m.provider, model: m.model, displayName: m.displayName, contextWindow: m.contextWindow, maxOutputTokens: m.maxOutputTokens, qualityScore: m.qualityScore, capabilities: capabilitiesOf(m), source: "live" as const, status: "active",
  }));
  if (rows.length) await db.insert(nxModels).values(rows).onConflictDoUpdate({ target: [nxModels.project, nxModels.provider, nxModels.model, nxModels.source], set: { status: "active" } });
  await db.insert(nxActivity).values({ project, type: "provider.connected", actor, message: `Connected ${PROVIDERS[provider].label} (key ${keyHint}).`, metadata: { provider }, source: "live" });
  return { provider, connected: true, keyHint };
}

export async function testProvider(project: string, provider: unknown) {
  if (!isProviderId(provider)) throw new HttpError(400, "Unknown provider.", "validation_error");
  const [row] = await db.select().from(nxProviders).where(and(eq(nxProviders.project, project), eq(nxProviders.provider, provider)));
  if (!row) throw new HttpError(404, "Provider is not connected.", "not_found");
  const r = await testConnection(provider, decryptSecret(row.encryptedKey));
  await db.update(nxProviders).set({ lastTestOk: r.ok, lastTestedAt: new Date(), lastTestMessage: r.message.slice(0, 300) }).where(eq(nxProviders.id, row.id));
  return r;
}

export async function disconnectProvider(project: string, actor: string, provider: unknown) {
  if (!isProviderId(provider)) throw new HttpError(400, "Unknown provider.", "validation_error");
  await db.delete(nxProviders).where(and(eq(nxProviders.project, project), eq(nxProviders.provider, provider)));
  await db.update(nxModels).set({ status: "inactive" }).where(and(eq(nxModels.project, project), eq(nxModels.provider, provider), eq(nxModels.source, "live")));
  await db.insert(nxActivity).values({ project, type: "provider.disconnected", actor, message: `Disconnected ${PROVIDERS[provider].label}; stored credential deleted.`, metadata: { provider }, source: "live" });
  return { provider, connected: false };
}

export async function getProfile(project: string) {
  const [p] = await db.select().from(nxProfiles).where(eq(nxProfiles.project, project));
  return p ?? null;
}

export async function upsertProfile(project: string, actor: string, body: Record<string, unknown>) {
  const fields = ["name", "role", "headline", "bio", "vision"] as const;
  const limits = { name: 120, role: 120, headline: 240, bio: 2000, vision: 1000 };
  const values = {} as Record<(typeof fields)[number], string>;
  for (const f of fields) {
    const v = body[f];
    if (typeof v !== "string" || !v.trim() || v.length > limits[f]) throw new HttpError(400, `Invalid "${f}".`, "validation_error");
    values[f] = v.trim();
  }
  const [row] = await db.insert(nxProfiles).values({ project, ...values }).onConflictDoUpdate({ target: nxProfiles.project, set: { ...values, updatedAt: new Date() } }).returning();
  await db.insert(nxActivity).values({ project, type: "profile.updated", actor, message: "Founder profile saved.", source: "live" });
  return row;
}

/** First visit (no audit history at all) → load sample data once. Never re-seeds after the user removes it. */
export async function bootstrapWorkspace(project: string) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(nxActivity).where(eq(nxActivity.project, project));
  if (n > 0) return { seeded: false };
  return { seeded: true, result: await seedDemo(project) };
}

export async function listModels(project: string, source: "demo" | "live") {
  const [items, prices] = await Promise.all([
    db.select().from(nxModels).where(and(eq(nxModels.project, project), eq(nxModels.source, source))).orderBy(desc(nxModels.qualityScore)),
    db.select().from(nxModelPricing).where(and(eq(nxModelPricing.project, project), eq(nxModelPricing.source, source))).orderBy(desc(nxModelPricing.effectiveFrom)),
  ]);
  return { items: items.map((m) => { const p = prices.find((x) => x.provider === m.provider && x.model === m.model); return { ...m, pricing: p ? { verification: p.verification, inputPerMtok: p.inputPerMtok, outputPerMtok: p.outputPerMtok } : null }; }) };
}

/* ───────── platform API keys ───────── */
function parseScopes(scopes: unknown): string[] {
  const list = Array.isArray(scopes) && scopes.length ? scopes : ["executions:write", "executions:read"];
  const bad = list.filter((s) => !(API_SCOPES as readonly string[]).includes(String(s)));
  if (bad.length) throw new HttpError(400, `Unknown scope(s): ${bad.join(", ")}. Allowed: ${API_SCOPES.join(", ")}.`, "validation_error");
  return [...new Set(list.map(String))];
}

export async function createKey(project: string, actor: string, name: unknown, scopes?: unknown, rotatedFrom?: string) {
  if (typeof name !== "string" || !name.trim() || name.length > 80) throw new HttpError(400, "Key name is required (max 80 chars).", "validation_error");
  const secret = `nx_live_${randomBytes(24).toString("base64url")}`;
  const [row] = await db.insert(nxKeys).values({ project, name: name.trim(), prefix: secret.slice(0, 12), keyHash: sha256(secret), scopes: parseScopes(scopes), rotatedFrom: rotatedFrom ?? null }).returning({ id: nxKeys.id, name: nxKeys.name, prefix: nxKeys.prefix, scopes: nxKeys.scopes });
  await db.insert(nxActivity).values({ project, type: rotatedFrom ? "key.rotated" : "key.created", actor, message: `${rotatedFrom ? "Rotated" : "Created"} API key “${row.name}” (${row.prefix}…).`, source: "live" });
  return { ...row, secret, notice: "Store this secret now; it is shown once and only its hash is kept." };
}

export async function listKeys(project: string) {
  const items = await db.select({ id: nxKeys.id, name: nxKeys.name, prefix: nxKeys.prefix, scopes: nxKeys.scopes, lastUsedAt: nxKeys.lastUsedAt, createdAt: nxKeys.createdAt, revokedAt: nxKeys.revokedAt }).from(nxKeys).where(eq(nxKeys.project, project)).orderBy(desc(nxKeys.createdAt));
  return { items, scopes: API_SCOPES };
}

export async function revokeKey(project: string, actor: string, id: string) {
  const res = await db.update(nxKeys).set({ revokedAt: new Date() }).where(and(eq(nxKeys.project, project), eq(nxKeys.id, id), sql`${nxKeys.revokedAt} is null`)).returning({ id: nxKeys.id });
  if (!res.length) throw new HttpError(404, "Key not found or already revoked.", "not_found");
  await db.insert(nxActivity).values({ project, type: "key.revoked", actor, message: "Revoked an API key.", source: "live" });
  return { revoked: true };
}

export async function rotateKey(project: string, actor: string, id: string) {
  const [old] = await db.select().from(nxKeys).where(and(eq(nxKeys.project, project), eq(nxKeys.id, id), sql`${nxKeys.revokedAt} is null`));
  if (!old) throw new HttpError(404, "Key not found or already revoked.", "not_found");
  const created = await createKey(project, actor, old.name, old.scopes, old.id);
  await db.update(nxKeys).set({ revokedAt: new Date() }).where(eq(nxKeys.id, old.id));
  return created;
}
