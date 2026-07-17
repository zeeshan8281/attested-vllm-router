import { defineConfig } from "drizzle-kit";

// Migrations use the DIRECT (unpooled) connection — pgbouncer can't run DDL reliably.
export default defineConfig({
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || "",
  },
});
