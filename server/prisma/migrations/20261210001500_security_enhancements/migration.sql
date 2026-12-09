-- Add account governance actions to AuditAction
ALTER TYPE "AuditAction" ADD VALUE 'ACCOUNT_SUSPEND';
ALTER TYPE "AuditAction" ADD VALUE 'ACCOUNT_ACTIVATE';

-- Add account suspension flag on User
ALTER TABLE "User" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;

-- Add SHA-256 content digest on Document for storage integrity verification
ALTER TABLE "Document" ADD COLUMN "contentSha256" CHAR(64) NOT NULL DEFAULT '0000000000000000000000000000000000000000000000000000000000000000';

-- Add optional time-bound expiration on DocumentShare
ALTER TABLE "DocumentShare" ADD COLUMN "expiresAt" TIMESTAMP(3);
CREATE INDEX "DocumentShare_expiresAt_idx" ON "DocumentShare"("expiresAt");
