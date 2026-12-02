import { Client } from "pg";
import { createHash } from "node:crypto";

function connectionString(databaseUrl) {
  const url = new URL(databaseUrl);
  url.searchParams.delete("schema");
  return url.toString();
}

function lockKey(fingerprint) {
  const bytes = createHash("sha256")
    .update(`stockroom:backup-lock:v1:${fingerprint}`)
    .digest();
  return [bytes.readInt32BE(0), bytes.readInt32BE(4)];
}

export async function acquireBackupLock(databaseUrl) {
  if (!databaseUrl) throw new Error("Missing DATABASE_URL");
  const client = new Client({
    connectionString: connectionString(databaseUrl),
    connectionTimeoutMillis: 5_000,
  });
  await client.connect();
  try {
    const result = await client.query(`
      SELECT current_database() AS database_name,
             COALESCE(inet_server_addr()::text, 'local') AS server_address,
             COALESCE(inet_server_port(), 0) AS server_port,
             current_setting('server_version_num')::integer / 10000 AS postgres_major
    `);
    const identity = result.rows[0];
    const fingerprint = createHash("sha256")
      .update(
        `${identity.database_name}:${identity.server_address}:${identity.server_port}`,
      )
      .digest("hex");
    const [first, second] = lockKey(fingerprint);
    const lock = await client.query(
      "SELECT pg_try_advisory_lock($1, $2) AS acquired",
      [first, second],
    );
    if (!lock.rows[0]?.acquired)
      throw Object.assign(new Error("Backup lock is already held"), {
        code: "BACKUP_ALREADY_RUNNING",
      });
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const exported = await client.query(
      "SELECT pg_export_snapshot() AS snapshot_id",
    );
    return {
      identity: { fingerprint, postgresMajor: Number(identity.postgres_major) },
      snapshotId: exported.rows[0].snapshot_id,
      async snapshot(collect) {
        return collect(client);
      },
      async release() {
        try {
          await client.query("COMMIT");
        } catch {
          /* Disconnect releases the snapshot transaction and lock. */
        }
        try {
          await client.query("SELECT pg_advisory_unlock($1, $2)", [
            first,
            second,
          ]);
        } finally {
          await client.end();
        }
      },
    };
  } catch (error) {
    await client.end().catch(() => {});
    throw error;
  }
}
