// server/vercelEntry.ts
import express2 from "express";

// server/db.ts
import fs from "node:fs";
import path from "node:path";
import crypto2 from "node:crypto";
import { DatabaseSync } from "node:sqlite";

// server/crypto.ts
import crypto from "node:crypto";
var SCRYPT_N = 16384;
var SCRYPT_R = 8;
var SCRYPT_P = 1;
var KEY_LEN = 64;
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P
  });
  return `scrypt$${salt}$${derived.toString("hex")}`;
}
function verifyPassword(password, storedHash) {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const derived = crypto.scryptSync(password, salt, expected.length, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P
  });
  if (derived.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}
function generateSessionToken() {
  return crypto.randomBytes(32).toString("hex");
}
function hashSessionToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}
function validateUsername(raw) {
  if (typeof raw !== "string") {
    return { valid: false, value: "", error: "Username is required." };
  }
  const trimmed = raw.trim();
  if (trimmed.length < 3 || trimmed.length > 32) {
    return { valid: false, value: "", error: "Username must be between 3 and 32 characters." };
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
    return {
      valid: false,
      value: "",
      error: "Username may only contain letters, numbers, underscores, and hyphens."
    };
  }
  return { valid: true, value: trimmed };
}
function validatePassword(raw) {
  if (typeof raw !== "string") {
    return { valid: false, value: "", error: "Password is required." };
  }
  if (raw.length < 8 || raw.length > 128) {
    return { valid: false, value: "", error: "Password must be between 8 and 128 characters." };
  }
  return { valid: true, value: raw };
}
function validateLicenseKey(raw) {
  if (typeof raw !== "string") {
    return { valid: false, value: "", error: "License key is required." };
  }
  const trimmed = raw.trim();
  if (trimmed.length < 6 || trimmed.length > 128) {
    return { valid: false, value: "", error: "License key must be between 6 and 128 characters." };
  }
  if (/\s/.test(trimmed)) {
    return { valid: false, value: "", error: "License key cannot contain whitespace." };
  }
  return { valid: true, value: trimmed };
}
function validateDiscordUrl(raw) {
  if (typeof raw !== "string") {
    return { valid: false, value: "", error: "Discord link must be a string." };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true, value: "" };
  }
  if (trimmed.length > 300) {
    return { valid: false, value: "", error: "Discord link must be 300 characters or fewer." };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { valid: false, value: "", error: "Discord link must start with https:// or http://." };
    }
    return { valid: true, value: parsed.toString() };
  } catch {
    return { valid: false, value: "", error: "Please enter a valid Discord URL (e.g. https://discord.gg/...)." };
  }
}

// server/luaConfig.ts
import luaparse from "luaparse";
var DEFAULT_CELINE_CONFIG_LUA = `{
    ["Keybinds"] = {
        ["SilentAimTarget"]   = "C", ["TriggerbotTarget"] = "T", ["AimAssist"] = "Q",
        ["WalkSpeed"] = "N", ["JumpPower"] = "M", ["ESPToggle"] = "P",
        ["Fly"] = "F", ["ForceHit"] = "G", ["HitPartOverride"] = "L",
    },

    ["Checks"] = {
        ["ForSelection"] = {
            ["Knocked"] = false, ["Grabbed"] = false, ["Forcefield"] = false, ["Dead"] = true,
            ["SelfKnocked"] = false, ["SelfDead"] = false, ["WallCheck"] = false,
        },
        ["ForFeatures"] = {
            ["Knocked"] = false, ["Grabbed"] = true, ["Forcefield"] = false, ["Dead"] = false,
            ["SelfKnocked"] = true, ["SelfDead"] = true, ["WallCheck"] = false,
        },
    },

    ["Lighting"] = {
        ["FullBright"] = false,
        ["Ambient"] = false, --// Color3 to force, false to disable
        ["Skybox"] = "", --// ex. Purple
    },

    ["AntiStomp"] = { ["Enabled"] = false },

    ["AutoArmor"] = {
        ["Enabled"] = false,
        ["Type"] = "FullArmor", --// MediumArmor, HighMediumArmor, FullArmor
        ["Threshold"] = 30, --// autobuy below this
    },

    ["InfiniteZoom"] = { ["Enabled"] = false },
    ["ChatSpy"] = { ["Enabled"] = false },

    ["CustomCursor"] = {
        ["Enabled"] = false,
        ["CursorId"] = "12493805713", --// cursors.dev
        ["Animated"] = false,
        ["Frames"] = {
            "rbxassetid://124821953531726",
            "rbxassetid://101724107953996",
        },
        ["AnimatedCursorSizeX"] = 32,
        ["AnimatedCursorSizeY"] = 32,
        ["FrameRate"] = 0.1,
    },

    ["FieldOfVision"] = { ["Enabled"] = false, ["Value"] = 120 },

    --[[
    ["Notifications"] = {
        ["Enabled"] = true,
        ["HitDetect"] = true,
    },
    ]]

    ["Main"] = {
        ["TargetArea"] = {
            ["Visible"] = false,
            ["Type"] = "2D", --// 2D, 3D
            ["ScreenArea"] = { ["X"] = math.huge, ["Y"] = math.huge },
            ["WorldArea"] = { ["X"] = math.huge, ["Y"] = math.huge, ["Z"] = math.huge },
        },
        ["Features"] = {
            ["SilentAim"] = "Manual", --// Manual, Automatic
            ["AimAssist"] = "Manual",
            ["Triggerbot"] = "Manual",
        },
    },

    ["SilentAim"] = {
        ["Enabled"] = true,
        ["Selection"] = "Target",
        ["MaxRange"] = math.huge,
        ["HitPart"] = "HumanoidRootPart", --// Nearest Point, Nearest Part, Head, HumanoidRootPart
        ["NearestPoint"] = {
            ["Plane"] = "Full", --// Vertical, Full
            ["Offset"] = 1, --// 0 = edge, 1 = center
            ["Precision"] = 1, --// 1 = instant, 0.5 = balanced, 0.01 = gradual
        },
        ["Prediction"] = { ["Enabled"] = false, ["Value"] = 0 },
        ["FOV"] = { ["Enabled"] = false, ["Visible"] = false, ["Size"] = math.huge },
        ["HitChance"] = 100,
        ["Rage"] = false,
        ["RageTool"] = "[Revolver]",
        ["RageDesyncDistance"] = 1000000000,
        ["RageAutoStomp"] = true,
    },

    ["AimAssist"] = {
        ["Enabled"] = true,
        ["Mode"] = "Toggle",
        ["Smoothing"] = 1,
        ["MaxRange"] = math.huge,
        ["HitPart"] = "HumanoidRootPart",
        ["Prediction"] = { ["Enabled"] = true, ["Value"] = 0 },
    },

    ["Triggerbot"] = {
        ["Enabled"] = true,
        ["Selection"] = "Target",
        ["Delay"] = 0,
        ["MaxRange"] = 100000,
        ["FOVSize"] = 100,
        ["Activation"] = "Toggle",
        ["Prediction"] = { ["Enabled"] = false, ["Value"] = 0 },
    },

    ["DelayChanger"] = {
        ["Enabled"] = false,
        ["Weapons"] = {
            ["[Double-Barrel SG]"] = 0,
            ["[Revolver]"] = 0,
            ["[TacticalShotgun]"] = 0,
        },
    },

    ["DoubleTap"] = {
        ["Enabled"] = false,
        ["Weapons"] = { "[Revolver]", "[Double-Barrel SG]" },
    },

    ["AntiAntiViewer"] = { ["Enabled"] = true },
    ["RangeEnhancer"] = { ["Enabled"] = false, ["Range"] = 100000 },

    ["ESP"] = {
        ["Enabled"] = true,
        ["TextSize"] = 13,
        ["Font"] = 4, --// 0 = UI, 1 = System, 2 = Plex, 3 = Monospace, 4 = Bold
        ["Color"] = Color3.fromRGB(255, 255, 255),
        ["LockedColor"] = Color3.fromRGB(255, 0, 0),
        ["ShowName"] = true,
        ["ShowHealth"] = true,
    },

    ["Movement"] = {
        ["WalkSpeed"] = { ["Enabled"] = true, ["Value"] = 900 },
        ["JumpPower"] = { ["Enabled"] = false, ["Value"] = 300 },
        ["Fly"] = { ["Enabled"] = true, ["Value"] = 50, ["Smooth"] = true },
        ["AntiFall"] = false,
        ["NoJumpCooldown"] = true,
    },

    ["Panel"] = {
        ["Enabled"] = true,
        ["Color"] = Color3.fromRGB(0, 0, 255),
        ["ShowTarget"] = true,
        ["ShowHealth"] = true,
        ["ShowArmor"] = true,
        ["ShowDistance"] = true,
        ["ShowTool"] = true,
        ["ShowFeatures"] = true,
        ["HideBG"] = true,
    },

    ["SkinModifications"] = {
        ["Enabled"] = false,
        ["Weapons"] = {
            ["[Revolver]"] = "Galaxy",
            ["[Double-Barrel SG]"] = "Galaxy",
            ["[TacticalShotgun]"] = "Galaxy",
            ["[Knife]"] = "Love Kukri",
        },
    },

    ["CharacterChanger"] = {
        ["Enabled"] = false,
        ["Username"] = "",
    },

    ["SpectateTarget"] = { ["Enabled"] = true, ["Keybind"] = "L" },
    ["PanicGround"] = { ["Enabled"] = true, ["Keybind"] = "Minus" },

    ["OrbitTarget"] = {
        ["Enabled"] = false,
        ["Keybind"] = "Y",
        ["Speed"] = 100,
        ["Radius"] = 6,
        ["Mode"] = "Figure8", --// Circle, Figure8, Vertical, Spiral
    },

    ["CustomCharacter"] = {
        ["Enabled"] = false,
        ["OnlyOnLocked"] = true,
        ["Model"] = "Sanic",
        ["KeybindEnabled"] = false,
        ["Keybind"] = "U",
    },

    ["Misc"] = {
        ["Wallbang"] = false, --// das hood
        ["BulletTP"] = false, --// das hood, dont stack with InfiniteRange
        ["InfiniteRange"] = false, --// das hood
        ["ForceHit"] = false, -- // Forcefully registers your shots [WORK IN PROGRESS]
        ["DamageMultiplier"] = 1, --// 1 = normal, 2 = 2x, 5 = 5x
        ["DamageMultiExclude"] = { "[Revolver]" },
    },

    ["HitboxExpander"] = {
        ["Enabled"] = false,
        ["Mode"] = "Target", --// Target, All
        ["Size"] = 15, --// studs
        ["Part"] = "HumanoidRootPart",
    },

    ["Desync"] = {
        ["Enabled"] = false,
        ["Keybind"] = "V",
        ["Offset"] = 15, --// studs
        ["Mode"] = "Jitter", --// Static, Jitter
        ["JitterRange"] = 300,
        ["PauseOnAttack"] = true,
    },

    ["Csync"] = {
        ["Enabled"] = false,
        ["Keybind"] = "Z",
        ["Offset"] = 1000000,
        ["Mode"] = "Void", --// Random, Void
        ["VoidMode"] = 1, --// 1-5
        ["PauseOnAttack"] = true,
    },

    ["Emotes"] = {
        ["Enabled"] = false,
        ["OnlyOnLocked"] = false,
        ["Emote"] = "GangnamStyle", --// Random, TakeTheL, Floss, DolphinDance, GangnamStyle
        ["AnimSpeed"] = 2, --// 1 = normal
        ["KeybindEnabled"] = true,
        ["Keybind"] = "H",
    },

    ["Fling"] = {
        ["Enabled"] = true,
        ["Keybind"] = "B",
        ["Mode"] = "Hard",
    },

    ["SpreadModifications"] = {
        ["Enabled"] = false,
        ["Weapons"] = {
            ["[Double-Barrel SG]"] = 0,
            ["[TacticalShotgun]"] = 0,
            ["[Shotgun]"] = 0,
        },
    },
}`;
function validateLuaConfig(raw) {
  if (typeof raw !== "string") {
    return { valid: false, error: "Config source must be a string." };
  }
  const normalizedInput = raw.replace(/\r\n/g, "\n").trim();
  if (!normalizedInput) {
    return { valid: false, error: "Config source cannot be empty.", line: 1, column: 1 };
  }
  if (normalizedInput.length > 262144) {
    return { valid: false, error: "Config source exceeds 256 KB limit." };
  }
  let tableSource = normalizedInput;
  if (/^shared\.Celine\s*=/.test(tableSource)) {
    tableSource = tableSource.replace(/^shared\.Celine\s*=\s*/, "");
  } else if (/^return\b/.test(tableSource)) {
    tableSource = tableSource.replace(/^return\s+/, "");
  }
  try {
    const ast = luaparse.parse(`return ${tableSource}`, {
      luaVersion: "5.1",
      locations: true
    });
    const statements = Array.isArray(ast.body) ? ast.body : [];
    const first = statements[0];
    if (statements.length !== 1 || !first || first.type !== "ReturnStatement" || !Array.isArray(first.arguments) || first.arguments.length !== 1 || first.arguments[0].type !== "TableConstructorExpression") {
      return {
        valid: false,
        error: "Config must evaluate to a single Lua table literal ({ ... }).",
        line: 1,
        column: 1
      };
    }
    return { valid: true, source: tableSource };
  } catch (err) {
    const luaErr = err;
    const line = typeof luaErr.line === "number" ? luaErr.line : void 0;
    const column = typeof luaErr.column === "number" ? luaErr.column : void 0;
    const cleanMsg = (luaErr.message || "Invalid Lua syntax.").replace(/^\[[\d:]+\]\s*/, "");
    return {
      valid: false,
      error: line ? `Line ${line}${column ? `:${column}` : ""}: ${cleanMsg}` : cleanMsg,
      line,
      column
    };
  }
}
function validateConfigName(raw) {
  if (typeof raw !== "string") {
    return { valid: false, value: "", error: "Config name is required." };
  }
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > 48) {
    return { valid: false, value: "", error: "Config name must be 1\u201348 characters." };
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return {
      valid: false,
      value: "",
      error: "Config name may only contain letters, numbers, dots, underscores, and hyphens."
    };
  }
  return { valid: true, value: trimmed };
}

// server/db.ts
function createDatabase(dbPath) {
  let resolvedPath = dbPath ?? process.env.CELINE_DB_PATH;
  if (!resolvedPath) {
    if (process.env.VERCEL) {
      resolvedPath = path.resolve("/tmp", "celine.db");
      const seedDbPath = path.resolve(process.cwd(), "data", "celine.db");
      if (!fs.existsSync(resolvedPath) && fs.existsSync(seedDbPath)) {
        try {
          fs.copyFileSync(seedDbPath, resolvedPath);
        } catch (copyErr) {
          console.error("Failed to copy bundled seed database to /tmp:", copyErr);
        }
      }
    } else {
      resolvedPath = path.resolve(process.cwd(), "data", "celine.db");
    }
  }
  if (resolvedPath !== ":memory:") {
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  const db = new DatabaseSync(resolvedPath);
  if (resolvedPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA foreign_keys = ON;");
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
function seedDefaultSettings(db) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const defaults = [
    ["registration_enabled", "true"],
    ["require_hwid_binding", "true"],
    ["platform_notice", ""],
    ["service_label", "CELINE Access Network"],
    ["discord_url", ""]
  ];
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO platform_settings (key, value, updated_at)
    VALUES (?, ?, ?)
  `);
  for (const [k, v] of defaults) {
    stmt.run(k, v, now);
  }
}
function envAccountSignature(role, username, password) {
  return crypto2.createHash("sha256").update(`${role}:${username}:${password}`).digest("hex");
}
function syncSinglePrivilegedFromEnv(db, role, username, plainPassword) {
  const cleanPass = plainPassword.replace(/[\r\n]+$/, "");
  const sigKey = role === "OWNER" ? "env_sig_owner" : "env_sig_admin";
  const nextSig = envAccountSignature(role, username, cleanPass);
  const existingUser = db.prepare("SELECT id FROM users WHERE role = ?").get(role);
  const savedSigRow = db.prepare("SELECT value FROM platform_settings WHERE key = ?").get(sigKey);
  if (existingUser && savedSigRow?.value === nextSig) {
    return;
  }
  if (existingUser && !savedSigRow) {
    db.prepare(`
      INSERT INTO platform_settings (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(sigKey, nextSig, (/* @__PURE__ */ new Date()).toISOString());
    return;
  }
  upsertSinglePrivilegedAccount(db, role, username, cleanPass);
  db.prepare(`
    INSERT INTO platform_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(sigKey, nextSig, (/* @__PURE__ */ new Date()).toISOString());
}
function provisionConfiguredPrivilegedAccounts(db) {
  const ownerUser = process.env.OWNER_USERNAME?.trim();
  const ownerPass = process.env.OWNER_PASSWORD;
  const adminUser = process.env.ADMIN_USERNAME?.trim();
  const adminPass = process.env.ADMIN_PASSWORD;
  if (ownerUser && ownerPass) {
    syncSinglePrivilegedFromEnv(db, "OWNER", ownerUser, ownerPass);
  }
  if (adminUser && adminPass) {
    syncSinglePrivilegedFromEnv(db, "ADMIN", adminUser, adminPass);
  }
}
function upsertSinglePrivilegedAccount(db, role, username, plainPassword) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const usernameLower = username.trim().toLowerCase();
  const passwordHash = hashPassword(plainPassword);
  const existing = db.prepare("SELECT * FROM users WHERE role = ?").get(role);
  if (existing) {
    db.prepare(`
      UPDATE users
      SET username = ?, username_lower = ?, password_hash = ?, is_banned = 0, ban_reason = NULL, updated_at = ?
      WHERE id = ?
    `).run(username.trim(), usernameLower, passwordHash, now, existing.id);
    return db.prepare("SELECT * FROM users WHERE id = ?").get(existing.id);
  }
  const id = crypto2.randomUUID();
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
    "SECURITY"
  );
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id);
}
function getPlatformSettings(db) {
  const rows = db.prepare("SELECT key, value FROM platform_settings").all();
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    registrationEnabled: map.get("registration_enabled") !== "false",
    requireHwidBinding: map.get("require_hwid_binding") !== "false",
    platformNotice: map.get("platform_notice") ?? "",
    serviceLabel: map.get("service_label") ?? "CELINE Access Network",
    discordUrl: map.get("discord_url") ?? ""
  };
}
function updatePlatformSettings(db, patch) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const stmt = db.prepare(`
    INSERT INTO platform_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `);
  if (typeof patch.registrationEnabled === "boolean") {
    stmt.run("registration_enabled", String(patch.registrationEnabled), now);
  }
  if (typeof patch.requireHwidBinding === "boolean") {
    stmt.run("require_hwid_binding", String(patch.requireHwidBinding), now);
  }
  if (typeof patch.platformNotice === "string") {
    stmt.run("platform_notice", patch.platformNotice.slice(0, 240), now);
  }
  if (typeof patch.serviceLabel === "string" && patch.serviceLabel.trim()) {
    stmt.run("service_label", patch.serviceLabel.trim().slice(0, 80), now);
  }
  if (typeof patch.discordUrl === "string") {
    stmt.run("discord_url", patch.discordUrl.trim().slice(0, 300), now);
  }
  return getPlatformSettings(db);
}
function listPosts(db) {
  return db.prepare("SELECT * FROM posts ORDER BY created_at DESC LIMIT 100").all();
}
function createPost(db, entry) {
  const id = crypto2.randomUUID();
  const now = (/* @__PURE__ */ new Date()).toISOString();
  db.prepare(`
    INSERT INTO posts (id, category, title, body, author_id, author_username, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, entry.category, entry.title, entry.body, entry.authorId, entry.authorUsername, now);
  return db.prepare("SELECT * FROM posts WHERE id = ?").get(id);
}
function deletePost(db, postId) {
  const existing = db.prepare("SELECT * FROM posts WHERE id = ?").get(postId);
  if (!existing) return null;
  db.prepare("DELETE FROM posts WHERE id = ?").run(postId);
  return existing;
}
function addNotification(db, userId, title, detail, category) {
  db.prepare(`
    INSERT INTO notifications (id, user_id, title, detail, category, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `).run(crypto2.randomUUID(), userId, title, detail, category, (/* @__PURE__ */ new Date()).toISOString());
}
function addAuditLog(db, entry) {
  db.prepare(`
    INSERT INTO audit_logs (id, actor_id, actor_username, action, target_user_id, target_username, detail, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto2.randomUUID(),
    entry.actorId ?? null,
    entry.actorUsername ?? null,
    entry.action,
    entry.targetUserId ?? null,
    entry.targetUsername ?? null,
    entry.detail ?? null,
    (/* @__PURE__ */ new Date()).toISOString()
  );
}
function parsePermissions(raw) {
  try {
    const parsed = JSON.parse(raw);
    return {
      canViewDownloads: parsed?.canViewDownloads !== false,
      canSelfResetHwid: parsed?.canSelfResetHwid === true
    };
  } catch {
    return { canViewDownloads: true, canSelfResetHwid: false };
  }
}
function clearDeletedAccountUsername(db, usernameLower) {
  db.prepare("DELETE FROM deleted_accounts WHERE username_lower = ?").run(usernameLower);
}
function findDeletedAccountByUsername(db, usernameLower) {
  return db.prepare("SELECT * FROM deleted_accounts WHERE username_lower = ?").get(usernameLower);
}
function recordDeletedAccountAndRemoveUser(db, target, deletedBy) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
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
  db.prepare("DELETE FROM users WHERE id = ?").run(target.id);
}

// server/app.ts
import express from "express";
import crypto7 from "node:crypto";

// server/jnkie.ts
var DEFAULT_BASE_URL = "https://api.jnkie.com/api/v2";
function createJnkieClient(options = {}) {
  const cleanSecret = (val) => (val ?? "").trim().replace(/^["']|["']$/g, "").replace(/^Bearer\s+/i, "").trim();
  const getApiKey = () => cleanSecret(options.apiKey ?? process.env.JNKIE_API_KEY);
  const getBaseUrl = () => (options.baseUrl ?? process.env.JNKIE_API_BASE_URL?.trim() ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const getServiceId = () => (options.serviceId ?? process.env.JNKIE_SERVICE_ID ?? "").trim().replace(/^["']|["']$/g, "");
  const doFetch = options.fetchFn ?? fetch;
  async function requestJson(method, pathWithQuery, body) {
    const apiKey = getApiKey();
    const url = `${getBaseUrl()}${pathWithQuery}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1e4);
    try {
      const response = await doFetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          "User-Agent": "CELINE-Platform/1.0",
          ...body !== void 0 ? { "Content-Type": "application/json" } : {}
        },
        body: body !== void 0 ? JSON.stringify(body) : void 0,
        signal: controller.signal
      });
      let parsed = null;
      const text = await response.text();
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = { error: text.slice(0, 300) };
        }
      }
      return {
        ok: response.ok,
        status: response.status,
        data: parsed
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Network request to JNKIE failed";
      return {
        ok: false,
        status: 502,
        data: null,
        rawError: message
      };
    } finally {
      clearTimeout(timer);
    }
  }
  function extractUpstreamError(data) {
    if (!data || typeof data !== "object") return "";
    const obj = data;
    if (typeof obj.error === "string" && obj.error.trim()) return obj.error.trim();
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
    return "";
  }
  async function matchesConfiguredService(record, expectedServiceId) {
    if (!expectedServiceId) return true;
    const expectedLower = expectedServiceId.toLowerCase();
    if (record.service_id != null && String(record.service_id) === expectedServiceId) {
      return true;
    }
    if (typeof record.service_name === "string" && record.service_name.trim().toLowerCase() === expectedLower) {
      return true;
    }
    if (record.service_id == null && record.service_name == null) {
      if (record.provider_id != null && String(record.provider_id) === expectedServiceId) {
        return true;
      }
      if (typeof record.provider_name === "string" && record.provider_name.trim().toLowerCase() === expectedLower) {
        return true;
      }
      if (typeof record.provider_name === "string" && record.provider_name.trim()) {
        const servicesRes = await requestJson("GET", "/services");
        if (servicesRes.ok && servicesRes.data && typeof servicesRes.data === "object") {
          const services = servicesRes.data.services;
          if (Array.isArray(services)) {
            const matchedService = services.find(
              (s) => s.id != null && String(s.id) === expectedServiceId || typeof s.name === "string" && s.name.trim().toLowerCase() === expectedLower
            );
            if (matchedService && typeof matchedService.name === "string" && matchedService.name.trim().toLowerCase() === record.provider_name.trim().toLowerCase()) {
              return true;
            }
          }
        }
      }
      if (record.provider_id != null) {
        const providersRes = await requestJson("GET", "/providers");
        if (providersRes.ok && providersRes.data && typeof providersRes.data === "object") {
          const providers = providersRes.data.providers;
          if (Array.isArray(providers)) {
            const matchedProvider = providers.find((p) => String(p.id ?? "") === String(record.provider_id));
            if (matchedProvider?.service_id != null && String(matchedProvider.service_id) === expectedServiceId) {
              return true;
            }
          }
        }
      }
    }
    return false;
  }
  async function evaluateKeyRecord(record, submittedKey) {
    if (record.key_value !== submittedKey) {
      return {
        ok: false,
        status: 400,
        code: "KEY_NOT_FOUND",
        error: "Invalid key"
      };
    }
    if (record.is_invalidated) {
      return {
        ok: false,
        status: 403,
        code: "KEY_INVALIDATED",
        error: "Invalid key"
      };
    }
    if (record.expires_at) {
      const expiresMs = Date.parse(record.expires_at);
      if (!Number.isNaN(expiresMs) && expiresMs <= Date.now()) {
        return {
          ok: false,
          status: 403,
          code: "KEY_EXPIRED",
          error: "Invalid key (expired)"
        };
      }
    }
    if (record.one_time_use && record.used_at) {
      return {
        ok: false,
        status: 409,
        code: "KEY_ALREADY_USED",
        error: "error: Key already in use!"
      };
    }
    const expectedServiceId = getServiceId();
    if (expectedServiceId && !await matchesConfiguredService(record, expectedServiceId)) {
      return {
        ok: false,
        status: 403,
        code: "SERVICE_MISMATCH",
        error: "Invalid key (not valid for this service)"
      };
    }
    const boundHwid = record.keys_hwid && record.keys_hwid.length > 0 ? record.keys_hwid[0] : record.hwids && record.hwids.length > 0 ? record.hwids[0].hwid : null;
    return {
      ok: true,
      status: 200,
      code: "VALID",
      keyData: {
        jnkieKeyId: String(record.id),
        keyValue: record.key_value,
        isPremium: Boolean(record.is_premium),
        tierName: record.is_premium ? "Premium" : "Standard",
        expiresAt: record.expires_at ?? null,
        hwid: boundHwid,
        serviceName: record.service_name ?? record.provider_name ?? null
      }
    };
  }
  return {
    isConfigured: () => getApiKey().length > 0,
    getIntegrationNote: () => ({
      configured: getApiKey().length > 0,
      baseUrl: getBaseUrl(),
      serviceIdConfigured: getServiceId().length > 0,
      documentationNote: "Uses documented JNKIE REST API v2 endpoints: GET /keys/{keyId} and GET /keys?key= for key inspection, PUT /keys/{keyId} for invalidation, and POST /keys/{keyId}/reset-hwid for HWID reset."
    }),
    async verifyLicenseKey(keyValue) {
      if (!getApiKey()) {
        return {
          ok: false,
          status: 503,
          code: "JNKIE_NOT_CONFIGURED",
          error: "License verification is unavailable because JNKIE_API_KEY is not configured in server environment secrets."
        };
      }
      const detailRes = await requestJson("GET", `/keys/${encodeURIComponent(keyValue)}`);
      if (detailRes.status === 429) {
        return {
          ok: false,
          status: 429,
          code: "JNKIE_RATE_LIMITED",
          error: "JNKIE API rate limit reached. Please wait a moment and try again."
        };
      }
      if (detailRes.ok && detailRes.data && typeof detailRes.data === "object") {
        const body = detailRes.data;
        if (body.key) {
          return await evaluateKeyRecord(body.key, keyValue);
        }
      }
      if (detailRes.status === 400 || detailRes.status === 403 || detailRes.status === 404) {
        const listRes = await requestJson("GET", `/keys?key=${encodeURIComponent(keyValue)}&limit=25`);
        if (listRes.status === 429) {
          return {
            ok: false,
            status: 429,
            code: "JNKIE_RATE_LIMITED",
            error: "JNKIE API rate limit reached. Please wait a moment and try again."
          };
        }
        if (listRes.ok && listRes.data && typeof listRes.data === "object") {
          const body = listRes.data;
          const exactMatch = Array.isArray(body.keys) ? body.keys.find((item) => item.key_value === keyValue) : void 0;
          if (!exactMatch) {
            return {
              ok: false,
              status: 400,
              code: "KEY_NOT_FOUND",
              error: "Invalid key"
            };
          }
          return await evaluateKeyRecord(exactMatch, keyValue);
        }
        if (listRes.status === 401 || listRes.status === 403) {
          const reason = extractUpstreamError(listRes.data);
          console.warn(`[JNKIE] GET /keys?key=... returned HTTP ${listRes.status}: ${reason}`);
          return {
            ok: false,
            status: 502,
            code: "JNKIE_AUTH_ERROR",
            error: reason ? `JNKIE API authentication failed (HTTP ${listRes.status}: ${reason}).` : `JNKIE API rejected server credentials (HTTP ${listRes.status}). Verify JNKIE_API_KEY and rest-api:* scope.`
          };
        }
      }
      if (detailRes.status === 401 || detailRes.status === 403) {
        const reason = extractUpstreamError(detailRes.data);
        console.warn(`[JNKIE] GET /keys/{keyId} returned HTTP ${detailRes.status}: ${reason}`);
        return {
          ok: false,
          status: 502,
          code: "JNKIE_AUTH_ERROR",
          error: reason ? `JNKIE API authentication failed (HTTP ${detailRes.status}: ${reason}).` : `JNKIE API rejected server credentials (HTTP ${detailRes.status}). Verify JNKIE_API_KEY and rest-api:* scope.`
        };
      }
      if (detailRes.status === 404) {
        return {
          ok: false,
          status: 400,
          code: "KEY_NOT_FOUND",
          error: "Invalid key"
        };
      }
      if (detailRes.rawError || detailRes.status >= 500) {
        return {
          ok: false,
          status: 502,
          code: "JNKIE_UPSTREAM_ERROR",
          error: detailRes.rawError || "Unable to reach JNKIE verification service."
        };
      }
      return {
        ok: false,
        status: 400,
        code: "KEY_NOT_FOUND",
        error: "Invalid key"
      };
    },
    async invalidateKey(keyIdOrValue) {
      if (!getApiKey()) {
        return { ok: true, skipped: true };
      }
      const res = await requestJson("PUT", `/keys/${encodeURIComponent(keyIdOrValue)}`, {
        is_invalidated: true
      });
      if (!res.ok) {
        return {
          ok: false,
          error: `JNKIE key invalidation failed (HTTP ${res.status}).`
        };
      }
      return { ok: true };
    },
    async resetKeyHwid(keyIdOrValue) {
      if (!getApiKey()) {
        return { ok: true, skipped: true };
      }
      const res = await requestJson("POST", `/keys/${encodeURIComponent(keyIdOrValue)}/reset-hwid`);
      if (!res.ok) {
        return {
          ok: false,
          error: `JNKIE HWID reset failed (HTTP ${res.status}).`
        };
      }
      return { ok: true };
    }
  };
}

// server/objectStore.ts
import fs2 from "node:fs";
import path2 from "node:path";
import crypto3 from "node:crypto";
import { Storage } from "@google-cloud/storage";
function normalizeObjectKey(rawKey) {
  const cleaned = rawKey.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("..") || cleaned.includes("\0")) {
    throw new Error(`Invalid object storage key: "${rawKey}"`);
  }
  return cleaned;
}
function createLocalObjectStore(rootDir) {
  const resolvedRoot = path2.resolve(rootDir);
  function resolveKeyPath(rawKey) {
    const key = normalizeObjectKey(rawKey);
    const fullPath = path2.resolve(resolvedRoot, key);
    if (!fullPath.startsWith(resolvedRoot + path2.sep)) {
      throw new Error("Invalid local storage path.");
    }
    return fullPath;
  }
  return {
    kind: "local",
    location: resolvedRoot,
    async getText(key) {
      const fullPath = resolveKeyPath(key);
      if (!fs2.existsSync(fullPath)) return null;
      return fs2.readFileSync(fullPath, "utf8");
    },
    async putText(key, content) {
      const fullPath = resolveKeyPath(key);
      fs2.mkdirSync(path2.dirname(fullPath), { recursive: true });
      const tmpFile = `${fullPath}.${process.pid}.${crypto3.randomBytes(4).toString("hex")}.tmp`;
      fs2.writeFileSync(tmpFile, content, "utf8");
      fs2.renameSync(tmpFile, fullPath);
    },
    async deleteObject(key) {
      const fullPath = resolveKeyPath(key);
      if (fs2.existsSync(fullPath)) {
        fs2.unlinkSync(fullPath);
      }
    },
    async deletePrefix(prefix) {
      const cleanPrefix = normalizeObjectKey(prefix).replace(/\/+$/, "");
      const targetDir = path2.resolve(resolvedRoot, cleanPrefix);
      if (!targetDir.startsWith(resolvedRoot + path2.sep)) {
        throw new Error("Invalid local prefix path.");
      }
      if (fs2.existsSync(targetDir)) {
        fs2.rmSync(targetDir, { recursive: true, force: true });
      }
    },
    async listObjects(prefix) {
      const cleanPrefix = normalizeObjectKey(prefix).replace(/\/+$/, "");
      const targetDir = path2.resolve(resolvedRoot, cleanPrefix);
      if (!targetDir.startsWith(resolvedRoot + path2.sep)) {
        throw new Error("Invalid local prefix path.");
      }
      if (!fs2.existsSync(targetDir)) return [];
      const results = [];
      const walk = (dir) => {
        for (const entry of fs2.readdirSync(dir, { withFileTypes: true })) {
          const full = path2.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else if (entry.isFile()) {
            const rel = path2.relative(resolvedRoot, full).replace(/\\/g, "/");
            const stat = fs2.statSync(full);
            results.push({
              key: rel,
              updatedAt: stat.mtime.toISOString()
            });
          }
        }
      };
      walk(targetDir);
      return results;
    }
  };
}
function parseGcsBucketConfig(rawBucket, rawPrefix = "") {
  let cleaned = rawBucket.trim();
  if (cleaned.startsWith("gs://")) {
    cleaned = cleaned.slice("gs://".length);
  }
  cleaned = cleaned.replace(/^\/+|\/+$/g, "");
  const slashIdx = cleaned.indexOf("/");
  const bucketName = slashIdx === -1 ? cleaned : cleaned.slice(0, slashIdx);
  const bucketPathPrefix = slashIdx === -1 ? "" : cleaned.slice(slashIdx + 1).replace(/^\/+|\/+$/g, "");
  const envPrefix = rawPrefix.trim().replace(/^\/+|\/+$/g, "");
  const combinedPrefix = [bucketPathPrefix, envPrefix].filter(Boolean).join("/");
  return { bucketName, prefix: combinedPrefix };
}
function createGcsObjectStore(rawBucketName, rawPrefix = "") {
  const { bucketName, prefix: cleanPrefix } = parseGcsBucketConfig(rawBucketName, rawPrefix);
  const storage = new Storage();
  const bucket = storage.bucket(bucketName);
  const withPrefix = (rawKey) => {
    const key = normalizeObjectKey(rawKey);
    return cleanPrefix ? `${cleanPrefix}/${key}` : key;
  };
  const stripPrefix = (fullKey) => {
    if (cleanPrefix && fullKey.startsWith(`${cleanPrefix}/`)) {
      return fullKey.slice(cleanPrefix.length + 1);
    }
    return fullKey;
  };
  return {
    kind: "gcs",
    location: cleanPrefix ? `gs://${bucketName}/${cleanPrefix}` : `gs://${bucketName}`,
    async getText(key) {
      const file = bucket.file(withPrefix(key));
      try {
        const [contents] = await file.download();
        return contents.toString("utf8");
      } catch (err) {
        const gcsErr = err;
        if (gcsErr?.code === 404) return null;
        throw err;
      }
    },
    async putText(key, content) {
      const file = bucket.file(withPrefix(key));
      await file.save(content, {
        contentType: key.endsWith(".json") ? "application/json; charset=utf-8" : "text/plain; charset=utf-8",
        resumable: false
      });
    },
    async deleteObject(key) {
      const file = bucket.file(withPrefix(key));
      try {
        await file.delete({ ignoreNotFound: true });
      } catch (err) {
        const gcsErr = err;
        if (gcsErr?.code !== 404) throw err;
      }
    },
    async deletePrefix(prefixArg) {
      const fullPrefix = withPrefix(prefixArg);
      await bucket.deleteFiles({ prefix: fullPrefix, force: true });
    },
    async listObjects(prefixArg) {
      const fullPrefix = withPrefix(prefixArg);
      const [files] = await bucket.getFiles({ prefix: fullPrefix });
      return files.map((file) => ({
        key: stripPrefix(file.name),
        updatedAt: typeof file.metadata?.updated === "string" ? file.metadata.updated : (/* @__PURE__ */ new Date()).toISOString()
      }));
    }
  };
}
function createObjectStoreFromEnv(localFallbackDir) {
  const bucket = process.env.GCS_BUCKET?.trim();
  if (bucket) {
    const prefix = process.env.GCS_PREFIX?.trim() || "";
    const parsed = parseGcsBucketConfig(bucket, prefix);
    if (parsed.bucketName) {
      return createGcsObjectStore(parsed.bucketName, parsed.prefix);
    }
  }
  const defaultDir = process.env.VERCEL ? path2.resolve("/tmp", "celine-config") : path2.resolve(process.cwd(), "config");
  const resolvedDir = path2.resolve(
    localFallbackDir ?? process.env.CELINE_CONFIG_DIR ?? defaultDir
  );
  return createLocalObjectStore(resolvedDir);
}
async function resolveObjectStoreFromEnv(options = {}) {
  const rawBucket = process.env.GCS_BUCKET?.trim();
  const rawPrefix = process.env.GCS_PREFIX?.trim() || "";
  const defaultDir = process.env.VERCEL ? path2.resolve("/tmp", "celine-config") : path2.resolve(process.cwd(), "config");
  const resolvedDir = path2.resolve(
    options.localFallbackDir ?? process.env.CELINE_CONFIG_DIR ?? defaultDir
  );
  if (!rawBucket) {
    return createLocalObjectStore(resolvedDir);
  }
  const { bucketName, prefix } = parseGcsBucketConfig(rawBucket, rawPrefix);
  if (!bucketName) {
    console.error(
      `WARNING: GCS_BUCKET ("${rawBucket}") is empty/invalid. Falling back to local storage at "${resolvedDir}".`
    );
    return createLocalObjectStore(resolvedDir);
  }
  try {
    const probe = options.probeBucket ?? (async (targetBucket, targetPrefix) => {
      const storage = new Storage();
      const bucket = storage.bucket(targetBucket);
      const [exists] = await bucket.exists();
      if (!exists) return false;
      const listPrefix = targetPrefix ? `${targetPrefix}/system/` : "system/";
      await bucket.getFiles({ prefix: listPrefix, maxResults: 1 });
      return true;
    });
    const usable = await probe(bucketName, prefix);
    if (usable) {
      return createGcsObjectStore(bucketName, prefix);
    }
    console.error(
      `========================================================================
WARNING: Configured GCS_BUCKET ("${bucketName}") does not exist.
Falling back to local filesystem store at "${resolvedDir}" so the server can start.
Create the bucket in Google Cloud Storage or unset/fix GCS_BUCKET to enable cloud persistence.
========================================================================`
    );
    return createLocalObjectStore(resolvedDir);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(
      `========================================================================
WARNING: Unable to access GCS_BUCKET ("${bucketName}"): ${msg}
Falling back to local filesystem store at "${resolvedDir}".
========================================================================`
    );
    return createLocalObjectStore(resolvedDir);
  }
}

// server/userConfigStore.ts
import fs3 from "node:fs";
import path3 from "node:path";
import crypto4 from "node:crypto";
var MAX_VERSION_SNAPSHOTS = 10;
function hashConfigIdentityKey(identityKey) {
  return crypto4.createHash("sha256").update(identityKey).digest("hex");
}
function isObjectStore(arg) {
  return Boolean(arg && typeof arg === "object" && "getText" in arg && "putText" in arg);
}
function createUserConfigStore(storeOrBaseDir, options = {}) {
  const store = isObjectStore(storeOrBaseDir) ? storeOrBaseDir : createLocalObjectStore(
    storeOrBaseDir ?? process.env.CELINE_CONFIG_DIR ?? path3.resolve(process.cwd(), "config")
  );
  const localDefaultPath = path3.resolve(
    options.localDefaultPath ?? path3.resolve(process.cwd(), "config", "default.lua")
  );
  function getUserKeys(identityKey) {
    const hash = hashConfigIdentityKey(identityKey);
    const userPrefix = `users/${hash}`;
    return {
      hash,
      userPrefix,
      currentKey: `${userPrefix}/current.lua`,
      metaKey: `${userPrefix}/meta.json`,
      savedPrefix: `${userPrefix}/saved/`,
      versionsPrefix: `${userPrefix}/versions/`
    };
  }
  function parseMeta(raw) {
    if (!raw) {
      return { version: 1, lastPoll: null, versions: [] };
    }
    try {
      const parsed = JSON.parse(raw);
      const version = typeof parsed.version === "number" && Number.isFinite(parsed.version) && parsed.version >= 1 ? Math.floor(parsed.version) : 1;
      const lastPoll = typeof parsed.lastPoll === "number" && Number.isFinite(parsed.lastPoll) ? parsed.lastPoll : null;
      const rawVersions = Array.isArray(parsed.versions) ? parsed.versions : [];
      const versions = [];
      const seen = /* @__PURE__ */ new Set();
      for (const item of rawVersions) {
        if (item && typeof item.version === "number" && Number.isFinite(item.version) && item.version >= 1 && typeof item.time === "string" && !seen.has(item.version)) {
          seen.add(item.version);
          versions.push({ version: Math.floor(item.version), time: item.time });
        }
      }
      versions.sort((a, b) => b.version - a.version);
      return {
        version,
        lastPoll,
        versions: versions.slice(0, MAX_VERSION_SNAPSHOTS)
      };
    } catch {
      return { version: 1, lastPoll: null, versions: [] };
    }
  }
  async function writeMeta(metaKey, meta) {
    await store.putText(
      metaKey,
      JSON.stringify(
        {
          version: meta.version,
          lastPoll: meta.lastPoll,
          versions: meta.versions.slice(0, MAX_VERSION_SNAPSHOTS)
        },
        null,
        2
      )
    );
  }
  async function validateDefaultTemplate() {
    const inStore = await store.getText("default.lua");
    if (inStore && inStore.trim().length > 0) {
      return true;
    }
    if (fs3.existsSync(localDefaultPath)) {
      const localText = fs3.readFileSync(localDefaultPath, "utf8").replace(/\r\n/g, "\n").trimEnd();
      if (localText.trim().length > 0) {
        await store.putText("default.lua", `${localText}
`);
        return true;
      }
    }
    if (!options.localDefaultPath && DEFAULT_CELINE_CONFIG_LUA && DEFAULT_CELINE_CONFIG_LUA.trim().length > 0) {
      await store.putText("default.lua", `${DEFAULT_CELINE_CONFIG_LUA}
`);
      return true;
    }
    console.error(
      `========================================================================
CRITICAL STARTUP WARNING: Default Lua config template is MISSING!
Expected in persistent store ("default.lua") or at "${localDefaultPath}".
First-time user seeding will be refused rather than seeding an empty config.
========================================================================`
    );
    return false;
  }
  async function getDefaultLua() {
    const inStore = await store.getText("default.lua");
    if (inStore && inStore.trim().length > 0) {
      return inStore.replace(/\r\n/g, "\n").trimEnd();
    }
    if (fs3.existsSync(localDefaultPath)) {
      const localText = fs3.readFileSync(localDefaultPath, "utf8").replace(/\r\n/g, "\n").trimEnd();
      if (localText.trim().length > 0) {
        await store.putText("default.lua", `${localText}
`);
        return localText;
      }
    }
    if (!options.localDefaultPath && DEFAULT_CELINE_CONFIG_LUA && DEFAULT_CELINE_CONFIG_LUA.trim().length > 0) {
      await store.putText("default.lua", `${DEFAULT_CELINE_CONFIG_LUA}
`);
      return DEFAULT_CELINE_CONFIG_LUA;
    }
    console.error(
      `CRITICAL WARNING: Refusing to seed empty config because "${localDefaultPath}" and store "default.lua" are missing.`
    );
    throw new Error("Default config template (config/default.lua) is missing.");
  }
  async function hasSeededConfig(identityKey) {
    if (!identityKey) return false;
    const { currentKey, metaKey } = getUserKeys(identityKey);
    const [cur, meta] = await Promise.all([store.getText(currentKey), store.getText(metaKey)]);
    return cur !== null && meta !== null;
  }
  async function seedUserConfig(identityKey) {
    const { currentKey, metaKey } = getUserKeys(identityKey);
    let source = await store.getText(currentKey);
    let rawMeta = await store.getText(metaKey);
    if (source === null) {
      source = await getDefaultLua();
      await store.putText(currentKey, source);
    }
    let meta = parseMeta(rawMeta);
    if (rawMeta === null) {
      meta = { version: 1, lastPoll: null, versions: [] };
      await writeMeta(metaKey, meta);
    }
    return {
      version: meta.version,
      source,
      lastPoll: meta.lastPoll
    };
  }
  async function getUserConfig(identityKey) {
    return seedUserConfig(identityKey);
  }
  async function applyUserConfig(identityKey, source) {
    const currentState = await seedUserConfig(identityKey);
    const { currentKey, metaKey, versionsPrefix } = getUserKeys(identityKey);
    const prevMeta = parseMeta(await store.getText(metaKey));
    const snapshotVersion = prevMeta.version;
    const snapshotKey = `${versionsPrefix}${snapshotVersion}.lua`;
    await store.putText(snapshotKey, currentState.source);
    const updatedVersions = [
      { version: snapshotVersion, time: (/* @__PURE__ */ new Date()).toISOString() },
      ...prevMeta.versions.filter((v) => v.version !== snapshotVersion)
    ].sort((a, b) => b.version - a.version).slice(0, MAX_VERSION_SNAPSHOTS);
    const keepSet = new Set(updatedVersions.map((v) => v.version));
    const existingSnapshots = await store.listObjects(versionsPrefix);
    await Promise.all(
      existingSnapshots.map((obj) => {
        const match = obj.key.match(/\/versions\/(\d+)\.lua$/);
        const verNum = match ? Number(match[1]) : NaN;
        if (!Number.isFinite(verNum) || !keepSet.has(verNum)) {
          return store.deleteObject(obj.key);
        }
        return Promise.resolve();
      })
    );
    const nextMeta = {
      version: prevMeta.version + 1,
      lastPoll: prevMeta.lastPoll,
      versions: updatedVersions
    };
    await store.putText(currentKey, source);
    await writeMeta(metaKey, nextMeta);
    return {
      version: nextMeta.version,
      source,
      lastPoll: nextMeta.lastPoll
    };
  }
  async function resetUserConfig(identityKey) {
    const defaultSource = await getDefaultLua();
    return applyUserConfig(identityKey, defaultSource);
  }
  async function getUserStatus(identityKey) {
    await seedUserConfig(identityKey);
    const { metaKey } = getUserKeys(identityKey);
    return parseMeta(await store.getText(metaKey));
  }
  async function getUserStatusIfSeeded(identityKey) {
    if (!identityKey) return null;
    const { metaKey } = getUserKeys(identityKey);
    const raw = await store.getText(metaKey);
    if (raw === null) return null;
    return parseMeta(raw);
  }
  async function pollUserConfig(identityKey, since, pollMs = Date.now()) {
    const { currentKey, metaKey } = getUserKeys(identityKey);
    const [rawMeta, source] = await Promise.all([store.getText(metaKey), store.getText(currentKey)]);
    if (rawMeta === null || source === null) {
      return { version: 0, changed: false };
    }
    const prev = parseMeta(rawMeta);
    const updatedMeta = {
      version: prev.version,
      lastPoll: pollMs,
      versions: prev.versions
    };
    await writeMeta(metaKey, updatedMeta);
    if (Number.isFinite(since) && since === updatedMeta.version) {
      return { version: updatedMeta.version, changed: false };
    }
    return {
      version: updatedMeta.version,
      changed: true,
      source
    };
  }
  async function listVersions(identityKey) {
    await seedUserConfig(identityKey);
    const { metaKey, versionsPrefix } = getUserKeys(identityKey);
    const meta = parseMeta(await store.getText(metaKey));
    if (meta.versions.length > 0) {
      return meta.versions;
    }
    const objects = await store.listObjects(versionsPrefix);
    const parsed = [];
    for (const obj of objects) {
      const m = obj.key.match(/\/versions\/(\d+)\.lua$/);
      if (m) {
        parsed.push({ version: Number(m[1]), time: obj.updatedAt });
      }
    }
    parsed.sort((a, b) => b.version - a.version);
    return parsed.slice(0, MAX_VERSION_SNAPSHOTS);
  }
  async function rollbackUserConfig(identityKey, targetVersion) {
    if (!Number.isInteger(targetVersion) || targetVersion < 1) {
      return null;
    }
    await seedUserConfig(identityKey);
    const { versionsPrefix } = getUserKeys(identityKey);
    const snapshotKey = `${versionsPrefix}${targetVersion}.lua`;
    const snapshotSource = await store.getText(snapshotKey);
    if (snapshotSource === null) {
      return null;
    }
    return applyUserConfig(identityKey, snapshotSource);
  }
  function getSavedKey(savedPrefix, rawName) {
    const check = validateConfigName(rawName);
    if (!check.valid) {
      throw new Error(check.error || "Invalid config name.");
    }
    return `${savedPrefix}${check.value}.lua`;
  }
  async function listSavedConfigs(identityKey) {
    await seedUserConfig(identityKey);
    const { savedPrefix } = getUserKeys(identityKey);
    const items = await store.listObjects(savedPrefix);
    const entries = items.filter((item) => item.key.endsWith(".lua")).map((item) => {
      const base = item.key.slice(savedPrefix.length);
      return {
        name: base.slice(0, -4),
        updatedAt: item.updatedAt
      };
    });
    entries.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return entries;
  }
  async function getSavedConfigSource(identityKey, name) {
    await seedUserConfig(identityKey);
    const { savedPrefix } = getUserKeys(identityKey);
    const key = getSavedKey(savedPrefix, name);
    return store.getText(key);
  }
  async function saveNamedConfig(identityKey, name, source) {
    await seedUserConfig(identityKey);
    const { savedPrefix } = getUserKeys(identityKey);
    const key = getSavedKey(savedPrefix, name);
    await store.putText(key, source);
    return {
      name,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  async function loadNamedConfig(identityKey, name) {
    await seedUserConfig(identityKey);
    const { savedPrefix } = getUserKeys(identityKey);
    const key = getSavedKey(savedPrefix, name);
    const source = await store.getText(key);
    if (source === null) {
      return null;
    }
    return applyUserConfig(identityKey, source);
  }
  async function deleteNamedConfig(identityKey, name) {
    await seedUserConfig(identityKey);
    const { savedPrefix } = getUserKeys(identityKey);
    const key = getSavedKey(savedPrefix, name);
    const existing = await store.getText(key);
    if (existing === null) {
      return false;
    }
    await store.deleteObject(key);
    return true;
  }
  async function deleteUserConfigDir(identityKey) {
    if (!identityKey) return;
    const { userPrefix } = getUserKeys(identityKey);
    await store.deletePrefix(`${userPrefix}/`);
  }
  return {
    validateDefaultTemplate,
    getDefaultLua,
    hasSeededConfig,
    seedUserConfig,
    getUserConfig,
    applyUserConfig,
    resetUserConfig,
    getUserStatus,
    getUserStatusIfSeeded,
    pollUserConfig,
    listVersions,
    rollbackUserConfig,
    listSavedConfigs,
    getSavedConfigSource,
    saveNamedConfig,
    loadNamedConfig,
    deleteNamedConfig,
    deleteUserConfigDir
  };
}

// server/gameStatusStore.ts
import crypto5 from "node:crypto";

// src/lib/gameStatus.ts
function isValidGameStatusKey(value) {
  return value === "purple" || value === "green" || value === "yellow" || value === "red";
}
function validateGameInput(input) {
  const rawName = typeof input.name === "string" ? input.name.trim() : "";
  if (!rawName || rawName.length > 80) {
    return { valid: false, error: "Game name must be between 1 and 80 characters." };
  }
  if (!isValidGameStatusKey(input.status)) {
    return { valid: false, error: "Status must be one of: purple, green, yellow, red." };
  }
  const rawNote = typeof input.note === "string" ? input.note.trim() : "";
  if (rawNote.length > 160) {
    return { valid: false, error: "Note must be 160 characters or fewer." };
  }
  return {
    valid: true,
    value: {
      name: rawName,
      status: input.status,
      note: rawNote
    }
  };
}

// server/gameStatusStore.ts
function isObjectStore2(arg) {
  return Boolean(arg && typeof arg === "object" && "getText" in arg && "putText" in arg);
}
function createGameStatusStore(storeOrBaseDir) {
  const store = isObjectStore2(storeOrBaseDir) ? storeOrBaseDir : createLocalObjectStore(
    storeOrBaseDir ?? process.env.CELINE_CONFIG_DIR ?? `${process.cwd()}/config`
  );
  const gamesKey = "games.json";
  async function readGames() {
    const raw = await store.getText(gamesKey);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed.games)) return [];
      const sanitized = [];
      for (const item of parsed.games) {
        if (!item || typeof item !== "object") continue;
        const record = item;
        if (typeof record.id === "string" && typeof record.name === "string" && isValidGameStatusKey(record.status)) {
          sanitized.push({
            id: record.id,
            name: record.name,
            status: record.status,
            note: typeof record.note === "string" ? record.note : "",
            updated: typeof record.updated === "number" && Number.isFinite(record.updated) ? Math.floor(record.updated) : Math.floor(Date.now() / 1e3)
          });
        }
      }
      return sanitized;
    } catch {
      return [];
    }
  }
  async function writeGames(games) {
    await store.putText(gamesKey, JSON.stringify({ games }, null, 2));
  }
  async function listGames() {
    return readGames();
  }
  async function addGame(input) {
    const games = await readGames();
    const entry = {
      id: crypto5.randomUUID(),
      name: input.name.trim(),
      status: input.status,
      note: (input.note ?? "").trim(),
      updated: Math.floor(Date.now() / 1e3)
    };
    games.push(entry);
    await writeGames(games);
    return entry;
  }
  async function updateGame(id, patch) {
    const games = await readGames();
    const index = games.findIndex((g) => g.id === id);
    if (index === -1) {
      return null;
    }
    const existing = games[index];
    const updatedEntry = {
      ...existing,
      name: patch.name !== void 0 ? patch.name.trim() : existing.name,
      status: patch.status !== void 0 ? patch.status : existing.status,
      note: patch.note !== void 0 ? patch.note.trim() : existing.note,
      updated: Math.floor(Date.now() / 1e3)
    };
    games[index] = updatedEntry;
    await writeGames(games);
    return updatedEntry;
  }
  async function deleteGame(id) {
    const games = await readGames();
    const next = games.filter((g) => g.id !== id);
    if (next.length === games.length) {
      return false;
    }
    await writeGames(next);
    return true;
  }
  return {
    listGames,
    addGame,
    updateGame,
    deleteGame
  };
}

// server/galleryStore.ts
import crypto6 from "node:crypto";
var MAX_GALLERY_ENTRIES_PER_USER = 10;
function isObjectStore3(arg) {
  return Boolean(arg && typeof arg === "object" && "getText" in arg && "putText" in arg);
}
function createGalleryStore(storeOrBaseDir) {
  const store = isObjectStore3(storeOrBaseDir) ? storeOrBaseDir : createLocalObjectStore(
    storeOrBaseDir ?? process.env.CELINE_CONFIG_DIR ?? `${process.cwd()}/config`
  );
  const indexKey = "gallery/index.json";
  function sourceKeyFor(id) {
    return `gallery/${id}.lua`;
  }
  function toPublic(record, viewerUserId) {
    return {
      id: record.id,
      name: record.name,
      author: record.author,
      description: record.description,
      updated: record.updated,
      uses: record.uses,
      mine: record.authorId === viewerUserId
    };
  }
  async function readIndex() {
    const raw = await store.getText(indexKey);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed.entries)) return [];
      const sanitized = [];
      for (const item of parsed.entries) {
        if (!item || typeof item !== "object") continue;
        const r = item;
        if (typeof r.id === "string" && typeof r.name === "string" && typeof r.authorId === "string" && typeof r.author === "string") {
          sanitized.push({
            id: r.id,
            name: r.name,
            authorId: r.authorId,
            author: r.author,
            description: typeof r.description === "string" ? r.description : "",
            updated: typeof r.updated === "number" && Number.isFinite(r.updated) ? Math.floor(r.updated) : Math.floor(Date.now() / 1e3),
            uses: typeof r.uses === "number" && Number.isFinite(r.uses) && r.uses >= 0 ? Math.floor(r.uses) : 0
          });
        }
      }
      return sanitized;
    } catch {
      return [];
    }
  }
  async function writeIndex(entries) {
    await store.putText(indexKey, JSON.stringify({ entries }, null, 2));
  }
  async function listEntries(viewerUserId) {
    const entries = await readIndex();
    return entries.slice().sort((a, b) => b.updated - a.updated).map((entry) => toPublic(entry, viewerUserId));
  }
  async function getEntry(id, viewerUserId) {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) return null;
    const entries = await readIndex();
    const found = entries.find((e) => e.id === id);
    if (!found) return null;
    const source = await store.getText(sourceKeyFor(found.id));
    if (source === null) return null;
    return {
      ...toPublic(found, viewerUserId),
      source
    };
  }
  async function publishEntry(input) {
    const name = input.name.trim();
    if (!name || name.length > 40) {
      return { ok: false, status: 400, error: "Gallery config name must be 1\u201340 characters." };
    }
    const description = input.description.trim();
    if (description.length > 120) {
      return { ok: false, status: 400, error: "Description must be 120 characters or fewer." };
    }
    const entries = await readIndex();
    const mineCount = entries.filter((e) => e.authorId === input.authorId).length;
    if (mineCount >= MAX_GALLERY_ENTRIES_PER_USER) {
      return {
        ok: false,
        status: 400,
        error: `Publish limit reached (maximum ${MAX_GALLERY_ENTRIES_PER_USER} published configs per user).`
      };
    }
    const id = crypto6.randomUUID();
    const record = {
      id,
      name,
      authorId: input.authorId,
      author: input.author,
      description,
      updated: Math.floor(Date.now() / 1e3),
      uses: 0
    };
    await store.putText(sourceKeyFor(id), input.source);
    entries.unshift(record);
    await writeIndex(entries);
    return { ok: true, entry: toPublic(record, input.authorId) };
  }
  async function updateDescription(id, actorUserId, descriptionRaw) {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) {
      return { ok: false, status: 404, error: "Gallery entry not found." };
    }
    const description = descriptionRaw.trim();
    if (description.length > 120) {
      return { ok: false, status: 400, error: "Description must be 120 characters or fewer." };
    }
    const entries = await readIndex();
    const index = entries.findIndex((e) => e.id === id);
    if (index === -1) {
      return { ok: false, status: 404, error: "Gallery entry not found." };
    }
    if (entries[index].authorId !== actorUserId) {
      return { ok: false, status: 403, error: "Only the config author can edit its description." };
    }
    entries[index] = {
      ...entries[index],
      description,
      updated: Math.floor(Date.now() / 1e3)
    };
    await writeIndex(entries);
    return { ok: true, entry: toPublic(entries[index], actorUserId) };
  }
  async function deleteEntry(id, actorUserId, isOwner) {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) {
      return { ok: false, status: 404, error: "Gallery entry not found." };
    }
    const entries = await readIndex();
    const found = entries.find((e) => e.id === id);
    if (!found) {
      return { ok: false, status: 404, error: "Gallery entry not found." };
    }
    if (found.authorId !== actorUserId && !isOwner) {
      return { ok: false, status: 403, error: "Only the author or owner can remove this gallery entry." };
    }
    await store.deleteObject(sourceKeyFor(id));
    await writeIndex(entries.filter((e) => e.id !== id));
    return { ok: true };
  }
  async function importEntry(id) {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) return null;
    const entries = await readIndex();
    const index = entries.findIndex((e) => e.id === id);
    if (index === -1) return null;
    const source = await store.getText(sourceKeyFor(id));
    if (source === null) return null;
    const nextUses = entries[index].uses + 1;
    entries[index] = {
      ...entries[index],
      uses: nextUses
    };
    await writeIndex(entries);
    return {
      source,
      uses: nextUses,
      name: entries[index].name
    };
  }
  return {
    listEntries,
    getEntry,
    publishEntry,
    updateDescription,
    deleteEntry,
    importEntry
  };
}

// server/rateLimit.ts
function extractClientIp(req) {
  try {
    const xff = req.headers ? req.headers["x-forwarded-for"] : void 0;
    if (typeof xff === "string" && xff.trim()) {
      const first = xff.split(",")[0].trim();
      if (first) return first;
    } else if (Array.isArray(xff) && xff.length > 0 && xff[0]) {
      const first = String(xff[0]).split(",")[0].trim();
      if (first) return first;
    }
    const xRealIp = req.headers ? req.headers["x-real-ip"] : void 0;
    if (typeof xRealIp === "string" && xRealIp.trim()) {
      return xRealIp.trim();
    }
    if (req.socket && typeof req.socket.remoteAddress === "string") {
      return req.socket.remoteAddress;
    }
    const ip = req.ip;
    if (ip) return ip;
  } catch {
  }
  return "127.0.0.1";
}
var SlidingWindowRateLimiter = class {
  constructor(options = {}) {
    this.buckets = /* @__PURE__ */ new Map();
    this.windowMs = options.windowMs ?? 6e4;
    this.maxAttempts = options.maxAttempts ?? 5;
  }
  check(key, nowMs = Date.now()) {
    const cutoff = nowMs - this.windowMs;
    const prev = this.buckets.get(key) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);
    if (recent.length >= this.maxAttempts) {
      this.buckets.set(key, recent);
      const oldest = recent[0];
      const retryMs = Math.max(1e3, oldest + this.windowMs - nowMs);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(retryMs / 1e3),
        remaining: 0
      };
    }
    recent.push(nowMs);
    this.buckets.set(key, recent);
    if (this.buckets.size > 5e3) {
      for (const [k, list] of this.buckets.entries()) {
        if (list.every((ts) => ts <= cutoff)) {
          this.buckets.delete(k);
        }
      }
    }
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, this.maxAttempts - recent.length)
    };
  }
};
function createIpRateLimitMiddleware(options = {}) {
  const limiter = new SlidingWindowRateLimiter(options);
  return (req, res, next) => {
    const ip = extractClientIp(req);
    const result = limiter.check(ip);
    if (!result.allowed) {
      res.setHeader("Retry-After", String(result.retryAfterSeconds));
      res.status(429).json({
        error: `Too many authentication attempts. Please try again in ${result.retryAfterSeconds}s.`
      });
      return;
    }
    next();
  };
}

// server/app.ts
function serializeUser(user, isOwner = false) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    isOwner: Boolean(isOwner),
    isBanned: Boolean(user.is_banned),
    banReason: user.ban_reason,
    permissions: parsePermissions(user.permissions_json),
    createdAt: user.created_at,
    updatedAt: user.updated_at
  };
}
function serializeLicense(license) {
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
    revokedBy: license.revoked_by
  };
}
function serializePost(post) {
  return {
    id: post.id,
    category: post.category,
    title: post.title,
    body: post.body,
    authorUsername: post.author_username,
    createdAt: post.created_at
  };
}
var SESSION_COOKIE_NAME = "celine_session";
var SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
function parseCookieValue(req, name) {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return "";
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    if (key !== name) continue;
    const rawVal = part.slice(eqIndex + 1).trim();
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return "";
}
function setSessionCookie(res, token) {
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}`
  );
}
function clearSessionCookie(res) {
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
  );
}
function isCookieCsrfSafe(req) {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return true;
  }
  const forwardedHost = typeof req.headers["x-forwarded-host"] === "string" ? req.headers["x-forwarded-host"].split(",")[0].trim().toLowerCase() : "";
  const hostHeader = forwardedHost || (typeof req.headers.host === "string" ? req.headers.host.trim().toLowerCase() : "");
  const originHeader = typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
  if (originHeader) {
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      if (!hostHeader || originHost !== hostHeader) {
        return false;
      }
    } catch {
      return false;
    }
  }
  const customHeader = typeof req.headers["x-requested-with"] === "string" ? req.headers["x-requested-with"].trim() : "";
  if (customHeader === "CELINE-Dashboard") {
    return true;
  }
  return Boolean(originHeader && hostHeader);
}
function asyncRoute(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
function createApiApp({
  db,
  jnkieClient = createJnkieClient(),
  objectStore,
  configStore: providedConfigStore,
  gameStatusStore: providedGameStatusStore,
  galleryStore: providedGalleryStore,
  dbSync,
  ownerKeys,
  authRateLimitMax = 5
}) {
  const effectiveStore = objectStore ?? createObjectStoreFromEnv();
  const configStore = providedConfigStore ?? createUserConfigStore(effectiveStore);
  const gameStatusStore = providedGameStatusStore ?? createGameStatusStore(effectiveStore);
  const galleryStore = providedGalleryStore ?? createGalleryStore(effectiveStore);
  const authRateLimiter = createIpRateLimitMiddleware({
    windowMs: 6e4,
    maxAttempts: authRateLimitMax
  });
  const app = express();
  app.use(express.json({ limit: "512kb" }));
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  function createSessionForUser(userId) {
    const token = generateSessionToken();
    const tokenHash = hashSessionToken(token);
    const now = /* @__PURE__ */ new Date();
    const expires = new Date(now.getTime() + SESSION_MAX_AGE_SECONDS * 1e3);
    db.prepare(`
      INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(crypto7.randomUUID(), userId, tokenHash, now.toISOString(), expires.toISOString(), now.toISOString());
    return token;
  }
  function safeEqualStrings(a, b) {
    const aBuf = Buffer.from(a);
    const bBuf = Buffer.from(b);
    if (aBuf.length !== bBuf.length) return false;
    return crypto7.timingSafeEqual(aBuf, bBuf);
  }
  async function authenticateSessionToken(token, viaCookie, req, res) {
    const tokenHash = hashSessionToken(token);
    let session = db.prepare("SELECT id, user_id, expires_at FROM sessions WHERE token_hash = ?").get(tokenHash);
    if (!session && dbSync) {
      await dbSync.refreshIfStale();
      session = db.prepare("SELECT id, user_id, expires_at FROM sessions WHERE token_hash = ?").get(tokenHash);
    }
    if (!session) {
      res.status(401).json({ error: "Invalid or expired session." });
      return false;
    }
    if (Date.parse(session.expires_at) <= Date.now()) {
      db.prepare("DELETE FROM sessions WHERE id = ?").run(session.id);
      res.status(401).json({ error: "Session expired. Please sign in again." });
      return false;
    }
    if (viaCookie && !isCookieCsrfSafe(req)) {
      res.status(403).json({ error: "CSRF validation failed." });
      return false;
    }
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(session.user_id);
    if (!user) {
      res.status(401).json({ error: "Account no longer exists." });
      return false;
    }
    if (user.is_banned) {
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
      await dbSync?.flushToStore();
      res.status(403).json({
        error: user.ban_reason ? `Account suspended: ${user.ban_reason}` : "This account is suspended."
      });
      return false;
    }
    db.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").run((/* @__PURE__ */ new Date()).toISOString(), session.id);
    req.auth = { user, sessionId: session.id, viaCookie };
    return true;
  }
  function requireAuth(req, res, next) {
    Promise.resolve().then(async () => {
      const authHeader = req.headers.authorization;
      const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice("Bearer ".length).trim() : "";
      const cookieToken = parseCookieValue(req, SESSION_COOKIE_NAME);
      if (bearerToken) {
        if (await authenticateSessionToken(bearerToken, false, req, res)) {
          next();
        }
        return;
      }
      if (cookieToken) {
        if (await authenticateSessionToken(cookieToken, true, req, res)) {
          next();
        }
        return;
      }
      res.status(401).json({ error: "Authentication required." });
    }).catch(next);
  }
  function requireConfigSession(req, res, next) {
    Promise.resolve().then(async () => {
      const authHeader = req.headers.authorization;
      const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice("Bearer ".length).trim() : "";
      const cookieToken = parseCookieValue(req, SESSION_COOKIE_NAME);
      if (bearerToken) {
        const configuredDashToken = process.env.DASHBOARD_TOKEN?.trim();
        if (configuredDashToken && safeEqualStrings(bearerToken, configuredDashToken)) {
          const owner = db.prepare("SELECT * FROM users WHERE role = 'OWNER' LIMIT 1").get();
          if (owner && !owner.is_banned) {
            req.auth = { user: owner, sessionId: "admin_dashboard_token", viaCookie: false };
            next();
            return;
          }
        }
        if (await authenticateSessionToken(bearerToken, false, req, res)) {
          next();
        }
        return;
      }
      if (cookieToken) {
        if (await authenticateSessionToken(cookieToken, true, req, res)) {
          next();
        }
        return;
      }
      res.status(401).json({ error: "Authentication required." });
    }).catch(next);
  }
  function resolveConfigIdentityKey(user) {
    const license = db.prepare("SELECT license_key FROM licenses WHERE user_id = ?").get(user.id);
    return license?.license_key || `account:${user.id}`;
  }
  function getConfiguredOwnerKeys() {
    if (Array.isArray(ownerKeys)) {
      return ownerKeys.map((k) => k.trim()).filter(Boolean);
    }
    const raw = process.env.OWNER_KEY ?? "";
    return raw.split(",").map((k) => k.trim()).filter(Boolean);
  }
  function matchesOwnerKey(licenseKey) {
    if (!licenseKey) return false;
    const keys = getConfiguredOwnerKeys();
    for (const candidate of keys) {
      if (safeEqualStrings(licenseKey, candidate)) {
        return true;
      }
    }
    return false;
  }
  function isOwnerAccount(user, licenseKey) {
    if (user.role === "OWNER") return true;
    const effectiveKey = licenseKey !== void 0 ? licenseKey : db.prepare("SELECT license_key FROM licenses WHERE user_id = ?").get(user.id)?.license_key;
    return matchesOwnerKey(effectiveKey);
  }
  function requireRole(...allowedRoles) {
    return (req, res, next) => {
      if (!req.auth) {
        res.status(401).json({ error: "Authentication required." });
        return;
      }
      if (!allowedRoles.includes(req.auth.user.role)) {
        res.status(403).json({ error: "Insufficient permissions for this action." });
        return;
      }
      next();
    };
  }
  function requireOwnerControls(req, res, next) {
    if (!req.auth) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }
    if (!isOwnerAccount(req.auth.user)) {
      res.status(403).json({ error: "Owner permissions required." });
      return;
    }
    next();
  }
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, service: "CELINE" });
  });
  app.get("/api/public/status", asyncRoute(async (req, res) => {
    await dbSync?.refreshIfStale();
    const settings = getPlatformSettings(db);
    const ownerExists = Boolean(db.prepare("SELECT 1 FROM users WHERE role = 'OWNER'").get());
    const adminExists = Boolean(db.prepare("SELECT 1 FROM users WHERE role = 'ADMIN'").get());
    const posts = listPosts(db).map(serializePost);
    let hasSession = false;
    const cookieToken = parseCookieValue(req, SESSION_COOKIE_NAME);
    if (cookieToken) {
      const tokenHash = hashSessionToken(cookieToken);
      const session = db.prepare("SELECT user_id, expires_at FROM sessions WHERE token_hash = ?").get(tokenHash);
      if (session && Date.parse(session.expires_at) > Date.now()) {
        const user = db.prepare("SELECT is_banned FROM users WHERE id = ?").get(session.user_id);
        if (user && !user.is_banned) {
          hasSession = true;
        }
      }
    }
    res.json({
      jnkie: jnkieClient.getIntegrationNote(),
      settings,
      posts,
      bootstrapRequired: !ownerExists || !adminExists,
      missingRoles: {
        owner: !ownerExists,
        admin: !adminExists
      },
      hasSession
    });
  }));
  app.get("/api/public/posts", (_req, res) => {
    res.json({ posts: listPosts(db).map(serializePost) });
  });
  app.post("/api/auth/bootstrap", asyncRoute(async (req, res) => {
    const ownerExists = Boolean(db.prepare("SELECT 1 FROM users WHERE role = 'OWNER'").get());
    const adminExists = Boolean(db.prepare("SELECT 1 FROM users WHERE role = 'ADMIN'").get());
    if (ownerExists && adminExists) {
      res.status(409).json({ error: "Owner and Administrator accounts are already provisioned." });
      return;
    }
    const { ownerUsername, ownerPassword, adminUsername, adminPassword } = req.body ?? {};
    let validatedOwnerUser = null;
    let validatedOwnerPass = null;
    let validatedAdminUser = null;
    let validatedAdminPass = null;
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
    if (validatedOwnerUser && validatedAdminUser && validatedOwnerUser.toLowerCase() === validatedAdminUser.toLowerCase()) {
      res.status(400).json({ error: "Owner and Administrator usernames must be distinct." });
      return;
    }
    try {
      db.exec("BEGIN IMMEDIATE");
      if (!ownerExists && validatedOwnerUser && validatedOwnerPass) {
        const collision = db.prepare("SELECT id FROM users WHERE username_lower = ?").get(validatedOwnerUser.toLowerCase());
        if (collision) {
          db.exec("ROLLBACK");
          res.status(409).json({ error: "Owner username is already taken." });
          return;
        }
        upsertSinglePrivilegedAccount(db, "OWNER", validatedOwnerUser, validatedOwnerPass);
      }
      if (!adminExists && validatedAdminUser && validatedAdminPass) {
        const collision = db.prepare("SELECT id FROM users WHERE username_lower = ?").get(validatedAdminUser.toLowerCase());
        if (collision) {
          db.exec("ROLLBACK");
          res.status(409).json({ error: "Administrator username is already taken." });
          return;
        }
        upsertSinglePrivilegedAccount(db, "ADMIN", validatedAdminUser, validatedAdminPass);
      }
      addAuditLog(db, {
        action: "SYSTEM_BOOTSTRAP",
        detail: "Provisioned single Owner and Administrator authority accounts."
      });
      db.exec("COMMIT");
      await dbSync?.flushToStore();
      res.status(201).json({
        ok: true,
        message: "Authority accounts provisioned. You may now sign in."
      });
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
      }
      const message = err instanceof Error ? err.message : "Provisioning failed.";
      res.status(500).json({ error: message });
    }
  }));
  const registerHandler = asyncRoute(async (req, res) => {
    await dbSync?.refreshIfStale();
    const settings = getPlatformSettings(db);
    if (!settings.registrationEnabled) {
      res.status(403).json({ error: "Member registration is currently paused by platform administration." });
      return;
    }
    const bodyKeys = Object.keys(req.body ?? {});
    const allowedFields = /* @__PURE__ */ new Set(["username", "password", "licenseKey"]);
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
      res.status(400).json({ error: "Invalid key" });
      return;
    }
    const username = usernameCheck.value;
    const usernameLower = username.toLowerCase();
    const licenseKey = keyCheck.value;
    const existingUser = db.prepare("SELECT id FROM users WHERE username_lower = ?").get(usernameLower);
    if (existingUser) {
      res.status(409).json({ error: "Username is already registered." });
      return;
    }
    const existingLicense = db.prepare("SELECT id FROM licenses WHERE license_key = ?").get(licenseKey);
    if (existingLicense) {
      res.status(409).json({ error: "error: Key already in use!" });
      return;
    }
    const verifyResult = await jnkieClient.verifyLicenseKey(licenseKey);
    if (!verifyResult.ok || !verifyResult.keyData) {
      res.status(verifyResult.status).json({
        error: verifyResult.error || "Invalid key",
        code: verifyResult.code
      });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const userId = crypto7.randomUUID();
    const licenseId = crypto7.randomUUID();
    const passwordHash = hashPassword(passwordCheck.value);
    const defaultPermissions = JSON.stringify({ canViewDownloads: true, canSelfResetHwid: false });
    try {
      db.exec("BEGIN IMMEDIATE");
      if (db.prepare("SELECT id FROM users WHERE username_lower = ?").get(usernameLower)) {
        db.exec("ROLLBACK");
        res.status(409).json({ error: "Username is already registered." });
        return;
      }
      if (db.prepare("SELECT id FROM licenses WHERE license_key = ?").get(licenseKey)) {
        db.exec("ROLLBACK");
        res.status(409).json({ error: "error: Key already in use!" });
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
        boundHwid ? "BOUND" : "UNBOUND",
        boundHwid ? now : null,
        verifyResult.keyData.expiresAt,
        now,
        now
      );
      addNotification(
        db,
        userId,
        "License verified & bound",
        `Key claimed for ${username} (${verifyResult.keyData.tierName} tier).`,
        "LICENSE"
      );
      addAuditLog(db, {
        actorId: userId,
        actorUsername: username,
        action: "MEMBER_REGISTERED",
        targetUserId: userId,
        targetUsername: username,
        detail: `Claimed JNKIE key ID ${verifyResult.keyData.jnkieKeyId}`
      });
      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
      }
      const message = err instanceof Error ? err.message : "Account registration failed.";
      if (message.includes("UNIQUE")) {
        const isLicenseConflict = message.includes("licenses.license_key");
        res.status(409).json({
          error: isLicenseConflict ? "error: Key already in use!" : "Username is already registered."
        });
        return;
      }
      res.status(500).json({ error: message });
      return;
    }
    const token = createSessionForUser(userId);
    const createdUser = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
    const createdLicense = db.prepare("SELECT * FROM licenses WHERE id = ?").get(licenseId);
    await configStore.seedUserConfig(createdLicense.license_key);
    await dbSync?.flushToStore();
    setSessionCookie(res, token);
    const isOwner = isOwnerAccount(createdUser, createdLicense.license_key);
    res.status(201).json({
      token,
      user: serializeUser(createdUser, isOwner),
      license: serializeLicense(createdLicense)
    });
  });
  app.post("/api/auth/register", authRateLimiter, registerHandler);
  app.post("/api/register", authRateLimiter, registerHandler);
  app.post("/api/auth/login", authRateLimiter, asyncRoute(async (req, res) => {
    const usernameCheck = validateUsername(req.body?.username);
    const passwordRaw = typeof req.body?.password === "string" ? req.body.password : "";
    if (!usernameCheck.valid || !passwordRaw) {
      res.status(400).json({ error: "Valid username and password are required." });
      return;
    }
    const usernameLower = usernameCheck.value.toLowerCase();
    let user = db.prepare("SELECT * FROM users WHERE username_lower = ?").get(usernameLower);
    if (!user && dbSync) {
      await dbSync.refreshIfStale();
      user = db.prepare("SELECT * FROM users WHERE username_lower = ?").get(usernameLower);
    }
    if (!user) {
      const deleted = findDeletedAccountByUsername(db, usernameLower);
      if (deleted && verifyPassword(passwordRaw, deleted.password_hash)) {
        res.status(403).json({ error: "This account has been deleted, Contact support" });
        return;
      }
      res.status(401).json({ error: "Invalid username or password." });
      return;
    }
    if (!verifyPassword(passwordRaw, user.password_hash)) {
      res.status(401).json({ error: "Invalid username or password." });
      return;
    }
    if (user.is_banned) {
      res.status(403).json({
        error: user.ban_reason ? `Account suspended: ${user.ban_reason}` : "This account has been banned."
      });
      return;
    }
    const token = createSessionForUser(user.id);
    const license = db.prepare("SELECT * FROM licenses WHERE user_id = ?").get(user.id);
    await configStore.seedUserConfig(license?.license_key || `account:${user.id}`);
    setSessionCookie(res, token);
    const isOwner = isOwnerAccount(user, license?.license_key ?? null);
    addAuditLog(db, {
      actorId: user.id,
      actorUsername: user.username,
      action: "LOGIN",
      detail: `Signed in with role ${user.role}${isOwner ? " (owner)" : ""}`
    });
    await dbSync?.flushToStore();
    res.json({
      token,
      user: serializeUser(user, isOwner),
      license: serializeLicense(license)
    });
  }));
  app.post("/api/auth/logout", requireAuth, asyncRoute(async (req, res) => {
    if (req.auth) {
      db.prepare("DELETE FROM sessions WHERE id = ?").run(req.auth.sessionId);
      await dbSync?.flushToStore();
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  }));
  app.get("/api/session", requireAuth, asyncRoute(async (req, res) => {
    const user = req.auth.user;
    const license = db.prepare("SELECT license_key FROM licenses WHERE user_id = ?").get(user.id);
    await configStore.seedUserConfig(license?.license_key || `account:${user.id}`);
    const isOwner = isOwnerAccount(user, license?.license_key ?? null);
    res.json({
      key: license?.license_key ?? null,
      username: user.username,
      role: user.role,
      isOwner
    });
  }));
  app.get("/api/auth/me", requireAuth, (req, res) => {
    const user = req.auth.user;
    const license = db.prepare("SELECT * FROM licenses WHERE user_id = ?").get(user.id);
    const notifications = db.prepare("SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 20").all(user.id);
    const settings = getPlatformSettings(db);
    const isOwner = isOwnerAccount(user, license?.license_key ?? null);
    res.json({
      user: serializeUser(user, isOwner),
      license: serializeLicense(license),
      notifications: notifications.map((n) => ({
        id: n.id,
        title: n.title,
        detail: n.detail,
        category: n.category,
        isRead: Boolean(n.is_read),
        createdAt: n.created_at
      })),
      settings,
      jnkie: jnkieClient.getIntegrationNote()
    });
  });
  app.post("/api/member/verify-license", requireAuth, asyncRoute(async (req, res) => {
    const user = req.auth.user;
    const license = db.prepare("SELECT * FROM licenses WHERE user_id = ?").get(user.id);
    if (!license) {
      res.status(404).json({ error: "No license key is bound to this account." });
      return;
    }
    if (license.status === "REVOKED") {
      res.json({ license: serializeLicense(license), verified: false, message: "License has been revoked." });
      return;
    }
    if (license.expires_at && Date.parse(license.expires_at) <= Date.now()) {
      db.prepare("UPDATE licenses SET status = 'EXPIRED' WHERE id = ?").run(license.id);
      await dbSync?.flushToStore();
      const expired = db.prepare("SELECT * FROM licenses WHERE id = ?").get(license.id);
      res.json({ license: serializeLicense(expired), verified: false, message: "License has expired." });
      return;
    }
    if (jnkieClient.isConfigured()) {
      const remote = await jnkieClient.verifyLicenseKey(license.license_key);
      const now2 = (/* @__PURE__ */ new Date()).toISOString();
      if (!remote.ok) {
        if (remote.code === "KEY_INVALIDATED") {
          db.prepare("UPDATE licenses SET status = 'REVOKED', revoked_at = ?, last_verified_at = ? WHERE id = ?").run(
            now2,
            now2,
            license.id
          );
        } else if (remote.code === "KEY_EXPIRED") {
          db.prepare("UPDATE licenses SET status = 'EXPIRED', last_verified_at = ? WHERE id = ?").run(now2, license.id);
        }
        await dbSync?.flushToStore();
        const refreshed = db.prepare("SELECT * FROM licenses WHERE id = ?").get(license.id);
        res.json({ license: serializeLicense(refreshed), verified: false, message: remote.error });
        return;
      }
      db.prepare("UPDATE licenses SET last_verified_at = ?, expires_at = ? WHERE id = ?").run(
        now2,
        remote.keyData?.expiresAt ?? license.expires_at,
        license.id
      );
      await dbSync?.flushToStore();
      const updated2 = db.prepare("SELECT * FROM licenses WHERE id = ?").get(license.id);
      res.json({ license: serializeLicense(updated2), verified: true, message: "License verified with JNKIE." });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare("UPDATE licenses SET last_verified_at = ? WHERE id = ?").run(now, license.id);
    await dbSync?.flushToStore();
    const updated = db.prepare("SELECT * FROM licenses WHERE id = ?").get(license.id);
    res.json({
      license: serializeLicense(updated),
      verified: updated.status === "ACTIVE",
      message: "Local claim status active (JNKIE live re-check requires JNKIE_API_KEY)."
    });
  }));
  app.post("/api/member/bind-hwid", requireAuth, asyncRoute(async (req, res) => {
    const user = req.auth.user;
    const hwidRaw = typeof req.body?.hwid === "string" ? req.body.hwid.trim() : "";
    if (hwidRaw.length < 6 || hwidRaw.length > 128 || /\s/.test(hwidRaw)) {
      res.status(400).json({ error: "HWID must be 6\u2013128 non-whitespace characters." });
      return;
    }
    const license = db.prepare("SELECT * FROM licenses WHERE user_id = ?").get(user.id);
    if (!license) {
      res.status(404).json({ error: "No license bound to this account." });
      return;
    }
    if (license.status !== "ACTIVE") {
      res.status(403).json({ error: "Cannot bind HWID on an inactive or revoked license." });
      return;
    }
    if (license.hwid && license.hwid_status === "BOUND") {
      res.status(409).json({ error: "An HWID is already bound. Request an HWID reset from an administrator." });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare("UPDATE licenses SET hwid = ?, hwid_status = 'BOUND', hwid_bound_at = ? WHERE id = ?").run(
      hwidRaw,
      now,
      license.id
    );
    addNotification(db, user.id, "HWID bound", `Hardware identifier ${hwidRaw.slice(0, 12)}... linked.`, "SECURITY");
    await dbSync?.flushToStore();
    const updated = db.prepare("SELECT * FROM licenses WHERE id = ?").get(license.id);
    res.json({ license: serializeLicense(updated) });
  }));
  app.post("/api/member/reset-hwid", requireAuth, asyncRoute(async (req, res) => {
    const user = req.auth.user;
    const perms = parsePermissions(user.permissions_json);
    if (user.role === "MEMBER" && !perms.canSelfResetHwid) {
      res.status(403).json({ error: "Self HWID reset is not enabled for your account. Contact an administrator." });
      return;
    }
    const license = db.prepare("SELECT * FROM licenses WHERE user_id = ?").get(user.id);
    if (!license) {
      res.status(404).json({ error: "No license bound to this account." });
      return;
    }
    const jnkieRes = await jnkieClient.resetKeyHwid(license.jnkie_key_id || license.license_key);
    if (!jnkieRes.ok) {
      res.status(502).json({ error: jnkieRes.error || "Failed to reset HWID in JNKIE." });
      return;
    }
    db.prepare("UPDATE licenses SET hwid = NULL, hwid_status = 'RESET', hwid_bound_at = NULL WHERE id = ?").run(
      license.id
    );
    addNotification(db, user.id, "HWID reset", "Your hardware binding has been cleared.", "SECURITY");
    await dbSync?.flushToStore();
    const updated = db.prepare("SELECT * FROM licenses WHERE id = ?").get(license.id);
    res.json({ license: serializeLicense(updated) });
  }));
  app.post("/api/member/password", requireAuth, asyncRoute(async (req, res) => {
    const user = req.auth.user;
    const currentPassword = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
    const newPasswordCheck = validatePassword(req.body?.newPassword);
    if (!currentPassword || !verifyPassword(currentPassword, user.password_hash)) {
      res.status(401).json({ error: "Current password is incorrect." });
      return;
    }
    if (!newPasswordCheck.valid) {
      res.status(400).json({ error: newPasswordCheck.error });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").run(
      hashPassword(newPasswordCheck.value),
      now,
      user.id
    );
    addNotification(db, user.id, "Password updated", "Your account password was changed.", "SECURITY");
    addAuditLog(db, {
      actorId: user.id,
      actorUsername: user.username,
      action: "PASSWORD_CHANGED",
      targetUserId: user.id,
      targetUsername: user.username
    });
    await dbSync?.flushToStore();
    res.json({ ok: true, message: "Password updated successfully." });
  }));
  app.post("/api/notifications/read-all", requireAuth, asyncRoute(async (req, res) => {
    db.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ?").run(req.auth.user.id);
    await dbSync?.flushToStore();
    res.json({ ok: true });
  }));
  app.get("/api/admin/members", requireAuth, requireRole("ADMIN", "OWNER"), (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
    const statusFilter = typeof req.query.status === "string" ? req.query.status.toLowerCase() : "all";
    const rows = db.prepare(`
        SELECT
          u.id AS u_id, u.username, u.role, u.is_banned, u.ban_reason, u.permissions_json, u.created_at, u.updated_at,
          l.id AS l_id, l.license_key, l.jnkie_key_id, l.status AS l_status, l.tier_name, l.is_premium,
          l.hwid, l.hwid_status, l.hwid_bound_at, l.expires_at, l.claimed_at, l.last_verified_at, l.revoked_at, l.revoked_by
        FROM users u
        LEFT JOIN licenses l ON l.user_id = u.id
        WHERE u.role = 'MEMBER'
        ORDER BY u.created_at DESC
      `).all();
    const mapped = rows.map((r) => ({
      user: {
        id: String(r.u_id),
        username: String(r.username),
        role: String(r.role),
        isBanned: Boolean(r.is_banned),
        banReason: r.ban_reason ?? null,
        permissions: parsePermissions(String(r.permissions_json)),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at)
      },
      license: r.l_id ? {
        id: String(r.l_id),
        licenseKey: String(r.license_key),
        jnkieKeyId: r.jnkie_key_id ?? null,
        status: String(r.l_status),
        tierName: r.tier_name ?? null,
        isPremium: Boolean(r.is_premium),
        hwid: r.hwid ?? null,
        hwidStatus: String(r.hwid_status),
        hwidBoundAt: r.hwid_bound_at ?? null,
        expiresAt: r.expires_at ?? null,
        claimedAt: String(r.claimed_at),
        lastVerifiedAt: r.last_verified_at ?? null,
        revokedAt: r.revoked_at ?? null,
        revokedBy: r.revoked_by ?? null
      } : null
    }));
    const summary = {
      totalMembers: mapped.length,
      activeLicenses: mapped.filter((m) => !m.user.isBanned && m.license?.status === "ACTIVE").length,
      bannedMembers: mapped.filter((m) => m.user.isBanned).length,
      revokedLicenses: mapped.filter((m) => m.license?.status === "REVOKED").length
    };
    const filtered = mapped.filter((m) => {
      if (statusFilter === "active" && (m.user.isBanned || m.license?.status !== "ACTIVE")) return false;
      if (statusFilter === "banned" && !m.user.isBanned) return false;
      if (statusFilter === "revoked" && m.license?.status !== "REVOKED") return false;
      if (search) {
        const nameMatch = m.user.username.toLowerCase().includes(search);
        const keyMatch = (m.license?.licenseKey ?? "").toLowerCase().includes(search);
        const hwidMatch = (m.license?.hwid ?? "").toLowerCase().includes(search);
        return nameMatch || keyMatch || hwidMatch;
      }
      return true;
    });
    res.json({ members: filtered, summary });
  });
  function resolveAdminTarget(actor, targetId, res) {
    const target = db.prepare("SELECT * FROM users WHERE id = ?").get(targetId);
    if (!target) {
      res.status(404).json({ error: "Target account not found." });
      return null;
    }
    if (target.role === "OWNER") {
      res.status(403).json({ error: "Owner account cannot be modified or overridden." });
      return null;
    }
    if (actor.role === "ADMIN" && target.role !== "MEMBER") {
      res.status(403).json({ error: "Administrators can only manage Member accounts." });
      return null;
    }
    return target;
  }
  app.post("/api/admin/members/:id/ban", requireAuth, requireRole("ADMIN", "OWNER"), asyncRoute(async (req, res) => {
    const actor = req.auth.user;
    const target = resolveAdminTarget(actor, String(req.params.id), res);
    if (!target) return;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 180) : "";
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare("UPDATE users SET is_banned = 1, ban_reason = ?, updated_at = ? WHERE id = ?").run(
      reason || "Suspended by administration",
      now,
      target.id
    );
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(target.id);
    addAuditLog(db, {
      actorId: actor.id,
      actorUsername: actor.username,
      action: "USER_BANNED",
      targetUserId: target.id,
      targetUsername: target.username,
      detail: reason || "Suspended by administration"
    });
    await dbSync?.flushToStore();
    const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(target.id);
    res.json({ user: serializeUser(updated) });
  }));
  app.post("/api/admin/members/:id/unban", requireAuth, requireRole("ADMIN", "OWNER"), asyncRoute(async (req, res) => {
    const actor = req.auth.user;
    const target = resolveAdminTarget(actor, String(req.params.id), res);
    if (!target) return;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare("UPDATE users SET is_banned = 0, ban_reason = NULL, updated_at = ? WHERE id = ?").run(now, target.id);
    addNotification(db, target.id, "Account reinstated", `Access restored by ${actor.username}.`, "SECURITY");
    addAuditLog(db, {
      actorId: actor.id,
      actorUsername: actor.username,
      action: "USER_UNBANNED",
      targetUserId: target.id,
      targetUsername: target.username
    });
    await dbSync?.flushToStore();
    const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(target.id);
    res.json({ user: serializeUser(updated) });
  }));
  app.post(
    "/api/admin/members/:id/revoke-license",
    requireAuth,
    requireRole("ADMIN", "OWNER"),
    asyncRoute(async (req, res) => {
      const actor = req.auth.user;
      const target = resolveAdminTarget(actor, String(req.params.id), res);
      if (!target) return;
      const license = db.prepare("SELECT * FROM licenses WHERE user_id = ?").get(target.id);
      if (!license) {
        res.status(404).json({ error: "This user does not have a claimed license." });
        return;
      }
      const jnkieRes = await jnkieClient.invalidateKey(license.jnkie_key_id || license.license_key);
      if (!jnkieRes.ok) {
        res.status(502).json({ error: jnkieRes.error || "Failed to revoke key in JNKIE." });
        return;
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      db.prepare("UPDATE licenses SET status = 'REVOKED', revoked_at = ?, revoked_by = ? WHERE id = ?").run(
        now,
        actor.username,
        license.id
      );
      addNotification(
        db,
        target.id,
        "License revoked",
        `Your license key was revoked by ${actor.username}.`,
        "LICENSE"
      );
      addAuditLog(db, {
        actorId: actor.id,
        actorUsername: actor.username,
        action: "LICENSE_REVOKED",
        targetUserId: target.id,
        targetUsername: target.username,
        detail: `Revoked key ${license.license_key.slice(0, 6)}...`
      });
      await dbSync?.flushToStore();
      const updated = db.prepare("SELECT * FROM licenses WHERE id = ?").get(license.id);
      res.json({ license: serializeLicense(updated), jnkieSynced: !jnkieRes.skipped });
    })
  );
  app.post(
    "/api/admin/members/:id/reset-hwid",
    requireAuth,
    requireRole("ADMIN", "OWNER"),
    asyncRoute(async (req, res) => {
      const actor = req.auth.user;
      const target = resolveAdminTarget(actor, String(req.params.id), res);
      if (!target) return;
      const license = db.prepare("SELECT * FROM licenses WHERE user_id = ?").get(target.id);
      if (!license) {
        res.status(404).json({ error: "This user does not have a claimed license." });
        return;
      }
      const jnkieRes = await jnkieClient.resetKeyHwid(license.jnkie_key_id || license.license_key);
      if (!jnkieRes.ok) {
        res.status(502).json({ error: jnkieRes.error || "Failed to reset HWID in JNKIE." });
        return;
      }
      db.prepare("UPDATE licenses SET hwid = NULL, hwid_status = 'RESET', hwid_bound_at = NULL WHERE id = ?").run(
        license.id
      );
      addNotification(
        db,
        target.id,
        "HWID reset completed",
        `Your hardware binding was reset by ${actor.username}.`,
        "SECURITY"
      );
      addAuditLog(db, {
        actorId: actor.id,
        actorUsername: actor.username,
        action: "HWID_RESET",
        targetUserId: target.id,
        targetUsername: target.username
      });
      await dbSync?.flushToStore();
      const updated = db.prepare("SELECT * FROM licenses WHERE id = ?").get(license.id);
      res.json({ license: serializeLicense(updated), jnkieSynced: !jnkieRes.skipped });
    })
  );
  app.delete(
    "/api/admin/members/:id",
    requireAuth,
    requireRole("ADMIN", "OWNER"),
    asyncRoute(async (req, res) => {
      const actor = req.auth.user;
      const target = resolveAdminTarget(actor, String(req.params.id), res);
      if (!target) return;
      const targetLicense = db.prepare("SELECT license_key FROM licenses WHERE user_id = ?").get(target.id);
      try {
        db.exec("BEGIN IMMEDIATE");
        recordDeletedAccountAndRemoveUser(db, target, actor.username);
        addAuditLog(db, {
          actorId: actor.id,
          actorUsername: actor.username,
          action: "ACCOUNT_DELETED",
          targetUserId: target.id,
          targetUsername: target.username,
          detail: `Deleted ${target.role} account`
        });
        db.exec("COMMIT");
        await configStore.deleteUserConfigDir(targetLicense?.license_key || `account:${target.id}`);
        await dbSync?.flushToStore();
        res.json({ ok: true, deletedUserId: target.id, username: target.username });
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {
        }
        const message = err instanceof Error ? err.message : "Unable to delete account.";
        res.status(500).json({ error: message });
      }
    })
  );
  app.get("/api/owner/overview", requireAuth, requireRole("OWNER"), (_req, res) => {
    const users = db.prepare("SELECT * FROM users ORDER BY created_at DESC").all();
    const licenses = db.prepare("SELECT * FROM licenses").all();
    const licenseByUser = new Map(licenses.map((l) => [l.user_id, l]));
    const auditLogs = db.prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 40").all();
    const accounts = users.map((u) => ({
      user: serializeUser(u),
      license: serializeLicense(licenseByUser.get(u.id))
    }));
    const adminAccount = accounts.find((a) => a.user.role === "ADMIN") ?? null;
    const memberAccounts = accounts.filter((a) => a.user.role === "MEMBER");
    res.json({
      accounts,
      adminAccount,
      summary: {
        totalAccounts: accounts.length,
        totalMembers: memberAccounts.length,
        activeLicenses: memberAccounts.filter((m) => !m.user.isBanned && m.license?.status === "ACTIVE").length,
        bannedAccounts: accounts.filter((m) => m.user.isBanned).length,
        revokedLicenses: memberAccounts.filter((m) => m.license?.status === "REVOKED").length
      },
      settings: getPlatformSettings(db),
      jnkie: jnkieClient.getIntegrationNote(),
      posts: listPosts(db).map(serializePost),
      auditLogs: auditLogs.map((log) => ({
        id: String(log.id),
        actorUsername: log.actor_username ?? "SYSTEM",
        action: String(log.action),
        targetUsername: log.target_username ?? null,
        detail: log.detail ?? null,
        createdAt: String(log.created_at)
      }))
    });
  });
  app.post("/api/owner/posts", requireAuth, requireRole("OWNER"), asyncRoute(async (req, res) => {
    const actor = req.auth.user;
    const rawCategory = typeof req.body?.category === "string" ? req.body.category.trim().toUpperCase() : "";
    if (rawCategory !== "NEWS" && rawCategory !== "UPDATES") {
      res.status(400).json({ error: "Category must be NEWS or UPDATES." });
      return;
    }
    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    if (title.length < 2 || title.length > 120) {
      res.status(400).json({ error: "Post title must be between 2 and 120 characters." });
      return;
    }
    if (body.length < 2 || body.length > 4e3) {
      res.status(400).json({ error: "Post content must be between 2 and 4000 characters." });
      return;
    }
    const post = createPost(db, {
      category: rawCategory,
      title,
      body,
      authorId: actor.id,
      authorUsername: actor.username
    });
    addAuditLog(db, {
      actorId: actor.id,
      actorUsername: actor.username,
      action: "POST_CREATED",
      detail: `[${post.category}] ${post.title}`
    });
    await dbSync?.flushToStore();
    res.status(201).json({ post: serializePost(post) });
  }));
  app.delete("/api/owner/posts/:id", requireAuth, requireRole("OWNER"), asyncRoute(async (req, res) => {
    const actor = req.auth.user;
    const postId = String(req.params.id);
    const removed = deletePost(db, postId);
    if (!removed) {
      res.status(404).json({ error: "Post not found." });
      return;
    }
    addAuditLog(db, {
      actorId: actor.id,
      actorUsername: actor.username,
      action: "POST_DELETED",
      detail: `[${removed.category}] ${removed.title}`
    });
    await dbSync?.flushToStore();
    res.json({ ok: true, id: postId });
  }));
  app.patch("/api/owner/users/:id/permissions", requireAuth, requireRole("OWNER"), asyncRoute(async (req, res) => {
    const actor = req.auth.user;
    const target = db.prepare("SELECT * FROM users WHERE id = ?").get(String(req.params.id));
    if (!target) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    if (target.role === "OWNER") {
      res.status(400).json({ error: "Owner retains unrestricted platform permissions." });
      return;
    }
    const current = parsePermissions(target.permissions_json);
    const updatedPerms = {
      canViewDownloads: typeof req.body?.canViewDownloads === "boolean" ? req.body.canViewDownloads : current.canViewDownloads,
      canSelfResetHwid: typeof req.body?.canSelfResetHwid === "boolean" ? req.body.canSelfResetHwid : current.canSelfResetHwid
    };
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare("UPDATE users SET permissions_json = ?, updated_at = ? WHERE id = ?").run(
      JSON.stringify(updatedPerms),
      now,
      target.id
    );
    addNotification(
      db,
      target.id,
      "Permissions updated",
      `Your account permissions were adjusted by Owner ${actor.username}.`,
      "SYSTEM"
    );
    addAuditLog(db, {
      actorId: actor.id,
      actorUsername: actor.username,
      action: "PERMISSIONS_UPDATED",
      targetUserId: target.id,
      targetUsername: target.username,
      detail: JSON.stringify(updatedPerms)
    });
    await dbSync?.flushToStore();
    const refreshed = db.prepare("SELECT * FROM users WHERE id = ?").get(target.id);
    res.json({ user: serializeUser(refreshed) });
  }));
  app.post("/api/owner/admin/rotate", requireAuth, requireRole("OWNER"), asyncRoute(async (req, res) => {
    const actor = req.auth.user;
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
    const existingOwner = db.prepare("SELECT id FROM users WHERE username_lower = ? AND role != 'ADMIN'").get(usernameCheck.value.toLowerCase());
    if (existingOwner) {
      res.status(409).json({ error: "That username is already in use by another account." });
      return;
    }
    const updatedAdmin = upsertSinglePrivilegedAccount(db, "ADMIN", usernameCheck.value, passwordCheck.value);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(updatedAdmin.id);
    addAuditLog(db, {
      actorId: actor.id,
      actorUsername: actor.username,
      action: "ADMIN_ROTATED",
      targetUserId: updatedAdmin.id,
      targetUsername: updatedAdmin.username,
      detail: "Replaced single Administrator credentials."
    });
    await dbSync?.flushToStore();
    res.json({ admin: serializeUser(updatedAdmin) });
  }));
  app.put("/api/owner/settings", requireAuth, requireRole("OWNER"), asyncRoute(async (req, res) => {
    const actor = req.auth.user;
    let validatedDiscordUrl;
    if (req.body?.discordUrl !== void 0) {
      const check = validateDiscordUrl(req.body.discordUrl);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      validatedDiscordUrl = check.value;
    }
    const updated = updatePlatformSettings(db, {
      registrationEnabled: typeof req.body?.registrationEnabled === "boolean" ? req.body.registrationEnabled : void 0,
      requireHwidBinding: typeof req.body?.requireHwidBinding === "boolean" ? req.body.requireHwidBinding : void 0,
      platformNotice: typeof req.body?.platformNotice === "string" ? req.body.platformNotice : void 0,
      serviceLabel: typeof req.body?.serviceLabel === "string" ? req.body.serviceLabel : void 0,
      discordUrl: validatedDiscordUrl
    });
    addAuditLog(db, {
      actorId: actor.id,
      actorUsername: actor.username,
      action: "PLATFORM_SETTINGS_UPDATED",
      detail: `registration=${updated.registrationEnabled}, hwidRequired=${updated.requireHwidBinding}`
    });
    await dbSync?.flushToStore();
    res.json({ settings: updated });
  }));
  app.get("/api/users", requireAuth, requireOwnerControls, asyncRoute(async (_req, res) => {
    await dbSync?.refreshIfStale();
    const rows = db.prepare(`
        SELECT u.id, u.role, u.created_at, l.license_key
        FROM users u
        LEFT JOIN licenses l ON l.user_id = u.id
        WHERE u.role = 'MEMBER' OR l.license_key IS NOT NULL
        ORDER BY u.created_at DESC
      `).all();
    const users = await Promise.all(
      rows.map(async (row) => {
        const keyHint = row.license_key ? `....${row.license_key.slice(-4)}` : "....NONE";
        const identityKey = row.license_key || `account:${row.id}`;
        const status = await configStore.getUserStatusIfSeeded(identityKey);
        return {
          id: row.id,
          keyHint,
          created: row.created_at,
          lastPoll: status?.lastPoll ?? null,
          version: status?.version ?? 1
        };
      })
    );
    res.json({ users });
  }));
  app.delete("/api/users/:id", requireAuth, requireOwnerControls, asyncRoute(async (req, res) => {
    const actor = req.auth.user;
    const targetId = String(req.params.id ?? "").trim();
    const target = db.prepare("SELECT * FROM users WHERE id = ?").get(targetId);
    if (!target) {
      res.status(404).json({ error: "User not found." });
      return;
    }
    if (target.id === actor.id || target.role === "OWNER") {
      res.status(403).json({ error: "Cannot delete the active owner account." });
      return;
    }
    const targetLicense = db.prepare("SELECT license_key FROM licenses WHERE user_id = ?").get(target.id);
    try {
      db.exec("BEGIN IMMEDIATE");
      recordDeletedAccountAndRemoveUser(db, target, actor.username);
      addAuditLog(db, {
        actorId: actor.id,
        actorUsername: actor.username,
        action: "OWNER_USER_DELETED",
        targetUserId: target.id,
        targetUsername: target.username,
        detail: "Deleted user account and entire config directory"
      });
      db.exec("COMMIT");
      await configStore.deleteUserConfigDir(targetLicense?.license_key || `account:${target.id}`);
      await dbSync?.flushToStore();
      res.json({ ok: true, deletedUserId: target.id });
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
      }
      const message = err instanceof Error ? err.message : "Unable to delete user.";
      res.status(500).json({ error: message });
    }
  }));
  app.get("/api/config", requireConfigSession, asyncRoute(async (req, res) => {
    const identityKey = resolveConfigIdentityKey(req.auth.user);
    const state = await configStore.getUserConfig(identityKey);
    res.json({
      version: state.version,
      source: state.source,
      lastPoll: state.lastPoll
    });
  }));
  app.post("/api/apply", requireConfigSession, asyncRoute(async (req, res) => {
    const validation = validateLuaConfig(req.body?.source);
    if (!validation.valid || !validation.source) {
      res.status(400).json({
        error: validation.error || "Invalid Lua configuration.",
        line: validation.line ?? null,
        column: validation.column ?? null
      });
      return;
    }
    const identityKey = resolveConfigIdentityKey(req.auth.user);
    const updated = await configStore.applyUserConfig(identityKey, validation.source);
    addAuditLog(db, {
      actorId: req.auth.user.id,
      actorUsername: req.auth.user.username,
      action: "SCRIPT_CONFIG_APPLIED",
      detail: `Applied live script config v${updated.version}`
    });
    await dbSync?.flushToStore();
    res.json({
      version: updated.version,
      source: updated.source
    });
  }));
  app.get("/api/versions", requireConfigSession, asyncRoute(async (req, res) => {
    const identityKey = resolveConfigIdentityKey(req.auth.user);
    const versions = await configStore.listVersions(identityKey);
    res.json({ versions });
  }));
  app.post("/api/versions/rollback", requireConfigSession, asyncRoute(async (req, res) => {
    const rawVer = Number(req.body?.version);
    if (!Number.isInteger(rawVer) || rawVer < 1) {
      res.status(400).json({ error: "Valid target version integer is required." });
      return;
    }
    const identityKey = resolveConfigIdentityKey(req.auth.user);
    const rolledBack = await configStore.rollbackUserConfig(identityKey, rawVer);
    if (!rolledBack) {
      res.status(404).json({ error: `Snapshot v${rawVer} was not found in your version history.` });
      return;
    }
    addAuditLog(db, {
      actorId: req.auth.user.id,
      actorUsername: req.auth.user.username,
      action: "SCRIPT_CONFIG_ROLLBACK",
      detail: `Rolled back config from snapshot v${rawVer} to v${rolledBack.version}`
    });
    await dbSync?.flushToStore();
    res.json({
      version: rolledBack.version,
      source: rolledBack.source
    });
  }));
  app.get("/api/export", requireConfigSession, asyncRoute(async (req, res) => {
    const identityKey = resolveConfigIdentityKey(req.auth.user);
    const state = await configStore.getUserConfig(identityKey);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="celine-config.lua"');
    res.send(state.source);
  }));
  app.post("/api/import", requireConfigSession, asyncRoute(async (req, res) => {
    const rawSource = typeof req.body === "string" ? req.body : req.body?.source;
    const validation = validateLuaConfig(rawSource);
    if (!validation.valid || !validation.source) {
      res.status(400).json({
        error: validation.error || "Invalid Lua configuration.",
        line: validation.line ?? null,
        column: validation.column ?? null
      });
      return;
    }
    const identityKey = resolveConfigIdentityKey(req.auth.user);
    const updated = await configStore.applyUserConfig(identityKey, validation.source);
    addAuditLog(db, {
      actorId: req.auth.user.id,
      actorUsername: req.auth.user.username,
      action: "SCRIPT_CONFIG_IMPORTED",
      detail: `Imported config file as v${updated.version}`
    });
    await dbSync?.flushToStore();
    res.json({
      version: updated.version,
      source: updated.source
    });
  }));
  app.get("/api/poll", asyncRoute(async (req, res) => {
    const key = typeof req.query.key === "string" ? req.query.key.trim() : "";
    if (!key) {
      res.json({ version: 0, changed: false });
      return;
    }
    let row = db.prepare(`
        SELECT l.license_key, l.status AS license_status, u.is_banned
        FROM licenses l
        JOIN users u ON u.id = l.user_id
        WHERE l.license_key = ?
        LIMIT 1
      `).get(key);
    if (!row && dbSync) {
      await dbSync.refreshIfStale();
      row = db.prepare(`
          SELECT l.license_key, l.status AS license_status, u.is_banned
          FROM licenses l
          JOIN users u ON u.id = l.user_id
          WHERE l.license_key = ?
          LIMIT 1
        `).get(key);
    }
    if (!row || row.is_banned || row.license_status !== "ACTIVE" || !await configStore.hasSeededConfig(row.license_key)) {
      res.json({ version: 0, changed: false });
      return;
    }
    const rawSince = req.query.since;
    const since = typeof rawSince === "string" && rawSince.trim() !== "" ? Number(rawSince) : 0;
    const result = await configStore.pollUserConfig(row.license_key, since, Date.now());
    res.json(result);
  }));
  app.get("/api/status", requireConfigSession, asyncRoute(async (req, res) => {
    const identityKey = resolveConfigIdentityKey(req.auth.user);
    const status = await configStore.getUserStatus(identityKey);
    res.json({
      version: status.version,
      lastPoll: status.lastPoll
    });
  }));
  app.get("/api/configs", requireConfigSession, asyncRoute(async (req, res) => {
    const identityKey = resolveConfigIdentityKey(req.auth.user);
    const configs = await configStore.listSavedConfigs(identityKey);
    res.json({ configs });
  }));
  app.post("/api/configs", requireConfigSession, asyncRoute(async (req, res) => {
    const nameCheck = validateConfigName(req.body?.name);
    if (!nameCheck.valid) {
      res.status(400).json({ error: nameCheck.error });
      return;
    }
    const luaCheck = validateLuaConfig(req.body?.source);
    if (!luaCheck.valid || !luaCheck.source) {
      res.status(400).json({
        error: luaCheck.error || "Invalid Lua configuration.",
        line: luaCheck.line ?? null,
        column: luaCheck.column ?? null
      });
      return;
    }
    const identityKey = resolveConfigIdentityKey(req.auth.user);
    const saved = await configStore.saveNamedConfig(identityKey, nameCheck.value, luaCheck.source);
    res.status(201).json({ config: saved });
  }));
  app.post("/api/configs/load", requireConfigSession, asyncRoute(async (req, res) => {
    const nameCheck = validateConfigName(req.body?.name);
    if (!nameCheck.valid) {
      res.status(400).json({ error: nameCheck.error });
      return;
    }
    const identityKey = resolveConfigIdentityKey(req.auth.user);
    const updated = await configStore.loadNamedConfig(identityKey, nameCheck.value);
    if (!updated) {
      res.status(404).json({ error: `Saved config "${nameCheck.value}" was not found.` });
      return;
    }
    addAuditLog(db, {
      actorId: req.auth.user.id,
      actorUsername: req.auth.user.username,
      action: "SCRIPT_CONFIG_LOADED",
      detail: `Loaded saved config "${nameCheck.value}" (v${updated.version})`
    });
    await dbSync?.flushToStore();
    res.json({
      version: updated.version,
      source: updated.source
    });
  }));
  app.delete("/api/configs/:name", requireConfigSession, asyncRoute(async (req, res) => {
    const nameCheck = validateConfigName(decodeURIComponent(String(req.params.name ?? "")));
    if (!nameCheck.valid) {
      res.status(400).json({ error: nameCheck.error });
      return;
    }
    const identityKey = resolveConfigIdentityKey(req.auth.user);
    const deleted = await configStore.deleteNamedConfig(identityKey, nameCheck.value);
    if (!deleted) {
      res.status(404).json({ error: `Saved config "${nameCheck.value}" was not found.` });
      return;
    }
    res.json({ ok: true, name: nameCheck.value });
  }));
  app.post("/api/reset", requireConfigSession, asyncRoute(async (req, res) => {
    const identityKey = resolveConfigIdentityKey(req.auth.user);
    const updated = await configStore.resetUserConfig(identityKey);
    addAuditLog(db, {
      actorId: req.auth.user.id,
      actorUsername: req.auth.user.username,
      action: "SCRIPT_CONFIG_RESET",
      detail: `Restored default script config (v${updated.version})`
    });
    await dbSync?.flushToStore();
    res.json({
      version: updated.version,
      source: updated.source
    });
  }));
  app.get("/api/gallery", requireConfigSession, asyncRoute(async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    const allEntries = await galleryStore.listEntries(req.auth.user.id);
    const entries = q ? allEntries.filter(
      (entry) => entry.name.toLowerCase().includes(q) || entry.description.toLowerCase().includes(q) || entry.author.toLowerCase().includes(q)
    ) : allEntries;
    res.json({ entries });
  }));
  app.get("/api/gallery/:id", requireConfigSession, asyncRoute(async (req, res) => {
    const id = String(req.params.id ?? "").trim();
    const entry = await galleryStore.getEntry(id, req.auth.user.id);
    if (!entry) {
      res.status(404).json({ error: "Gallery config not found." });
      return;
    }
    res.json({ entry });
  }));
  app.post("/api/gallery", requireConfigSession, asyncRoute(async (req, res) => {
    const user = req.auth.user;
    const identityKey = resolveConfigIdentityKey(user);
    const rawSavedName = typeof req.body?.configName === "string" ? req.body.configName : req.body?.name;
    const savedNameCheck = validateConfigName(rawSavedName);
    if (!savedNameCheck.valid) {
      res.status(400).json({ error: savedNameCheck.error });
      return;
    }
    const displayName = typeof req.body?.title === "string" && req.body.title.trim() ? req.body.title.trim() : savedNameCheck.value;
    const description = typeof req.body?.description === "string" ? req.body.description : "";
    const savedSource = await configStore.getSavedConfigSource(identityKey, savedNameCheck.value);
    if (savedSource === null) {
      res.status(404).json({ error: `Saved config "${savedNameCheck.value}" was not found in your saved presets.` });
      return;
    }
    const luaCheck = validateLuaConfig(savedSource);
    if (!luaCheck.valid || !luaCheck.source) {
      res.status(400).json({
        error: luaCheck.error || "Saved config failed Lua validation.",
        line: luaCheck.line ?? null,
        column: luaCheck.column ?? null
      });
      return;
    }
    const result = await galleryStore.publishEntry({
      name: displayName,
      authorId: user.id,
      author: user.username,
      description,
      source: luaCheck.source
    });
    if (result.ok === false) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    addAuditLog(db, {
      actorId: user.id,
      actorUsername: user.username,
      action: "GALLERY_PUBLISHED",
      detail: `Published "${result.entry.name}" to shared gallery`
    });
    await dbSync?.flushToStore();
    res.status(201).json({ entry: result.entry });
  }));
  app.patch("/api/gallery/:id", requireConfigSession, asyncRoute(async (req, res) => {
    const id = String(req.params.id ?? "").trim();
    const description = typeof req.body?.description === "string" ? req.body.description : "";
    const result = await galleryStore.updateDescription(id, req.auth.user.id, description);
    if (result.ok === false) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ entry: result.entry });
  }));
  app.delete("/api/gallery/:id", requireConfigSession, asyncRoute(async (req, res) => {
    const user = req.auth.user;
    const id = String(req.params.id ?? "").trim();
    const isOwner = isOwnerAccount(user);
    const result = await galleryStore.deleteEntry(id, user.id, isOwner);
    if (result.ok === false) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    addAuditLog(db, {
      actorId: user.id,
      actorUsername: user.username,
      action: "GALLERY_DELETED",
      detail: `Removed gallery config ${id}`
    });
    await dbSync?.flushToStore();
    res.json({ ok: true, id });
  }));
  app.post("/api/gallery/:id/import", requireConfigSession, asyncRoute(async (req, res) => {
    const user = req.auth.user;
    const id = String(req.params.id ?? "").trim();
    const existing = await galleryStore.getEntry(id, user.id);
    if (!existing) {
      res.status(404).json({ error: "Gallery config not found." });
      return;
    }
    const luaCheck = validateLuaConfig(existing.source);
    if (!luaCheck.valid || !luaCheck.source) {
      res.status(400).json({ error: luaCheck.error || "Gallery config source is invalid Lua." });
      return;
    }
    const identityKey = resolveConfigIdentityKey(user);
    const updated = await configStore.applyUserConfig(identityKey, luaCheck.source);
    const imported = await galleryStore.importEntry(id);
    addAuditLog(db, {
      actorId: user.id,
      actorUsername: user.username,
      action: "GALLERY_IMPORTED",
      detail: `Imported gallery config "${existing.name}" as v${updated.version}`
    });
    await dbSync?.flushToStore();
    res.json({
      version: updated.version,
      source: updated.source,
      uses: imported?.uses ?? existing.uses + 1,
      name: existing.name
    });
  }));
  app.get("/api/games", asyncRoute(async (_req, res) => {
    res.json({ games: await gameStatusStore.listGames() });
  }));
  app.post("/api/games", requireAuth, requireOwnerControls, asyncRoute(async (req, res) => {
    const validation = validateGameInput({
      name: req.body?.name,
      status: req.body?.status,
      note: req.body?.note
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }
    const game = await gameStatusStore.addGame(validation.value);
    addAuditLog(db, {
      actorId: req.auth.user.id,
      actorUsername: req.auth.user.username,
      action: "GAME_STATUS_CREATED",
      detail: `${game.name} (${game.status})`
    });
    await dbSync?.flushToStore();
    res.status(201).json({
      game,
      games: await gameStatusStore.listGames()
    });
  }));
  app.patch("/api/games/:id", requireAuth, requireOwnerControls, asyncRoute(async (req, res) => {
    const id = String(req.params.id ?? "").trim();
    const games = await gameStatusStore.listGames();
    const existing = games.find((g) => g.id === id);
    if (!existing) {
      res.status(404).json({ error: "Game entry not found." });
      return;
    }
    const validation = validateGameInput({
      name: req.body?.name !== void 0 ? req.body.name : existing.name,
      status: req.body?.status !== void 0 ? req.body.status : existing.status,
      note: req.body?.note !== void 0 ? req.body.note : existing.note
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }
    const updated = await gameStatusStore.updateGame(id, validation.value);
    if (!updated) {
      res.status(404).json({ error: "Game entry not found." });
      return;
    }
    addAuditLog(db, {
      actorId: req.auth.user.id,
      actorUsername: req.auth.user.username,
      action: "GAME_STATUS_UPDATED",
      detail: `${updated.name} -> ${updated.status}`
    });
    await dbSync?.flushToStore();
    res.json({
      game: updated,
      games: await gameStatusStore.listGames()
    });
  }));
  app.delete("/api/games/:id", requireAuth, requireOwnerControls, asyncRoute(async (req, res) => {
    const id = String(req.params.id ?? "").trim();
    const games = await gameStatusStore.listGames();
    const existing = games.find((g) => g.id === id);
    if (!existing || !await gameStatusStore.deleteGame(id)) {
      res.status(404).json({ error: "Game entry not found." });
      return;
    }
    addAuditLog(db, {
      actorId: req.auth.user.id,
      actorUsername: req.auth.user.username,
      action: "GAME_STATUS_DELETED",
      detail: existing.name
    });
    await dbSync?.flushToStore();
    res.json({
      ok: true,
      id,
      games: await gameStatusStore.listGames()
    });
  }));
  app.use((err, _req, res, _next) => {
    const message = err instanceof Error ? err.message : "Internal server error.";
    if (!res.headersSent) {
      res.status(500).json({ error: message });
    }
  });
  return app;
}

// server/dbSync.ts
var DB_STATE_KEY = "system/celine-state.json";
function createDbStateSync(db, store) {
  let lastSyncedTimestamp = 0;
  function dumpState() {
    return {
      version: 1,
      updatedAt: Date.now(),
      users: db.prepare("SELECT * FROM users").all(),
      licenses: db.prepare("SELECT * FROM licenses").all(),
      sessions: db.prepare("SELECT * FROM sessions").all(),
      notifications: db.prepare("SELECT * FROM notifications").all(),
      posts: db.prepare("SELECT * FROM posts").all(),
      platform_settings: db.prepare("SELECT * FROM platform_settings").all(),
      deleted_accounts: db.prepare("SELECT * FROM deleted_accounts").all(),
      audit_logs: db.prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 250").all()
    };
  }
  function applyState(state) {
    db.exec("PRAGMA foreign_keys = OFF;");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(
        "DELETE FROM audit_logs; DELETE FROM deleted_accounts; DELETE FROM notifications; DELETE FROM sessions; DELETE FROM licenses; DELETE FROM posts; DELETE FROM platform_settings; DELETE FROM users;"
      );
      const insUser = db.prepare(`
        INSERT INTO users (id, username, username_lower, password_hash, role, is_banned, ban_reason, permissions_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const u of state.users) {
        insUser.run(
          u.id,
          u.username,
          u.username_lower,
          u.password_hash,
          u.role,
          Number(u.is_banned ?? 0),
          u.ban_reason ?? null,
          u.permissions_json,
          u.created_at,
          u.updated_at
        );
      }
      const insLicense = db.prepare(`
        INSERT INTO licenses (id, user_id, license_key, jnkie_key_id, status, tier_name, is_premium, hwid, hwid_status, hwid_bound_at, expires_at, claimed_at, last_verified_at, revoked_at, revoked_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const l of state.licenses) {
        insLicense.run(
          l.id,
          l.user_id,
          l.license_key,
          l.jnkie_key_id ?? null,
          l.status,
          l.tier_name ?? null,
          Number(l.is_premium ?? 0),
          l.hwid ?? null,
          l.hwid_status,
          l.hwid_bound_at ?? null,
          l.expires_at ?? null,
          l.claimed_at,
          l.last_verified_at ?? null,
          l.revoked_at ?? null,
          l.revoked_by ?? null
        );
      }
      const insSession = db.prepare(`
        INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, last_seen_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const s of state.sessions) {
        insSession.run(
          s.id,
          s.user_id,
          s.token_hash,
          s.created_at,
          s.expires_at,
          s.last_seen_at
        );
      }
      const insNotif = db.prepare(`
        INSERT INTO notifications (id, user_id, title, detail, category, is_read, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const n of state.notifications) {
        insNotif.run(
          n.id,
          n.user_id,
          n.title,
          n.detail,
          n.category,
          Number(n.is_read ?? 0),
          n.created_at
        );
      }
      const insPost = db.prepare(`
        INSERT INTO posts (id, category, title, body, author_id, author_username, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const p of state.posts) {
        insPost.run(
          p.id,
          p.category,
          p.title,
          p.body,
          p.author_id ?? null,
          p.author_username,
          p.created_at
        );
      }
      const insSetting = db.prepare("INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?)");
      for (const st of state.platform_settings ?? []) {
        insSetting.run(
          st.key,
          st.value,
          st.updated_at ?? (/* @__PURE__ */ new Date()).toISOString()
        );
      }
      const insDel = db.prepare(`
        INSERT INTO deleted_accounts (id, username, username_lower, password_hash, role, deleted_by, deleted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const d of state.deleted_accounts) {
        insDel.run(
          d.id,
          d.username,
          d.username_lower,
          d.password_hash,
          d.role,
          d.deleted_by ?? null,
          d.deleted_at
        );
      }
      const insAudit = db.prepare(`
        INSERT INTO audit_logs (id, actor_id, actor_username, action, target_user_id, target_username, detail, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const a of state.audit_logs) {
        insAudit.run(
          a.id,
          a.actor_id ?? null,
          a.actor_username ?? null,
          a.action,
          a.target_user_id ?? null,
          a.target_username ?? null,
          a.detail ?? null,
          a.created_at
        );
      }
      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
      }
      throw err;
    } finally {
      db.exec("PRAGMA foreign_keys = ON;");
    }
  }
  async function hydrateFromStore() {
    if (store.kind !== "gcs") return;
    const raw = await store.getText(DB_STATE_KEY);
    if (!raw) {
      await flushToStore();
      return;
    }
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.users)) {
      applyState(parsed);
      lastSyncedTimestamp = parsed.updatedAt || Date.now();
    }
  }
  async function flushToStore() {
    if (store.kind !== "gcs") return;
    const state = dumpState();
    lastSyncedTimestamp = state.updatedAt;
    await store.putText(DB_STATE_KEY, JSON.stringify(state));
  }
  async function refreshIfStale() {
    if (store.kind !== "gcs") return;
    const raw = await store.getText(DB_STATE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.updatedAt === "number" && parsed.updatedAt > lastSyncedTimestamp) {
      applyState(parsed);
      lastSyncedTimestamp = parsed.updatedAt;
    }
  }
  return {
    hydrateFromStore,
    flushToStore,
    refreshIfStale
  };
}

// server/vercelEntry.ts
var cachedApp = null;
var initPromise = null;
async function initServerlessApp() {
  const objectStore = await resolveObjectStoreFromEnv();
  const db = createDatabase();
  const dbSync = createDbStateSync(db, objectStore);
  try {
    await dbSync.hydrateFromStore();
  } catch (err) {
    console.error("Hydrate from store failed:", err);
  }
  const jnkieClient = createJnkieClient();
  const configStore = createUserConfigStore(objectStore);
  try {
    await configStore.validateDefaultTemplate();
  } catch (err) {
    console.error("Validate default template failed:", err);
  }
  const gameStatusStore = createGameStatusStore(objectStore);
  const galleryStore = createGalleryStore(objectStore);
  const apiApp = createApiApp({
    db,
    jnkieClient,
    objectStore,
    configStore,
    gameStatusStore,
    galleryStore,
    dbSync
  });
  const app = express2();
  app.use((req, _res, next) => {
    if (req.url && !req.url.startsWith("/api")) {
      req.url = "/api" + (req.url.startsWith("/") ? req.url : "/" + req.url);
    }
    next();
  });
  app.use(apiApp);
  return app;
}
async function handler(req, res) {
  try {
    if (!cachedApp) {
      if (!initPromise) {
        initPromise = initServerlessApp().catch((err) => {
          console.error("CELINE serverless initialization failed:", err);
          initPromise = null;
          throw err;
        });
      }
      cachedApp = await initPromise;
    }
    return cachedApp(req, res);
  } catch (err) {
    console.error("Error handling serverless request:", err);
    if (!res.headersSent) {
      res.status(500).json({
        error: "Internal Server Error",
        message: err instanceof Error ? err.message : String(err)
      });
    }
  }
}
export {
  handler as default
};
