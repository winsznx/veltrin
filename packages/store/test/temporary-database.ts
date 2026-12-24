import { randomUUID } from "node:crypto";
import { connect, migrate, type Database } from "../src/database.ts";

/** The throwaway test database from `docker compose --profile test up -d test-db`, never the stack's own. */
export const TEST_DATABASE_URL = "postgres://veltrin:veltrin@127.0.0.1:5472/veltrin_test";

/** A migrated, empty schema of its own on a real Postgres, dropped afterwards. */
export async function temporaryDatabase(): Promise<{ sql: Database; drop: () => Promise<void> }> {
  const url = process.env.TEST_DATABASE_URL ?? TEST_DATABASE_URL;
  const schema = `test_${randomUUID().replaceAll("-", "")}`;
  const admin = connect(url, { max: 1 });
  await admin`CREATE SCHEMA ${admin(schema)}`;
  const sql = connect(url, { connection: { search_path: schema } });
  await migrate(sql);
  return {
    sql,
    drop: async () => {
      await sql.end();
      await admin`DROP SCHEMA ${admin(schema)} CASCADE`;
      await admin.end();
    },
  };
}
