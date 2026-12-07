import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './crypto';
import { DEFAULT_CELINE_CONFIG_LUA } from './luaConfig';

export type AccountRole = 'OWNER' | 'ADMIN' | 'MEMBER';
export type LicenseStatus = 'ACTIVE' | 'REVOKED' | 'EXPIRED';
export type HwidStatus = 'UNBOUND' | 'BOUND' | 'RESET';

export interface MemberPermissions {
  canViewDownloads: boolean;
  canSelfResetHwid: boolean;
}

export interface UserRow {
  id: string;
  username: string;
  username_lower: string;
  password_hash: string;
  role: AccountRole;
  is_banned: number;
  ban_reason: string | null;
  permissions_json: string;
  created_at: string;
  updated_at: string;
}

export interface LicenseRow {
  id: string;
  user_id: string;
  license_key: string;
  jnkie_key_id: string | null;
  status: LicenseStatus;
  tier_name: string | null;
  is_premium: number;
  hwid: string | null;
  hwid_status: HwidStatus;
  hwid_bound_at: string | null;
  expires_at: string | null;
  claimed_at: string;
  last_verified_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
}

export interface NotificationRow {
  id: string;
  user_id: string;
  title: string;
  detail: string;
  category: 'LICENSE' | 'SECURITY' | 'SYSTEM';
  is_read: number;
  created_at: string;
}

export type PostCategory = 'NEWS' | 'UPDATES';

export interface PostRow {
  id: string;
  category: PostCategory;
  title: string;
  body: string;
  author_id: string | null;
  author_username: string;
  created_at: string;
}

export interface PlatformSettings {
  registrationEnabled: boolean;
  requireHwidBinding: boolean;
  platformNotice: string;
  serviceLabel: string;
  discordUrl: string;
}

export interface ScriptConfigRow {
  user_id: string;
  source: string;
  version: number;
  sync_token: string;
  last_poll_ms: number | null;
  updated_at: string;
}

export interface SavedScriptConfigMeta {
  name: string;
  updatedAt: string;
}

export interface DeletedAccountRow {
  id: string;
  username: string;
  username_lower: string;
  password_hash: string;
  role: AccountRole;
  deleted_by: string | null;
  deleted_at: string;
}

export function createDatabase(dbPath?: string): DatabaseSync {
  let resolvedPath = dbPath ?? process.env.CELINE_DB_PATH;
  if (!resolvedPath) {
    if (process.env.VERCEL) {
      resolvedPath = path.resolve('/tmp', 'celine.db');
      const seedDbPath = path.resolve(process.cwd(), 'data', 'celine.db');
      if (!fs.existsSync(resolvedPath) && fs.existsSync(seedDbPath)) {
        try {
          fs.copyFileSync(seedDbPath, resolvedPath);
        } catch (copyErr) {
          console.error('Failed to copy bundled seed database to /tmp:', copyErr);
        }
      }
    } else {
      resolvedPath = path.resolve(process.cwd(), 'data', 'celine.db');
    }
  }

  if (resolvedPath !== ':memory:') {
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(resolvedPath);
  if (resolvedPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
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
      last_poll_ms INTEGER,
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
  `);

  seedDefaultSettings(db);
  provisionConfiguredPrivilegedAccounts(db);
  return db;
}

function seedDefaultSettings(db: DatabaseSync) {
  const now = new Date().toISOString();
  const defaults: Array<[string, string]> = [
    ['registration_enabled', 'true'],
    ['require_hwid_binding', 'true'],
    ['platform_notice', ''],
    ['service_label', 'CELINE Access Network'],
    ['discord_url', ''],
  ];
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO platform_settings (key, value, updated_at)
    VALUES (?, ?, ?)
  `);
  for (const [k, v] of defaults) {
    stmt.run(k, v, now);
  }
}

function envAccountSignature(role: 'OWNER' | 'ADMIN', username: string, password: string): string {
  return crypto.createHash('sha256').update(`${role}:${username}:${password}`).digest('hex');
}

function syncSinglePrivilegedFromEnv(
  db: DatabaseSync,
  role: 'OWNER' | 'ADMIN',
  username: string,
  plainPassword: string
) {
  const cleanPass = plainPassword.replace(/[\r\n]+$/, '');
  const sigKey = role === 'OWNER' ? 'env_sig_owner' : 'env_sig_admin';
  const nextSig = envAccountSignature(role, username, cleanPass);
  const existingUser = db.prepare('SELECT id FROM users WHERE role = ?').get(role) as { id: string } | undefined;
  const savedSigRow = db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(sigKey) as
    | { value: string }
    | undefined;

  // Only provision if account does not exist yet OR the configured env secret actually changed
  if (existingUser && savedSigRow?.value === nextSig) {
    return;
  }
  // If user already exists and had no saved signature yet (upgrading existing DB), record signature without clobbering UI changes
  if (existingUser && !savedSigRow) {
    db.prepare(`
      INSERT INTO platform_settings (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(sigKey, nextSig, new Date().toISOString());
    return;
  }

  upsertSinglePrivilegedAccount(db, role, username, cleanPass);
  db.prepare(`
    INSERT INTO platform_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(sigKey, nextSig, new Date().toISOString());
}

export function provisionConfiguredPrivilegedAccounts(db: DatabaseSync) {
  const ownerUser = process.env.OWNER_USERNAME?.trim();
  const ownerPass = process.env.OWNER_PASSWORD;
  const adminUser = process.env.ADMIN_USERNAME?.trim();
  const adminPass = process.env.ADMIN_PASSWORD;

  if (ownerUser && ownerPass) {
    syncSinglePrivilegedFromEnv(db, 'OWNER', ownerUser, ownerPass);
  }
  if (adminUser && adminPass) {
    syncSinglePrivilegedFromEnv(db, 'ADMIN', adminUser, adminPass);
  }
}

export function upsertSinglePrivilegedAccount(
  db: DatabaseSync,
  role: 'OWNER' | 'ADMIN',
  username: string,
  plainPassword: string
): UserRow {
  const now = new Date().toISOString();
  const usernameLower = username.trim().toLowerCase();
  const passwordHash = hashPassword(plainPassword);
  const existing = db.prepare('SELECT * FROM users WHERE role = ?').get(role) as UserRow | undefined;

  if (existing) {
    db.prepare(`
      UPDATE users
      SET username = ?, username_lower = ?, password_hash = ?, is_banned = 0, ban_reason = NULL, updated_at = ?
      WHERE id = ?
    `).run(username.trim(), usernameLower, passwordHash, now, existing.id);
    return db.prepare('SELECT * FROM users WHERE id = ?').get(existing.id) as unknown as UserRow;
  }

  const id = crypto.randomUUID();
  const permissions = JSON.stringify({ canViewDownloads: true, canSelfResetHwid: true });
  clearDeletedAccountUsername(db, usernameLower);
  db.prepare(`
    INSERT INTO users (id, username, username_lower, password_hash, role, is_banned, ban_reason, permissions_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?, ?)
  `).run(id, username.trim(), usernameLower, passwordHash, role, permissions, now, now);

  addNotification(
    db,
    id,
    `${role} account provisioned`,
    `Server-side ${role.toLowerCase()} authority initialized for ${username.trim()}.`,
    'SECURITY'
  );

  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow;
}

export function getPlatformSettings(db: DatabaseSync): PlatformSettings {
  const rows = db.prepare('SELECT key, value FROM platform_settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    registrationEnabled: map.get('registration_enabled') !== 'false',
    requireHwidBinding: map.get('require_hwid_binding') !== 'false',
    platformNotice: map.get('platform_notice') ?? '',
    serviceLabel: map.get('service_label') ?? 'CELINE Access Network',
    discordUrl: map.get('discord_url') ?? '',
  };
}

export function updatePlatformSettings(
  db: DatabaseSync,
  patch: Partial<PlatformSettings>
): PlatformSettings {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO platform_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `);
  if (typeof patch.registrationEnabled === 'boolean') {
    stmt.run('registration_enabled', String(patch.registrationEnabled), now);
  }
  if (typeof patch.requireHwidBinding === 'boolean') {
    stmt.run('require_hwid_binding', String(patch.requireHwidBinding), now);
  }
  if (typeof patch.platformNotice === 'string') {
    stmt.run('platform_notice', patch.platformNotice.slice(0, 240), now);
  }
  if (typeof patch.serviceLabel === 'string' && patch.serviceLabel.trim()) {
    stmt.run('service_label', patch.serviceLabel.trim().slice(0, 80), now);
  }
  if (typeof patch.discordUrl === 'string') {
    stmt.run('discord_url', patch.discordUrl.trim().slice(0, 300), now);
  }
  return getPlatformSettings(db);
}

export function listPosts(db: DatabaseSync): PostRow[] {
  return db.prepare('SELECT * FROM posts ORDER BY created_at DESC LIMIT 100').all() as unknown as PostRow[];
}

export function createPost(
  db: DatabaseSync,
  entry: { category: PostCategory; title: string; body: string; authorId: string; authorUsername: string }
): PostRow {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO posts (id, category, title, body, author_id, author_username, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, entry.category, entry.title, entry.body, entry.authorId, entry.authorUsername, now);
  return db.prepare('SELECT * FROM posts WHERE id = ?').get(id) as unknown as PostRow;
}

export function deletePost(db: DatabaseSync, postId: string): PostRow | null {
  const existing = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId) as PostRow | undefined;
  if (!existing) return null;
  db.prepare('DELETE FROM posts WHERE id = ?').run(postId);
  return existing;
}

export function addNotification(
  db: DatabaseSync,
  userId: string,
  title: string,
  detail: string,
  category: 'LICENSE' | 'SECURITY' | 'SYSTEM'
) {
  db.prepare(`
    INSERT INTO notifications (id, user_id, title, detail, category, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `).run(crypto.randomUUID(), userId, title, detail, category, new Date().toISOString());
}

export function addAuditLog(
  db: DatabaseSync,
  entry: {
    actorId?: string | null;
    actorUsername?: string | null;
    action: string;
    targetUserId?: string | null;
    targetUsername?: string | null;
    detail?: string | null;
  }
) {
  db.prepare(`
    INSERT INTO audit_logs (id, actor_id, actor_username, action, target_user_id, target_username, detail, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    entry.actorId ?? null,
    entry.actorUsername ?? null,
    entry.action,
    entry.targetUserId ?? null,
    entry.targetUsername ?? null,
    entry.detail ?? null,
    new Date().toISOString()
  );
}

export function parsePermissions(raw: string): MemberPermissions {
  try {
    const parsed = JSON.parse(raw);
    return {
      canViewDownloads: parsed?.canViewDownloads !== false,
      canSelfResetHwid: parsed?.canSelfResetHwid === true,
    };
  } catch {
    return { canViewDownloads: true, canSelfResetHwid: false };
  }
}

export function getOrCreateScriptConfig(db: DatabaseSync, userId: string): ScriptConfigRow {
  const existing = db
    .prepare('SELECT * FROM script_configs WHERE user_id = ?')
    .get(userId) as ScriptConfigRow | undefined;
  if (existing) {
    return existing;
  }

  const now = new Date().toISOString();
  const syncToken = crypto.randomBytes(24).toString('hex');
  db.prepare(`
    INSERT INTO script_configs (user_id, source, version, sync_token, last_poll_ms, updated_at)
    VALUES (?, ?, 1, ?, NULL, ?)
  `).run(userId, DEFAULT_CELINE_CONFIG_LUA, syncToken, now);

  return db.prepare('SELECT * FROM script_configs WHERE user_id = ?').get(userId) as unknown as ScriptConfigRow;
}

export function applyScriptConfig(db: DatabaseSync, userId: string, source: string): ScriptConfigRow {
  getOrCreateScriptConfig(db, userId);
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE script_configs
    SET source = ?, version = version + 1, updated_at = ?
    WHERE user_id = ?
  `).run(source, now, userId);
  return db.prepare('SELECT * FROM script_configs WHERE user_id = ?').get(userId) as unknown as ScriptConfigRow;
}

export function resetScriptConfig(db: DatabaseSync, userId: string): ScriptConfigRow {
  return applyScriptConfig(db, userId, DEFAULT_CELINE_CONFIG_LUA);
}

export function recordScriptPoll(db: DatabaseSync, userId: string, pollMs = Date.now()): ScriptConfigRow {
  getOrCreateScriptConfig(db, userId);
  db.prepare('UPDATE script_configs SET last_poll_ms = ? WHERE user_id = ?').run(pollMs, userId);
  return db.prepare('SELECT * FROM script_configs WHERE user_id = ?').get(userId) as unknown as ScriptConfigRow;
}

export function listSavedScriptConfigs(db: DatabaseSync, userId: string): SavedScriptConfigMeta[] {
  const rows = db
    .prepare('SELECT name, updated_at FROM saved_script_configs WHERE user_id = ? ORDER BY updated_at DESC')
    .all(userId) as Array<{ name: string; updated_at: string }>;
  return rows.map((r) => ({ name: r.name, updatedAt: r.updated_at }));
}

export function saveNamedScriptConfig(
  db: DatabaseSync,
  userId: string,
  name: string,
  source: string
): SavedScriptConfigMeta {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO saved_script_configs (id, user_id, name, source, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, name) DO UPDATE SET source = excluded.source, updated_at = excluded.updated_at
  `).run(crypto.randomUUID(), userId, name, source, now);
  return { name, updatedAt: now };
}

export function loadNamedScriptConfig(
  db: DatabaseSync,
  userId: string,
  name: string
): ScriptConfigRow | null {
  const saved = db
    .prepare('SELECT source FROM saved_script_configs WHERE user_id = ? AND name = ?')
    .get(userId, name) as { source: string } | undefined;
  if (!saved) {
    return null;
  }
  return applyScriptConfig(db, userId, saved.source);
}

export function deleteNamedScriptConfig(db: DatabaseSync, userId: string, name: string): boolean {
  const res = db
    .prepare('DELETE FROM saved_script_configs WHERE user_id = ? AND name = ?')
    .run(userId, name);
  return Number(res.changes ?? 0) > 0;
}

export function findUserBySyncToken(db: DatabaseSync, syncToken: string): UserRow | undefined {
  return db
    .prepare(`
      SELECT u.*
      FROM script_configs sc
      INNER JOIN users u ON u.id = sc.user_id
      WHERE sc.sync_token = ?
    `)
    .get(syncToken) as UserRow | undefined;
}

export function clearDeletedAccountUsername(db: DatabaseSync, usernameLower: string) {
  db.prepare('DELETE FROM deleted_accounts WHERE username_lower = ?').run(usernameLower);
}

export function findDeletedAccountByUsername(
  db: DatabaseSync,
  usernameLower: string
): DeletedAccountRow | undefined {
  return db
    .prepare('SELECT * FROM deleted_accounts WHERE username_lower = ?')
    .get(usernameLower) as DeletedAccountRow | undefined;
}

export function recordDeletedAccountAndRemoveUser(
  db: DatabaseSync,
  target: UserRow,
  deletedBy: string
) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO deleted_accounts (id, username, username_lower, password_hash, role, deleted_by, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(username_lower) DO UPDATE SET
      id = excluded.id,
      username = excluded.username,
      password_hash = excluded.password_hash,
      role = excluded.role,
      deleted_by = excluded.deleted_by,
      deleted_at = excluded.deleted_at
  `).run(target.id, target.username, target.username_lower, target.password_hash, target.role, deletedBy, now);

  db.prepare('DELETE FROM users WHERE id = ?').run(target.id);
}

