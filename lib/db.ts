// Postgres pool for the Next.js app (Sprint 03, local only).
// Connection string comes from DATABASE_URL — never hard-code credentials.
// Local stand-in is the rebuilt local Postgres; Supabase is not wired yet
// (known gap, see docs/specs/sprint-03/verify-route.md).
import { Pool } from "pg";

declare global {
  // Reuse one pool across Next.js dev hot reloads.
  var __hcpPool: Pool | undefined;
}

export function getPool(): Pool {
  if (!globalThis.__hcpPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error(
        "DATABASE_URL is not set. Copy .env.example to .env.local and fill in the local Postgres connection string.",
      );
    }
    globalThis.__hcpPool = new Pool({
      connectionString,
      max: 5,
      // Read-only tool: fail fast instead of hanging a page render.
      statement_timeout: 10000,
    });
  }
  return globalThis.__hcpPool;
}
