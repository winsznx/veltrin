import { readFile, readdir } from "node:fs/promises";
import postgres from "postgres";

const MIGRATIONS = new URL("../migrations/", import.meta.url);
const MIGRATION_LOCK = 727_001;

export type Database = postgres.Sql;

/** The compose stack's database on this machine. */
export const LOCAL_DATABASE_URL = "postgres://veltrin:veltrin@127.0.0.1:5471/veltrin";

export const connect = (url: string, options: postgres.Options<{}> = {}): Database =>
  postgres(url, { onnotice: () => {}, ...options });

/** Applies pending migrations in order. Concurrent callers wait for each other. */
export async function migrate(sql: Database): Promise<string[]> {
  const files = (await readdir(MIGRATIONS)).filter((name) => name.endsWith(".sql")).sort();
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK})`;
    await tx`CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
    const applied = new Set((await tx<{ name: string }[]>`SELECT name FROM migrations`).map(({ name }) => name));
    const pending = files.filter((name) => !applied.has(name));
    for (const name of pending) {
      await tx.unsafe(await readFile(new URL(name, MIGRATIONS), "utf8"));
      await tx`INSERT INTO migrations (name) VALUES (${name})`;
    }
    return pending;
  });
}
