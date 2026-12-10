import { disconnectDb, ensureMongoIndexes } from '../config/db.js';
import { ensureAuditCounterExists } from '../services/audit.service.js';
import { ensureBootstrapAdmin } from '../services/auth.service.js';

export async function setupMongoDatabase() {
  await ensureMongoIndexes();
  await ensureAuditCounterExists();
  await ensureBootstrapAdmin();
}

if (
  import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` ||
  process.argv[1]?.endsWith('setupMongo.ts')
) {
  setupMongoDatabase()
    .then(() => {
      console.log('MongoDB Atlas collections, indexes, audit counter, and admin bootstrap completed.');
    })
    .catch((err) => {
      console.error('MongoDB setup failed:', err);
      process.exit(1);
    })
    .finally(async () => {
      await disconnectDb();
    });
}
