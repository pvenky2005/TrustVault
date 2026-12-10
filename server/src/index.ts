import { createApp } from './app.js';
import { disconnectDb } from './config/db.js';
import { env } from './config/env.js';
import { setupMongoDatabase } from './scripts/setupMongo.js';

async function start() {
  await setupMongoDatabase();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(`VaultSecure API listening on port ${env.PORT} (${env.NODE_ENV})`);
  });

  const shutdown = async () => {
    server.close(async () => {
      await disconnectDb();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('Failed to start VaultSecure server:', err);
  process.exit(1);
});
