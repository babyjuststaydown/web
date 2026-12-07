import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createDatabase, upsertSinglePrivilegedAccount } from './db';
import { createApiApp } from './app';
import { createJnkieClient, type JnkieKeyRecord } from './jnkie';
import { DEFAULT_CELINE_CONFIG_LUA, validateLuaConfig } from './luaConfig';
import { createUserConfigStore, hashConfigIdentityKey } from './userConfigStore';
import { createGameStatusStore } from './gameStatusStore';
import { createGalleryStore } from './galleryStore';
import { createDbStateSync } from './dbSync';
import type { ListedObject, ObjectStore } from './objectStore';

interface TestHarness {
  baseUrl: string;
  configDir: string;
  close: () => Promise<void>;
  jnkieCalls: Array<{ method: string; url: string; body?: unknown }>;
  seedJnkieKey: (record: JnkieKeyRecord) => void;
}

async function createTestHarness(
  options: { preProvisionEnv?: boolean; authRateLimitMax?: number; objectStore?: ObjectStore } = {}
): Promise<TestHarness> {
  const keysStore = new Map<string, JnkieKeyRecord>();
  const jnkieCalls: Array<{ method: string; url: string; body?: unknown }> = [];
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'celine-cfg-'));
  const effectiveStore = options.objectStore;
  const configStore = createUserConfigStore(effectiveStore ?? configDir);

  // Local HTTP server simulating https://api.jnkie.com/api/v2 documented endpoints
  const jnkieServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const parsedBody = rawBody ? JSON.parse(rawBody) : undefined;
      jnkieCalls.push({ method: req.method || 'GET', url: req.url || '/', body: parsedBody });

      if (req.headers.authorization !== 'Bearer test-jnkie-secret') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }

      const urlPath = (req.url || '/').split('?')[0];
      const resetMatch = urlPath.match(/^\/keys\/([^/]+)\/reset-hwid$/);
      if (req.method === 'POST' && resetMatch) {
        const idOrKey = decodeURIComponent(resetMatch[1]);
        const record = findRecord(idOrKey);
        if (!record) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Not found' }));
          return;
        }
        record.keys_hwid = [];
        record.hwids = [];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, message: 'HWIDs reset' }));
        return;
      }

      const keyMatch = urlPath.match(/^\/keys\/([^/]+)$/);
      if (keyMatch) {
        const idOrKey = decodeURIComponent(keyMatch[1]);
        const record = findRecord(idOrKey);
        if (!record) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Key not found' }));
          return;
        }
        if (req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ key: record }));
          return;
        }
        if (req.method === 'PUT') {
          if (typeof parsedBody?.is_invalidated === 'boolean') {
            record.is_invalidated = parsedBody.is_invalidated;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, message: 'Key updated' }));
          return;
        }
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unknown endpoint' }));
    });
  });

  function findRecord(idOrKey: string): JnkieKeyRecord | undefined {
    for (const rec of keysStore.values()) {
      if (rec.key_value === idOrKey || String(rec.id) === idOrKey) {
        return rec;
      }
    }
    return undefined;
  }

  await new Promise<void>((resolve) => jnkieServer.listen(0, '127.0.0.1', resolve));
  const jnkiePort = (jnkieServer.address() as AddressInfo).port;

  const db = createDatabase(':memory:');
  if (options.preProvisionEnv !== false) {
    upsertSinglePrivilegedAccount(db, 'OWNER', 'celine_owner', 'OwnerPass!2026');
    upsertSinglePrivilegedAccount(db, 'ADMIN', 'celine_admin', 'AdminPass!2026');
  }

  const jnkieClient = createJnkieClient({
    apiKey: 'test-jnkie-secret',
    baseUrl: `http://127.0.0.1:${jnkiePort}`,
  });

  const gameStatusStore = createGameStatusStore(effectiveStore ?? configDir);
  const galleryStore = createGalleryStore(effectiveStore ?? configDir);
  const app = createApiApp({
    db,
    jnkieClient,
    objectStore: effectiveStore,
    configStore,
    gameStatusStore,
    galleryStore,
    authRateLimitMax: options.authRateLimitMax ?? 100,
  });
  const appServer = http.createServer(app);
  await new Promise<void>((resolve) => appServer.listen(0, '127.0.0.1', resolve));
  const appPort = (appServer.address() as AddressInfo).port;

  return {
    baseUrl: `http://127.0.0.1:${appPort}`,
    configDir,
    jnkieCalls,
    seedJnkieKey: (record) => {
      keysStore.set(record.key_value, record);
    },
    close: async () => {
      await new Promise<void>((resolve) => appServer.close(() => resolve()));
      await new Promise<void>((resolve) => jnkieServer.close(() => resolve()));
      db.close();
      fs.rmSync(configDir, { recursive: true, force: true });
    },
  };
}

async function api(baseUrl: string, pathUrl: string, init: RequestInit = {}, token?: string) {
  const res = await fetch(`${baseUrl}${pathUrl}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers || {}),
    },
  });
  const data = (await res.json()) as Record<string, any>;
  return { status: res.status, data, setCookie: res.headers.get('set-cookie') || '' };
}

test('Full CELINE security, JNKIE verification, RBAC, and lifecycle suite', async () => {
  const harness = await createTestHarness();
  try {
    // Seed JNKIE keys
    harness.seedJnkieKey({
      id: 101,
      key_value: 'CELINE-VALID-001',
      is_premium: true,
      is_invalidated: false,
      expires_at: new Date(Date.now() + 86400_000).toISOString(),
      keys_hwid: ['HWID-DEVICE-ALPHA'],
    });
    harness.seedJnkieKey({
      id: 102,
      key_value: 'CELINE-REVOKED-002',
      is_premium: false,
      is_invalidated: true,
      expires_at: null,
      keys_hwid: [],
    });
    harness.seedJnkieKey({
      id: 103,
      key_value: 'CELINE-EXPIRED-003',
      is_premium: false,
      is_invalidated: false,
      expires_at: new Date(Date.now() - 60_000).toISOString(),
      keys_hwid: [],
    });

    // 1. Owner login
    const ownerLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'celine_owner', password: 'OwnerPass!2026' }),
    });
    assert.equal(ownerLogin.status, 200);
    assert.equal(ownerLogin.data.user.role, 'OWNER');
    const ownerToken = ownerLogin.data.token as string;

    // 2. Admin login
    const adminLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'celine_admin', password: 'AdminPass!2026' }),
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'ADMIN');
    const adminToken = adminLogin.data.token as string;

    // 5. Registration with invalid / revoked / expired keys must fail & not create account
    const invalidReg = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username: 'ghost_user', password: 'MemberPass!1', licenseKey: 'FAKE-NONEXISTENT-999' }),
    });
    assert.equal(invalidReg.status, 400);
    assert.equal(invalidReg.data.error, 'Invalid key');

    const revokedReg = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username: 'ghost_user', password: 'MemberPass!1', licenseKey: 'CELINE-REVOKED-002' }),
    });
    assert.equal(revokedReg.status, 403);
    assert.equal(revokedReg.data.error, 'Invalid key');

    const expiredReg = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username: 'ghost_user', password: 'MemberPass!1', licenseKey: 'CELINE-EXPIRED-003' }),
    });
    assert.equal(expiredReg.status, 403);

    // Extra role injection field rejected
    const roleInject = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: 'hacker_user',
        password: 'MemberPass!1',
        licenseKey: 'CELINE-VALID-001',
        role: 'OWNER',
      }),
    });
    assert.equal(roleInject.status, 400);

    // 4. Registration with valid unused JNKIE key succeeds
    const validReg = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: 'member_one',
        password: 'MemberPass!1',
        licenseKey: 'CELINE-VALID-001',
      }),
    });
    assert.equal(validReg.status, 201);
    assert.equal(validReg.data.user.role, 'MEMBER');
    assert.equal(validReg.data.license.licenseKey, 'CELINE-VALID-001');
    assert.equal(validReg.data.license.hwid, 'HWID-DEVICE-ALPHA');
    const memberId = validReg.data.user.id as string;

    // 6. Registration with already-claimed key rejected with exact error message
    const claimedReg = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: 'member_two',
        password: 'MemberPass!2',
        licenseKey: 'CELINE-VALID-001',
      }),
    });
    assert.equal(claimedReg.status, 409);
    assert.equal(claimedReg.data.error, 'error: Key already in use!');

    // 7. Duplicate username rejected (case-insensitive)
    harness.seedJnkieKey({
      id: 104,
      key_value: 'CELINE-VALID-004',
      is_premium: false,
      is_invalidated: false,
      expires_at: null,
      keys_hwid: [],
    });
    const dupUserReg = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: 'MEMBER_ONE',
        password: 'MemberPass!3',
        licenseKey: 'CELINE-VALID-004',
      }),
    });
    assert.equal(dupUserReg.status, 409);

    // 3. Member login
    const memberLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'member_one', password: 'MemberPass!1' }),
    });
    assert.equal(memberLogin.status, 200);
    assert.equal(memberLogin.data.user.role, 'MEMBER');
    let memberToken = memberLogin.data.token as string;

    // 8. Member dashboard permissions (own /me ok, admin & owner routes forbidden)
    const memberMe = await api(harness.baseUrl, '/api/auth/me', { method: 'GET' }, memberToken);
    assert.equal(memberMe.status, 200);
    assert.equal(memberMe.data.license.licenseKey, 'CELINE-VALID-001');

    const memberToAdmin = await api(harness.baseUrl, '/api/admin/members', { method: 'GET' }, memberToken);
    assert.equal(memberToAdmin.status, 403);

    const memberToOwner = await api(harness.baseUrl, '/api/owner/overview', { method: 'GET' }, memberToken);
    assert.equal(memberToOwner.status, 403);

    // 9. Admin dashboard permissions (view/search members ok, owner routes & owner target forbidden)
    const adminList = await api(harness.baseUrl, '/api/admin/members?search=member_one', { method: 'GET' }, adminToken);
    assert.equal(adminList.status, 200);
    assert.equal(adminList.data.members.length, 1);

    const adminToOwner = await api(harness.baseUrl, '/api/owner/overview', { method: 'GET' }, adminToken);
    assert.equal(adminToOwner.status, 403);

    const ownerId = ownerLogin.data.user.id as string;
    const adminBanOwner = await api(
      harness.baseUrl,
      `/api/admin/members/${ownerId}/ban`,
      { method: 'POST', body: JSON.stringify({ reason: 'Attempt override' }) },
      adminToken
    );
    assert.equal(adminBanOwner.status, 403);

    // 10. Owner dashboard permissions (overview, permissions, settings, admin rotation)
    const ownerOverview = await api(harness.baseUrl, '/api/owner/overview', { method: 'GET' }, ownerToken);
    assert.equal(ownerOverview.status, 200);
    assert.equal(ownerOverview.data.accounts.length, 3);

    const ownerUpdatePerms = await api(
      harness.baseUrl,
      `/api/owner/users/${memberId}/permissions`,
      { method: 'PATCH', body: JSON.stringify({ canSelfResetHwid: true }) },
      ownerToken
    );
    assert.equal(ownerUpdatePerms.status, 200);
    assert.equal(ownerUpdatePerms.data.user.permissions.canSelfResetHwid, true);

    const ownerUpdateSettings = await api(
      harness.baseUrl,
      '/api/owner/settings',
      { method: 'PUT', body: JSON.stringify({ platformNotice: 'Maintenance window at 02:00 UTC' }) },
      ownerToken
    );
    assert.equal(ownerUpdateSettings.status, 200);
    assert.equal(ownerUpdateSettings.data.settings.platformNotice, 'Maintenance window at 02:00 UTC');

    // 12. HWID reset (syncs with JNKIE POST /keys/{keyId}/reset-hwid)
    const resetHwid = await api(
      harness.baseUrl,
      `/api/admin/members/${memberId}/reset-hwid`,
      { method: 'POST' },
      adminToken
    );
    assert.equal(resetHwid.status, 200);
    assert.equal(resetHwid.data.license.hwid, null);
    assert.equal(resetHwid.data.license.hwidStatus, 'RESET');
    assert.equal(resetHwid.data.jnkieSynced, true);
    assert.ok(harness.jnkieCalls.some((c) => c.method === 'POST' && c.url === '/keys/101/reset-hwid'));

    // 13. Ban and unban functionality (revokes existing sessions & blocks login)
    const banRes = await api(
      harness.baseUrl,
      `/api/admin/members/${memberId}/ban`,
      { method: 'POST', body: JSON.stringify({ reason: 'Rule violation' }) },
      adminToken
    );
    assert.equal(banRes.status, 200);
    assert.equal(banRes.data.user.isBanned, true);

    const bannedTokenUse = await api(harness.baseUrl, '/api/auth/me', { method: 'GET' }, memberToken);
    assert.equal(bannedTokenUse.status, 401);

    const bannedLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'member_one', password: 'MemberPass!1' }),
    });
    assert.equal(bannedLogin.status, 403);

    const unbanRes = await api(
      harness.baseUrl,
      `/api/admin/members/${memberId}/unban`,
      { method: 'POST' },
      adminToken
    );
    assert.equal(unbanRes.status, 200);
    assert.equal(unbanRes.data.user.isBanned, false);

    const unbannedLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'member_one', password: 'MemberPass!1' }),
    });
    assert.equal(unbannedLogin.status, 200);
    memberToken = unbannedLogin.data.token as string;

    // 11. License revocation (syncs with JNKIE PUT /keys/{keyId} is_invalidated: true)
    const revokeRes = await api(
      harness.baseUrl,
      `/api/admin/members/${memberId}/revoke-license`,
      { method: 'POST' },
      adminToken
    );
    assert.equal(revokeRes.status, 200);
    assert.equal(revokeRes.data.license.status, 'REVOKED');
    assert.equal(revokeRes.data.jnkieSynced, true);
    assert.ok(harness.jnkieCalls.some((c) => c.method === 'PUT' && c.url === '/keys/101'));
  } finally {
    await harness.close();
  }
});

test('Bootstrap enforces strictly single OWNER and single ADMIN', async () => {
  const harness = await createTestHarness({ preProvisionEnv: false });
  try {
    const boot1 = await api(harness.baseUrl, '/api/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify({
        ownerUsername: 'root_owner',
        ownerPassword: 'OwnerSecret!99',
        adminUsername: 'mod_admin',
        adminPassword: 'AdminSecret!99',
      }),
    });
    assert.equal(boot1.status, 201);

    const boot2 = await api(harness.baseUrl, '/api/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify({
        ownerUsername: 'second_owner',
        ownerPassword: 'OwnerSecret!99',
        adminUsername: 'second_admin',
        adminPassword: 'AdminSecret!99',
      }),
    });
    assert.equal(boot2.status, 409);
  } finally {
    await harness.close();
  }
});

test('Owner can create/delete News & Updates posts and update Discord link; non-owners are blocked', async () => {
  const harness = await createTestHarness();
  try {
    harness.seedJnkieKey({
      id: 201,
      key_value: 'CELINE-NEWS-TEST-201',
      is_invalidated: false,
      expires_at: null,
      used_at: null,
      one_time_use: false,
      is_premium: false,
      hwids: [],
      keys_hwid: [],
    });

    const reg = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username: 'post_member', password: 'Password!123', licenseKey: 'CELINE-NEWS-TEST-201' }),
    });
    assert.equal(reg.status, 201);
    const memberToken = reg.data.token as string;

    const ownerLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'celine_owner', password: 'OwnerPass!2026' }),
    });
    assert.equal(ownerLogin.status, 200);
    const ownerToken = ownerLogin.data.token as string;

    const adminLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'celine_admin', password: 'AdminPass!2026' }),
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token as string;

    // Member & Admin cannot create posts
    const memberPostAttempt = await api(
      harness.baseUrl,
      '/api/owner/posts',
      { method: 'POST', body: JSON.stringify({ category: 'NEWS', title: 'Hijack', body: 'Nope' }) },
      memberToken
    );
    assert.equal(memberPostAttempt.status, 403);

    const adminPostAttempt = await api(
      harness.baseUrl,
      '/api/owner/posts',
      { method: 'POST', body: JSON.stringify({ category: 'UPDATES', title: 'Admin post', body: 'Nope' }) },
      adminToken
    );
    assert.equal(adminPostAttempt.status, 403);

    // Owner posts under NEWS and UPDATES
    const newsPost = await api(
      harness.baseUrl,
      '/api/owner/posts',
      { method: 'POST', body: JSON.stringify({ category: 'NEWS', title: 'Launch Notice', body: 'Welcome to CELINE.' }) },
      ownerToken
    );
    assert.equal(newsPost.status, 201);
    const newsId = newsPost.data.post.id as string;

    const updatePost = await api(
      harness.baseUrl,
      '/api/owner/posts',
      { method: 'POST', body: JSON.stringify({ category: 'UPDATES', title: 'v2.1', body: 'Added patch.' }) },
      ownerToken
    );
    assert.equal(updatePost.status, 201);
    const updateId = updatePost.data.post.id as string;

    const pub1 = await api(harness.baseUrl, '/api/public/status');
    assert.equal(pub1.status, 200);
    assert.equal((pub1.data.posts as unknown[]).length, 2);

    // Member cannot delete post
    const memberDel = await api(harness.baseUrl, `/api/owner/posts/${newsId}`, { method: 'DELETE' }, memberToken);
    assert.equal(memberDel.status, 403);

    // Owner deletes both posts
    const del1 = await api(harness.baseUrl, `/api/owner/posts/${newsId}`, { method: 'DELETE' }, ownerToken);
    assert.equal(del1.status, 200);
    const del2 = await api(harness.baseUrl, `/api/owner/posts/${updateId}`, { method: 'DELETE' }, ownerToken);
    assert.equal(del2.status, 200);

    const pub2 = await api(harness.baseUrl, '/api/public/status');
    assert.equal((pub2.data.posts as unknown[]).length, 0);

    // Discord URL validation & persistence
    const badDiscord = await api(
      harness.baseUrl,
      '/api/owner/settings',
      { method: 'PUT', body: JSON.stringify({ discordUrl: 'javascript:alert(1)' }) },
      ownerToken
    );
    assert.equal(badDiscord.status, 400);

    const goodDiscord = await api(
      harness.baseUrl,
      '/api/owner/settings',
      { method: 'PUT', body: JSON.stringify({ discordUrl: 'https://discord.gg/celine' }) },
      ownerToken
    );
    assert.equal(goodDiscord.status, 200);
    assert.equal(goodDiscord.data.settings.discordUrl, 'https://discord.gg/celine');

    const pub3 = await api(harness.baseUrl, '/api/public/status');
    assert.equal(pub3.data.settings.discordUrl, 'https://discord.gg/celine');
  } finally {
    await harness.close();
  }
});

test('UI password changes persist across server restarts even when env credentials exist', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'celine-persist-'));
  const dbPath = path.join(tempDir, 'test.db');
  const prevOwnerUser = process.env.OWNER_USERNAME;
  const prevOwnerPass = process.env.OWNER_PASSWORD;
  const prevAdminUser = process.env.ADMIN_USERNAME;
  const prevAdminPass = process.env.ADMIN_PASSWORD;

  try {
    process.env.OWNER_USERNAME = 'env_owner';
    process.env.OWNER_PASSWORD = 'InitialEnvPass!1';
    process.env.ADMIN_USERNAME = 'env_admin';
    process.env.ADMIN_PASSWORD = 'InitialAdminPass!1';

    const restartConfigStore = createUserConfigStore(path.join(tempDir, 'config'));
    const db1 = createDatabase(dbPath);
    const app1 = createApiApp({
      db: db1,
      jnkieClient: createJnkieClient({ apiKey: '' }),
      configStore: restartConfigStore,
    });
    const server1 = http.createServer(app1);
    await new Promise<void>((resolve) => server1.listen(0, '127.0.0.1', resolve));
    const url1 = `http://127.0.0.1:${(server1.address() as AddressInfo).port}`;

    const login1 = await api(url1, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'env_owner', password: 'InitialEnvPass!1' }),
    });
    assert.equal(login1.status, 200);
    const token1 = login1.data.token as string;

    const pwChange = await api(
      url1,
      '/api/member/password',
      { method: 'POST', body: JSON.stringify({ currentPassword: 'InitialEnvPass!1', newPassword: 'ChangedByOwner!99' }) },
      token1
    );
    assert.equal(pwChange.status, 200);

    await new Promise<void>((resolve) => server1.close(() => resolve()));
    db1.close();

    // Restart DB with same env vars: changed password MUST remain valid
    const db2 = createDatabase(dbPath);
    const app2 = createApiApp({
      db: db2,
      jnkieClient: createJnkieClient({ apiKey: '' }),
      configStore: restartConfigStore,
    });
    const server2 = http.createServer(app2);
    await new Promise<void>((resolve) => server2.listen(0, '127.0.0.1', resolve));
    const url2 = `http://127.0.0.1:${(server2.address() as AddressInfo).port}`;

    const loginWithNewPw = await api(url2, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'env_owner', password: 'ChangedByOwner!99' }),
    });
    assert.equal(loginWithNewPw.status, 200);

    await new Promise<void>((resolve) => server2.close(() => resolve()));
    db2.close();
  } finally {
    if (prevOwnerUser === undefined) delete process.env.OWNER_USERNAME;
    else process.env.OWNER_USERNAME = prevOwnerUser;
    if (prevOwnerPass === undefined) delete process.env.OWNER_PASSWORD;
    else process.env.OWNER_PASSWORD = prevOwnerPass;
    if (prevAdminUser === undefined) delete process.env.ADMIN_USERNAME;
    else process.env.ADMIN_USERNAME = prevAdminUser;
    if (prevAdminPass === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prevAdminPass;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('JNKIE client falls back to GET /keys?key= for UUID keys and matches service_name', async () => {
  const server = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (parsedUrl.pathname.startsWith('/keys/') && parsedUrl.pathname !== '/keys') {
      // Simulate JNKIE server rejecting non-numeric /keys/{keyId} with 400
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid numeric keyId' }));
      return;
    }
    if (parsedUrl.pathname === '/keys') {
      const q = parsedUrl.searchParams.get('key');
      if (q === 'e81b8264-8bf2-4a61-8970-86e1c428e529') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            keys: [
              {
                id: 999,
                key_value: 'e81b8264-8bf2-4a61-8970-86e1c428e529',
                service_id: 77,
                service_name: 'celine',
                is_premium: true,
                is_invalidated: false,
                one_time_use: false,
                used_at: null,
                expires_at: null,
                keys_hwid: [],
              },
            ],
          })
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    const client = createJnkieClient({
      apiKey: 'Bearer "sample-rest-key"',
      serviceId: 'celine',
      baseUrl: `http://127.0.0.1:${port}`,
    });

    const okRes = await client.verifyLicenseKey('e81b8264-8bf2-4a61-8970-86e1c428e529');
    assert.equal(okRes.ok, true);
    assert.equal(okRes.keyData?.jnkieKeyId, '999');
    assert.equal(okRes.keyData?.tierName, 'Premium');

    const badRes = await client.verifyLicenseKey('00000000-0000-0000-0000-000000000000');
    assert.equal(badRes.ok, false);
    assert.equal(badRes.error, 'Invalid key');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('JNKIE client verifies provider-linked keys (service_id=null) against numeric JNKIE_SERVICE_ID via /services', async () => {
  const server = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (parsedUrl.pathname === '/keys/PROV-KEY-123') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          key: {
            id: 8816888,
            key_value: 'PROV-KEY-123',
            service_id: null,
            service_name: null,
            provider_id: 20718,
            provider_name: 'celine',
            is_premium: true,
            is_invalidated: false,
            one_time_use: false,
            used_at: null,
            expires_at: null,
            keys_hwid: [],
          },
        })
      );
      return;
    }
    if (parsedUrl.pathname === '/services') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ services: [{ id: 77362, name: 'celine' }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    const clientMatch = createJnkieClient({
      apiKey: 'sample-key',
      serviceId: '77362',
      baseUrl: `http://127.0.0.1:${port}`,
    });
    const okRes = await clientMatch.verifyLicenseKey('PROV-KEY-123');
    assert.equal(okRes.ok, true);
    assert.equal(okRes.keyData?.serviceName, 'celine');

    const clientMismatch = createJnkieClient({
      apiKey: 'sample-key',
      serviceId: '99999',
      baseUrl: `http://127.0.0.1:${port}`,
    });
    const errRes = await clientMismatch.verifyLicenseKey('PROV-KEY-123');
    assert.equal(errRes.ok, false);
    assert.equal(errRes.code, 'SERVICE_MISMATCH');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Per-key Live Lua Config Sync: hashed disk storage, session-only endpoints, read-only poll, cookies+CSRF, and multi-user isolation', async () => {
  const defaultCheck = validateLuaConfig(DEFAULT_CELINE_CONFIG_LUA);
  assert.equal(defaultCheck.valid, true, `Default config failed validation: ${defaultCheck.error}`);
  assert.ok(defaultCheck.source?.includes('Color3.fromRGB(255, 255, 255)'));
  assert.ok(defaultCheck.source?.includes('math.huge'));

  const harness = await createTestHarness();
  try {
    const keyOne = 'e81b8264-8bf2-4a61-8970-86e1c428e529';
    const keyTwo = 'f92c9375-9cf3-4b72-9081-97f2d539f630';
    harness.seedJnkieKey({
      id: 701,
      key_value: keyOne,
      is_premium: true,
      is_invalidated: false,
      expires_at: null,
      keys_hwid: [],
    });
    harness.seedJnkieKey({
      id: 702,
      key_value: keyTwo,
      is_premium: true,
      is_invalidated: false,
      expires_at: null,
      keys_hwid: [],
    });

    // 1. Unknown key poll returns { version: 0, changed: false } and NEVER creates files
    const unknownPoll = await api(harness.baseUrl, '/api/poll?since=0&key=UNKNOWN-KEY-000', { method: 'GET' });
    assert.equal(unknownPoll.status, 200);
    assert.deepEqual(unknownPoll.data, { version: 0, changed: false });
    assert.equal(
      fs.existsSync(path.join(harness.configDir, 'users', hashConfigIdentityKey('UNKNOWN-KEY-000'))),
      false
    );

    // 2. Register user1 with keyOne -> seeds hashed config dir & issues HttpOnly celine_session cookie
    const regOne = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: 'cfg_user_one',
        password: 'UserOnePass!2026',
        licenseKey: keyOne,
      }),
    });
    assert.equal(regOne.status, 201);
    const tokenOne = regOne.data.token as string;
    assert.ok(regOne.setCookie.includes('celine_session='), 'Registration must set celine_session cookie');
    assert.ok(regOne.setCookie.includes('HttpOnly'));
    const cookieOne = regOne.setCookie.split(';')[0];

    const hashOne = hashConfigIdentityKey(keyOne);
    const userOneDir = path.join(harness.configDir, 'users', hashOne);
    assert.equal(fs.existsSync(path.join(userOneDir, 'current.lua')), true);
    assert.equal(fs.existsSync(path.join(userOneDir, 'meta.json')), true);
    const metaRaw = fs.readFileSync(path.join(userOneDir, 'meta.json'), 'utf8');
    assert.equal(metaRaw.includes(keyOne), false, 'Raw license key must never be stored in meta.json');

    // Register user2 with keyTwo for isolation checks
    const regTwo = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: 'cfg_user_two',
        password: 'UserTwoPass!2026',
        licenseKey: keyTwo,
      }),
    });
    assert.equal(regTwo.status, 201);
    const tokenTwo = regTwo.data.token as string;

    // 3. GET /api/session returns user's personal key
    const sessionRes = await api(harness.baseUrl, '/api/session', { method: 'GET' }, tokenOne);
    assert.equal(sessionRes.status, 200);
    assert.equal(sessionRes.data.key, keyOne);

    // 4. Key alone must NEVER access dashboard endpoints (/api/config, /api/apply, /api/status, /api/configs, /api/reset, /api/session)
    const keyAsBearerApply = await api(
      harness.baseUrl,
      '/api/apply',
      { method: 'POST', body: JSON.stringify({ source: '{ ["A"] = true }' }) },
      keyOne
    );
    assert.equal(keyAsBearerApply.status, 401);

    const keyAsQueryConfig = await api(
      harness.baseUrl,
      `/api/config?key=${encodeURIComponent(keyOne)}&token=${encodeURIComponent(keyOne)}`,
      { method: 'GET' }
    );
    assert.equal(keyAsQueryConfig.status, 401);

    // 5. Cookie-based session works with X-Requested-With, and rejects cross-site CSRF POST without it
    const csrfBlocked = await api(harness.baseUrl, '/api/apply', {
      method: 'POST',
      headers: {
        Cookie: cookieOne,
        Origin: 'https://evil.example',
      },
      body: JSON.stringify({ source: '{ ["A"] = true }' }),
    });
    assert.equal(csrfBlocked.status, 403);

    const cookieSessionCheck = await api(harness.baseUrl, '/api/session', {
      method: 'GET',
      headers: { Cookie: cookieOne },
    });
    assert.equal(cookieSessionCheck.status, 200);
    assert.equal(cookieSessionCheck.data.key, keyOne);

    // 6. GET /api/config & GET /api/status start at v1 with null lastPoll (and /api/status does not set lastPoll)
    const cfg1 = await api(harness.baseUrl, '/api/config', { method: 'GET' }, tokenOne);
    assert.equal(cfg1.status, 200);
    assert.equal(cfg1.data.version, 1);
    assert.equal(cfg1.data.lastPoll, null);
    assert.equal(cfg1.data.syncToken, undefined);

    const statusBeforePoll = await api(harness.baseUrl, '/api/status', { method: 'GET' }, tokenOne);
    assert.equal(statusBeforePoll.status, 200);
    assert.equal(statusBeforePoll.data.version, 1);
    assert.equal(statusBeforePoll.data.lastPoll, null);

    // 7. Invalid Lua fails POST /api/apply with 400 + line number and does not bump version
    const badApply = await api(
      harness.baseUrl,
      '/api/apply',
      {
        method: 'POST',
        body: JSON.stringify({
          source: '{\n  ["SilentAim"] = {\n    ["Enabled"] = true\n    ["HitChance"] = 100\n  }\n}',
        }),
      },
      tokenOne
    );
    assert.equal(badApply.status, 400);
    assert.ok(typeof badApply.data.error === 'string' && badApply.data.error.length > 0);
    assert.equal(typeof badApply.data.line, 'number');

    const statusStillV1 = await api(harness.baseUrl, '/api/status', { method: 'GET' }, tokenOne);
    assert.equal(statusStillV1.data.version, 1);

    // 8. Valid Lua apply via cookie + X-Requested-With bumps user1 version 1 -> 2, leaving user2 at v1
    const customLua = `{
  ["SilentAim"] = { ["Enabled"] = false, ["MaxRange"] = math.huge },
  ["ESP"] = { ["Enabled"] = true, ["Color"] = Color3.fromRGB(165, 206, 255) },
}`;
    const applyV2 = await api(harness.baseUrl, '/api/apply', {
      method: 'POST',
      headers: {
        Cookie: cookieOne,
        'X-Requested-With': 'CELINE-Dashboard',
      },
      body: JSON.stringify({ source: `shared.Celine = ${customLua}` }),
    });
    assert.equal(applyV2.status, 200);
    assert.equal(applyV2.data.version, 2);
    assert.equal(applyV2.data.source, customLua);

    // User 2 stays isolated at v1 with null lastPoll
    const user2Status = await api(harness.baseUrl, '/api/status', { method: 'GET' }, tokenTwo);
    assert.equal(user2Status.status, 200);
    assert.equal(user2Status.data.version, 1);
    assert.equal(user2Status.data.lastPoll, null);

    // 9. Game poll with ?since=1&key=<keyOne> returns changed:true and records lastPoll ONLY for user1
    const pollChanged = await api(
      harness.baseUrl,
      `/api/poll?since=1&key=${encodeURIComponent(keyOne)}`,
      { method: 'GET' }
    );
    assert.equal(pollChanged.status, 200);
    assert.equal(pollChanged.data.version, 2);
    assert.equal(pollChanged.data.changed, true);
    assert.equal(pollChanged.data.source, customLua);

    const statusAfterPoll = await api(harness.baseUrl, '/api/status', { method: 'GET' }, tokenOne);
    assert.equal(statusAfterPoll.status, 200);
    assert.equal(statusAfterPoll.data.version, 2);
    assert.equal(typeof statusAfterPoll.data.lastPoll, 'number');

    const user2StillIdle = await api(harness.baseUrl, '/api/status', { method: 'GET' }, tokenTwo);
    assert.equal(user2StillIdle.data.lastPoll, null);

    // Poll with ?since=2&key=<keyOne> returns changed:false
    const pollSame = await api(
      harness.baseUrl,
      `/api/poll?since=2&key=${encodeURIComponent(keyOne)}`,
      { method: 'GET' }
    );
    assert.equal(pollSame.status, 200);
    assert.equal(pollSame.data.version, 2);
    assert.equal(pollSame.data.changed, false);
    assert.equal(pollSame.data.source, undefined);

    // 10. Named configs on disk: save, list, reset, load, delete
    const savePreset = await api(
      harness.baseUrl,
      '/api/configs',
      { method: 'POST', body: JSON.stringify({ name: 'legit-main', source: customLua }) },
      tokenOne
    );
    assert.equal(savePreset.status, 201);
    assert.equal(fs.existsSync(path.join(userOneDir, 'saved', 'legit-main.lua')), true);

    const listPresets = await api(harness.baseUrl, '/api/configs', { method: 'GET' }, tokenOne);
    assert.equal(listPresets.status, 200);
    assert.equal(listPresets.data.configs.length, 1);
    assert.equal(listPresets.data.configs[0].name, 'legit-main');

    const resetRes = await api(harness.baseUrl, '/api/reset', { method: 'POST' }, tokenOne);
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.data.version, 3);
    assert.equal(resetRes.data.source, DEFAULT_CELINE_CONFIG_LUA);

    const loadPreset = await api(
      harness.baseUrl,
      '/api/configs/load',
      { method: 'POST', body: JSON.stringify({ name: 'legit-main' }) },
      tokenOne
    );
    assert.equal(loadPreset.status, 200);
    assert.equal(loadPreset.data.version, 4);
    assert.equal(loadPreset.data.source, customLua);

    const delPreset = await api(harness.baseUrl, '/api/configs/legit-main', { method: 'DELETE' }, tokenOne);
    assert.equal(delPreset.status, 200);
    assert.equal(fs.existsSync(path.join(userOneDir, 'saved', 'legit-main.lua')), false);

    // 11. Admin deletes user1 -> removes hashed directory & polling stops returning user config immediately
    const adminLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'celine_admin', password: 'AdminPass!2026' }),
    });
    assert.equal(adminLogin.status, 200);
    const delUser = await api(
      harness.baseUrl,
      `/api/admin/members/${regOne.data.user.id}`,
      { method: 'DELETE' },
      adminLogin.data.token as string
    );
    assert.equal(delUser.status, 200);
    assert.equal(fs.existsSync(userOneDir), false);

    const pollAfterDelete = await api(
      harness.baseUrl,
      `/api/poll?since=0&key=${encodeURIComponent(keyOne)}`,
      { method: 'GET' }
    );
    assert.equal(pollAfterDelete.status, 200);
    assert.deepEqual(pollAfterDelete.data, { version: 0, changed: false });
  } finally {
    await harness.close();
  }
});

test('Account deletion: RBAC, cascade removal, audit log, and deleted login error message', async () => {
  const harness = await createTestHarness();
  try {
    harness.seedJnkieKey({
      id: 301,
      key_value: 'CELINE-DEL-KEY-301',
      is_premium: true,
      is_invalidated: false,
      expires_at: null,
      keys_hwid: [],
    });

    const ownerLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'celine_owner', password: 'OwnerPass!2026' }),
    });
    assert.equal(ownerLogin.status, 200);
    const ownerToken = ownerLogin.data.token as string;
    const ownerId = ownerLogin.data.user.id as string;

    const adminLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'celine_admin', password: 'AdminPass!2026' }),
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token as string;
    const adminId = adminLogin.data.user.id as string;

    const reg = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: 'deletable_user',
        password: 'DeleteMe!123',
        licenseKey: 'CELINE-DEL-KEY-301',
      }),
    });
    assert.equal(reg.status, 201);
    const memberToken = reg.data.token as string;
    const memberId = reg.data.user.id as string;

    // Member cannot delete accounts
    const memberDelAttempt = await api(
      harness.baseUrl,
      `/api/admin/members/${memberId}`,
      { method: 'DELETE' },
      memberToken
    );
    assert.equal(memberDelAttempt.status, 403);

    // Admin cannot delete Owner
    const adminDelOwner = await api(
      harness.baseUrl,
      `/api/admin/members/${ownerId}`,
      { method: 'DELETE' },
      adminToken
    );
    assert.equal(adminDelOwner.status, 403);

    // Owner cannot delete Owner
    const ownerDelOwner = await api(
      harness.baseUrl,
      `/api/admin/members/${ownerId}`,
      { method: 'DELETE' },
      ownerToken
    );
    assert.equal(ownerDelOwner.status, 403);

    // Admin deletes Member
    const adminDelMember = await api(
      harness.baseUrl,
      `/api/admin/members/${memberId}`,
      { method: 'DELETE' },
      adminToken
    );
    assert.equal(adminDelMember.status, 200);
    assert.equal(adminDelMember.data.ok, true);

    // Active session token of deleted member is immediately invalid
    const deletedMe = await api(harness.baseUrl, '/api/auth/me', { method: 'GET' }, memberToken);
    assert.equal(deletedMe.status, 401);

    // Wrong password for deleted account returns generic invalid credentials (no username enumeration)
    const deletedWrongPw = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'deletable_user', password: 'WrongPassword!1' }),
    });
    assert.equal(deletedWrongPw.status, 401);

    // Correct credentials for deleted account returns exact deleted message
    const deletedLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'deletable_user', password: 'DeleteMe!123' }),
    });
    assert.equal(deletedLogin.status, 403);
    assert.equal(deletedLogin.data.error, 'This account has been deleted, Contact support');

    // Owner can delete Admin account; deleted Admin also sees exact deleted message
    const ownerDelAdmin = await api(
      harness.baseUrl,
      `/api/admin/members/${adminId}`,
      { method: 'DELETE' },
      ownerToken
    );
    assert.equal(ownerDelAdmin.status, 200);

    const deletedAdminLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'celine_admin', password: 'AdminPass!2026' }),
    });
    assert.equal(deletedAdminLogin.status, 403);
    assert.equal(deletedAdminLogin.data.error, 'This account has been deleted, Contact support');

    // Re-registering with the freed key clears deleted tombstone and succeeds
    const reReg = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: 'deletable_user',
        password: 'NewPassword!123',
        licenseKey: 'CELINE-DEL-KEY-301',
      }),
    });
    assert.equal(reReg.status, 201);

    const reLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'deletable_user', password: 'NewPassword!123' }),
    });
    assert.equal(reLogin.status, 200);
  } finally {
    await harness.close();
  }
});

test('Game Status Page: OWNER_KEY promotion on login, public read, 403 for non-owners, and games.json CRUD', async () => {
  const prevOwnerKey = process.env.OWNER_KEY;
  delete process.env.OWNER_KEY;
  const harness = await createTestHarness();

  try {
    harness.seedJnkieKey({
      id: 501,
      key_value: 'CELINE-OWNER-KEY-1',
      is_premium: true,
      is_invalidated: false,
      keys_hwid: [],
      expires_at: null,
    });
    harness.seedJnkieKey({
      id: 502,
      key_value: 'CELINE-MEMBER-KEY-2',
      is_premium: false,
      is_invalidated: false,
      keys_hwid: [],
      expires_at: null,
    });

    // Public GET /api/games works with no auth
    const pubInitial = await api(harness.baseUrl, '/api/games', { method: 'GET' });
    assert.equal(pubInitial.status, 200);
    assert.deepEqual(pubInitial.data.games, []);

    // Unauthenticated write fails (401)
    const unauthPost = await api(harness.baseUrl, '/api/games', {
      method: 'POST',
      body: JSON.stringify({ name: 'Da Hood', status: 'green', note: 'test' }),
    });
    assert.equal(unauthPost.status, 401);

    // Register member BEFORE OWNER_KEY is configured
    const regOwnerKeyUser = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: 'future_owner',
        password: 'FutureOwner!123',
        licenseKey: 'CELINE-OWNER-KEY-1',
      }),
    });
    assert.equal(regOwnerKeyUser.status, 201);
    assert.equal(regOwnerKeyUser.data.user.isOwner, false);

    const regRegularUser = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: 'regular_member',
        password: 'RegularUser!123',
        licenseKey: 'CELINE-MEMBER-KEY-2',
      }),
    });
    assert.equal(regRegularUser.status, 201);
    assert.equal(regRegularUser.data.user.isOwner, false);
    const regularToken = regRegularUser.data.token as string;

    // Now configure comma-separated OWNER_KEY including the first account's key
    process.env.OWNER_KEY = 'SOME-OTHER-KEY, CELINE-OWNER-KEY-1 ';

    // Existing account automatically becomes isOwner: true on login
    const ownerLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'future_owner', password: 'FutureOwner!123' }),
    });
    assert.equal(ownerLogin.status, 200);
    assert.equal(ownerLogin.data.user.isOwner, true);
    const ownerKeyToken = ownerLogin.data.token as string;

    const ownerSession = await api(harness.baseUrl, '/api/session', { method: 'GET' }, ownerKeyToken);
    assert.equal(ownerSession.status, 200);
    assert.equal(ownerSession.data.isOwner, true);

    // Non-owner member remains isOwner: false and gets 403 on write attempts
    const regularLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'regular_member', password: 'RegularUser!123' }),
    });
    assert.equal(regularLogin.status, 200);
    assert.equal(regularLogin.data.user.isOwner, false);

    const nonOwnerPost = await api(
      harness.baseUrl,
      '/api/games',
      {
        method: 'POST',
        body: JSON.stringify({ name: 'Unauthorized Game', status: 'green' }),
      },
      regularToken
    );
    assert.equal(nonOwnerPost.status, 403);

    // Owner adds game
    const addRes = await api(
      harness.baseUrl,
      '/api/games',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Da Hood',
          status: 'purple',
          note: 'All modules active',
        }),
      },
      ownerKeyToken
    );
    assert.equal(addRes.status, 201);
    assert.equal(addRes.data.game.name, 'Da Hood');
    assert.equal(addRes.data.game.status, 'purple');
    assert.equal(addRes.data.game.note, 'All modules active');
    assert.equal(typeof addRes.data.game.updated, 'number');
    const gameId = addRes.data.game.id as string;

    // Verify persisted on disk in games.json
    const gamesJsonPath = path.join(harness.configDir, 'games.json');
    assert.equal(fs.existsSync(gamesJsonPath), true);
    const persisted = JSON.parse(fs.readFileSync(gamesJsonPath, 'utf8'));
    assert.equal(persisted.games.length, 1);
    assert.equal(persisted.games[0].id, gameId);

    // Non-owner cannot PATCH or DELETE existing game (403)
    const nonOwnerPatch = await api(
      harness.baseUrl,
      `/api/games/${gameId}`,
      { method: 'PATCH', body: JSON.stringify({ status: 'red' }) },
      regularToken
    );
    assert.equal(nonOwnerPatch.status, 403);

    const nonOwnerDelete = await api(
      harness.baseUrl,
      `/api/games/${gameId}`,
      { method: 'DELETE' },
      regularToken
    );
    assert.equal(nonOwnerDelete.status, 403);

    // Owner updates game status + note
    const patchRes = await api(
      harness.baseUrl,
      `/api/games/${gameId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status: 'yellow', note: 'Working on fly patch' }),
      },
      ownerKeyToken
    );
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.data.game.status, 'yellow');
    assert.equal(patchRes.data.game.note, 'Working on fly patch');

    // Public GET reflects updated state without authentication
    const pubList = await api(harness.baseUrl, '/api/games', { method: 'GET' });
    assert.equal(pubList.status, 200);
    assert.equal(pubList.data.games.length, 1);
    assert.equal(pubList.data.games[0].status, 'yellow');

    // Owner deletes game
    const delRes = await api(
      harness.baseUrl,
      `/api/games/${gameId}`,
      { method: 'DELETE' },
      ownerKeyToken
    );
    assert.equal(delRes.status, 200);
    assert.deepEqual(delRes.data.games, []);
  } finally {
    if (prevOwnerKey === undefined) {
      delete process.env.OWNER_KEY;
    } else {
      process.env.OWNER_KEY = prevOwnerKey;
    }
    await harness.close();
  }
});

test('Amendment 4: Rate limiting (5/min per IP, poll unaffected) and cookie hardening flags', async () => {
  const harness = await createTestHarness({ authRateLimitMax: 5 });
  try {
    harness.seedJnkieKey({
      id: 601,
      key_value: 'RATE-LIMIT-KEY-601',
      is_premium: true,
      is_invalidated: false,
      expires_at: null,
      keys_hwid: [],
    });

    // 1. Register succeeds (counts as 1st auth attempt) + verify Set-Cookie hardening flags
    const reg = await api(harness.baseUrl, '/api/register', {
      method: 'POST',
      body: JSON.stringify({
        username: 'rate_user',
        password: 'RateUser!123',
        licenseKey: 'RATE-LIMIT-KEY-601',
      }),
    });
    assert.equal(reg.status, 201);
    assert.ok(reg.setCookie.includes('HttpOnly'), 'Session cookie must include HttpOnly');
    assert.ok(reg.setCookie.includes('Secure'), 'Session cookie must include Secure');
    assert.ok(reg.setCookie.includes('SameSite=Lax'), 'Session cookie must include SameSite=Lax');

    // 2. Make 4 more login attempts (total = 5 within 1 min) -> all reach auth handler (not 429)
    for (let i = 0; i < 4; i++) {
      const attempt = await api(harness.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: 'rate_user', password: 'WrongPassword!1' }),
      });
      assert.equal(attempt.status, 401);
    }

    // 3. 6th attempt from same IP -> 429 + Retry-After
    const blockedLoginRes = await fetch(`${harness.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'rate_user', password: 'RateUser!123' }),
    });
    assert.equal(blockedLoginRes.status, 429);
    assert.ok(Number(blockedLoginRes.headers.get('retry-after')) >= 1);

    const blockedRegRes = await fetch(`${harness.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'another_u', password: 'RateUser!123', licenseKey: 'RATE-LIMIT-KEY-601' }),
    });
    assert.equal(blockedRegRes.status, 429);

    // 4. Separate IP is unaffected
    const otherIpLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '198.51.100.77' },
      body: JSON.stringify({ username: 'rate_user', password: 'RateUser!123' }),
    });
    assert.equal(otherIpLogin.status, 200);

    // 5. /api/poll stays completely unthrottled on same IP
    for (let i = 0; i < 10; i++) {
      const poll = await api(
        harness.baseUrl,
        `/api/poll?since=0&key=${encodeURIComponent('RATE-LIMIT-KEY-601')}`,
        { method: 'GET' }
      );
      assert.equal(poll.status, 200);
      assert.equal(poll.data.version, 1);
    }
  } finally {
    await harness.close();
  }
});

test('Amendment 4: Missing default.lua logs loud startup error and refuses empty seed', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'celine-missing-def-'));
  const origErr = console.error;
  const capturedErrors: string[] = [];
  console.error = (...args: unknown[]) => {
    capturedErrors.push(args.map(String).join(' '));
  };

  try {
    const store = createUserConfigStore(tempDir, {
      localDefaultPath: path.join(tempDir, 'nonexistent-default.lua'),
    });
    const ok = await store.validateDefaultTemplate();
    assert.equal(ok, false);
    assert.ok(capturedErrors.some((msg) => msg.includes('CRITICAL STARTUP WARNING')));

    await assert.rejects(() => store.getDefaultLua(), /Default config template/);
    await assert.rejects(() => store.seedUserConfig('TEST-KEY-NO-DEFAULT'), /Default config template/);
  } finally {
    console.error = origErr;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Amendment 4: Version history (max 10), rollback/UNDO, export/import, Owner Users panel, and Shared Config Gallery', async () => {
  const prevOwnerKey = process.env.OWNER_KEY;
  process.env.OWNER_KEY = 'A4-OWNER-KEY-001';
  const harness = await createTestHarness();

  try {
    const ownerKey = 'A4-OWNER-KEY-001';
    const userKey = 'A4-MEMBER-KEY-002';
    const otherKey = 'A4-OTHER-KEY-003';
    harness.seedJnkieKey({ id: 711, key_value: ownerKey, is_premium: true, is_invalidated: false, expires_at: null, keys_hwid: [] });
    harness.seedJnkieKey({ id: 712, key_value: userKey, is_premium: true, is_invalidated: false, expires_at: null, keys_hwid: [] });
    harness.seedJnkieKey({ id: 713, key_value: otherKey, is_premium: false, is_invalidated: false, expires_at: null, keys_hwid: [] });

    const regOwner = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username: 'a4_owner', password: 'OwnerPass!123', licenseKey: ownerKey }),
    });
    assert.equal(regOwner.status, 201);
    assert.equal(regOwner.data.user.isOwner, true);
    const ownerToken = regOwner.data.token as string;

    const regMember = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username: 'a4_member', password: 'MemberPass!123', licenseKey: userKey }),
    });
    assert.equal(regMember.status, 201);
    assert.equal(regMember.data.user.isOwner, false);
    const memberToken = regMember.data.token as string;
    const memberId = regMember.data.user.id as string;

    const regOther = await api(harness.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username: 'a4_other', password: 'OtherPass!123', licenseKey: otherKey }),
    });
    assert.equal(regOther.status, 201);
    const otherToken = regOther.data.token as string;

    // 1. Version history: apply 12 times -> caps at last 10 snapshots
    for (let step = 2; step <= 13; step++) {
      const lua = `{\n  ["Step"] = ${step},\n  ["SilentAim"] = { ["Enabled"] = true }\n}`;
      const res = await api(
        harness.baseUrl,
        '/api/apply',
        { method: 'POST', body: JSON.stringify({ source: lua }) },
        memberToken
      );
      assert.equal(res.status, 200);
      assert.equal(res.data.version, step);
    }

    const memberVersions = await api(harness.baseUrl, '/api/versions', { method: 'GET' }, memberToken);
    assert.equal(memberVersions.status, 200);
    assert.equal(memberVersions.data.versions.length, 10);
    assert.equal(memberVersions.data.versions[0].version, 12);
    assert.equal(memberVersions.data.versions[9].version, 3);
    assert.equal(typeof memberVersions.data.versions[0].time, 'string');

    // Pruned old snapshots removed from disk (v1 & v2)
    const memberHash = hashConfigIdentityKey(userKey);
    assert.equal(fs.existsSync(path.join(harness.configDir, 'users', memberHash, 'versions', '1.lua')), false);
    assert.equal(fs.existsSync(path.join(harness.configDir, 'users', memberHash, 'versions', '12.lua')), true);

    // Other user has no access to member's versions (their list is empty)
    const otherVersions = await api(harness.baseUrl, '/api/versions', { method: 'GET' }, otherToken);
    assert.equal(otherVersions.status, 200);
    assert.equal(otherVersions.data.versions.length, 0);

    // Rollback member to v5 -> restores v5 source and bumps to v14
    const rollbackRes = await api(
      harness.baseUrl,
      '/api/versions/rollback',
      { method: 'POST', body: JSON.stringify({ version: 5 }) },
      memberToken
    );
    assert.equal(rollbackRes.status, 200);
    assert.equal(rollbackRes.data.version, 14);
    assert.ok(rollbackRes.data.source.includes('["Step"] = 5'));

    // 2. Export & Import (.lua)
    const exportRes = await fetch(`${harness.baseUrl}/api/export`, {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    assert.equal(exportRes.status, 200);
    assert.ok((exportRes.headers.get('content-type') || '').includes('text/plain'));
    const exportedLua = await exportRes.text();
    assert.ok(exportedLua.includes('["Step"] = 5'));

    const badImport = await api(
      harness.baseUrl,
      '/api/import',
      { method: 'POST', body: JSON.stringify({ source: '{\n  ["Broken"] = \n}' }) },
      memberToken
    );
    assert.equal(badImport.status, 400);
    assert.equal(typeof badImport.data.line, 'number');

    const importedLua = `{\n  ["Imported"] = true,\n  ["MaxRange"] = math.huge\n}`;
    const goodImport = await api(
      harness.baseUrl,
      '/api/import',
      { method: 'POST', body: JSON.stringify({ source: importedLua }) },
      memberToken
    );
    assert.equal(goodImport.status, 200);
    assert.equal(goodImport.data.version, 15);
    assert.equal(goodImport.data.source, importedLua);

    // 3. Shared Config Gallery
    const savePreset = await api(
      harness.baseUrl,
      '/api/configs',
      { method: 'POST', body: JSON.stringify({ name: 'rage-preset', source: importedLua }) },
      memberToken
    );
    assert.equal(savePreset.status, 201);

    // Reject missing saved preset / overly long title or description
    const missingPublish = await api(
      harness.baseUrl,
      '/api/gallery',
      { method: 'POST', body: JSON.stringify({ configName: 'nope', description: 'missing' }) },
      memberToken
    );
    assert.equal(missingPublish.status, 404);

    const longDescPublish = await api(
      harness.baseUrl,
      '/api/gallery',
      { method: 'POST', body: JSON.stringify({ configName: 'rage-preset', description: 'x'.repeat(121) }) },
      memberToken
    );
    assert.equal(longDescPublish.status, 400);

    const publishRes = await api(
      harness.baseUrl,
      '/api/gallery',
      {
        method: 'POST',
        body: JSON.stringify({
          configName: 'rage-preset',
          title: 'Rage Config',
          description: 'Fast lock + max range preset',
        }),
      },
      memberToken
    );
    assert.equal(publishRes.status, 201);
    const galleryId = publishRes.data.entry.id as string;
    assert.equal(publishRes.data.entry.author, 'a4_member');
    assert.equal(publishRes.data.entry.uses, 0);

    // Search & never leak raw license keys
    const searchRes = await api(harness.baseUrl, '/api/gallery?q=rage', { method: 'GET' }, otherToken);
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.data.entries.length, 1);
    assert.equal(JSON.stringify(searchRes.data).includes(userKey), false);
    assert.equal(searchRes.data.entries[0].mine, false);

    // Preview detail returns source
    const detailRes = await api(harness.baseUrl, `/api/gallery/${galleryId}`, { method: 'GET' }, otherToken);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.data.entry.source, importedLua);

    // Non-author cannot edit description (403)
    const otherEdit = await api(
      harness.baseUrl,
      `/api/gallery/${galleryId}`,
      { method: 'PATCH', body: JSON.stringify({ description: 'Hijack' }) },
      otherToken
    );
    assert.equal(otherEdit.status, 403);

    // Author updates description
    const authorEdit = await api(
      harness.baseUrl,
      `/api/gallery/${galleryId}`,
      { method: 'PATCH', body: JSON.stringify({ description: 'Updated legit+rage mix' }) },
      memberToken
    );
    assert.equal(authorEdit.status, 200);
    assert.equal(authorEdit.data.entry.description, 'Updated legit+rage mix');

    // Other user imports into their own config (bumps their version & increments uses)
    const importGallery = await api(
      harness.baseUrl,
      `/api/gallery/${galleryId}/import`,
      { method: 'POST' },
      otherToken
    );
    assert.equal(importGallery.status, 200);
    assert.equal(importGallery.data.version, 2);
    assert.equal(importGallery.data.uses, 1);
    assert.equal(importGallery.data.source, importedLua);

    // Non-author, non-owner cannot delete (403)
    const otherDelete = await api(
      harness.baseUrl,
      `/api/gallery/${galleryId}`,
      { method: 'DELETE' },
      otherToken
    );
    assert.equal(otherDelete.status, 403);

    // Owner (moderation) can delete community entry
    const ownerDeleteGallery = await api(
      harness.baseUrl,
      `/api/gallery/${galleryId}`,
      { method: 'DELETE' },
      ownerToken
    );
    assert.equal(ownerDeleteGallery.status, 200);

    // 4. Owner Users panel (GET /api/users, DELETE /api/users/:id)
    const memberPoll = await api(
      harness.baseUrl,
      `/api/poll?since=0&key=${encodeURIComponent(userKey)}`,
      { method: 'GET' }
    );
    assert.equal(memberPoll.status, 200);

    const nonOwnerUsers = await api(harness.baseUrl, '/api/users', { method: 'GET' }, memberToken);
    assert.equal(nonOwnerUsers.status, 403);

    const ownerUsers = await api(harness.baseUrl, '/api/users', { method: 'GET' }, ownerToken);
    assert.equal(ownerUsers.status, 200);
    const listedRaw = JSON.stringify(ownerUsers.data);
    assert.equal(listedRaw.includes(userKey), false, 'Full license key must NEVER appear in /api/users');
    assert.equal(listedRaw.includes(otherKey), false);
    const memberRow = ownerUsers.data.users.find((u: any) => u.id === memberId);
    assert.ok(memberRow);
    assert.equal(memberRow.keyHint, '....-002');
    assert.equal(memberRow.version, 15);
    assert.equal(typeof memberRow.lastPoll, 'number');

    // Non-owner cannot delete users
    const nonOwnerDelUser = await api(
      harness.baseUrl,
      `/api/users/${regOther.data.user.id}`,
      { method: 'DELETE' },
      memberToken
    );
    assert.equal(nonOwnerDelUser.status, 403);

    // Owner deletes member -> deletes user dir + enables deleted-account login error
    const ownerDelUser = await api(
      harness.baseUrl,
      `/api/users/${memberId}`,
      { method: 'DELETE' },
      ownerToken
    );
    assert.equal(ownerDelUser.status, 200);
    assert.equal(fs.existsSync(path.join(harness.configDir, 'users', memberHash)), false);

    const deletedUserLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'a4_member', password: 'MemberPass!123' }),
    });
    assert.equal(deletedUserLogin.status, 403);
    assert.equal(deletedUserLogin.data.error, 'This account has been deleted, Contact support');
  } finally {
    if (prevOwnerKey === undefined) {
      delete process.env.OWNER_KEY;
    } else {
      process.env.OWNER_KEY = prevOwnerKey;
    }
    await harness.close();
  }
});

test('Amendment 4: Restart persistence across simulated GCS ObjectStore and DbStateSync hydration', async () => {
  // In-memory shared remote bucket (kind: 'gcs') surviving full SQLite memory wipes / restarts
  const bucketMap = new Map<string, { text: string; updatedAt: string }>();
  const sharedGcsStore: ObjectStore = {
    kind: 'gcs',
    location: 'gs://celine-test-bucket/prod',
    async getText(key: string): Promise<string | null> {
      return bucketMap.get(key)?.text ?? null;
    },
    async putText(key: string, content: string): Promise<void> {
      bucketMap.set(key, { text: content, updatedAt: new Date().toISOString() });
    },
    async deleteObject(key: string): Promise<void> {
      bucketMap.delete(key);
    },
    async deletePrefix(prefix: string): Promise<void> {
      const clean = prefix.replace(/\/+$/, '') + '/';
      for (const k of Array.from(bucketMap.keys())) {
        if (k.startsWith(clean)) bucketMap.delete(k);
      }
    },
    async listObjects(prefix: string): Promise<ListedObject[]> {
      const results: ListedObject[] = [];
      for (const [key, val] of bucketMap.entries()) {
        if (key.startsWith(prefix)) {
          results.push({ key, updatedAt: val.updatedAt });
        }
      }
      return results;
    },
  };

  const prevOwnerKey = process.env.OWNER_KEY;
  process.env.OWNER_KEY = 'GCS-OWNER-KEY-99';

  const keyOwner = 'GCS-OWNER-KEY-99';
  const jnkieLookup = {
    id: 901,
    key_value: keyOwner,
    is_premium: true,
    is_invalidated: false,
    expires_at: null,
    keys_hwid: [],
  };

  try {
    // Instance 1 boot
    const db1 = createDatabase(':memory:');
    const dbSync1 = createDbStateSync(db1, sharedGcsStore);
    await dbSync1.hydrateFromStore();
    const cfg1 = createUserConfigStore(sharedGcsStore);
    const games1 = createGameStatusStore(sharedGcsStore);
    const gallery1 = createGalleryStore(sharedGcsStore);
    assert.equal(await cfg1.validateDefaultTemplate(), true);

    const app1 = createApiApp({
      db: db1,
      jnkieClient: createJnkieClient({ apiKey: '' }),
      objectStore: sharedGcsStore,
      configStore: cfg1,
      gameStatusStore: games1,
      galleryStore: gallery1,
      dbSync: dbSync1,
      authRateLimitMax: 100,
    });
    // Monkey-patch verify lookup through a small stub server for instance 1
    const jnkieServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ key: jnkieLookup }));
    });
    await new Promise<void>((resolve) => jnkieServer.listen(0, '127.0.0.1', resolve));
    const jnkiePort = (jnkieServer.address() as AddressInfo).port;
    const app1Real = createApiApp({
      db: db1,
      jnkieClient: createJnkieClient({ apiKey: 'k', baseUrl: `http://127.0.0.1:${jnkiePort}` }),
      objectStore: sharedGcsStore,
      configStore: cfg1,
      gameStatusStore: games1,
      galleryStore: gallery1,
      dbSync: dbSync1,
      authRateLimitMax: 100,
    });
    void app1;

    const srv1 = http.createServer(app1Real);
    await new Promise<void>((resolve) => srv1.listen(0, '127.0.0.1', resolve));
    const url1 = `http://127.0.0.1:${(srv1.address() as AddressInfo).port}`;

    const reg = await api(url1, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username: 'gcs_user', password: 'GcsPassword!1', licenseKey: keyOwner }),
    });
    assert.equal(reg.status, 201);
    const token = reg.data.token as string;

    const savedLua = `{\n  ["PersistCheck"] = true\n}`;
    await api(url1, '/api/apply', { method: 'POST', body: JSON.stringify({ source: savedLua }) }, token);
    await api(
      url1,
      '/api/configs',
      { method: 'POST', body: JSON.stringify({ name: 'cloud-preset', source: savedLua }) },
      token
    );
    await api(
      url1,
      '/api/gallery',
      { method: 'POST', body: JSON.stringify({ configName: 'cloud-preset', description: 'Cloud copy' }) },
      token
    );
    await api(
      url1,
      '/api/games',
      { method: 'POST', body: JSON.stringify({ name: 'Cloud Game', status: 'green', note: 'Live' }) },
      token
    );

    // Shut down Instance 1 & wipe its memory SQLite
    await new Promise<void>((resolve) => srv1.close(() => resolve()));
    await new Promise<void>((resolve) => jnkieServer.close(() => resolve()));
    db1.close();

    // Instance 2 cold start with fresh :memory: SQLite backed ONLY by sharedGcsStore
    const db2 = createDatabase(':memory:');
    const dbSync2 = createDbStateSync(db2, sharedGcsStore);
    await dbSync2.hydrateFromStore();
    const cfg2 = createUserConfigStore(sharedGcsStore);
    const games2 = createGameStatusStore(sharedGcsStore);
    const gallery2 = createGalleryStore(sharedGcsStore);

    const app2 = createApiApp({
      db: db2,
      jnkieClient: createJnkieClient({ apiKey: '' }),
      objectStore: sharedGcsStore,
      configStore: cfg2,
      gameStatusStore: games2,
      galleryStore: gallery2,
      dbSync: dbSync2,
      authRateLimitMax: 100,
    });
    const srv2 = http.createServer(app2);
    await new Promise<void>((resolve) => srv2.listen(0, '127.0.0.1', resolve));
    const url2 = `http://127.0.0.1:${(srv2.address() as AddressInfo).port}`;

    // Verify existing session token, config v2 + source, versions, gallery, and games all survived restart!
    const cfgAfterRestart = await api(url2, '/api/config', { method: 'GET' }, token);
    assert.equal(cfgAfterRestart.status, 200);
    assert.equal(cfgAfterRestart.data.version, 2);
    assert.equal(cfgAfterRestart.data.source, savedLua);

    const versAfterRestart = await api(url2, '/api/versions', { method: 'GET' }, token);
    assert.equal(versAfterRestart.data.versions.length, 1);

    const galleryAfterRestart = await api(url2, '/api/gallery', { method: 'GET' }, token);
    assert.equal(galleryAfterRestart.data.entries.length, 1);
    assert.equal(galleryAfterRestart.data.entries[0].name, 'cloud-preset');

    const gamesAfterRestart = await api(url2, '/api/games', { method: 'GET' });
    assert.equal(gamesAfterRestart.data.games.length, 1);
    assert.equal(gamesAfterRestart.data.games[0].name, 'Cloud Game');

    await new Promise<void>((resolve) => srv2.close(() => resolve()));
    db2.close();
  } finally {
    if (prevOwnerKey === undefined) delete process.env.OWNER_KEY;
    else process.env.OWNER_KEY = prevOwnerKey;
  }
});




