import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { validateConfigName, DEFAULT_CELINE_CONFIG_LUA } from './luaConfig';
import { createLocalObjectStore, type ObjectStore } from './objectStore';

export interface VersionSnapshotMeta {
  version: number;
  time: string;
}

export interface UserConfigMeta {
  version: number;
  lastPoll: number | null;
  versions: VersionSnapshotMeta[];
}

export interface UserConfigState {
  version: number;
  source: string;
  lastPoll: number | null;
}

export interface SavedUserConfigMeta {
  name: string;
  updatedAt: string;
}

export interface UserConfigStoreOptions {
  localDefaultPath?: string;
}

export interface UserConfigStore {
  validateDefaultTemplate: () => Promise<boolean>;
  getDefaultLua: () => Promise<string>;
  hasSeededConfig: (identityKey: string) => Promise<boolean>;
  seedUserConfig: (identityKey: string) => Promise<UserConfigState>;
  getUserConfig: (identityKey: string) => Promise<UserConfigState>;
  applyUserConfig: (identityKey: string, source: string) => Promise<UserConfigState>;
  resetUserConfig: (identityKey: string) => Promise<UserConfigState>;
  getUserStatus: (identityKey: string) => Promise<UserConfigMeta>;
  getUserStatusIfSeeded: (identityKey: string) => Promise<UserConfigMeta | null>;
  pollUserConfig: (
    identityKey: string,
    since: number,
    pollMs?: number
  ) => Promise<{
    version: number;
    changed: boolean;
    source?: string;
  }>;
  listVersions: (identityKey: string) => Promise<VersionSnapshotMeta[]>;
  rollbackUserConfig: (identityKey: string, targetVersion: number) => Promise<UserConfigState | null>;
  listSavedConfigs: (identityKey: string) => Promise<SavedUserConfigMeta[]>;
  getSavedConfigSource: (identityKey: string, name: string) => Promise<string | null>;
  saveNamedConfig: (identityKey: string, name: string, source: string) => Promise<SavedUserConfigMeta>;
  loadNamedConfig: (identityKey: string, name: string) => Promise<UserConfigState | null>;
  deleteNamedConfig: (identityKey: string, name: string) => Promise<boolean>;
  deleteUserConfigDir: (identityKey: string) => Promise<void>;
}

const MAX_VERSION_SNAPSHOTS = 10;

export function hashConfigIdentityKey(identityKey: string): string {
  return crypto.createHash('sha256').update(identityKey).digest('hex');
}

function isObjectStore(arg: unknown): arg is ObjectStore {
  return Boolean(arg && typeof arg === 'object' && 'getText' in arg && 'putText' in arg);
}

export function createUserConfigStore(
  storeOrBaseDir?: ObjectStore | string,
  options: UserConfigStoreOptions = {}
): UserConfigStore {
  const store: ObjectStore = isObjectStore(storeOrBaseDir)
    ? storeOrBaseDir
    : createLocalObjectStore(
        storeOrBaseDir ?? process.env.CELINE_CONFIG_DIR ?? path.resolve(process.cwd(), 'config')
      );

  const localDefaultPath = path.resolve(
    options.localDefaultPath ?? path.resolve(process.cwd(), 'config', 'default.lua')
  );

  function getUserKeys(identityKey: string) {
    const hash = hashConfigIdentityKey(identityKey);
    const userPrefix = `users/${hash}`;
    return {
      hash,
      userPrefix,
      currentKey: `${userPrefix}/current.lua`,
      metaKey: `${userPrefix}/meta.json`,
      savedPrefix: `${userPrefix}/saved/`,
      versionsPrefix: `${userPrefix}/versions/`,
    };
  }

  function parseMeta(raw: string | null): UserConfigMeta {
    if (!raw) {
      return { version: 1, lastPoll: null, versions: [] };
    }
    try {
      const parsed = JSON.parse(raw) as Partial<UserConfigMeta>;
      const version =
        typeof parsed.version === 'number' && Number.isFinite(parsed.version) && parsed.version >= 1
          ? Math.floor(parsed.version)
          : 1;
      const lastPoll =
        typeof parsed.lastPoll === 'number' && Number.isFinite(parsed.lastPoll) ? parsed.lastPoll : null;
      const rawVersions = Array.isArray(parsed.versions) ? parsed.versions : [];
      const versions: VersionSnapshotMeta[] = [];
      const seen = new Set<number>();
      for (const item of rawVersions) {
        if (
          item &&
          typeof item.version === 'number' &&
          Number.isFinite(item.version) &&
          item.version >= 1 &&
          typeof item.time === 'string' &&
          !seen.has(item.version)
        ) {
          seen.add(item.version);
          versions.push({ version: Math.floor(item.version), time: item.time });
        }
      }
      versions.sort((a, b) => b.version - a.version);
      return {
        version,
        lastPoll,
        versions: versions.slice(0, MAX_VERSION_SNAPSHOTS),
      };
    } catch {
      return { version: 1, lastPoll: null, versions: [] };
    }
  }

  async function writeMeta(metaKey: string, meta: UserConfigMeta): Promise<void> {
    await store.putText(
      metaKey,
      JSON.stringify(
        {
          version: meta.version,
          lastPoll: meta.lastPoll,
          versions: meta.versions.slice(0, MAX_VERSION_SNAPSHOTS),
        },
        null,
        2
      )
    );
  }

  async function validateDefaultTemplate(): Promise<boolean> {
    const inStore = await store.getText('default.lua');
    if (inStore && inStore.trim().length > 0) {
      return true;
    }

    if (fs.existsSync(localDefaultPath)) {
      const localText = fs.readFileSync(localDefaultPath, 'utf8').replace(/\r\n/g, '\n').trimEnd();
      if (localText.trim().length > 0) {
        await store.putText('default.lua', `${localText}\n`);
        return true;
      }
    }

    if (!options.localDefaultPath && DEFAULT_CELINE_CONFIG_LUA && DEFAULT_CELINE_CONFIG_LUA.trim().length > 0) {
      await store.putText('default.lua', `${DEFAULT_CELINE_CONFIG_LUA}\n`);
      return true;
    }

    console.error(
      '========================================================================\n' +
        `CRITICAL STARTUP WARNING: Default Lua config template is MISSING!\n` +
        `Expected in persistent store ("default.lua") or at "${localDefaultPath}".\n` +
        `First-time user seeding will be refused rather than seeding an empty config.\n` +
        '========================================================================'
    );
    return false;
  }

  async function getDefaultLua(): Promise<string> {
    const inStore = await store.getText('default.lua');
    if (inStore && inStore.trim().length > 0) {
      return inStore.replace(/\r\n/g, '\n').trimEnd();
    }

    if (fs.existsSync(localDefaultPath)) {
      const localText = fs.readFileSync(localDefaultPath, 'utf8').replace(/\r\n/g, '\n').trimEnd();
      if (localText.trim().length > 0) {
        await store.putText('default.lua', `${localText}\n`);
        return localText;
      }
    }

    if (!options.localDefaultPath && DEFAULT_CELINE_CONFIG_LUA && DEFAULT_CELINE_CONFIG_LUA.trim().length > 0) {
      await store.putText('default.lua', `${DEFAULT_CELINE_CONFIG_LUA}\n`);
      return DEFAULT_CELINE_CONFIG_LUA;
    }

    console.error(
      `CRITICAL WARNING: Refusing to seed empty config because "${localDefaultPath}" and store "default.lua" are missing.`
    );
    throw new Error('Default config template (config/default.lua) is missing.');
  }

  async function hasSeededConfig(identityKey: string): Promise<boolean> {
    if (!identityKey) return false;
    const { currentKey, metaKey } = getUserKeys(identityKey);
    const [cur, meta] = await Promise.all([store.getText(currentKey), store.getText(metaKey)]);
    return cur !== null && meta !== null;
  }

  async function seedUserConfig(identityKey: string): Promise<UserConfigState> {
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
      lastPoll: meta.lastPoll,
    };
  }

  async function getUserConfig(identityKey: string): Promise<UserConfigState> {
    return seedUserConfig(identityKey);
  }

  async function applyUserConfig(identityKey: string, source: string): Promise<UserConfigState> {
    const currentState = await seedUserConfig(identityKey);
    const { currentKey, metaKey, versionsPrefix } = getUserKeys(identityKey);
    const prevMeta = parseMeta(await store.getText(metaKey));

    // Snapshot previous source into versions/<prevVersion>.lua and retain last 10
    const snapshotVersion = prevMeta.version;
    const snapshotKey = `${versionsPrefix}${snapshotVersion}.lua`;
    await store.putText(snapshotKey, currentState.source);

    const updatedVersions: VersionSnapshotMeta[] = [
      { version: snapshotVersion, time: new Date().toISOString() },
      ...prevMeta.versions.filter((v) => v.version !== snapshotVersion),
    ]
      .sort((a, b) => b.version - a.version)
      .slice(0, MAX_VERSION_SNAPSHOTS);

    const keepSet = new Set(updatedVersions.map((v) => v.version));
    const existingSnapshots = await store.listObjects(versionsPrefix);
    await Promise.all(
      existingSnapshots
        .map((obj) => {
          const match = obj.key.match(/\/versions\/(\d+)\.lua$/);
          const verNum = match ? Number(match[1]) : NaN;
          if (!Number.isFinite(verNum) || !keepSet.has(verNum)) {
            return store.deleteObject(obj.key);
          }
          return Promise.resolve();
        })
    );

    const nextMeta: UserConfigMeta = {
      version: prevMeta.version + 1,
      lastPoll: prevMeta.lastPoll,
      versions: updatedVersions,
    };

    await store.putText(currentKey, source);
    await writeMeta(metaKey, nextMeta);

    return {
      version: nextMeta.version,
      source,
      lastPoll: nextMeta.lastPoll,
    };
  }

  async function resetUserConfig(identityKey: string): Promise<UserConfigState> {
    const defaultSource = await getDefaultLua();
    return applyUserConfig(identityKey, defaultSource);
  }

  async function getUserStatus(identityKey: string): Promise<UserConfigMeta> {
    await seedUserConfig(identityKey);
    const { metaKey } = getUserKeys(identityKey);
    return parseMeta(await store.getText(metaKey));
  }

  async function getUserStatusIfSeeded(identityKey: string): Promise<UserConfigMeta | null> {
    if (!identityKey) return null;
    const { metaKey } = getUserKeys(identityKey);
    const raw = await store.getText(metaKey);
    if (raw === null) return null;
    return parseMeta(raw);
  }

  async function pollUserConfig(identityKey: string, since: number, pollMs = Date.now()) {
    const { currentKey, metaKey } = getUserKeys(identityKey);
    const [rawMeta, source] = await Promise.all([store.getText(metaKey), store.getText(currentKey)]);
    if (rawMeta === null || source === null) {
      return { version: 0, changed: false };
    }

    const prev = parseMeta(rawMeta);
    const updatedMeta: UserConfigMeta = {
      version: prev.version,
      lastPoll: pollMs,
      versions: prev.versions,
    };
    await writeMeta(metaKey, updatedMeta);

    if (Number.isFinite(since) && since === updatedMeta.version) {
      return { version: updatedMeta.version, changed: false };
    }

    return {
      version: updatedMeta.version,
      changed: true,
      source,
    };
  }

  async function listVersions(identityKey: string): Promise<VersionSnapshotMeta[]> {
    await seedUserConfig(identityKey);
    const { metaKey, versionsPrefix } = getUserKeys(identityKey);
    const meta = parseMeta(await store.getText(metaKey));
    if (meta.versions.length > 0) {
      return meta.versions;
    }

    // Fallback: inspect versions/ directory if meta.versions wasn't populated
    const objects = await store.listObjects(versionsPrefix);
    const parsed: VersionSnapshotMeta[] = [];
    for (const obj of objects) {
      const m = obj.key.match(/\/versions\/(\d+)\.lua$/);
      if (m) {
        parsed.push({ version: Number(m[1]), time: obj.updatedAt });
      }
    }
    parsed.sort((a, b) => b.version - a.version);
    return parsed.slice(0, MAX_VERSION_SNAPSHOTS);
  }

  async function rollbackUserConfig(identityKey: string, targetVersion: number): Promise<UserConfigState | null> {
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

  function getSavedKey(savedPrefix: string, rawName: string): string {
    const check = validateConfigName(rawName);
    if (!check.valid) {
      throw new Error(check.error || 'Invalid config name.');
    }
    return `${savedPrefix}${check.value}.lua`;
  }

  async function listSavedConfigs(identityKey: string): Promise<SavedUserConfigMeta[]> {
    await seedUserConfig(identityKey);
    const { savedPrefix } = getUserKeys(identityKey);
    const items = await store.listObjects(savedPrefix);
    const entries = items
      .filter((item) => item.key.endsWith('.lua'))
      .map((item) => {
        const base = item.key.slice(savedPrefix.length);
        return {
          name: base.slice(0, -4),
          updatedAt: item.updatedAt,
        };
      });
    entries.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return entries;
  }

  async function getSavedConfigSource(identityKey: string, name: string): Promise<string | null> {
    await seedUserConfig(identityKey);
    const { savedPrefix } = getUserKeys(identityKey);
    const key = getSavedKey(savedPrefix, name);
    return store.getText(key);
  }

  async function saveNamedConfig(
    identityKey: string,
    name: string,
    source: string
  ): Promise<SavedUserConfigMeta> {
    await seedUserConfig(identityKey);
    const { savedPrefix } = getUserKeys(identityKey);
    const key = getSavedKey(savedPrefix, name);
    await store.putText(key, source);
    return {
      name,
      updatedAt: new Date().toISOString(),
    };
  }

  async function loadNamedConfig(identityKey: string, name: string): Promise<UserConfigState | null> {
    await seedUserConfig(identityKey);
    const { savedPrefix } = getUserKeys(identityKey);
    const key = getSavedKey(savedPrefix, name);
    const source = await store.getText(key);
    if (source === null) {
      return null;
    }
    return applyUserConfig(identityKey, source);
  }

  async function deleteNamedConfig(identityKey: string, name: string): Promise<boolean> {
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

  async function deleteUserConfigDir(identityKey: string): Promise<void> {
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
    deleteUserConfigDir,
  };
}
