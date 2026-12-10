import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { ensureBootstrapAdmin } from './services/auth.service.js';

async function start() {
  await ensureBootstrapAdmin();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(`VaultSecure API listening on port ${env.PORT} (${env.NODE_ENV})`);
  });

  const shutdown = async () => {
    server.close(async () => {
      await prisma.$disconnect();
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
