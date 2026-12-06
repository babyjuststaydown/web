import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createDatabase } from './server/db';
import { createApiApp } from './server/app';
import { createJnkieClient } from './server/jnkie';

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const db = createDatabase();
  const jnkieClient = createJnkieClient();
  const apiApp = createApiApp({ db, jnkieClient });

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
    console.log(`CELINE server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start CELINE server:', err);
  process.exit(1);
});
