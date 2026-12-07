import { createDatabase } from '../server/db';
import { createApiApp } from '../server/app';
import { createJnkieClient } from '../server/jnkie';
import { resolveObjectStoreFromEnv } from '../server/objectStore';
import { createUserConfigStore } from '../server/userConfigStore';
import { createGameStatusStore } from '../server/gameStatusStore';
import { createGalleryStore } from '../server/galleryStore';
import { createDbStateSync } from '../server/dbSync';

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

  cachedApp = createApiApp({
    db,
    jnkieClient,
    objectStore,
    configStore,
    gameStatusStore,
    galleryStore,
    dbSync,
  });
  return cachedApp;
}

export default async function handler(req: any, res: any) {
  const app = await getApp();
  return app(req, res);
}
