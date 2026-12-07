import express, { type Request, type Response } from 'express';
import { createDatabase } from './db';
import { createApiApp } from './app';
import { createJnkieClient } from './jnkie';
import { resolveObjectStoreFromEnv } from './objectStore';
import { createUserConfigStore } from './userConfigStore';
import { createGameStatusStore } from './gameStatusStore';
import { createGalleryStore } from './galleryStore';
import { createDbStateSync, type DbStateSync } from './dbSync';
import {
  resolvePostgresUrl,
  createPostgresPool,
  initPostgresSchema,
  migrateSqliteToPostgres,
  createPostgresDbSync,
  createPostgresObjectStore,
} from './postgres';
import type { ObjectStore } from './objectStore';

let cachedApp: express.Express | null = null;
let initPromise: Promise<express.Express> | null = null;

async function initServerlessApp(): Promise<express.Express> {
  const db = createDatabase();
  const pgUrl = resolvePostgresUrl();
  let dbSync: DbStateSync | undefined;
  let objectStore: ObjectStore | undefined;

  if (pgUrl) {
    try {
      console.log('[CELINE] Connecting to persistent PostgreSQL database...');
      const pool = createPostgresPool(pgUrl);
      await initPostgresSchema(pool);
      await migrateSqliteToPostgres(pool);
      dbSync = createPostgresDbSync(db, pool);
      objectStore = createPostgresObjectStore(pool);
      await dbSync.hydrateFromStore();
      console.log('[CELINE] Persistent PostgreSQL connected and synchronized successfully.');
    } catch (pgErr) {
      console.error('[CELINE] PostgreSQL connection failed, falling back to local store:', pgErr);
    }
  } else {
    console.warn(
      '========================================================================\n' +
      '[CELINE] NOTICE: POSTGRES_URL / DATABASE_URL is not set.\n' +
      'Add a Vercel Postgres store in Project Settings > Storage to persist data across instances.\n' +
      '========================================================================'
    );
  }

  if (!objectStore) {
    objectStore = await resolveObjectStoreFromEnv();
  }
  if (!dbSync) {
    dbSync = createDbStateSync(db, objectStore);
    try {
      await dbSync.hydrateFromStore();
    } catch (err) {
      console.error('Hydrate from store failed:', err);
    }
  }

  const jnkieClient = createJnkieClient();
  const configStore = createUserConfigStore(objectStore);
  try {
    await configStore.validateDefaultTemplate();
  } catch (err) {
    console.error('Validate default template failed:', err);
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
    dbSync,
  });

  const app = express();

  // Normalize incoming URLs so /api prefix is always present regardless of Vercel rewrite
  app.use((req, _res, next) => {
    if (req.url && !req.url.startsWith('/api')) {
      req.url = '/api' + (req.url.startsWith('/') ? req.url : '/' + req.url);
    }
    next();
  });

  app.use(apiApp);
  return app;
}

export default async function handler(req: Request, res: Response) {
  try {
    if (!cachedApp) {
      if (!initPromise) {
        initPromise = initServerlessApp().catch((err) => {
          console.error('CELINE serverless initialization failed:', err);
          initPromise = null;
          throw err;
        });
      }
      cachedApp = await initPromise;
    }
    return cachedApp(req, res);
  } catch (err) {
    console.error('Error handling serverless request:', err);
    if (!res.headersSent) {
      res.status(500).json({
        error: 'Internal Server Error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
