import { Client } from "pg";
import {
  collectDatabaseSnapshot,
  compareDatabaseSnapshots,
} from "./database-snapshot.mjs";

function sanitizeUrl(value) {
  const url = new URL(value);
  url.searchParams.delete("schema");
  return url.toString();
}

export async function readTargetSnapshot(databaseUrl) {
  const client = new Client({
    connectionString: sanitizeUrl(databaseUrl),
    connectionTimeoutMillis: 5_000,
  });
  await client.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const snapshot = await collectDatabaseSnapshot(client);
    await client.query("COMMIT");
    return snapshot;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

export async function reconcileRestoredDatabase(databaseUrl, expectedSnapshot) {
  const actual = await readTargetSnapshot(databaseUrl);
  return compareDatabaseSnapshots(expectedSnapshot, actual);
}
