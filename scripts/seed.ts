/**
 * Repeatable dev seed CLI.
 *
 *   npx tsx scripts/seed.ts --project=<workspace id>            # insert sample data (idempotent)
 *   npx tsx scripts/seed.ts --project=<workspace id> --clear    # remove ONLY sample (demo) rows
 *   npx tsx scripts/seed.ts --workspace=<nx_workspace cookie>   # same, but derives the id for you
 *
 * The workspace id is shown in the dashboard under About → Workspace.
 */
import "dotenv/config";
import { createHash } from "node:crypto";

async function main() {
  const args = Object.fromEntries(
    process.argv.slice(2).map((a) => {
      const [k, v] = a.replace(/^--/, "").split("=");
      return [k, v ?? "true"];
    }),
  );
  const project: string | undefined =
    args.project ?? (args.workspace ? createHash("sha256").update(args.workspace).digest("hex") : undefined);
  if (!project || !/^(ws_[a-f0-9]{24}|[a-f0-9]{64})$/.test(project)) {
    console.error("Provide --project=<workspace id (ws_… or 64-hex guest id)> or --workspace=<nx_workspace cookie value>.");
    process.exit(1);
  }
  if (process.env.NODE_ENV === "production" && args.force !== "true") {
    console.error("Refusing to seed with NODE_ENV=production (pass --force to override).");
    process.exit(1);
  }
  const { seedDemo, clearDemo } = await import("../src/seed");
  const { pool } = await import("../src/db");
  const result = args.clear === "true" ? await clearDemo(project) : await seedDemo(project);
  console.log(args.clear === "true" ? "Removed demo rows:" : "Inserted rows (0 = already seeded):", result);
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
