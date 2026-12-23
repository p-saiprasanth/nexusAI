/** /api/v1/auth/* — signup, login, logout, session info, password recovery, workspace switching. */
import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import { sha256 } from "@/crypto";
import { db } from "@/db";
import { nxActivity, nxPasswordResets, nxSessions, nxUsers } from "@/db/schema";
import { assertSameOrigin, authRateLimit, createSession, createWorkspace, destroySession, getUserByEmail, guestAllowed, hashPassword, listMemberships, resolveCtx, validatePassword, verifyPassword } from "@/lib/auth";
import { HttpError, parse, readJson } from "@/lib/http";
import { fail } from "./router";

const DUMMY = "scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA$" + "A".repeat(86); // constant-time-ish path for unknown emails
const email = z.email().max(200).transform((s) => s.toLowerCase().trim());
const isHttps = (req: Request) => (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "")) === "https";

export async function handleAuth(req: Request, segs: string[]): Promise<Response> {
  const hdr = { "cache-control": "no-store" };
  try {
    const action = segs.join("/");
    if (action === "me" && req.method === "GET") {
      const ctx = await resolveCtx(req).catch(() => null);
      if (!ctx) return Response.json({ authenticated: false, guestAllowed: guestAllowed() }, { headers: hdr });
      const memberships = ctx.userId ? await listMemberships(ctx.userId) : [];
      return Response.json({ authenticated: true, kind: ctx.kind, user: ctx.user ?? null, workspaceId: ctx.workspaceId, role: ctx.role, memberships, guestAllowed: guestAllowed() }, { headers: hdr });
    }
    if (req.method !== "POST") throw new HttpError(405, "Method not allowed.", "method_not_allowed");
    assertSameOrigin(req);

    if (action === "signup") {
      const b = parse(z.object({ name: z.string().trim().min(1).max(80), email, password: z.string(), workspaceName: z.string().trim().min(1).max(80).optional() }), await readJson(req, 20_000));
      authRateLimit(req, b.email, 10);
      validatePassword(b.password);
      if (await getUserByEmail(b.email)) throw new HttpError(409, "An account with that email already exists.", "email_taken");
      let user;
      try { [user] = await db.insert(nxUsers).values({ email: b.email, name: b.name, passwordHash: await hashPassword(b.password) }).returning(); } catch (e) {
        if (((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code) === "23505") throw new HttpError(409, "An account with that email already exists.", "email_taken");
        throw e;
      }
      const wsId = await createWorkspace(user.id, b.workspaceName ?? `${b.name}'s workspace`);
      await createSession(user.id, wsId, req.headers.get("user-agent"), isHttps(req));
      await db.insert(nxActivity).values({ project: wsId, type: "workspace.created", actor: `user:${user.id}`, message: `Workspace created by ${user.email}.`, source: "live" });
      return Response.json({ user: { id: user.id, email: user.email, name: user.name }, workspaceId: wsId }, { status: 201, headers: hdr });
    }

    if (action === "login") {
      const b = parse(z.object({ email, password: z.string().max(200) }), await readJson(req, 20_000));
      authRateLimit(req, b.email, 10);
      const u = await getUserByEmail(b.email);
      if (u?.lockedUntil && u.lockedUntil > new Date()) { await verifyPassword(b.password, DUMMY); throw new HttpError(429, "Too many failed attempts. Try again in a few minutes.", "locked"); }
      const ok = await verifyPassword(b.password, u?.passwordHash ?? DUMMY);
      if (!u || !ok) {
        if (u) {
          const failed = u.failedLogins + 1;
          await db.update(nxUsers).set({ failedLogins: failed, lockedUntil: failed >= 5 ? new Date(Date.now() + 15 * 60_000) : null }).where(eq(nxUsers.id, u.id));
        }
        throw new HttpError(401, "Invalid email or password.", "invalid_credentials");
      }
      await db.update(nxUsers).set({ failedLogins: 0, lockedUntil: null }).where(eq(nxUsers.id, u.id));
      const ms = await listMemberships(u.id);
      if (!ms.length) throw new HttpError(403, "Your account has no workspace.", "no_workspace");
      await createSession(u.id, ms[0].workspaceId, req.headers.get("user-agent"), isHttps(req));
      return Response.json({ user: { id: u.id, email: u.email, name: u.name }, workspaceId: ms[0].workspaceId }, { headers: hdr });
    }

    if (action === "logout") {
      await destroySession();
      return Response.json({ ok: true }, { headers: hdr });
    }

    if (action === "workspace") {
      const ctx = await resolveCtx(req);
      if (!ctx?.userId) throw new HttpError(401, "Sign in to manage workspaces.", "unauthenticated");
      const b = parse(z.object({ workspaceId: z.string().max(80).optional(), name: z.string().trim().min(1).max(80).optional() }), await readJson(req, 5000));
      let target = b.workspaceId;
      if (b.name) target = await createWorkspace(ctx.userId, b.name);
      if (!target) throw new HttpError(400, "Provide workspaceId or name.", "validation_error");
      const ms = await listMemberships(ctx.userId);
      if (!ms.some((m) => m.workspaceId === target)) throw new HttpError(403, "You are not a member of that workspace.", "forbidden");
      const jar = (await import("next/headers")).cookies;
      const token = (await jar()).get("nx_session")?.value;
      if (token) await db.update(nxSessions).set({ activeWorkspace: target }).where(and(eq(nxSessions.tokenHash, sha256(token)), eq(nxSessions.userId, ctx.userId)));
      return Response.json({ workspaceId: target }, { headers: hdr });
    }

    if (action === "forgot") {
      const b = parse(z.object({ email }), await readJson(req, 5000));
      authRateLimit(req, b.email, 5);
      const u = await getUserByEmail(b.email);
      if (u) {
        const token = randomBytes(32).toString("base64url");
        await db.insert(nxPasswordResets).values({ userId: u.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3_600_000) });
        // No mail transport is implemented. Operators can opt in to log the link; it is NEVER returned to the caller.
        if (process.env.NX_LOG_RESET_LINKS === "true" || process.env.NODE_ENV !== "production") console.info(`[auth] password reset for ${u.email}: /reset?token=${token}`);
      }
      return Response.json({ ok: true, message: "If that account exists, a reset link has been issued." }, { headers: hdr });
    }

    if (action === "reset") {
      const b = parse(z.object({ token: z.string().min(20).max(200), password: z.string() }), await readJson(req, 5000));
      validatePassword(b.password);
      const [r] = await db.select().from(nxPasswordResets).where(and(eq(nxPasswordResets.tokenHash, sha256(b.token)), isNull(nxPasswordResets.usedAt), gt(nxPasswordResets.expiresAt, new Date())));
      if (!r) throw new HttpError(400, "Reset link is invalid or expired.", "invalid_token");
      await db.transaction(async (tx) => {
        await tx.update(nxUsers).set({ passwordHash: await hashPassword(b.password), failedLogins: 0, lockedUntil: null }).where(eq(nxUsers.id, r.userId));
        await tx.update(nxPasswordResets).set({ usedAt: new Date() }).where(eq(nxPasswordResets.id, r.id));
        await tx.delete(nxSessions).where(eq(nxSessions.userId, r.userId)); // sign out everywhere
      });
      return Response.json({ ok: true }, { headers: hdr });
    }
    throw new HttpError(404, "Unknown auth endpoint.", "not_found");
  } catch (e) {
    return fail(e, hdr);
  }
}
