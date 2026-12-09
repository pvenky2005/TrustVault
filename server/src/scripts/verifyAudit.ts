import { prisma } from '../config/prisma.js';
import { verifyAuditChain } from '../services/audit.service.js';

async function main() {
  const result = await verifyAuditChain();
  console.log(JSON.stringify(result, null, 2));
  if (!result.valid) {
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error('Audit verification failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
