import type postgres from "postgres";

/** The value exactly as Postgres will store it: anything JSON can't hold throws here instead. */
export function toJson(value: unknown): postgres.JSONValue {
  const stored: postgres.JSONValue = JSON.parse(JSON.stringify(value));
  return stored;
}
