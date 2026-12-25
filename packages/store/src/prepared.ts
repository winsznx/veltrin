import type { Database } from "./database.ts";

export interface PreparedTransaction {
  hash: string;
  signer: string;
  label: string;
  validUntil: Date;
}

type Row = Record<string, unknown>;

const toPrepared = (row: Row): PreparedTransaction => ({
  hash: row.hash as string,
  signer: row.signer as string,
  label: row.label as string,
  validUntil: row.valid_until as Date,
});

/** Keeps a transaction built for an owner to sign, and forgets every one whose signing window closed by `now`. */
export async function savePrepared(sql: Database, prepared: PreparedTransaction, now: Date): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`DELETE FROM prepared_transactions WHERE valid_until <= ${now}`;
    await tx`
      INSERT INTO prepared_transactions ${tx({ hash: prepared.hash, signer: prepared.signer, label: prepared.label, valid_until: prepared.validUntil })}
      ON CONFLICT (hash) DO UPDATE SET signer = EXCLUDED.signer, label = EXCLUDED.label, valid_until = EXCLUDED.valid_until`;
  });
}

/** The prepared transaction with this hash, if its signing window is still open at `now`. */
export async function findPrepared(sql: Database, hash: string, now: Date): Promise<PreparedTransaction | undefined> {
  const [row] = await sql<Row[]>`SELECT * FROM prepared_transactions WHERE hash = ${hash} AND valid_until > ${now}`;
  return row ? toPrepared(row) : undefined;
}

/** Uses up a prepared transaction. Only one caller ever gets true, so it is relayed once across every API instance. */
export async function takePrepared(sql: Database, hash: string, now: Date): Promise<boolean> {
  const taken = await sql`DELETE FROM prepared_transactions WHERE hash = ${hash} AND valid_until > ${now} RETURNING hash`;
  return taken.length > 0;
}
