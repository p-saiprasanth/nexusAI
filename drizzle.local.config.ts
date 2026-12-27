/** Local CLI configuration. Always choose a database explicitly through DATABASE_URL. */
import "dotenv/config";
import { defineConfig } from "drizzle-kit";

const url = process.env.DATABASE_URL;
if (!url?.trim()) {
  throw new Error("DATABASE_URL is required. Set it to the intended local development database before running migrations.");
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url },
});
