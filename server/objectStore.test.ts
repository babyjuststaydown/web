import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseGcsBucketConfig, resolveObjectStoreFromEnv } from './objectStore';

test('parseGcsBucketConfig strips gs:// URIs and merges nested path with GCS_PREFIX', () => {
  assert.deepEqual(parseGcsBucketConfig('my-bucket', ''), {
    bucketName: 'my-bucket',
    prefix: '',
  });
  assert.deepEqual(parseGcsBucketConfig('gs://my-bucket/env/prod/', '/sub/'), {
    bucketName: 'my-bucket',
    prefix: 'env/prod/sub',
  });
});

test('resolveObjectStoreFromEnv falls back to local store when configured GCS bucket does not exist or throws', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'celine-store-fallback-'));
  const prevBucket = process.env.GCS_BUCKET;
  const prevErr = console.error;
  console.error = () => {};

  try {
    process.env.GCS_BUCKET = 'nonexistent-test-bucket-xyz';

    const missingStore = await resolveObjectStoreFromEnv({
      localFallbackDir: tempDir,
      probeBucket: async () => false,
    });
    assert.equal(missingStore.kind, 'local');
    assert.equal(missingStore.location, path.resolve(tempDir));

    const throwingStore = await resolveObjectStoreFromEnv({
      localFallbackDir: tempDir,
      probeBucket: async () => {
        throw new Error('The specified bucket does not exist.');
      },
    });
    assert.equal(throwingStore.kind, 'local');

    const okStore = await resolveObjectStoreFromEnv({
      localFallbackDir: tempDir,
      probeBucket: async () => true,
    });
    assert.equal(okStore.kind, 'gcs');
    assert.equal(okStore.location, 'gs://nonexistent-test-bucket-xyz');
  } finally {
    console.error = prevErr;
    if (prevBucket === undefined) delete process.env.GCS_BUCKET;
    else process.env.GCS_BUCKET = prevBucket;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
