/** Pure constants/helpers shared by proxy.ts and the server-only workspace module. */
export const WORKSPACE_COOKIE = "nx_workspace";

export function workspaceCookieOptions(isHttps: boolean) {
  const base = {
    httpOnly: true,
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  };
  // Previews are often rendered inside a cross-site iframe; SameSite=None;Secure;Partitioned
  // keeps the workspace cookie working there. Plain-http dev falls back to Lax.
  return isHttps
    ? { ...base, sameSite: "none" as const, secure: true, partitioned: true }
    : { ...base, sameSite: "lax" as const, secure: false };
}

export function newWorkspaceToken() {
  return `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "");
}
