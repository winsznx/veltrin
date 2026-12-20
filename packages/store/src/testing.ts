import { randomUUID } from "node:crypto";
import { connect, migrate, type Database } from "./database.ts";

export const LOCAL_DATABASE_URL = "postgres://veltrin:veltrin@127.0.0.1:5471/veltrin";

/** A migrated, empty schema of its own on a real Postgres, dropped afterwards. */
export async function temporaryDatabase(): Promise<{ sql: Database; drop: () => Promise<void> }> {
  const url = process.env.DATABASE_URL ?? LOCAL_DATABASE_URL;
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
