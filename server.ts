import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createDatabase } from './server/db';
import { createApiApp } from './server/app';
import { createJnkieClient } from './server/jnkie';
import { resolveObjectStoreFromEnv } from './server/objectStore';
import { createUserConfigStore } from './server/userConfigStore';
import { createGameStatusStore } from './server/gameStatusStore';
import { createGalleryStore } from './server/galleryStore';
import { createDbStateSync } from './server/dbSync';

let cachedApp: any = null;

async function getApp() {
  if (cachedApp) return cachedApp;
  const objectStore = await resolveObjectStoreFromEnv();
  const db = createDatabase();
  const dbSync = createDbStateSync(db, objectStore);
  try {
    await dbSync.hydrateFromStore();
  } catch (err) {
    console.error('Hydrate from store failed:', err);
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

  const rootApp = express();
  rootApp.use(apiApp);

  if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    rootApp.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    rootApp.use(express.static(distDir));
    rootApp.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  cachedApp = rootApp;
  return cachedApp;
}

export default async function handler(req: any, res: any) {
  const app = await getApp();
  return app(req, res);
}

if (!process.env.VERCEL) {
  const PORT = Number(process.env.PORT || 3000);
  getApp()
    .then((app) => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(`CELINE server listening on http://localhost:${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start CELINE server:', err);
      process.exit(1);
    });
}
