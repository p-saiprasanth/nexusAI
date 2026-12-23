/**
 * Authentication, workspace context and RBAC.
 *  - Browser sessions: opaque random token in an HttpOnly cookie; only sha256(token) is stored.
 *  - API keys: `Authorization: Bearer nx_live_…`, sha256-hashed at rest, scoped, revocable.
 *  - Guest workspaces (legacy cookie): enabled only when NX_ALLOW_GUEST=true (default off in production).
 * Every request resolves to a Ctx with a workspaceId; services must filter on it.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { and, eq, gt, isNull } from "drizzle-orm";
import { promisify } from "node:util";
import { sha256 } from "@/crypto";
import { db } from "@/db";
import { nxKeys, nxMemberships, nxSessions, nxUsers, nxWorkspaces } from "@/db/schema";
import { HttpError, clientIp, rateLimit } from "./http";
import { WORKSPACE_COOKIE } from "./workspace-cookie";
import { digest } from "./workspace";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: { N: number }) => Promise<Buffer>;

export const SESSION_COOKIE = "nx_session";
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14;
export type Role = "viewer" | "developer" | "admin" | "owner";
export const ROLES: Role[] = ["viewer", "developer", "admin", "owner"];
const LEVEL: Record<Role, number> = { viewer: 1, developer: 2, admin: 3, owner: 4 };
export const API_SCOPES = ["executions:write", "executions:read", "evaluations:write", "metrics:read"] as const;

export interface Ctx {
  kind: "session" | "guest" | "apikey";
  workspaceId: string;
  role: Role;
  actor: string;
  userId?: string;
  keyId?: string;
  scopes?: string[];
  user?: { id: string; email: string; name: string };
}

export const guestAllowed = () => (process.env.NX_ALLOW_GUEST ? process.env.NX_ALLOW_GUEST === "true" : process.env.NODE_ENV !== "production");
export const hasRole = (have: Role, need: Role) => LEVEL[have] >= LEVEL[need];

/* ───────── passwords ───────── */
export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const N = 16384;
  const h = await scrypt(pw, salt, 64, { N });
  return `scrypt$${N}$${salt.toString("base64url")}$${h.toString("base64url")}`;
}
export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, salt, hash] = stored.split("$");
  if (alg !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const got = await scrypt(pw, Buffer.from(salt, "base64url"), expected.length, { N: Number(n) });
  return got.length === expected.length && timingSafeEqual(got, expected);
}
export function validatePassword(pw: unknown): string {
  if (typeof pw !== "string" || pw.length < 10) throw new HttpError(400, "Password must be at least 10 characters.", "weak_password");
  if (pw.length > 200) throw new HttpError(400, "Password is too long.", "validation_error");
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) throw new HttpError(400, "Password must contain letters and numbers.", "weak_password");
  return pw;
}

/* ───────── sessions ───────── */
export function sessionCookieOptions(isHttps: boolean, maxAgeSec = SESSION_TTL_MS / 1000) {
  const base = { httpOnly: true, path: "/", maxAge: maxAgeSec };
  // SameSite=None;Partitioned keeps sessions working inside cross-site preview iframes; CSRF is covered by the Origin check.
  return isHttps ? { ...base, sameSite: "none" as const, secure: true, partitioned: true } : { ...base, sameSite: "lax" as const, secure: false };
}

export async function createSession(userId: string, workspaceId: string, userAgent: string | null, isHttps: boolean) {
  const token = randomBytes(32).toString("base64url");
  await db.insert(nxSessions).values({ userId, tokenHash: sha256(token), activeWorkspace: workspaceId, userAgent: userAgent?.slice(0, 200) ?? null, expiresAt: new Date(Date.now() + SESSION_TTL_MS) });
  (await cookies()).set(SESSION_COOKIE, token, sessionCookieOptions(isHttps));
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.delete(nxSessions).where(eq(nxSessions.tokenHash, sha256(token)));
  jar.set(SESSION_COOKIE, "", { path: "/", maxAge: 0 });
}

export async function createWorkspace(userId: string, name: string) {
  const id = `ws_${randomBytes(12).toString("hex")}`;
  await db.transaction(async (tx) => {
    await tx.insert(nxWorkspaces).values({ id, name, ownerId: userId });
    await tx.insert(nxMemberships).values({ workspaceId: id, userId, role: "owner" });
  });
  return id;
}

export async function listMemberships(userId: string) {
  return db
    .select({ workspaceId: nxMemberships.workspaceId, role: nxMemberships.role, name: nxWorkspaces.name })
    .from(nxMemberships)
    .innerJoin(nxWorkspaces, eq(nxWorkspaces.id, nxMemberships.workspaceId))
    .where(eq(nxMemberships.userId, userId));
}

async function sessionCtx(token: string): Promise<Ctx | null> {
  const [s] = await db
    .select({ userId: nxSessions.userId, active: nxSessions.activeWorkspace, email: nxUsers.email, name: nxUsers.name })
    .from(nxSessions)
    .innerJoin(nxUsers, eq(nxUsers.id, nxSessions.userId))
    .where(and(eq(nxSessions.tokenHash, sha256(token)), gt(nxSessions.expiresAt, new Date())));
  if (!s) return null;
  const ms = await listMemberships(s.userId);
  const m = ms.find((x) => x.workspaceId === s.active) ?? ms[0]; // membership re-verified on every request
  if (!m) return null;
  return { kind: "session", workspaceId: m.workspaceId, role: m.role as Role, actor: `user:${s.userId}`, userId: s.userId, user: { id: s.userId, email: s.email, name: s.name } };
}

async function apiKeyCtx(token: string): Promise<Ctx> {
  const [k] = await db.select().from(nxKeys).where(and(eq(nxKeys.keyHash, sha256(token)), isNull(nxKeys.revokedAt)));
  if (!k) throw new HttpError(401, "Invalid or revoked API key.", "invalid_api_key");
  rateLimit(`key:${k.id}`, Number(process.env.NX_API_RATE_LIMIT ?? 240), 60_000);
  if (!k.lastUsedAt || Date.now() - k.lastUsedAt.getTime() > 60_000) {
    db.update(nxKeys).set({ lastUsedAt: new Date() }).where(eq(nxKeys.id, k.id)).catch((e) => console.error("[auth] lastUsedAt", e.message));
  }
  return { kind: "apikey", workspaceId: k.project, role: "developer", actor: `key:${k.id}`, keyId: k.id, scopes: k.scopes };
}

/** Resolves the caller or returns null (no credentials). Throws 401 for bad API keys. */
export async function resolveCtx(req?: Request): Promise<Ctx | null> {
  const authz = req?.headers.get("authorization");
  if (authz?.toLowerCase().startsWith("bearer ")) {
    const t = authz.slice(7).trim();
    if (t.startsWith("nx_live_")) return apiKeyCtx(t);
    throw new HttpError(401, "Unsupported bearer token.", "invalid_api_key");
  }
  const jar = await cookies();
  const sess = jar.get(SESSION_COOKIE)?.value;
  if (sess) {
    const c = await sessionCtx(sess);
    if (c) return c;
  }
  const guest = jar.get(WORKSPACE_COOKIE)?.value;
  if (guestAllowed() && guest && guest.length >= 16) return { kind: "guest", workspaceId: digest(guest), role: "owner", actor: "guest" };
  return null;
}

/** CSRF defence for cookie-authenticated unsafe requests: Origin (or Sec-Fetch-Site) must be same-origin. */
export function assertSameOrigin(req: Request) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (origin) {
    let oh = "";
    try { oh = new URL(origin).host; } catch { /* invalid */ }
    if (oh !== host) throw new HttpError(403, "Cross-origin request blocked.", "csrf");
    return;
  }
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") throw new HttpError(403, "Cross-origin request blocked.", "csrf");
}

export interface Need { role: Role; scope?: string }

export async function requireCtx(req: Request, need: Need): Promise<Ctx> {
  const ctx = await resolveCtx(req);
  if (!ctx) throw new HttpError(401, "Authentication required.", "unauthenticated");
  if (ctx.kind !== "apikey") assertSameOrigin(req);
  if (ctx.kind === "apikey") {
    if (need.scope && !ctx.scopes?.includes(need.scope)) throw new HttpError(403, `API key lacks the "${need.scope}" scope.`, "insufficient_scope");
    if (!need.scope) throw new HttpError(403, "This endpoint is not available to API keys.", "session_required");
    return ctx;
  }
  if (!hasRole(ctx.role, need.role)) throw new HttpError(403, `Requires the ${need.role} role (you are ${ctx.role}).`, "forbidden");
  return ctx;
}

export function authRateLimit(req: Request, email: string, limit = 10) {
  rateLimit(`auth:${clientIp(req)}:${email}`, limit, 15 * 60_000);
}

export async function getUserByEmail(email: string) {
  const [u] = await db.select().from(nxUsers).where(eq(nxUsers.email, email));
  return u ?? null;
}
