import { dispatch } from "@/api/router";
import { handleAuth } from "@/api/auth-routes";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ path: string[] }> };

async function handle(req: Request, ctx: Ctx) {
  const { path } = await ctx.params;
  if (path[0] === "auth") return handleAuth(req, path.slice(1));
  return dispatch(req, path);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
