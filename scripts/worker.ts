/**
 * Optional dedicated background worker for evaluation runs.
 *   npx tsx scripts/worker.ts
 * The web app already drains jobs after the response (and resumes abandoned runs when a run page is polled);
 * run this process when you want evaluations to continue independently of web traffic.
 * Postgres `FOR UPDATE SKIP LOCKED` makes it safe to run several workers.
 */
import "dotenv/config";

let stopping = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const { drainJobs } = await import("../src/services/evals");
  const { pool } = await import("../src/db");
  const stop = () => { if (!stopping) { console.log("[worker] shutting down after the current job…"); stopping = true; } };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  console.log("[worker] started");
  while (!stopping) {
    try { await drainJobs(2); } catch (e) { console.error("[worker] error", (e as Error).message); }
    await sleep(2000);
  }
  await pool.end();
  console.log("[worker] stopped");
}

main().catch((e) => { console.error(e); process.exit(1); });
