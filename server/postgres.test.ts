import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  resolvePostgresUrl,
  createPostgresObjectStore,
  createPostgresDbSync,
} from './postgres';
import { createDatabase } from './db';

test('resolvePostgresUrl resolves POSTGRES_URL and DATABASE_URL cleanly', () => {
  const origPg = process.env.POSTGRES_URL;
  const origDb = process.env.DATABASE_URL;

  try {
    delete process.env.POSTGRES_URL;
    delete process.env.DATABASE_URL;
    delete process.env.CELINE_POSTGRES_URL;
    assert.equal(resolvePostgresUrl(), null);

    process.env.POSTGRES_URL = 'postgres://user:pass@host:5432/celine_prod?sslmode=require';
    assert.equal(
      resolvePostgresUrl(),
      'postgres://user:pass@host:5432/celine_prod?sslmode=require'
    );

    delete process.env.POSTGRES_URL;
    process.env.DATABASE_URL = 'postgres://default:secret@ep-cool-db.us-east-1.postgres.vercel-storage.com:5432/verceldb';
    assert.equal(
      resolvePostgresUrl(),
      'postgres://default:secret@ep-cool-db.us-east-1.postgres.vercel-storage.com:5432/verceldb'
    );
  } finally {
    process.env.POSTGRES_URL = origPg;
    process.env.DATABASE_URL = origDb;
  }
});

test('createPostgresObjectStore performs CRUD against mock Postgres client', async () => {
  const objectsTable = new Map<string, { content: string; updated_at: Date }>();

  const mockPool = {
    async query(sql: string, params: any[] = []) {
      if (sql.includes('SELECT content FROM celine_object_store WHERE key = $1')) {
        const row = objectsTable.get(params[0]);
        return { rows: row ? [{ content: row.content }] : [] };
      }
      if (sql.includes('INSERT INTO celine_object_store')) {
        objectsTable.set(params[0], { content: params[1], updated_at: new Date() });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('DELETE FROM celine_object_store WHERE key = $1')) {
        objectsTable.delete(params[0]);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("DELETE FROM celine_object_store WHERE key LIKE $1 || '%'")) {
        const prefix = params[0];
        for (const k of Array.from(objectsTable.keys())) {
          if (k.startsWith(prefix)) objectsTable.delete(k);
        }
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("SELECT key, updated_at FROM celine_object_store WHERE key LIKE $1 || '%'")) {
        const prefix = params[0];
        const matched = Array.from(objectsTable.entries())
          .filter(([k]) => k.startsWith(prefix))
          .map(([key, val]) => ({ key, updated_at: val.updated_at.toISOString() }));
        return { rows: matched };
      }
      return { rows: [] };
    },
  } as any;

  const store = createPostgresObjectStore(mockPool);
  assert.equal(store.kind, 'postgres');

  // 1. Initial get should be null
  assert.equal(await store.getText('default.lua'), null);

  // 2. Put text
  await store.putText('default.lua', 'return { Keybinds = {} }');
  assert.equal(await store.getText('default.lua'), 'return { Keybinds = {} }');

  // 3. User versions
  await store.putText('users/test/current.lua', 'config v1');
  await store.putText('users/test/versions/1.lua', 'config v1');
  const listed = await store.listObjects('users/test/');
  assert.equal(listed.length, 2);

  // 4. Delete prefix
  await store.deletePrefix('users/test/');
  const afterDelete = await store.listObjects('users/test/');
  assert.equal(afterDelete.length, 0);

  // default.lua still exists
  assert.equal(await store.getText('default.lua'), 'return { Keybinds = {} }');
});

test('createPostgresDbSync synchronizes SQLite database to and from Postgres mock', async () => {
  const db = createDatabase(':memory:');
  const pgState = {
    users: [
      {
        id: 'u-1',
        username: 'owner',
        username_lower: 'owner',
        password_hash: 'hash-owner',
        role: 'OWNER',
        is_banned: 0,
        ban_reason: null,
        permissions_json: '{"canViewDownloads":true,"canSelfResetHwid":true}',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      {
        id: 'u-2',
        username: 'member1',
        username_lower: 'member1',
        password_hash: 'hash-member',
        role: 'MEMBER',
        is_banned: 0,
        ban_reason: null,
        permissions_json: '{"canViewDownloads":true,"canSelfResetHwid":false}',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
    licenses: [
      {
        id: 'l-1',
        user_id: 'u-2',
        license_key: 'KEY-ABC-123',
        jnkie_key_id: 'jnkie-1',
        status: 'ACTIVE',
        tier_name: 'Premium',
        is_premium: 1,
        hwid: 'HWID-XYZ',
        hwid_status: 'BOUND',
        hwid_bound_at: new Date().toISOString(),
        expires_at: null,
        claimed_at: new Date().toISOString(),
        last_verified_at: new Date().toISOString(),
        revoked_at: null,
        revoked_by: null,
      },
    ],
    sessions: [] as any[],
    notifications: [] as any[],
    platform_settings: [{ key: 'service_label', value: 'CELINE Production', updated_at: new Date().toISOString() }],
    posts: [] as any[],
    deleted_accounts: [] as any[],
    audit_logs: [] as any[],
    meta_ts: Date.now(),
  };

  const mockClient = {
    async query(sql: string, params: any[] = []) {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return { rows: [] };
      }
      if (sql.includes("SELECT updated_at FROM celine_db_meta WHERE key = 'db_state'")) {
        return { rows: [{ updated_at: pgState.meta_ts }] };
      }
      if (sql.includes('SELECT * FROM users')) return { rows: pgState.users };
      if (sql.includes('SELECT * FROM licenses')) return { rows: pgState.licenses };
      if (sql.includes('SELECT * FROM sessions')) return { rows: pgState.sessions };
      if (sql.includes('SELECT * FROM notifications')) return { rows: pgState.notifications };
      if (sql.includes('SELECT * FROM platform_settings')) return { rows: pgState.platform_settings };
      if (sql.includes('SELECT * FROM posts')) return { rows: pgState.posts };
      if (sql.includes('SELECT * FROM deleted_accounts')) return { rows: pgState.deleted_accounts };
      if (sql.includes('SELECT * FROM audit_logs')) return { rows: pgState.audit_logs };
      if (sql.includes('INSERT INTO celine_db_meta')) {
        pgState.meta_ts = params[0];
        return { rows: [] };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {},
  };

  const mockPool = {
    async connect() {
      return mockClient;
    },
    async query(sql: string, params: any[] = []) {
      return mockClient.query(sql, params);
    },
  } as any;

  const dbSync = createPostgresDbSync(db, mockPool);

  // 1. Hydrate from Postgres
  await dbSync.hydrateFromStore();

  const user1 = db.prepare('SELECT * FROM users WHERE id = ?').get('u-1') as any;
  assert.ok(user1);
  assert.equal(user1.username, 'owner');
  assert.equal(user1.role, 'OWNER');

  const lic = db.prepare('SELECT * FROM licenses WHERE user_id = ?').get('u-2') as any;
  assert.ok(lic);
  assert.equal(lic.license_key, 'KEY-ABC-123');
  assert.equal(lic.hwid, 'HWID-XYZ');

  // 2. Add user in SQLite and flush to Postgres
  db.prepare(`
    INSERT INTO users (id, username, username_lower, password_hash, role, is_banned, ban_reason, permissions_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, NULL, '{}', ?, ?)
  `).run('u-3', 'newuser', 'newuser', 'hash-new', 'MEMBER', new Date().toISOString(), new Date().toISOString());

  await dbSync.flushToStore();

  // 3. Stale check
  await dbSync.refreshIfStale();
  assert.ok(db.prepare('SELECT * FROM users WHERE id = ?').get('u-3'));
});
