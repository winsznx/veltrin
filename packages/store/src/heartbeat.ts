import type { Database } from "./database.ts";

/** Records that a worker is running now, by the database's clock. */
export async function beat(sql: Database): Promise<void> {
  await sql`
    INSERT INTO worker_heartbeat (at) VALUES (now())
    ON CONFLICT (only_row) DO UPDATE SET at = excluded.at`;
}

/** How many seconds ago a worker last said it was running, or null if none ever has. */
export async function secondsSinceBeat(sql: Database): Promise<number | null> {
  const [row] = await sql<{ seconds: number }[]>`SELECT extract(epoch FROM now() - at)::float8 AS seconds FROM worker_heartbeat`;
  return row ? Math.round(row.seconds) : null;
}
