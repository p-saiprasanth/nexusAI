import { NextResponse, type NextRequest } from "next/server";
import { WORKSPACE_COOKIE, newWorkspaceToken, workspaceCookieOptions } from "@/lib/workspace-cookie";

const guestAllowed = () => (process.env.NX_ALLOW_GUEST ? process.env.NX_ALLOW_GUEST === "true" : process.env.NODE_ENV !== "production");

/**
 * Legacy guest workspaces: only when NX_ALLOW_GUEST is on, and only for page navigations (never /api),
 * so unauthenticated API calls stay unauthenticated.
 */
export function proxy(req: NextRequest) {
  if (!guestAllowed() || req.nextUrl.pathname.startsWith("/api/") || req.cookies.get(WORKSPACE_COOKIE)?.value) return NextResponse.next();

  const token = newWorkspaceToken();
  const isHttps = (req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "")) === "https";
  req.cookies.set(WORKSPACE_COOKIE, token); // visible to the current request
  const res = NextResponse.next({ request: { headers: req.headers } });
  res.cookies.set(WORKSPACE_COOKIE, token, workspaceCookieOptions(isHttps));
  return res;
}

export const config = {
  matcher: ["/((?!_next/|images/|favicon.ico).*)"],
};
