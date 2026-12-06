import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  validateDiscordUrl,
  validateLicenseKey,
  validatePassword,
  validateUsername,
  verifyPassword,
} from './crypto';
import {
  addAuditLog,
  addNotification,
  applyScriptConfig,
  clearDeletedAccountUsername,
  createPost,
  deleteNamedScriptConfig,
  deletePost,
  findDeletedAccountByUsername,
  findUserBySyncToken,
  getOrCreateScriptConfig,
  getPlatformSettings,
  listPosts,
  listSavedScriptConfigs,
  loadNamedScriptConfig,
  parsePermissions,
  recordDeletedAccountAndRemoveUser,
  recordScriptPoll,
  resetScriptConfig,
  saveNamedScriptConfig,
  updatePlatformSettings,
  upsertSinglePrivilegedAccount,
  type AccountRole,
  type LicenseRow,
  type NotificationRow,
  type PostCategory,
  type PostRow,
  type UserRow,
} from './db';
import { createJnkieClient, type JnkieClient } from './jnkie';
import { validateConfigName, validateLuaConfig } from './luaConfig';

export interface AppDependencies {
  db: DatabaseSync;
  jnkieClient?: JnkieClient;
}

interface AuthedRequest extends Request {
  auth?: {
    user: UserRow;
    sessionId: string;
  };
}

function serializeUser(user: UserRow) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    isBanned: Boolean(user.is_banned),
    banReason: user.ban_reason,
    permissions: parsePermissions(user.permissions_json),
    createdAt: user.created_at,
    updatedAt: user.updated_at,
  };
}

function serializeLicense(license: LicenseRow | undefined | null) {
  if (!license) return null;
  return {
    id: license.id,
    licenseKey: license.license_key,
    jnkieKeyId: license.jnkie_key_id,
    status: license.status,
    tierName: license.tier_name,
    isPremium: Boolean(license.is_premium),
    hwid: license.hwid,
    hwidStatus: license.hwid_status,
    hwidBoundAt: license.hwid_bound_at,
    expiresAt: license.expires_at,
    claimedAt: license.claimed_at,
    lastVerifiedAt: license.last_verified_at,
    revokedAt: license.revoked_at,
    revokedBy: license.revoked_by,
  };
}

function serializePost(post: PostRow) {
  return {
    id: post.id,
    category: post.category,
    title: post.title,
    body: post.body,
    authorUsername: post.author_username,
    createdAt: post.created_at,
  };
}

export function createApiApp({ db, jnkieClient = createJnkieClient() }: AppDependencies) {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  // Prevent caching on API responses
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  function createSessionForUser(userId: string): string {
    const token = generateSessionToken();
    const tokenHash = hashSessionToken(token);
    const now = new Date();
    const expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    db.prepare(`
      INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), userId, tokenHash, now.toISOString(), expires.toISOString(), now.toISOString());
    return token;
  }

  function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Authentication token missing.' });
      return;
    }

    const tokenHash = hashSessionToken(token);
    const session = db
      .prepare('SELECT id, user_id, expires_at FROM sessions WHERE token_hash = ?')
      .get(tokenHash) as { id: string; user_id: string; expires_at: string } | undefined;

    if (!session) {
      res.status(401).json({ error: 'Invalid or expired session.' });
      return;
    }

    if (Date.parse(session.expires_at) <= Date.now()) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id);
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.user_id) as UserRow | undefined;
    if (!user) {
      res.status(401).json({ error: 'Account no longer exists.' });
      return;
    }

    if (user.is_banned) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      res.status(403).json({
        error: user.ban_reason ? `Account suspended: ${user.ban_reason}` : 'This account is suspended.',
      });
      return;
    }

    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(new Date().toISOString(), session.id);
    req.auth = { user, sessionId: session.id };
    next();
  }

  function requireRole(...allowedRoles: AccountRole[]) {
    return (req: AuthedRequest, res: Response, next: NextFunction) => {
      if (!req.auth) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (!allowedRoles.includes(req.auth.user.role)) {
        res.status(403).json({ error: 'Insufficient permissions for this action.' });
        return;
      }
      next();
    };
  }

  function safeEqualStrings(a: string, b: string): boolean {
    const aBuf = Buffer.from(a);
    const bBuf = Buffer.from(b);
    if (aBuf.length !== bBuf.length) return false;
    return crypto.timingSafeEqual(aBuf, bBuf);
  }

  // Authenticates either a web dashboard session Bearer token OR a Roblox sync token (?token= / Bearer).
  // If DASHBOARD_TOKEN env var is set, that static token is also accepted and maps to the Owner account.
  function requireConfigAuth(req: AuthedRequest, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const token = bearerToken || queryToken;

    if (!token) {
      res.status(401).json({ error: 'Authentication or sync token required.' });
      return;
    }

    // 1. Standard session Bearer token (web dashboard)
    if (bearerToken) {
      const tokenHash = hashSessionToken(bearerToken);
      const session = db
        .prepare('SELECT id, user_id, expires_at FROM sessions WHERE token_hash = ?')
        .get(tokenHash) as { id: string; user_id: string; expires_at: string } | undefined;

      if (session) {
        if (Date.parse(session.expires_at) <= Date.now()) {
          db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id);
          res.status(401).json({ error: 'Session expired. Please sign in again.' });
          return;
        }
        const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.user_id) as UserRow | undefined;
        if (!user) {
          res.status(401).json({ error: 'Account no longer exists.' });
          return;
        }
        if (user.is_banned) {
          db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
          res.status(403).json({
            error: user.ban_reason ? `Account suspended: ${user.ban_reason}` : 'This account is suspended.',
          });
          return;
        }
        db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(new Date().toISOString(), session.id);
        req.auth = { user, sessionId: session.id };
        next();
        return;
      }
    }

    // 2. Per-user Roblox script sync token (?token=<syncToken> or Bearer <syncToken>)
    const syncUser = findUserBySyncToken(db, token);
    if (syncUser) {
      if (syncUser.is_banned) {
        res.status(403).json({
          error: syncUser.ban_reason ? `Account suspended: ${syncUser.ban_reason}` : 'This account is suspended.',
        });
        return;
      }
      req.auth = { user: syncUser, sessionId: 'sync_token' };
      next();
      return;
    }

    // 3. Optional server-wide DASHBOARD_TOKEN fallback mapped to OWNER (if configured in env)
    const configuredDashToken = process.env.DASHBOARD_TOKEN?.trim();
    if (configuredDashToken && safeEqualStrings(token, configuredDashToken)) {
      const owner = db.prepare("SELECT * FROM users WHERE role = 'OWNER' LIMIT 1").get() as UserRow | undefined;
      if (owner && !owner.is_banned) {
        req.auth = { user: owner, sessionId: 'dashboard_token' };
        next();
        return;
      }
    }

    res.status(401).json({ error: 'Invalid or expired sync token.' });
  }

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'CELINE' });
  });

  app.get('/api/public/status', (_req, res) => {
    const settings = getPlatformSettings(db);
    const ownerExists = Boolean(db.prepare("SELECT 1 FROM users WHERE role = 'OWNER'").get());
    const adminExists = Boolean(db.prepare("SELECT 1 FROM users WHERE role = 'ADMIN'").get());
    const posts = listPosts(db).map(serializePost);
    res.json({
      jnkie: jnkieClient.getIntegrationNote(),
      settings,
      posts,
      bootstrapRequired: !ownerExists || !adminExists,
      missingRoles: {
        owner: !ownerExists,
        admin: !adminExists,
      },
    });
  });

  app.get('/api/public/posts', (_req, res) => {
    res.json({ posts: listPosts(db).map(serializePost) });
  });

  // One-time bootstrap for single OWNER and single ADMIN when env vars are not pre-configured
  app.post('/api/auth/bootstrap', (req, res) => {
    const ownerExists = Boolean(db.prepare("SELECT 1 FROM users WHERE role = 'OWNER'").get());
    const adminExists = Boolean(db.prepare("SELECT 1 FROM users WHERE role = 'ADMIN'").get());

    if (ownerExists && adminExists) {
      res.status(409).json({ error: 'Owner and Administrator accounts are already provisioned.' });
      return;
    }

    const { ownerUsername, ownerPassword, adminUsername, adminPassword } = req.body ?? {};

    let validatedOwnerUser: string | null = null;
    let validatedOwnerPass: string | null = null;
    let validatedAdminUser: string | null = null;
    let validatedAdminPass: string | null = null;

    if (!ownerExists) {
      const u = validateUsername(ownerUsername);
      const p = validatePassword(ownerPassword);
      if (!u.valid) {
        res.status(400).json({ error: `Owner username: ${u.error}` });
        return;
      }
      if (!p.valid) {
        res.status(400).json({ error: `Owner password: ${p.error}` });
        return;
      }
      validatedOwnerUser = u.value;
      validatedOwnerPass = p.value;
    }

    if (!adminExists) {
      const u = validateUsername(adminUsername);
      const p = validatePassword(adminPassword);
      if (!u.valid) {
        res.status(400).json({ error: `Admin username: ${u.error}` });
        return;
      }
      if (!p.valid) {
        res.status(400).json({ error: `Admin password: ${p.error}` });
        return;
      }
      validatedAdminUser = u.value;
      validatedAdminPass = p.value;
    }

    if (
      validatedOwnerUser &&
      validatedAdminUser &&
      validatedOwnerUser.toLowerCase() === validatedAdminUser.toLowerCase()
    ) {
      res.status(400).json({ error: 'Owner and Administrator usernames must be distinct.' });
      return;
    }

    try {
      db.exec('BEGIN IMMEDIATE');
      if (!ownerExists && validatedOwnerUser && validatedOwnerPass) {
        const collision = db
          .prepare('SELECT id FROM users WHERE username_lower = ?')
          .get(validatedOwnerUser.toLowerCase());
        if (collision) {
          db.exec('ROLLBACK');
          res.status(409).json({ error: 'Owner username is already taken.' });
          return;
        }
        upsertSinglePrivilegedAccount(db, 'OWNER', validatedOwnerUser, validatedOwnerPass);
      }

      if (!adminExists && validatedAdminUser && validatedAdminPass) {
        const collision = db
          .prepare('SELECT id FROM users WHERE username_lower = ?')
          .get(validatedAdminUser.toLowerCase());
        if (collision) {
          db.exec('ROLLBACK');
          res.status(409).json({ error: 'Administrator username is already taken.' });
          return;
        }
        upsertSinglePrivilegedAccount(db, 'ADMIN', validatedAdminUser, validatedAdminPass);
      }

      addAuditLog(db, {
        action: 'SYSTEM_BOOTSTRAP',
        detail: 'Provisioned single Owner and Administrator authority accounts.',
      });
      db.exec('COMMIT');

      res.status(201).json({
        ok: true,
        message: 'Authority accounts provisioned. You may now sign in.',
      });
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      const message = err instanceof Error ? err.message : 'Provisioning failed.';
      res.status(500).json({ error: message });
    }
  });

  // Member registration: ONLY username, password, licenseKey
  app.post('/api/auth/register', async (req, res) => {
    const settings = getPlatformSettings(db);
    if (!settings.registrationEnabled) {
      res.status(403).json({ error: 'Member registration is currently paused by platform administration.' });
      return;
    }

    const bodyKeys = Object.keys(req.body ?? {});
    const allowedFields = new Set(['username', 'password', 'licenseKey']);
    for (const key of bodyKeys) {
      if (!allowedFields.has(key)) {
        res.status(400).json({ error: `Unexpected field "${key}". Registration accepts only username, password, and licenseKey.` });
        return;
      }
    }

    const usernameCheck = validateUsername(req.body?.username);
    if (!usernameCheck.valid) {
      res.status(400).json({ error: usernameCheck.error });
      return;
    }

    const passwordCheck = validatePassword(req.body?.password);
    if (!passwordCheck.valid) {
      res.status(400).json({ error: passwordCheck.error });
      return;
    }

    const keyCheck = validateLicenseKey(req.body?.licenseKey);
    if (!keyCheck.valid) {
      res.status(400).json({ error: 'Invalid key' });
      return;
    }

    const username = usernameCheck.value;
    const usernameLower = username.toLowerCase();
    const licenseKey = keyCheck.value;

    const existingUser = db.prepare('SELECT id FROM users WHERE username_lower = ?').get(usernameLower);
    if (existingUser) {
      res.status(409).json({ error: 'Username is already registered.' });
      return;
    }

    const existingLicense = db.prepare('SELECT id FROM licenses WHERE license_key = ?').get(licenseKey);
    if (existingLicense) {
      res.status(409).json({ error: 'error: Key already in use!' });
      return;
    }

    // Verify with JNKIE REST API v2 (server-side only)
    const verifyResult = await jnkieClient.verifyLicenseKey(licenseKey);
    if (!verifyResult.ok || !verifyResult.keyData) {
      res.status(verifyResult.status).json({
        error: verifyResult.error || 'Invalid key',
        code: verifyResult.code,
      });
      return;
    }

    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    const licenseId = crypto.randomUUID();
    const passwordHash = hashPassword(passwordCheck.value);
    const defaultPermissions = JSON.stringify({ canViewDownloads: true, canSelfResetHwid: false });

    try {
      db.exec('BEGIN IMMEDIATE');

      // Re-check uniqueness inside transaction to prevent concurrent duplicate claims
      if (db.prepare('SELECT id FROM users WHERE username_lower = ?').get(usernameLower)) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Username is already registered.' });
        return;
      }
      if (db.prepare('SELECT id FROM licenses WHERE license_key = ?').get(licenseKey)) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'error: Key already in use!' });
        return;
      }

      clearDeletedAccountUsername(db, usernameLower);
      db.prepare(`
        INSERT INTO users (id, username, username_lower, password_hash, role, is_banned, ban_reason, permissions_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'MEMBER', 0, NULL, ?, ?, ?)
      `).run(userId, username, usernameLower, passwordHash, defaultPermissions, now, now);

      const boundHwid = verifyResult.keyData.hwid;
      db.prepare(`
        INSERT INTO licenses (
          id, user_id, license_key, jnkie_key_id, status, tier_name, is_premium,
          hwid, hwid_status, hwid_bound_at, expires_at, claimed_at, last_verified_at
        )
        VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        licenseId,
        userId,
        verifyResult.keyData.keyValue,
        verifyResult.keyData.jnkieKeyId,
        verifyResult.keyData.tierName,
        verifyResult.keyData.isPremium ? 1 : 0,
        boundHwid,
        boundHwid ? 'BOUND' : 'UNBOUND',
        boundHwid ? now : null,
        verifyResult.keyData.expiresAt,
        now,
        now
      );

      addNotification(
        db,
        userId,
        'License verified & bound',
        `Key claimed for ${username} (${verifyResult.keyData.tierName} tier).`,
        'LICENSE'
      );

      addAuditLog(db, {
        actorId: userId,
        actorUsername: username,
        action: 'MEMBER_REGISTERED',
        targetUserId: userId,
        targetUsername: username,
        detail: `Claimed JNKIE key ID ${verifyResult.keyData.jnkieKeyId}`,
      });

      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      const message = err instanceof Error ? err.message : 'Account registration failed.';
      if (message.includes('UNIQUE')) {
        const isLicenseConflict = message.includes('licenses.license_key');
        res.status(409).json({
          error: isLicenseConflict ? 'error: Key already in use!' : 'Username is already registered.',
        });
        return;
      }
      res.status(500).json({ error: message });
      return;
    }

    const token = createSessionForUser(userId);
    const createdUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as unknown as UserRow;
    const createdLicense = db.prepare('SELECT * FROM licenses WHERE id = ?').get(licenseId) as unknown as LicenseRow;

    res.status(201).json({
      token,
      user: serializeUser(createdUser),
      license: serializeLicense(createdLicense),
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const usernameCheck = validateUsername(req.body?.username);
    const passwordRaw = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!usernameCheck.valid || !passwordRaw) {
      res.status(400).json({ error: 'Valid username and password are required.' });
      return;
    }

    const usernameLower = usernameCheck.value.toLowerCase();
    const user = db
      .prepare('SELECT * FROM users WHERE username_lower = ?')
      .get(usernameLower) as UserRow | undefined;

    if (!user) {
      const deleted = findDeletedAccountByUsername(db, usernameLower);
      if (deleted && verifyPassword(passwordRaw, deleted.password_hash)) {
        res.status(403).json({ error: 'This account has been deleted, Contact support' });
        return;
      }
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    if (!verifyPassword(passwordRaw, user.password_hash)) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    if (user.is_banned) {
      res.status(403).json({
        error: user.ban_reason ? `Account suspended: ${user.ban_reason}` : 'This account has been banned.',
      });
      return;
    }

    const token = createSessionForUser(user.id);
    const license = db.prepare('SELECT * FROM licenses WHERE user_id = ?').get(user.id) as LicenseRow | undefined;

    addAuditLog(db, {
      actorId: user.id,
      actorUsername: user.username,
      action: 'LOGIN',
      detail: `Signed in with role ${user.role}`,
    });

    res.json({
      token,
      user: serializeUser(user),
      license: serializeLicense(license),
    });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.auth) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(req.auth.sessionId);
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const license = db.prepare('SELECT * FROM licenses WHERE user_id = ?').get(user.id) as LicenseRow | undefined;
    const notifications = db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 20')
      .all(user.id) as unknown as NotificationRow[];
    const settings = getPlatformSettings(db);

    res.json({
      user: serializeUser(user),
      license: serializeLicense(license),
      notifications: notifications.map((n) => ({
        id: n.id,
        title: n.title,
        detail: n.detail,
        category: n.category,
        isRead: Boolean(n.is_read),
        createdAt: n.created_at,
      })),
      settings,
      jnkie: jnkieClient.getIntegrationNote(),
    });
  });

  // Member actions
  app.post('/api/member/verify-license', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const license = db.prepare('SELECT * FROM licenses WHERE user_id = ?').get(user.id) as LicenseRow | undefined;

    if (!license) {
      res.status(404).json({ error: 'No license key is bound to this account.' });
      return;
    }

    if (license.status === 'REVOKED') {
      res.json({ license: serializeLicense(license), verified: false, message: 'License has been revoked.' });
      return;
    }

    if (license.expires_at && Date.parse(license.expires_at) <= Date.now()) {
      db.prepare("UPDATE licenses SET status = 'EXPIRED' WHERE id = ?").run(license.id);
      const expired = db.prepare('SELECT * FROM licenses WHERE id = ?').get(license.id) as unknown as LicenseRow;
      res.json({ license: serializeLicense(expired), verified: false, message: 'License has expired.' });
      return;
    }

    if (jnkieClient.isConfigured()) {
      const remote = await jnkieClient.verifyLicenseKey(license.license_key);
      const now = new Date().toISOString();
      if (!remote.ok) {
        if (remote.code === 'KEY_INVALIDATED') {
          db.prepare("UPDATE licenses SET status = 'REVOKED', revoked_at = ?, last_verified_at = ? WHERE id = ?").run(
            now,
            now,
            license.id
          );
        } else if (remote.code === 'KEY_EXPIRED') {
          db.prepare("UPDATE licenses SET status = 'EXPIRED', last_verified_at = ? WHERE id = ?").run(now, license.id);
        }
        const refreshed = db.prepare('SELECT * FROM licenses WHERE id = ?').get(license.id) as unknown as LicenseRow;
        res.json({ license: serializeLicense(refreshed), verified: false, message: remote.error });
        return;
      }

      db.prepare('UPDATE licenses SET last_verified_at = ?, expires_at = ? WHERE id = ?').run(
        now,
        remote.keyData?.expiresAt ?? license.expires_at,
        license.id
      );
      const updated = db.prepare('SELECT * FROM licenses WHERE id = ?').get(license.id) as unknown as LicenseRow;
      res.json({ license: serializeLicense(updated), verified: true, message: 'License verified with JNKIE.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE licenses SET last_verified_at = ? WHERE id = ?').run(now, license.id);
    const updated = db.prepare('SELECT * FROM licenses WHERE id = ?').get(license.id) as unknown as LicenseRow;
    res.json({
      license: serializeLicense(updated),
      verified: updated.status === 'ACTIVE',
      message: 'Local claim status active (JNKIE live re-check requires JNKIE_API_KEY).',
    });
  });

  app.post('/api/member/bind-hwid', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const hwidRaw = typeof req.body?.hwid === 'string' ? req.body.hwid.trim() : '';
    if (hwidRaw.length < 6 || hwidRaw.length > 128 || /\s/.test(hwidRaw)) {
      res.status(400).json({ error: 'HWID must be 6–128 non-whitespace characters.' });
      return;
    }

    const license = db.prepare('SELECT * FROM licenses WHERE user_id = ?').get(user.id) as LicenseRow | undefined;
    if (!license) {
      res.status(404).json({ error: 'No license bound to this account.' });
      return;
    }
    if (license.status !== 'ACTIVE') {
      res.status(403).json({ error: 'Cannot bind HWID on an inactive or revoked license.' });
      return;
    }
    if (license.hwid && license.hwid_status === 'BOUND') {
      res.status(409).json({ error: 'An HWID is already bound. Request an HWID reset from an administrator.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare("UPDATE licenses SET hwid = ?, hwid_status = 'BOUND', hwid_bound_at = ? WHERE id = ?").run(
      hwidRaw,
      now,
      license.id
    );
    addNotification(db, user.id, 'HWID bound', `Hardware identifier ${hwidRaw.slice(0, 12)}... linked.`, 'SECURITY');
    const updated = db.prepare('SELECT * FROM licenses WHERE id = ?').get(license.id) as unknown as LicenseRow;
    res.json({ license: serializeLicense(updated) });
  });

  app.post('/api/member/reset-hwid', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const perms = parsePermissions(user.permissions_json);
    if (user.role === 'MEMBER' && !perms.canSelfResetHwid) {
      res.status(403).json({ error: 'Self HWID reset is not enabled for your account. Contact an administrator.' });
      return;
    }

    const license = db.prepare('SELECT * FROM licenses WHERE user_id = ?').get(user.id) as LicenseRow | undefined;
    if (!license) {
      res.status(404).json({ error: 'No license bound to this account.' });
      return;
    }

    const jnkieRes = await jnkieClient.resetKeyHwid(license.jnkie_key_id || license.license_key);
    if (!jnkieRes.ok) {
      res.status(502).json({ error: jnkieRes.error || 'Failed to reset HWID in JNKIE.' });
      return;
    }

    db.prepare("UPDATE licenses SET hwid = NULL, hwid_status = 'RESET', hwid_bound_at = NULL WHERE id = ?").run(
      license.id
    );
    addNotification(db, user.id, 'HWID reset', 'Your hardware binding has been cleared.', 'SECURITY');
    const updated = db.prepare('SELECT * FROM licenses WHERE id = ?').get(license.id) as unknown as LicenseRow;
    res.json({ license: serializeLicense(updated) });
  });

  app.post('/api/member/password', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPasswordCheck = validatePassword(req.body?.newPassword);

    if (!currentPassword || !verifyPassword(currentPassword, user.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (!newPasswordCheck.valid) {
      res.status(400).json({ error: newPasswordCheck.error });
      return;
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(newPasswordCheck.value),
      now,
      user.id
    );
    addNotification(db, user.id, 'Password updated', 'Your account password was changed.', 'SECURITY');
    addAuditLog(db, {
      actorId: user.id,
      actorUsername: user.username,
      action: 'PASSWORD_CHANGED',
      targetUserId: user.id,
      targetUsername: user.username,
    });
    res.json({ ok: true, message: 'Password updated successfully.' });
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.auth!.user.id);
    res.json({ ok: true });
  });

  // Admin endpoints (ADMIN & OWNER; Admin restricted to MEMBER targets only)
  app.get('/api/admin/members', requireAuth, requireRole('ADMIN', 'OWNER'), (req: AuthedRequest, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.toLowerCase() : 'all';

    const rows = db
      .prepare(`
        SELECT
          u.id AS u_id, u.username, u.role, u.is_banned, u.ban_reason, u.permissions_json, u.created_at, u.updated_at,
          l.id AS l_id, l.license_key, l.jnkie_key_id, l.status AS l_status, l.tier_name, l.is_premium,
          l.hwid, l.hwid_status, l.hwid_bound_at, l.expires_at, l.claimed_at, l.last_verified_at, l.revoked_at, l.revoked_by
        FROM users u
        LEFT JOIN licenses l ON l.user_id = u.id
        WHERE u.role = 'MEMBER'
        ORDER BY u.created_at DESC
      `)
      .all() as Array<Record<string, unknown>>;

    const mapped = rows.map((r) => ({
      user: {
        id: String(r.u_id),
        username: String(r.username),
        role: String(r.role) as AccountRole,
        isBanned: Boolean(r.is_banned),
        banReason: (r.ban_reason as string | null) ?? null,
        permissions: parsePermissions(String(r.permissions_json)),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      },
      license: r.l_id
        ? {
            id: String(r.l_id),
            licenseKey: String(r.license_key),
            jnkieKeyId: (r.jnkie_key_id as string | null) ?? null,
            status: String(r.l_status),
            tierName: (r.tier_name as string | null) ?? null,
            isPremium: Boolean(r.is_premium),
            hwid: (r.hwid as string | null) ?? null,
            hwidStatus: String(r.hwid_status),
            hwidBoundAt: (r.hwid_bound_at as string | null) ?? null,
            expiresAt: (r.expires_at as string | null) ?? null,
            claimedAt: String(r.claimed_at),
            lastVerifiedAt: (r.last_verified_at as string | null) ?? null,
            revokedAt: (r.revoked_at as string | null) ?? null,
            revokedBy: (r.revoked_by as string | null) ?? null,
          }
        : null,
    }));

    const summary = {
      totalMembers: mapped.length,
      activeLicenses: mapped.filter((m) => !m.user.isBanned && m.license?.status === 'ACTIVE').length,
      bannedMembers: mapped.filter((m) => m.user.isBanned).length,
      revokedLicenses: mapped.filter((m) => m.license?.status === 'REVOKED').length,
    };

    const filtered = mapped.filter((m) => {
      if (statusFilter === 'active' && (m.user.isBanned || m.license?.status !== 'ACTIVE')) return false;
      if (statusFilter === 'banned' && !m.user.isBanned) return false;
      if (statusFilter === 'revoked' && m.license?.status !== 'REVOKED') return false;
      if (search) {
        const nameMatch = m.user.username.toLowerCase().includes(search);
        const keyMatch = (m.license?.licenseKey ?? '').toLowerCase().includes(search);
        const hwidMatch = (m.license?.hwid ?? '').toLowerCase().includes(search);
        return nameMatch || keyMatch || hwidMatch;
      }
      return true;
    });

    res.json({ members: filtered, summary });
  });

  function resolveAdminTarget(actor: UserRow, targetId: string, res: Response): UserRow | null {
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as UserRow | undefined;
    if (!target) {
      res.status(404).json({ error: 'Target account not found.' });
      return null;
    }
    if (target.role === 'OWNER') {
      res.status(403).json({ error: 'Owner account cannot be modified or overridden.' });
      return null;
    }
    if (actor.role === 'ADMIN' && target.role !== 'MEMBER') {
      res.status(403).json({ error: 'Administrators can only manage Member accounts.' });
      return null;
    }
    return target;
  }

  app.post('/api/admin/members/:id/ban', requireAuth, requireRole('ADMIN', 'OWNER'), (req: AuthedRequest, res) => {
    const actor = req.auth!.user;
    const target = resolveAdminTarget(actor, String(req.params.id), res);
    if (!target) return;

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 180) : '';
    const now = new Date().toISOString();

    db.prepare('UPDATE users SET is_banned = 1, ban_reason = ?, updated_at = ? WHERE id = ?').run(
      reason || 'Suspended by administration',
      now,
      target.id
    );
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
    addAuditLog(db, {
      actorId: actor.id,
      actorUsername: actor.username,
      action: 'USER_BANNED',
      targetUserId: target.id,
      targetUsername: target.username,
      detail: reason || 'Suspended by administration',
    });

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(target.id) as unknown as UserRow;
    res.json({ user: serializeUser(updated) });
  });

  app.post('/api/admin/members/:id/unban', requireAuth, requireRole('ADMIN', 'OWNER'), (req: AuthedRequest, res) => {
    const actor = req.auth!.user;
    const target = resolveAdminTarget(actor, String(req.params.id), res);
    if (!target) return;

    const now = new Date().toISOString();
    db.prepare('UPDATE users SET is_banned = 0, ban_reason = NULL, updated_at = ? WHERE id = ?').run(now, target.id);
    addNotification(db, target.id, 'Account reinstated', `Access restored by ${actor.username}.`, 'SECURITY');
    addAuditLog(db, {
      actorId: actor.id,
      actorUsername: actor.username,
      action: 'USER_UNBANNED',
      targetUserId: target.id,
      targetUsername: target.username,
    });

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(target.id) as unknown as UserRow;
    res.json({ user: serializeUser(updated) });
  });

  app.post(
    '/api/admin/members/:id/revoke-license',
    requireAuth,
    requireRole('ADMIN', 'OWNER'),
    async (req: AuthedRequest, res) => {
      const actor = req.auth!.user;
      const target = resolveAdminTarget(actor, String(req.params.id), res);
      if (!target) return;

      const license = db.prepare('SELECT * FROM licenses WHERE user_id = ?').get(target.id) as LicenseRow | undefined;
      if (!license) {
        res.status(404).json({ error: 'This user does not have a claimed license.' });
        return;
      }

      const jnkieRes = await jnkieClient.invalidateKey(license.jnkie_key_id || license.license_key);
      if (!jnkieRes.ok) {
        res.status(502).json({ error: jnkieRes.error || 'Failed to revoke key in JNKIE.' });
        return;
      }

      const now = new Date().toISOString();
      db.prepare("UPDATE licenses SET status = 'REVOKED', revoked_at = ?, revoked_by = ? WHERE id = ?").run(
        now,
        actor.username,
        license.id
      );
      addNotification(
        db,
        target.id,
        'License revoked',
        `Your license key was revoked by ${actor.username}.`,
        'LICENSE'
      );
      addAuditLog(db, {
        actorId: actor.id,
        actorUsername: actor.username,
        action: 'LICENSE_REVOKED',
        targetUserId: target.id,
        targetUsername: target.username,
        detail: `Revoked key ${license.license_key.slice(0, 6)}...`,
      });

      const updated = db.prepare('SELECT * FROM licenses WHERE id = ?').get(license.id) as unknown as LicenseRow;
      res.json({ license: serializeLicense(updated), jnkieSynced: !jnkieRes.skipped });
    }
  );

  app.post(
    '/api/admin/members/:id/reset-hwid',
    requireAuth,
    requireRole('ADMIN', 'OWNER'),
    async (req: AuthedRequest, res) => {
      const actor = req.auth!.user;
      const target = resolveAdminTarget(actor, String(req.params.id), res);
      if (!target) return;

      const license = db.prepare('SELECT * FROM licenses WHERE user_id = ?').get(target.id) as LicenseRow | undefined;
      if (!license) {
        res.status(404).json({ error: 'This user does not have a claimed license.' });
        return;
      }

      const jnkieRes = await jnkieClient.resetKeyHwid(license.jnkie_key_id || license.license_key);
      if (!jnkieRes.ok) {
        res.status(502).json({ error: jnkieRes.error || 'Failed to reset HWID in JNKIE.' });
        return;
      }

      db.prepare("UPDATE licenses SET hwid = NULL, hwid_status = 'RESET', hwid_bound_at = NULL WHERE id = ?").run(
        license.id
      );
      addNotification(
        db,
        target.id,
        'HWID reset completed',
        `Your hardware binding was reset by ${actor.username}.`,
        'SECURITY'
      );
      addAuditLog(db, {
        actorId: actor.id,
        actorUsername: actor.username,
        action: 'HWID_RESET',
        targetUserId: target.id,
        targetUsername: target.username,
      });

      const updated = db.prepare('SELECT * FROM licenses WHERE id = ?').get(license.id) as unknown as LicenseRow;
      res.json({ license: serializeLicense(updated), jnkieSynced: !jnkieRes.skipped });
    }
  );

  app.delete('/api/admin/members/:id', requireAuth, requireRole('ADMIN', 'OWNER'), (req: AuthedRequest, res) => {
    const actor = req.auth!.user;
    const target = resolveAdminTarget(actor, String(req.params.id), res);
    if (!target) return;

    try {
      db.exec('BEGIN IMMEDIATE');
      recordDeletedAccountAndRemoveUser(db, target, actor.username);
      addAuditLog(db, {
        actorId: actor.id,
        actorUsername: actor.username,
        action: 'ACCOUNT_DELETED',
        targetUserId: target.id,
        targetUsername: target.username,
        detail: `Deleted ${target.role} account`,
      });
      db.exec('COMMIT');
      res.json({ ok: true, deletedUserId: target.id, username: target.username });
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      const message = err instanceof Error ? err.message : 'Unable to delete account.';
      res.status(500).json({ error: message });
    }
  });

  // Owner-only endpoints
  app.get('/api/owner/overview', requireAuth, requireRole('OWNER'), (_req: AuthedRequest, res) => {
    const users = db.prepare('SELECT * FROM users ORDER BY created_at DESC').all() as unknown as UserRow[];
    const licenses = db.prepare('SELECT * FROM licenses').all() as unknown as LicenseRow[];
    const licenseByUser = new Map(licenses.map((l) => [l.user_id, l]));
    const auditLogs = db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 40')
      .all() as Array<Record<string, unknown>>;

    const accounts = users.map((u) => ({
      user: serializeUser(u),
      license: serializeLicense(licenseByUser.get(u.id)),
    }));

    const adminAccount = accounts.find((a) => a.user.role === 'ADMIN') ?? null;
    const memberAccounts = accounts.filter((a) => a.user.role === 'MEMBER');

    res.json({
      accounts,
      adminAccount,
      summary: {
        totalAccounts: accounts.length,
        totalMembers: memberAccounts.length,
        activeLicenses: memberAccounts.filter((m) => !m.user.isBanned && m.license?.status === 'ACTIVE').length,
        bannedAccounts: accounts.filter((m) => m.user.isBanned).length,
        revokedLicenses: memberAccounts.filter((m) => m.license?.status === 'REVOKED').length,
      },
      settings: getPlatformSettings(db),
      jnkie: jnkieClient.getIntegrationNote(),
      posts: listPosts(db).map(serializePost),
      auditLogs: auditLogs.map((log) => ({
        id: String(log.id),
        actorUsername: (log.actor_username as string | null) ?? 'SYSTEM',
        action: String(log.action),
        targetUsername: (log.target_username as string | null) ?? null,
        detail: (log.detail as string | null) ?? null,
        createdAt: String(log.created_at),
      })),
    });
  });

  app.post('/api/owner/posts', requireAuth, requireRole('OWNER'), (req: AuthedRequest, res) => {
    const actor = req.auth!.user;
    const rawCategory = typeof req.body?.category === 'string' ? req.body.category.trim().toUpperCase() : '';
    if (rawCategory !== 'NEWS' && rawCategory !== 'UPDATES') {
      res.status(400).json({ error: 'Category must be NEWS or UPDATES.' });
      return;
    }

    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (title.length < 2 || title.length > 120) {
      res.status(400).json({ error: 'Post title must be between 2 and 120 characters.' });
      return;
    }
    if (body.length < 2 || body.length > 4000) {
      res.status(400).json({ error: 'Post content must be between 2 and 4000 characters.' });
      return;
    }

    const post = createPost(db, {
      category: rawCategory as PostCategory,
      title,
      body,
      authorId: actor.id,
      authorUsername: actor.username,
    });

    addAuditLog(db, {
      actorId: actor.id,
      actorUsername: actor.username,
      action: 'POST_CREATED',
      detail: `[${post.category}] ${post.title}`,
    });

    res.status(201).json({ post: serializePost(post) });
  });

  app.delete('/api/owner/posts/:id', requireAuth, requireRole('OWNER'), (req: AuthedRequest, res) => {
    const actor = req.auth!.user;
    const postId = String(req.params.id);
    const removed = deletePost(db, postId);
    if (!removed) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }

    addAuditLog(db, {
      actorId: actor.id,
      actorUsername: actor.username,
      action: 'POST_DELETED',
      detail: `[${removed.category}] ${removed.title}`,
    });

    res.json({ ok: true, id: postId });
  });

  app.patch('/api/owner/users/:id/permissions', requireAuth, requireRole('OWNER'), (req: AuthedRequest, res) => {
    const actor = req.auth!.user;
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(String(req.params.id)) as UserRow | undefined;
    if (!target) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    if (target.role === 'OWNER') {
      res.status(400).json({ error: 'Owner retains unrestricted platform permissions.' });
      return;
    }

    const current = parsePermissions(target.permissions_json);
    const updatedPerms = {
      canViewDownloads:
        typeof req.body?.canViewDownloads === 'boolean' ? req.body.canViewDownloads : current.canViewDownloads,
      canSelfResetHwid:
        typeof req.body?.canSelfResetHwid === 'boolean' ? req.body.canSelfResetHwid : current.canSelfResetHwid,
    };

    const now = new Date().toISOString();
    db.prepare('UPDATE users SET permissions_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(updatedPerms),
      now,
      target.id
    );
    addNotification(
      db,
      target.id,
      'Permissions updated',
      `Your account permissions were adjusted by Owner ${actor.username}.`,
      'SYSTEM'
    );
    addAuditLog(db, {
      actorId: actor.id,
      actorUsername: actor.username,
      action: 'PERMISSIONS_UPDATED',
      targetUserId: target.id,
      targetUsername: target.username,
      detail: JSON.stringify(updatedPerms),
    });

    const refreshed = db.prepare('SELECT * FROM users WHERE id = ?').get(target.id) as unknown as UserRow;
    res.json({ user: serializeUser(refreshed) });
  });

  app.post('/api/owner/admin/rotate', requireAuth, requireRole('OWNER'), (req: AuthedRequest, res) => {
    const actor = req.auth!.user;
    const usernameCheck = validateUsername(req.body?.username);
    const passwordCheck = validatePassword(req.body?.password);

    if (!usernameCheck.valid) {
      res.status(400).json({ error: usernameCheck.error });
      return;
    }
    if (!passwordCheck.valid) {
      res.status(400).json({ error: passwordCheck.error });
      return;
    }

    const existingOwner = db
      .prepare("SELECT id FROM users WHERE username_lower = ? AND role != 'ADMIN'")
      .get(usernameCheck.value.toLowerCase());
    if (existingOwner) {
      res.status(409).json({ error: 'That username is already in use by another account.' });
      return;
    }

    const updatedAdmin = upsertSinglePrivilegedAccount(db, 'ADMIN', usernameCheck.value, passwordCheck.value);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(updatedAdmin.id);
    addAuditLog(db, {
      actorId: actor.id,
      actorUsername: actor.username,
      action: 'ADMIN_ROTATED',
      targetUserId: updatedAdmin.id,
      targetUsername: updatedAdmin.username,
      detail: 'Replaced single Administrator credentials.',
    });

    res.json({ admin: serializeUser(updatedAdmin) });
  });

  app.put('/api/owner/settings', requireAuth, requireRole('OWNER'), (req: AuthedRequest, res) => {
    const actor = req.auth!.user;
    let validatedDiscordUrl: string | undefined;
    if (req.body?.discordUrl !== undefined) {
      const check = validateDiscordUrl(req.body.discordUrl);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      validatedDiscordUrl = check.value;
    }

    const updated = updatePlatformSettings(db, {
      registrationEnabled:
        typeof req.body?.registrationEnabled === 'boolean' ? req.body.registrationEnabled : undefined,
      requireHwidBinding:
        typeof req.body?.requireHwidBinding === 'boolean' ? req.body.requireHwidBinding : undefined,
      platformNotice: typeof req.body?.platformNotice === 'string' ? req.body.platformNotice : undefined,
      serviceLabel: typeof req.body?.serviceLabel === 'string' ? req.body.serviceLabel : undefined,
      discordUrl: validatedDiscordUrl,
    });

    addAuditLog(db, {
      actorId: actor.id,
      actorUsername: actor.username,
      action: 'PLATFORM_SETTINGS_UPDATED',
      detail: `registration=${updated.registrationEnabled}, hwidRequired=${updated.requireHwidBinding}`,
    });

    res.json({ settings: updated });
  });

  // Live Lua Script Config Sync API (Dashboard + Roblox game:HttpGet)
  app.get('/api/config', requireConfigAuth, (req: AuthedRequest, res) => {
    const row = getOrCreateScriptConfig(db, req.auth!.user.id);
    res.json({
      version: row.version,
      source: row.source,
      syncToken: row.sync_token,
      lastPoll: row.last_poll_ms,
    });
  });

  app.post('/api/apply', requireConfigAuth, (req: AuthedRequest, res) => {
    const validation = validateLuaConfig(req.body?.source);
    if (!validation.valid || !validation.source) {
      res.status(400).json({
        error: validation.error || 'Invalid Lua configuration.',
        line: validation.line ?? null,
        column: validation.column ?? null,
      });
      return;
    }

    const updated = applyScriptConfig(db, req.auth!.user.id, validation.source);
    addAuditLog(db, {
      actorId: req.auth!.user.id,
      actorUsername: req.auth!.user.username,
      action: 'SCRIPT_CONFIG_APPLIED',
      detail: `Applied live script config v${updated.version}`,
    });

    res.json({
      version: updated.version,
      source: updated.source,
    });
  });

  // Poll endpoint intended exclusively for the in-game Luau loop (records lastPoll)
  app.get('/api/poll', requireConfigAuth, (req: AuthedRequest, res) => {
    const rawSince = req.query.since;
    const since = typeof rawSince === 'string' && rawSince.trim() !== '' ? Number(rawSince) : 0;
    const row = recordScriptPoll(db, req.auth!.user.id, Date.now());

    if (Number.isFinite(since) && since === row.version) {
      res.json({ version: row.version, changed: false });
      return;
    }

    res.json({
      version: row.version,
      changed: true,
      source: row.source,
    });
  });

  // Read-only status polling for the web dashboard (must NOT mutate lastPoll)
  app.get('/api/status', requireConfigAuth, (req: AuthedRequest, res) => {
    const row = getOrCreateScriptConfig(db, req.auth!.user.id);
    res.json({
      version: row.version,
      lastPoll: row.last_poll_ms,
    });
  });

  app.get('/api/configs', requireConfigAuth, (req: AuthedRequest, res) => {
    const configs = listSavedScriptConfigs(db, req.auth!.user.id);
    res.json({ configs });
  });

  app.post('/api/configs', requireConfigAuth, (req: AuthedRequest, res) => {
    const nameCheck = validateConfigName(req.body?.name);
    if (!nameCheck.valid) {
      res.status(400).json({ error: nameCheck.error });
      return;
    }

    const luaCheck = validateLuaConfig(req.body?.source);
    if (!luaCheck.valid || !luaCheck.source) {
      res.status(400).json({
        error: luaCheck.error || 'Invalid Lua configuration.',
        line: luaCheck.line ?? null,
        column: luaCheck.column ?? null,
      });
      return;
    }

    const saved = saveNamedScriptConfig(db, req.auth!.user.id, nameCheck.value, luaCheck.source);
    res.status(201).json({ config: saved });
  });

  app.post('/api/configs/load', requireConfigAuth, (req: AuthedRequest, res) => {
    const nameCheck = validateConfigName(req.body?.name);
    if (!nameCheck.valid) {
      res.status(400).json({ error: nameCheck.error });
      return;
    }

    const updated = loadNamedScriptConfig(db, req.auth!.user.id, nameCheck.value);
    if (!updated) {
      res.status(404).json({ error: `Saved config "${nameCheck.value}" was not found.` });
      return;
    }

    addAuditLog(db, {
      actorId: req.auth!.user.id,
      actorUsername: req.auth!.user.username,
      action: 'SCRIPT_CONFIG_LOADED',
      detail: `Loaded saved config "${nameCheck.value}" (v${updated.version})`,
    });

    res.json({
      version: updated.version,
      source: updated.source,
    });
  });

  app.delete('/api/configs/:name', requireConfigAuth, (req: AuthedRequest, res) => {
    const nameCheck = validateConfigName(decodeURIComponent(String(req.params.name ?? '')));
    if (!nameCheck.valid) {
      res.status(400).json({ error: nameCheck.error });
      return;
    }

    const deleted = deleteNamedScriptConfig(db, req.auth!.user.id, nameCheck.value);
    if (!deleted) {
      res.status(404).json({ error: `Saved config "${nameCheck.value}" was not found.` });
      return;
    }

    res.json({ ok: true, name: nameCheck.value });
  });

  app.post('/api/reset', requireConfigAuth, (req: AuthedRequest, res) => {
    const updated = resetScriptConfig(db, req.auth!.user.id);
    addAuditLog(db, {
      actorId: req.auth!.user.id,
      actorUsername: req.auth!.user.username,
      action: 'SCRIPT_CONFIG_RESET',
      detail: `Restored default script config (v${updated.version})`,
    });

    res.json({
      version: updated.version,
      source: updated.source,
    });
  });

  return app;
}
