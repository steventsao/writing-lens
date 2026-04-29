import { DurableObject } from 'cloudflare:workers';
import type { WorkerEnv } from './env';

export type StoredManifest = {
  readonly id: string;
  readonly version: string;
  readonly displayName: string;
  readonly summary: string;
  readonly capabilities: readonly unknown[];
  readonly controls?: readonly unknown[];
};

export type StoredPluginRecord = {
  readonly uuid: string;
  readonly artifactKey: string;
  readonly manifest: StoredManifest;
  readonly installedAt: number;
};

export class SessionDurableObject extends DurableObject<WorkerEnv> {
  constructor(state: DurableObjectState, env: WorkerEnv) {
    super(state, env);
    this.ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS plugins (
        uuid TEXT PRIMARY KEY,
        artifact_key TEXT NOT NULL,
        manifest TEXT NOT NULL,
        installed_at INTEGER NOT NULL
      )`,
    );
  }

  async listPlugins(): Promise<readonly StoredPluginRecord[]> {
    const rows = this.ctx.storage.sql
      .exec(
        'SELECT uuid, artifact_key, manifest, installed_at FROM plugins ORDER BY installed_at DESC',
      )
      .toArray() as unknown as readonly { uuid: string; artifact_key: string; manifest: string; installed_at: number }[];

    return rows.map((row) => ({
      uuid: row.uuid,
      artifactKey: row.artifact_key,
      manifest: JSON.parse(row.manifest) as StoredManifest,
      installedAt: row.installed_at,
    }));
  }

  async getPlugin(uuid: string): Promise<StoredPluginRecord | null> {
    const cursor = this.ctx.storage.sql.exec(
      'SELECT uuid, artifact_key, manifest, installed_at FROM plugins WHERE uuid = ?',
      uuid,
    );
    const rows = cursor.toArray() as unknown as readonly { uuid: string; artifact_key: string; manifest: string; installed_at: number }[];
    const row = rows[0];

    return row
      ? {
          uuid: row.uuid,
          artifactKey: row.artifact_key,
          manifest: JSON.parse(row.manifest) as StoredManifest,
          installedAt: row.installed_at,
        }
      : null;
  }

  async insertPlugin(record: StoredPluginRecord): Promise<void> {
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO plugins (uuid, artifact_key, manifest, installed_at) VALUES (?, ?, ?, ?)',
      record.uuid,
      record.artifactKey,
      JSON.stringify(record.manifest),
      record.installedAt,
    );
  }

  async deletePlugin(uuid: string): Promise<boolean> {
    const beforeRows = this.ctx.storage.sql
      .exec('SELECT COUNT(*) AS n FROM plugins WHERE uuid = ?', uuid)
      .toArray() as unknown as readonly { n: number }[];
    this.ctx.storage.sql.exec('DELETE FROM plugins WHERE uuid = ?', uuid);
    return (beforeRows[0]?.n ?? 0) > 0;
  }
}
