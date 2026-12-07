import type { DatabaseSync } from 'node:sqlite';
import type { ObjectStore } from './objectStore';

const DB_STATE_KEY = 'system/celine-state.json';

interface SerializedDbState {
  version: number;
  updatedAt: number;
  users: Record<string, unknown>[];
  licenses: Record<string, unknown>[];
  sessions: Record<string, unknown>[];
  notifications: Record<string, unknown>[];
  posts: Record<string, unknown>[];
  platform_settings: Record<string, unknown>[];
  deleted_accounts: Record<string, unknown>[];
  audit_logs: Record<string, unknown>[];
}

export interface DbStateSync {
  hydrateFromStore: () => Promise<void>;
  flushToStore: () => Promise<void>;
  refreshIfStale: () => Promise<void>;
}

export function createDbStateSync(db: DatabaseSync, store: ObjectStore): DbStateSync {
  let lastSyncedTimestamp = 0;

  function dumpState(): SerializedDbState {
    return {
      version: 1,
      updatedAt: Date.now(),
      users: db.prepare('SELECT * FROM users').all() as Record<string, unknown>[],
      licenses: db.prepare('SELECT * FROM licenses').all() as Record<string, unknown>[],
      sessions: db.prepare('SELECT * FROM sessions').all() as Record<string, unknown>[],
      notifications: db.prepare('SELECT * FROM notifications').all() as Record<string, unknown>[],
      posts: db.prepare('SELECT * FROM posts').all() as Record<string, unknown>[],
      platform_settings: db.prepare('SELECT * FROM platform_settings').all() as Record<string, unknown>[],
      deleted_accounts: db.prepare('SELECT * FROM deleted_accounts').all() as Record<string, unknown>[],
      audit_logs: db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 250').all() as Record<
        string,
        unknown
      >[],
    };
  }

  function applyState(state: SerializedDbState) {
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
      for (const u of state.users) {
        insUser.run(
          u.id as string,
          u.username as string,
          u.username_lower as string,
          u.password_hash as string,
          u.role as string,
          Number(u.is_banned ?? 0),
          (u.ban_reason as string | null) ?? null,
          u.permissions_json as string,
          u.created_at as string,
          u.updated_at as string
        );
      }

      const insLicense = db.prepare(`
        INSERT INTO licenses (id, user_id, license_key, jnkie_key_id, status, tier_name, is_premium, hwid, hwid_status, hwid_bound_at, expires_at, claimed_at, last_verified_at, revoked_at, revoked_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const l of state.licenses) {
        insLicense.run(
          l.id as string,
          l.user_id as string,
          l.license_key as string,
          (l.jnkie_key_id as string | null) ?? null,
          l.status as string,
          (l.tier_name as string | null) ?? null,
          Number(l.is_premium ?? 0),
          (l.hwid as string | null) ?? null,
          l.hwid_status as string,
          (l.hwid_bound_at as string | null) ?? null,
          (l.expires_at as string | null) ?? null,
          l.claimed_at as string,
          (l.last_verified_at as string | null) ?? null,
          (l.revoked_at as string | null) ?? null,
          (l.revoked_by as string | null) ?? null
        );
      }

      const insSession = db.prepare(`
        INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, last_seen_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const s of state.sessions) {
        insSession.run(
          s.id as string,
          s.user_id as string,
          s.token_hash as string,
          s.created_at as string,
          s.expires_at as string,
          s.last_seen_at as string
        );
      }

      const insNotif = db.prepare(`
        INSERT INTO notifications (id, user_id, title, detail, category, is_read, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const n of state.notifications) {
        insNotif.run(
          n.id as string,
          n.user_id as string,
          n.title as string,
          n.detail as string,
          n.category as string,
          Number(n.is_read ?? 0),
          n.created_at as string
        );
      }

      const insPost = db.prepare(`
        INSERT INTO posts (id, category, title, body, author_id, author_username, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const p of state.posts) {
        insPost.run(
          p.id as string,
          p.category as string,
          p.title as string,
          p.body as string,
          (p.author_id as string | null) ?? null,
          p.author_username as string,
          p.created_at as string
        );
      }

      const insSetting = db.prepare('INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?)');
      for (const st of state.platform_settings ?? []) {
        insSetting.run(
          st.key as string,
          st.value as string,
          (st.updated_at as string) ?? new Date().toISOString()
        );
      }

      const insDel = db.prepare(`
        INSERT INTO deleted_accounts (id, username, username_lower, password_hash, role, deleted_by, deleted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const d of state.deleted_accounts) {
        insDel.run(
          d.id as string,
          d.username as string,
          d.username_lower as string,
          d.password_hash as string,
          d.role as string,
          (d.deleted_by as string | null) ?? null,
          d.deleted_at as string
        );
      }

      const insAudit = db.prepare(`
        INSERT INTO audit_logs (id, actor_id, actor_username, action, target_user_id, target_username, detail, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const a of state.audit_logs) {
        insAudit.run(
          a.id as string,
          (a.actor_id as string | null) ?? null,
          (a.actor_username as string | null) ?? null,
          a.action as string,
          (a.target_user_id as string | null) ?? null,
          (a.target_username as string | null) ?? null,
          (a.detail as string | null) ?? null,
          a.created_at as string
        );
      }

      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  async function hydrateFromStore(): Promise<void> {
    if (store.kind !== 'gcs') return;
    const raw = await store.getText(DB_STATE_KEY);
    if (!raw) {
      // First boot with empty bucket: persist initial settings/seeded admin rows if present
      await flushToStore();
      return;
    }
    const parsed = JSON.parse(raw) as SerializedDbState;
    if (parsed && Array.isArray(parsed.users)) {
      applyState(parsed);
      lastSyncedTimestamp = parsed.updatedAt || Date.now();
    }
  }

  async function flushToStore(): Promise<void> {
    if (store.kind !== 'gcs') return;
    const state = dumpState();
    lastSyncedTimestamp = state.updatedAt;
    await store.putText(DB_STATE_KEY, JSON.stringify(state));
  }

  async function refreshIfStale(): Promise<void> {
    if (store.kind !== 'gcs') return;
    const raw = await store.getText(DB_STATE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as SerializedDbState;
    if (parsed && typeof parsed.updatedAt === 'number' && parsed.updatedAt > lastSyncedTimestamp) {
      applyState(parsed);
      lastSyncedTimestamp = parsed.updatedAt;
    }
  }

  return {
    hydrateFromStore,
    flushToStore,
    refreshIfStale,
  };
}
