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

interface TestHarness {
  baseUrl: string;
  close: () => Promise<void>;
  jnkieCalls: Array<{ method: string; url: string; body?: unknown }>;
  seedJnkieKey: (record: JnkieKeyRecord) => void;
}

async function createTestHarness(options: { preProvisionEnv?: boolean } = {}): Promise<TestHarness> {
  const keysStore = new Map<string, JnkieKeyRecord>();
  const jnkieCalls: Array<{ method: string; url: string; body?: unknown }> = [];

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

  const app = createApiApp({ db, jnkieClient });
  const appServer = http.createServer(app);
  await new Promise<void>((resolve) => appServer.listen(0, '127.0.0.1', resolve));
  const appPort = (appServer.address() as AddressInfo).port;

  return {
    baseUrl: `http://127.0.0.1:${appPort}`,
    jnkieCalls,
    seedJnkieKey: (record) => {
      keysStore.set(record.key_value, record);
    },
    close: async () => {
      await new Promise<void>((resolve) => appServer.close(() => resolve()));
      await new Promise<void>((resolve) => jnkieServer.close(() => resolve()));
      db.close();
    },
  };
}

async function api(baseUrl: string, path: string, init: RequestInit = {}, token?: string) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers || {}),
    },
  });
  const data = (await res.json()) as Record<string, any>;
  return { status: res.status, data };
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

    const db1 = createDatabase(dbPath);
    const app1 = createApiApp({ db: db1, jnkieClient: createJnkieClient({ apiKey: '' }) });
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
    const app2 = createApiApp({ db: db2, jnkieClient: createJnkieClient({ apiKey: '' }) });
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

test('Live Lua Config Sync: validation, apply, poll vs status isolation, saved configs, and reset', async () => {
  const defaultCheck = validateLuaConfig(DEFAULT_CELINE_CONFIG_LUA);
  assert.equal(defaultCheck.valid, true, `Default config failed validation: ${defaultCheck.error}`);
  assert.ok(defaultCheck.source?.includes('Color3.fromRGB(255, 255, 255)'));
  assert.ok(defaultCheck.source?.includes('math.huge'));

  const harness = await createTestHarness();
  try {
    const ownerLogin = await api(harness.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'celine_owner', password: 'OwnerPass!2026' }),
    });
    assert.equal(ownerLogin.status, 200);
    const ownerToken = ownerLogin.data.token as string;

    // 1. GET /api/config creates default v1 with null lastPoll
    const cfg1 = await api(harness.baseUrl, '/api/config', { method: 'GET' }, ownerToken);
    assert.equal(cfg1.status, 200);
    assert.equal(cfg1.data.version, 1);
    assert.equal(cfg1.data.lastPoll, null);
    assert.ok(typeof cfg1.data.syncToken === 'string' && cfg1.data.syncToken.length >= 32);
    const syncToken = cfg1.data.syncToken as string;

    // 2. GET /api/status must NOT mutate lastPoll
    const statusBeforePoll = await api(harness.baseUrl, '/api/status', { method: 'GET' }, ownerToken);
    assert.equal(statusBeforePoll.status, 200);
    assert.equal(statusBeforePoll.data.version, 1);
    assert.equal(statusBeforePoll.data.lastPoll, null);

    // 3. Invalid Lua fails POST /api/apply with 400 + line number and does not bump version
    const badApply = await api(
      harness.baseUrl,
      '/api/apply',
      {
        method: 'POST',
        body: JSON.stringify({
          source: '{\n  ["SilentAim"] = {\n    ["Enabled"] = true\n    ["HitChance"] = 100\n  }\n}',
        }),
      },
      ownerToken
    );
    assert.equal(badApply.status, 400);
    assert.ok(typeof badApply.data.error === 'string' && badApply.data.error.length > 0);
    assert.equal(typeof badApply.data.line, 'number');

    const statusStillV1 = await api(harness.baseUrl, '/api/status', { method: 'GET' }, ownerToken);
    assert.equal(statusStillV1.data.version, 1);

    // 4. Non-table Lua chunk fails POST /api/apply
    const nonTableApply = await api(
      harness.baseUrl,
      '/api/apply',
      {
        method: 'POST',
        body: JSON.stringify({ source: 'local x = 1\nreturn x' }),
      },
      ownerToken
    );
    assert.equal(nonTableApply.status, 400);

    // 5. Valid Lua with shared.Celine wrapper normalizes and bumps version 1 -> 2
    const customLua = `{
  ["SilentAim"] = { ["Enabled"] = false, ["MaxRange"] = math.huge },
  ["ESP"] = { ["Enabled"] = true, ["Color"] = Color3.fromRGB(165, 206, 255) },
}`;
    const applyV2 = await api(
      harness.baseUrl,
      '/api/apply',
      {
        method: 'POST',
        body: JSON.stringify({ source: `shared.Celine = ${customLua}` }),
      },
      ownerToken
    );
    assert.equal(applyV2.status, 200);
    assert.equal(applyV2.data.version, 2);
    assert.equal(applyV2.data.source, customLua);

    // 6. Game poll with ?token=<syncToken>&since=1 returns changed:true and sets lastPoll
    const pollChanged = await api(
      harness.baseUrl,
      `/api/poll?since=1&token=${encodeURIComponent(syncToken)}`,
      { method: 'GET' }
    );
    assert.equal(pollChanged.status, 200);
    assert.equal(pollChanged.data.version, 2);
    assert.equal(pollChanged.data.changed, true);
    assert.equal(pollChanged.data.source, customLua);

    // Confirm /api/status now reports lastPoll timestamp
    const statusAfterPoll = await api(harness.baseUrl, '/api/status', { method: 'GET' }, ownerToken);
    assert.equal(statusAfterPoll.status, 200);
    assert.equal(statusAfterPoll.data.version, 2);
    assert.equal(typeof statusAfterPoll.data.lastPoll, 'number');

    // Poll with ?since=2 returns changed:false without resending source
    const pollSame = await api(
      harness.baseUrl,
      `/api/poll?since=2&token=${encodeURIComponent(syncToken)}`,
      { method: 'GET' }
    );
    assert.equal(pollSame.status, 200);
    assert.equal(pollSame.data.version, 2);
    assert.equal(pollSame.data.changed, false);
    assert.equal(pollSame.data.source, undefined);

    // 7. Named configs: save, list, load (bumps version -> 3), delete
    const savePreset = await api(
      harness.baseUrl,
      '/api/configs',
      { method: 'POST', body: JSON.stringify({ name: 'legit-main', source: customLua }) },
      ownerToken
    );
    assert.equal(savePreset.status, 201);
    assert.equal(savePreset.data.config.name, 'legit-main');

    const listPresets = await api(harness.baseUrl, '/api/configs', { method: 'GET' }, ownerToken);
    assert.equal(listPresets.status, 200);
    assert.equal(listPresets.data.configs.length, 1);
    assert.equal(listPresets.data.configs[0].name, 'legit-main');

    // 8. Reset restores default template and bumps version -> 3
    const resetRes = await api(harness.baseUrl, '/api/reset', { method: 'POST' }, ownerToken);
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.data.version, 3);
    assert.equal(resetRes.data.source, DEFAULT_CELINE_CONFIG_LUA);

    // Load saved preset -> restores customLua and bumps version -> 4
    const loadPreset = await api(
      harness.baseUrl,
      '/api/configs/load',
      { method: 'POST', body: JSON.stringify({ name: 'legit-main' }) },
      ownerToken
    );
    assert.equal(loadPreset.status, 200);
    assert.equal(loadPreset.data.version, 4);
    assert.equal(loadPreset.data.source, customLua);

    const delPreset = await api(harness.baseUrl, '/api/configs/legit-main', { method: 'DELETE' }, ownerToken);
    assert.equal(delPreset.status, 200);

    const listAfterDel = await api(harness.baseUrl, '/api/configs', { method: 'GET' }, ownerToken);
    assert.equal(listAfterDel.data.configs.length, 0);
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


