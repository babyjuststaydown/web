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

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const objectStore = await resolveObjectStoreFromEnv();
  const db = createDatabase();
  const dbSync = createDbStateSync(db, objectStore);
  await dbSync.hydrateFromStore();

  const jnkieClient = createJnkieClient();
  const configStore = createUserConfigStore(objectStore);
  await configStore.validateDefaultTemplate();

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

  if (process.env.NODE_ENV !== 'production') {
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

  rootApp.listen(PORT, '0.0.0.0', () => {
    console.log(
      `CELINE server listening on http://localhost:${PORT} (store=${objectStore.kind}:${objectStore.location})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start CELINE server:', err);
  process.exit(1);
});
