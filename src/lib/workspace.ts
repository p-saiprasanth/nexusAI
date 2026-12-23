import { createHash } from "node:crypto";
import { cookies, headers } from "next/headers";
import { WORKSPACE_COOKIE, newWorkspaceToken, workspaceCookieOptions } from "./workspace-cookie";

/** project = sha256(nx_workspace cookie). Never a fixed value. */
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export async function resolveWorkspace(): Promise<string | null> {
  const jar = await cookies();
  const value = jar.get(WORKSPACE_COOKIE)?.value;
  if (!value || value.length < 16) return null;
  return digest(value);
}

/** Route-handler only: resolves the workspace, minting a cookie if the browser has none. */
export async function ensureWorkspace(): Promise<string> {
  const existing = await resolveWorkspace();
  if (existing) return existing;
  const token = newWorkspaceToken();
  const h = await headers();
  const jar = await cookies();
  jar.set(WORKSPACE_COOKIE, token, workspaceCookieOptions(h.get("x-forwarded-proto") === "https"));
  return digest(token);
}
