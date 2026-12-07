import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import type { ObjectStore, ListedObject } from './objectStore';
import type { DbStateSync } from './dbSync';

const { Pool } = pg;

export interface PostgresConfig {
  connectionString: string;
  ssl?: boolean | { rejectUnauthorized: boolean };
}

export function resolvePostgresUrl(): string | null {
  const url =
    process.env.POSTGRES_URL ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.CELINE_POSTGRES_URL;

  if (url && typeof url === 'string' && url.trim().length > 0) {
    return url.trim();
  }
  return null;
}

export function createPostgresPool(connectionString?: string): pg.Pool {
  const resolvedUrl = connectionString || resolvePostgresUrl();
  if (!resolvedUrl) {
    throw new Error('No PostgreSQL connection string provided.');
  }

  const isLocal =
    resolvedUrl.includes('localhost') ||
    resolvedUrl.includes('127.0.0.1') ||
    resolvedUrl.includes('host.docker.internal');

  return new Pool({
    connectionString: resolvedUrl,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });
}

export async function initPostgresSchema(pool: pg.Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        username_lower TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('OWNER', 'ADMIN', 'MEMBER')),
        is_banned INTEGER NOT NULL DEFAULT 0,
        ban_reason TEXT,
        permissions_json TEXT NOT NULL DEFAULT '{"canViewDownloads":true,"canSelfResetHwid":false}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_single_owner
        ON users(role) WHERE role = 'OWNER';

      CREATE UNIQUE INDEX IF NOT EXISTS idx_single_admin
        ON users(role) WHERE role = 'ADMIN';

      CREATE TABLE IF NOT EXISTS licenses (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        license_key TEXT NOT NULL UNIQUE,
        jnkie_key_id TEXT,
        status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'REVOKED', 'EXPIRED')),
        tier_name TEXT,
        is_premium INTEGER NOT NULL DEFAULT 0,
        hwid TEXT,
        hwid_status TEXT NOT NULL DEFAULT 'UNBOUND' CHECK (hwid_status IN ('UNBOUND', 'BOUND', 'RESET')),
        hwid_bound_at TEXT,
        expires_at TEXT,
        claimed_at TEXT NOT NULL,
        last_verified_at TEXT,
        revoked_at TEXT,
        revoked_by TEXT
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        category TEXT NOT NULL CHECK (category IN ('LICENSE', 'SECURITY', 'SYSTEM')),
        is_read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS platform_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        actor_id TEXT,
        actor_username TEXT,
        action TEXT NOT NULL,
        target_user_id TEXT,
        target_username TEXT,
        detail TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS posts (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL CHECK (category IN ('NEWS', 'UPDATES')),
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        author_username TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_posts_category_created
        ON posts(category, created_at DESC);

      CREATE TABLE IF NOT EXISTS script_configs (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        source TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        sync_token TEXT NOT NULL UNIQUE,
        last_poll_ms BIGINT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS saved_script_configs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        source TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, name)
      );

      CREATE INDEX IF NOT EXISTS idx_saved_script_configs_user
        ON saved_script_configs(user_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS deleted_accounts (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        username_lower TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL,
        deleted_by TEXT,
        deleted_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS celine_db_meta (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS celine_object_store (
        key TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  } finally {
    client.release();
  }
}

export async function migrateSqliteToPostgres(
  pool: pg.Pool,
  sqlitePath = path.resolve(process.cwd(), 'data', 'celine.db')
): Promise<{ migrated: boolean; usersCount: number }> {
  if (!fs.existsSync(sqlitePath)) {
    return { migrated: false, usersCount: 0 };
  }

  const client = await pool.connect();
  try {
    const existing = await client.query('SELECT COUNT(*)::int as count FROM users');
    if (existing.rows[0]?.count > 0) {
      return { migrated: false, usersCount: existing.rows[0].count };
    }

    const sqliteDb = new DatabaseSync(sqlitePath);
    const users = sqliteDb.prepare('SELECT * FROM users').all() as any[];
    const licenses = sqliteDb.prepare('SELECT * FROM licenses').all() as any[];
    const settings = sqliteDb.prepare('SELECT * FROM platform_settings').all() as any[];
    const posts = sqliteDb.prepare('SELECT * FROM posts').all() as any[];
    const auditLogs = sqliteDb.prepare('SELECT * FROM audit_logs').all() as any[];
    const scriptConfigs = sqliteDb.prepare('SELECT * FROM script_configs').all() as any[];
    const savedConfigs = sqliteDb.prepare('SELECT * FROM saved_script_configs').all() as any[];
    const deleted = sqliteDb.prepare('SELECT * FROM deleted_accounts').all() as any[];

    await client.query('BEGIN');

    for (const u of users) {
      await client.query(
        `INSERT INTO users (id, username, username_lower, password_hash, role, is_banned, ban_reason, permissions_json, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (id) DO NOTHING`,
        [
          u.id,
          u.username,
          u.username_lower,
          u.password_hash,
          u.role,
          Number(u.is_banned ?? 0),
          u.ban_reason ?? null,
          u.permissions_json,
          u.created_at,
          u.updated_at,
        ]
      );
    }

    for (const l of licenses) {
      await client.query(
        `INSERT INTO licenses (id, user_id, license_key, jnkie_key_id, status, tier_name, is_premium, hwid, hwid_status, hwid_bound_at, expires_at, claimed_at, last_verified_at, revoked_at, revoked_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         ON CONFLICT (id) DO NOTHING`,
        [
          l.id,
          l.user_id,
          l.license_key,
          l.jnkie_key_id ?? null,
          l.status,
          l.tier_name ?? null,
          Number(l.is_premium ?? 0),
          l.hwid ?? null,
          l.hwid_status ?? 'UNBOUND',
          l.hwid_bound_at ?? null,
          l.expires_at ?? null,
          l.claimed_at,
          l.last_verified_at ?? null,
          l.revoked_at ?? null,
          l.revoked_by ?? null,
        ]
      );
    }

    for (const s of settings) {
      await client.query(
        `INSERT INTO platform_settings (key, value, updated_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
        [s.key, s.value, s.updated_at]
      );
    }

    for (const p of posts) {
      await client.query(
        `INSERT INTO posts (id, category, title, body, author_id, author_username, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
        [p.id, p.category, p.title, p.body, p.author_id ?? null, p.author_username, p.created_at]
      );
    }

    for (const a of auditLogs) {
      await client.query(
        `INSERT INTO audit_logs (id, actor_id, actor_username, action, target_user_id, target_username, detail, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        [a.id, a.actor_id ?? null, a.actor_username ?? null, a.action, a.target_user_id ?? null, a.target_username ?? null, a.detail ?? null, a.created_at]
      );
    }

    for (const sc of scriptConfigs) {
      await client.query(
        `INSERT INTO script_configs (user_id, source, version, sync_token, last_poll_ms, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id) DO NOTHING`,
        [sc.user_id, sc.source, sc.version, sc.sync_token, sc.last_poll_ms, sc.updated_at]
      );
    }

    for (const c of savedConfigs) {
      await client.query(
        `INSERT INTO saved_script_configs (id, user_id, name, source, updated_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, name) DO NOTHING`,
        [c.id, c.user_id, c.name, c.source, c.updated_at]
      );
    }

    for (const d of deleted) {
      await client.query(
        `INSERT INTO deleted_accounts (id, username, username_lower, password_hash, role, deleted_by, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (username_lower) DO NOTHING`,
        [d.id, d.username, d.username_lower, d.password_hash, d.role, d.deleted_by ?? null, d.deleted_at]
      );
    }

    await client.query(
      `INSERT INTO celine_db_meta (key, value, updated_at)
       VALUES ('db_state', 'migrated', $1)
       ON CONFLICT (key) DO UPDATE SET updated_at = EXCLUDED.updated_at`,
      [Date.now()]
    );

    await client.query('COMMIT');
    console.log(`[CELINE] Migrated ${users.length} users and ${licenses.length} licenses from ${sqlitePath} to PostgreSQL.`);
    return { migrated: true, usersCount: users.length };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export function createPostgresObjectStore(pool: pg.Pool): ObjectStore {
  return {
    kind: 'postgres' as const,
    location: 'postgres://celine_object_store',
    async getText(key: string): Promise<string | null> {
      const res = await pool.query('SELECT content FROM celine_object_store WHERE key = $1', [key]);
      return res.rows[0]?.content ?? null;
    },
    async putText(key: string, content: string): Promise<void> {
      await pool.query(
        `INSERT INTO celine_object_store (key, content, updated_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET content = EXCLUDED.content, updated_at = EXCLUDED.updated_at`,
        [key, content]
      );
    },
    async deleteObject(key: string): Promise<void> {
      await pool.query('DELETE FROM celine_object_store WHERE key = $1', [key]);
    },
    async deletePrefix(prefix: string): Promise<void> {
      await pool.query('DELETE FROM celine_object_store WHERE key LIKE $1 || \'%\'', [prefix]);
    },
    async listObjects(prefix: string): Promise<ListedObject[]> {
      const res = await pool.query(
        'SELECT key, updated_at FROM celine_object_store WHERE key LIKE $1 || \'%\' ORDER BY key ASC',
        [prefix]
      );
      return res.rows.map((r) => ({
        key: r.key,
        updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
      }));
    },
  };
}

export function createPostgresDbSync(db: DatabaseSync, pool: pg.Pool): DbStateSync {
  let lastSyncedTimestamp = 0;

  async function hydrateFromPostgres(): Promise<void> {
    const client = await pool.connect();
    try {
      const metaRes = await client.query("SELECT updated_at FROM celine_db_meta WHERE key = 'db_state'");
      const currentMetaTs = Number(metaRes.rows[0]?.updated_at ?? 0);

      const [users, licenses, sessions, notifications, settings, posts, deleted, audit] = await Promise.all([
        client.query('SELECT * FROM users'),
        client.query('SELECT * FROM licenses'),
        client.query('SELECT * FROM sessions'),
        client.query('SELECT * FROM notifications'),
        client.query('SELECT * FROM platform_settings'),
        client.query('SELECT * FROM posts'),
        client.query('SELECT * FROM deleted_accounts'),
        client.query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 250'),
      ]);

      db.exec('PRAGMA foreign_keys = OFF;');
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec(
          'DELETE FROM audit_logs; DELETE FROM deleted_accounts; DELETE FROM notifications; DELETE FROM sessions; DELETE FROM licenses; DELETE FROM posts; DELETE FROM platform_settings; DELETE FROM users;'
        );

        const insUser = db.prepare(`
          INSERT INTO users (id, username, username_lower, password_hash, role, is_banned, ban_reason, permissions_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const u of users.rows) {
          insUser.run(
            u.id,
            u.username,
            u.username_lower,
            u.password_hash,
            u.role,
            Number(u.is_banned ?? 0),
            u.ban_reason,
            u.permissions_json,
            u.created_at,
            u.updated_at
          );
        }

        const insLicense = db.prepare(`
          INSERT INTO licenses (id, user_id, license_key, jnkie_key_id, status, tier_name, is_premium, hwid, hwid_status, hwid_bound_at, expires_at, claimed_at, last_verified_at, revoked_at, revoked_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const l of licenses.rows) {
          insLicense.run(
            l.id,
            l.user_id,
            l.license_key,
            l.jnkie_key_id,
            l.status,
            l.tier_name,
            Number(l.is_premium ?? 0),
            l.hwid,
            l.hwid_status,
            l.hwid_bound_at,
            l.expires_at,
            l.claimed_at,
            l.last_verified_at,
            l.revoked_at,
            l.revoked_by
          );
        }

        const insSession = db.prepare(`
          INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, last_seen_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `);
        for (const s of sessions.rows) {
          insSession.run(s.id, s.user_id, s.token_hash, s.created_at, s.expires_at, s.last_seen_at);
        }

        const insNotif = db.prepare(`
          INSERT INTO notifications (id, user_id, title, detail, category, is_read, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const n of notifications.rows) {
          insNotif.run(n.id, n.user_id, n.title, n.detail, n.category, Number(n.is_read ?? 0), n.created_at);
        }

        const insPost = db.prepare(`
          INSERT INTO posts (id, category, title, body, author_id, author_username, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const p of posts.rows) {
          insPost.run(p.id, p.category, p.title, p.body, p.author_id, p.author_username, p.created_at);
        }

        const insSetting = db.prepare('INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?)');
        for (const st of settings.rows) {
          insSetting.run(st.key, st.value, st.updated_at);
        }

        const insDel = db.prepare(`
          INSERT INTO deleted_accounts (id, username, username_lower, password_hash, role, deleted_by, deleted_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const d of deleted.rows) {
          insDel.run(d.id, d.username, d.username_lower, d.password_hash, d.role, d.deleted_by, d.deleted_at);
        }

        const insAudit = db.prepare(`
          INSERT INTO audit_logs (id, actor_id, actor_username, action, target_user_id, target_username, detail, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const a of audit.rows) {
          insAudit.run(a.id, a.actor_id, a.actor_username, a.action, a.target_user_id, a.target_username, a.detail, a.created_at);
        }

        db.exec('COMMIT');
        lastSyncedTimestamp = currentMetaTs || Date.now();
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      } finally {
        db.exec('PRAGMA foreign_keys = ON;');
      }
    } finally {
      client.release();
    }
  }

  async function flushToPostgres(): Promise<void> {
    const client = await pool.connect();
    try {
      const now = Date.now();
      const users = db.prepare('SELECT * FROM users').all() as any[];
      const licenses = db.prepare('SELECT * FROM licenses').all() as any[];
      const sessions = db.prepare('SELECT * FROM sessions').all() as any[];
      const notifications = db.prepare('SELECT * FROM notifications').all() as any[];
      const settings = db.prepare('SELECT * FROM platform_settings').all() as any[];
      const posts = db.prepare('SELECT * FROM posts').all() as any[];
      const deleted = db.prepare('SELECT * FROM deleted_accounts').all() as any[];
      const audit = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 250').all() as any[];

      await client.query('BEGIN');

      // Update users
      const userIds = users.map((u) => u.id);
      if (userIds.length > 0) {
        await client.query('DELETE FROM users WHERE id NOT IN (' + userIds.map((_, i) => `$${i + 1}`).join(',') + ')', userIds);
      } else {
        await client.query('DELETE FROM users');
      }

      for (const u of users) {
        await client.query(
          `INSERT INTO users (id, username, username_lower, password_hash, role, is_banned, ban_reason, permissions_json, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (id) DO UPDATE SET
             username = EXCLUDED.username,
             username_lower = EXCLUDED.username_lower,
             password_hash = EXCLUDED.password_hash,
             role = EXCLUDED.role,
             is_banned = EXCLUDED.is_banned,
             ban_reason = EXCLUDED.ban_reason,
             permissions_json = EXCLUDED.permissions_json,
             updated_at = EXCLUDED.updated_at`,
          [u.id, u.username, u.username_lower, u.password_hash, u.role, Number(u.is_banned ?? 0), u.ban_reason ?? null, u.permissions_json, u.created_at, u.updated_at]
        );
      }

      // Update licenses
      for (const l of licenses) {
        await client.query(
          `INSERT INTO licenses (id, user_id, license_key, jnkie_key_id, status, tier_name, is_premium, hwid, hwid_status, hwid_bound_at, expires_at, claimed_at, last_verified_at, revoked_at, revoked_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
           ON CONFLICT (id) DO UPDATE SET
             status = EXCLUDED.status,
             tier_name = EXCLUDED.tier_name,
             is_premium = EXCLUDED.is_premium,
             hwid = EXCLUDED.hwid,
             hwid_status = EXCLUDED.hwid_status,
             hwid_bound_at = EXCLUDED.hwid_bound_at,
             expires_at = EXCLUDED.expires_at,
             last_verified_at = EXCLUDED.last_verified_at,
             revoked_at = EXCLUDED.revoked_at,
             revoked_by = EXCLUDED.revoked_by`,
          [l.id, l.user_id, l.license_key, l.jnkie_key_id ?? null, l.status, l.tier_name ?? null, Number(l.is_premium ?? 0), l.hwid ?? null, l.hwid_status ?? 'UNBOUND', l.hwid_bound_at ?? null, l.expires_at ?? null, l.claimed_at, l.last_verified_at ?? null, l.revoked_at ?? null, l.revoked_by ?? null]
        );
      }

      // Update sessions
      const sessionIds = sessions.map((s) => s.id);
      if (sessionIds.length > 0) {
        await client.query('DELETE FROM sessions WHERE id NOT IN (' + sessionIds.map((_, i) => `$${i + 1}`).join(',') + ')', sessionIds);
      } else {
        await client.query('DELETE FROM sessions');
      }
      for (const s of sessions) {
        await client.query(
          `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, last_seen_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (token_hash) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at`,
          [s.id, s.user_id, s.token_hash, s.created_at, s.expires_at, s.last_seen_at]
        );
      }

      // Update settings
      for (const st of settings) {
        await client.query(
          `INSERT INTO platform_settings (key, value, updated_at)
           VALUES ($1, $2, $3)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
          [st.key, st.value, st.updated_at]
        );
      }

      // Update posts
      const postIds = posts.map((p) => p.id);
      if (postIds.length > 0) {
        await client.query('DELETE FROM posts WHERE id NOT IN (' + postIds.map((_, i) => `$${i + 1}`).join(',') + ')', postIds);
      } else {
        await client.query('DELETE FROM posts');
      }
      for (const p of posts) {
        await client.query(
          `INSERT INTO posts (id, category, title, body, author_id, author_username, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, body = EXCLUDED.body`,
          [p.id, p.category, p.title, p.body, p.author_id ?? null, p.author_username, p.created_at]
        );
      }

      // Update notifications
      for (const n of notifications) {
        await client.query(
          `INSERT INTO notifications (id, user_id, title, detail, category, is_read, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (id) DO UPDATE SET is_read = EXCLUDED.is_read`,
          [n.id, n.user_id, n.title, n.detail, n.category, Number(n.is_read ?? 0), n.created_at]
        );
      }

      // Update deleted accounts
      for (const d of deleted) {
        await client.query(
          `INSERT INTO deleted_accounts (id, username, username_lower, password_hash, role, deleted_by, deleted_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (username_lower) DO UPDATE SET deleted_at = EXCLUDED.deleted_at`,
          [d.id, d.username, d.username_lower, d.password_hash, d.role, d.deleted_by ?? null, d.deleted_at]
        );
      }

      // Update metadata timestamp
      await client.query(
        `INSERT INTO celine_db_meta (key, value, updated_at)
         VALUES ('db_state', 'active', $1)
         ON CONFLICT (key) DO UPDATE SET updated_at = EXCLUDED.updated_at`,
        [now]
      );

      await client.query('COMMIT');
      lastSyncedTimestamp = now;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async function refreshIfStale(): Promise<void> {
    const client = await pool.connect();
    try {
      const metaRes = await client.query("SELECT updated_at FROM celine_db_meta WHERE key = 'db_state'");
      const currentMetaTs = Number(metaRes.rows[0]?.updated_at ?? 0);
      if (currentMetaTs > lastSyncedTimestamp) {
        await hydrateFromPostgres();
      }
    } finally {
      client.release();
    }
  }

  return {
    hydrateFromStore: hydrateFromPostgres,
    flushToStore: flushToPostgres,
    refreshIfStale,
  };
}
