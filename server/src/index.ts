import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './api/app.js';
import { AegisStore } from './db/store.js';
import { seedInitialDataset } from './sim/simulator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SERVER_ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT ?? 4040);
const DB_PATH = process.env.AEGIS_DB_PATH ?? path.resolve(SERVER_ROOT, 'data/aegiscore.db');
const CLIENT_DIST = path.resolve(SERVER_ROOT, '../client/dist');

const store = new AegisStore(DB_PATH);
seedInitialDataset(store);

const { app, stopStreamLoop } = createApp(store, CLIENT_DIST);

const server = app.listen(PORT, '127.0.0.1', () => {
  const overview = store.getOverviewMetrics();
  console.log(`[AegisCore] Decisioning API running at http://127.0.0.1:${PORT}`);
  console.log(
    `[AegisCore] SQLite WAL ready (${overview.totalTransactions} tx loaded, ${overview.activeRules} active rules, ${overview.graphStats.totalNodes} graph entities)`
  );
});

const shutdown = () => {
  stopStreamLoop();
  server.close(() => {
    store.close();
    process.exit(0);
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
