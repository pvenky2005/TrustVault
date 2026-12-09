import { ensureBootstrapAdmin } from '../services/auth.service.js';
import { prisma } from '../config/prisma.js';

async function main() {
  await ensureBootstrapAdmin();
  console.log('Admin bootstrap completed.');
}

main()
  .catch((err) => {
    console.error('Failed to bootstrap admin:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
