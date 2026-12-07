import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Storage } from '@google-cloud/storage';

export interface ListedObject {
  key: string;
  updatedAt: string;
}

export interface ObjectStore {
  readonly kind: 'gcs' | 'local' | 'postgres';
  readonly location: string;
  getText: (key: string) => Promise<string | null>;
  putText: (key: string, content: string) => Promise<void>;
  deleteObject: (key: string) => Promise<void>;
  deletePrefix: (prefix: string) => Promise<void>;
  listObjects: (prefix: string) => Promise<ListedObject[]>;
}

function normalizeObjectKey(rawKey: string): string {
  const cleaned = rawKey.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) {
    throw new Error(`Invalid object storage key: "${rawKey}"`);
  }
  return cleaned;
}

export function createLocalObjectStore(rootDir: string): ObjectStore {
  const resolvedRoot = path.resolve(rootDir);

  function resolveKeyPath(rawKey: string): string {
    const key = normalizeObjectKey(rawKey);
    const fullPath = path.resolve(resolvedRoot, key);
    if (!fullPath.startsWith(resolvedRoot + path.sep)) {
      throw new Error('Invalid local storage path.');
    }
    return fullPath;
  }

  return {
    kind: 'local',
    location: resolvedRoot,
    async getText(key: string): Promise<string | null> {
      const fullPath = resolveKeyPath(key);
      if (!fs.existsSync(fullPath)) return null;
      return fs.readFileSync(fullPath, 'utf8');
    },
    async putText(key: string, content: string): Promise<void> {
      const fullPath = resolveKeyPath(key);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      const tmpFile = `${fullPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmpFile, content, 'utf8');
      fs.renameSync(tmpFile, fullPath);
    },
    async deleteObject(key: string): Promise<void> {
      const fullPath = resolveKeyPath(key);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    },
    async deletePrefix(prefix: string): Promise<void> {
      const cleanPrefix = normalizeObjectKey(prefix).replace(/\/+$/, '');
      const targetDir = path.resolve(resolvedRoot, cleanPrefix);
      if (!targetDir.startsWith(resolvedRoot + path.sep)) {
        throw new Error('Invalid local prefix path.');
      }
      if (fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
      }
    },
    async listObjects(prefix: string): Promise<ListedObject[]> {
      const cleanPrefix = normalizeObjectKey(prefix).replace(/\/+$/, '');
      const targetDir = path.resolve(resolvedRoot, cleanPrefix);
      if (!targetDir.startsWith(resolvedRoot + path.sep)) {
        throw new Error('Invalid local prefix path.');
      }
      if (!fs.existsSync(targetDir)) return [];

      const results: ListedObject[] = [];
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else if (entry.isFile()) {
            const rel = path.relative(resolvedRoot, full).replace(/\\/g, '/');
            const stat = fs.statSync(full);
            results.push({
              key: rel,
              updatedAt: stat.mtime.toISOString(),
            });
          }
        }
      };
      walk(targetDir);
      return results;
    },
  };
}

export function parseGcsBucketConfig(
  rawBucket: string,
  rawPrefix = ''
): { bucketName: string; prefix: string } {
  let cleaned = rawBucket.trim();
  if (cleaned.startsWith('gs://')) {
    cleaned = cleaned.slice('gs://'.length);
  }
  cleaned = cleaned.replace(/^\/+|\/+$/g, '');
  const slashIdx = cleaned.indexOf('/');
  const bucketName = slashIdx === -1 ? cleaned : cleaned.slice(0, slashIdx);
  const bucketPathPrefix = slashIdx === -1 ? '' : cleaned.slice(slashIdx + 1).replace(/^\/+|\/+$/g, '');
  const envPrefix = rawPrefix.trim().replace(/^\/+|\/+$/g, '');
  const combinedPrefix = [bucketPathPrefix, envPrefix].filter(Boolean).join('/');
  return { bucketName, prefix: combinedPrefix };
}

export function createGcsObjectStore(rawBucketName: string, rawPrefix = ''): ObjectStore {
  const { bucketName, prefix: cleanPrefix } = parseGcsBucketConfig(rawBucketName, rawPrefix);
  const storage = new Storage();
  const bucket = storage.bucket(bucketName);

  const withPrefix = (rawKey: string): string => {
    const key = normalizeObjectKey(rawKey);
    return cleanPrefix ? `${cleanPrefix}/${key}` : key;
  };

  const stripPrefix = (fullKey: string): string => {
    if (cleanPrefix && fullKey.startsWith(`${cleanPrefix}/`)) {
      return fullKey.slice(cleanPrefix.length + 1);
    }
    return fullKey;
  };

  return {
    kind: 'gcs',
    location: cleanPrefix ? `gs://${bucketName}/${cleanPrefix}` : `gs://${bucketName}`,
    async getText(key: string): Promise<string | null> {
      const file = bucket.file(withPrefix(key));
      try {
        const [contents] = await file.download();
        return contents.toString('utf8');
      } catch (err) {
        const gcsErr = err as { code?: number };
        if (gcsErr?.code === 404) return null;
        throw err;
      }
    },
    async putText(key: string, content: string): Promise<void> {
      const file = bucket.file(withPrefix(key));
      await file.save(content, {
        contentType: key.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
        resumable: false,
      });
    },
    async deleteObject(key: string): Promise<void> {
      const file = bucket.file(withPrefix(key));
      try {
        await file.delete({ ignoreNotFound: true });
      } catch (err) {
        const gcsErr = err as { code?: number };
        if (gcsErr?.code !== 404) throw err;
      }
    },
    async deletePrefix(prefixArg: string): Promise<void> {
      const fullPrefix = withPrefix(prefixArg);
      await bucket.deleteFiles({ prefix: fullPrefix, force: true });
    },
    async listObjects(prefixArg: string): Promise<ListedObject[]> {
      const fullPrefix = withPrefix(prefixArg);
      const [files] = await bucket.getFiles({ prefix: fullPrefix });
      return files.map((file) => ({
        key: stripPrefix(file.name),
        updatedAt:
          typeof file.metadata?.updated === 'string'
            ? file.metadata.updated
            : new Date().toISOString(),
      }));
    },
  };
}

export function createObjectStoreFromEnv(localFallbackDir?: string): ObjectStore {
  const bucket = process.env.GCS_BUCKET?.trim();
  if (bucket) {
    const prefix = process.env.GCS_PREFIX?.trim() || '';
    const parsed = parseGcsBucketConfig(bucket, prefix);
    if (parsed.bucketName) {
      return createGcsObjectStore(parsed.bucketName, parsed.prefix);
    }
  }
  const defaultDir = process.env.VERCEL
    ? path.resolve('/tmp', 'celine-config')
    : path.resolve(process.cwd(), 'config');
  const resolvedDir = path.resolve(
    localFallbackDir ?? process.env.CELINE_CONFIG_DIR ?? defaultDir
  );
  return createLocalObjectStore(resolvedDir);
}

export interface VerifyGcsStoreOptions {
  localFallbackDir?: string;
  probeBucket?: (bucketName: string, prefix: string) => Promise<boolean>;
}

export async function resolveObjectStoreFromEnv(options: VerifyGcsStoreOptions = {}): Promise<ObjectStore> {
  const rawBucket = process.env.GCS_BUCKET?.trim();
  const rawPrefix = process.env.GCS_PREFIX?.trim() || '';
  const defaultDir = process.env.VERCEL
    ? path.resolve('/tmp', 'celine-config')
    : path.resolve(process.cwd(), 'config');
  const resolvedDir = path.resolve(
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
    const probe =
      options.probeBucket ??
      (async (targetBucket: string, targetPrefix: string) => {
        const storage = new Storage();
        const bucket = storage.bucket(targetBucket);
        const [exists] = await bucket.exists();
        if (!exists) return false;
        // Confirm object listing/access works cleanly as well
        const listPrefix = targetPrefix ? `${targetPrefix}/system/` : 'system/';
        await bucket.getFiles({ prefix: listPrefix, maxResults: 1 });
        return true;
      });

    const usable = await probe(bucketName, prefix);
    if (usable) {
      return createGcsObjectStore(bucketName, prefix);
    }

    console.error(
      '========================================================================\n' +
        `WARNING: Configured GCS_BUCKET ("${bucketName}") does not exist.\n` +
        `Falling back to local filesystem store at "${resolvedDir}" so the server can start.\n` +
        `Create the bucket in Google Cloud Storage or unset/fix GCS_BUCKET to enable cloud persistence.\n` +
        '========================================================================'
    );
    return createLocalObjectStore(resolvedDir);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(
      '========================================================================\n' +
        `WARNING: Unable to access GCS_BUCKET ("${bucketName}"): ${msg}\n` +
        `Falling back to local filesystem store at "${resolvedDir}".\n` +
        '========================================================================'
    );
    return createLocalObjectStore(resolvedDir);
  }
}
