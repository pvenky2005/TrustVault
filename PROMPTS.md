# TrustVault — AI-Assisted Development Log (`PROMPTS.md`)

This document records the real, honest history of AI-assisted design, code generation, issues discovered, manual/review corrections, and verification steps throughout building **TrustVault**.

---

## Phase 1: Requirements Analysis & Architecture

### Prompt / Input
- Full specification for **TrustVault** (Secure Document Sharing System with RBAC, immediate revocation, private R2 storage, tamper-evident SHA-256 audit logging, 18 adversarial security tests, `THREATS.md`, `PROMPTS.md`, `README.md`, and Vercel/Render/Neon/R2 deployment).

### Architectural Decisions Made
1. **Cross-Origin Production Cookies & CSRF**:
   - Because the frontend is deployed on Vercel (`*.vercel.app`) and the backend on Render (`*.onrender.com`), cookies are cross-site in production.
   - Decision: Use `HttpOnly: true`, `Secure: true`, `SameSite: 'none'` in production (configurable via `COOKIE_SAME_SITE`/`COOKIE_SECURE` env vars), combined with strict `CORS` allowlisting, `Origin`/`Referer` header verification, and a session-bound `X-CSRF-Token` header verified with `crypto.timingSafeEqual`.
2. **Audit Log Retention vs. Document Deletion**:
   - Initial thought might use a foreign key from `AuditLog.documentId` to `Document.id` with `ON DELETE CASCADE` or `SET NULL`.
   - Security Catch: `ON DELETE CASCADE` would delete audit records when a document is deleted, and `ON DELETE SET NULL` would mutate historical `AuditLog` rows (violating the append-only PostgreSQL trigger and breaking the SHA-256 hash chain!).
   - Decision: Store `AuditLog.documentId` as an indexed nullable `UUID` without a mutating FK constraint so deleting a `Document` preserves all prior audit entries untouched and intact.
3. **Concurrent Audit Hash-Chain Serialization**:
   - Concurrent transactions reading the latest `AuditLog` row and inserting a new row could read the same `previousHash` and fork the hash chain.
   - Decision: Acquire a PostgreSQL transaction-scoped advisory lock (`SELECT pg_advisory_xact_lock(...)`) inside the database transaction before reading the tail hash and inserting the next `AuditLog` entry.
4. **Duplicate Active Shares Prevention**:
   - A standard `UNIQUE(documentId, sharedWithUserId)` constraint would prevent re-sharing a document with a user after previously revoking their access, or force deleting historical `revokedAt` records.
   - Decision: Use a PostgreSQL partial unique index `WHERE "revokedAt" IS NULL` on `("documentId", "sharedWithUserId")`, allowing historical revoked records to remain immutable while strictly preventing duplicate active shares.

---

## Phase 2: Project Structure & Dependencies

### Actions Taken
- Created monorepo structure (`server/`, `client/`, root configs `.gitignore`, `.env.example`, `package.json`, `render.yaml`).
- **Issue Caught Early**: `server/package.json` initially referenced `@types/express@^5.0.0` alongside `express@^4.21.2`. Corrected to `@types/express@^4.17.21` before running `npm install` to avoid Express v4/v5 type incompatibilities.
- **Security Upgrade**: `npm install` flagged `multer@1.4.5-lts.2` as deprecated with known vulnerabilities; upgraded `multer` to `^2.0.0` immediately.

---

## Phases 3–11: Implementation, Bugs Discovered & Fixes

### Phase 3: Database Schema & PostgreSQL Triggers
- Created `server/prisma/schema.prisma` and generated migration `20261209174053_init`.
- Added custom PostgreSQL partial unique index `DocumentShare_active_unique` (`WHERE "revokedAt" IS NULL`) and `BEFORE UPDATE OR DELETE` / `BEFORE TRUNCATE` triggers on `"AuditLog"` rejecting all mutations (`ERRCODE = '42501'`).
- **Environment Finding**: No local `psql` or Docker daemon was present on the workstation; verified `prisma dev` (Prisma Postgres v0.17.0) runs real PostgreSQL locally on port `51214` when launched as a daemon.
- **Database Connection Issue Discovered**: Initial `vitest` run failed in `ensureBootstrapAdmin()` with PostgreSQL error `42P05: prepared statement "s0" already exists` because `prisma dev` routes connections through a PgBouncer-style connection pooler. Fixed by appending `&pgbouncer=true` to `DATABASE_URL` in `server/.env` (and documented this requirement for Neon pooled URLs in `README.md`).

### Phases 4–9: Security Core & Backend API
- Implemented Argon2id auth, SHA-256 hashed session tokens, session rotation on login, session-bound CSRF tokens + signed pre-auth CSRF cookies (`tv_csrf_sig`), Zod `.strict()` schemas, and rate limiting.
- Implemented `R2StorageProvider` (`@aws-sdk/client-s3`) and `LocalPrivateStorageProvider` (strictly blocked when `NODE_ENV=production`), magic-byte upload validation, and compensating object deletion if the upload DB transaction fails.
- Implemented centralized `authorizeDocumentAccess()` querying PostgreSQL on every request, immediate revocation (`revokedAt` + `REVOKE` audit event), and advisory-locked (`pg_advisory_xact_lock(98421001)`) SHA-256 hash-chained audit logging with recursive canonical JSON serialization (`canonicalJson`) so PostgreSQL `JSONB` key reordering never breaks verification.

### Phase 10: 12-Page React Frontend
- Built all 12 required pages with React 19, Tailwind CSS v4, React Router v7, and Axios (`withCredentials: true`, in-memory CSRF token only).
- **Build Issue Caught**: `tsc -b` failed on `import.meta.env.VITE_API_URL` (`TS2339: Property 'env' does not exist on type 'ImportMeta'`). Fixed by adding `client/src/vite-env.d.ts` with `/// <reference types="vite/client" />`; `vite build` succeeded cleanly.

### Phase 11: Adversarial Security Testing
- Authored `server/tests/security.test.ts` covering all 18 required adversarial scenarios plus upload hardening.
- **Real Issue Discovered & Fixed**: In the path-traversal upload test (`filename: '../../etc/passwd.txt'`), `multer` v2 / `busboy` stripped directory segments before passing `file.originalname` to `validateUploadedFile()`, resulting in HTTP `201` with `originalFileName: 'passwd.txt'` rather than `400`. Hardened `validateUploadedFile()` to also explicitly reject `/`, `\`, `..`, and `\0` if any parser leaves them in `originalname`, and updated the test to assert both explicit `..` rejection (`400`) and safe parser basename sanitization (`passwd.txt`).
- Re-ran `npm --prefix server run test`: all **18/18** tests passed against live PostgreSQL.

### Phase 11–12 (End-to-End Verification & Documentation)
- Installed `@playwright/test` and Chromium locally; created `playwright.config.ts` and `e2e/trustvault.spec.ts`.
- **Selector Issue Caught & Fixed**: Playwright strict-mode locator `getByText('Your Documents. Your Control. Your Trust.')` matched both the hero `<h1>` and footer `<span>`. Refined to `getByRole('heading', { name: 'Your Documents. Your Control. Your Trust.' })`.
- Ran `npm run test:e2e`: passed (`1 passed` in `11.5s`) exercising live registration, login, private upload, direct URL block, `VIEW` share + inline preview + Download button omission, immediate revocation, post-revocation reload block, `/admin` access redirect, and `/audit` SHA-256 chain verification.
- Authored `THREATS.md` (all 15 threat classes with honest trust boundaries) and `README.md`.

---

## Security & Polish Expansion (Post-Phase 12)

### Enhancements Added
1. **SHA-256 Storage Content Digest Verification**:
   - Added `contentSha256` on `Document` (forward migration `20261210001500_security_enhancements`) and `GET /api/documents/:id/verify-integrity` streaming verification against private storage, plus UI verification indicator in `DocumentDetailsPage.tsx`.
2. **Time-Limited Share Expiration**:
   - Added optional `expiresAt` on `DocumentShare`, enforced on every request inside `authorizeDocumentAccess()` and `listSharedWithMe()`.
   - Handled edge case where an expired un-revoked share would block re-sharing via `DocumentShare_active_unique` partial index by automatically sealing expired `revokedAt` when creating a new share for the same recipient.
3. **Remote Session Management & Admin Governance**:
   - Added `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:sessionId`, and `POST /api/auth/sessions/revoke-others`, plus `User.isActive` suspension/reactivation (`POST /api/admin/users/:id/suspend` and `/activate`) which atomically purges active sessions and logs `ACCOUNT_SUSPEND`/`ACCOUNT_ACTIVATE`.
   - **Bug Caught During Implementation**: In `server/src/services/admin.service.ts`, an edit initially replaced the signature line of `listAllDocuments` while inserting `setUserActiveStatus`; caught immediately and restored before typechecking.
4. **Scoped Audit Export & CI**:
   - Added `GET /api/audit/export?format=json|csv` (reusing shared `buildAuditScopeWhere` and escaping CSV spreadsheet formula prefixes `=+-@`), `npm --prefix server run audit:verify` CLI, and `.github/workflows/ci.yml`.

---

## Rebrand: TrustVault → VaultSecure

- Renamed application branding, package names (`vaultsecure-monorepo`, `vaultsecure-server`, `vaultsecure-client`), health-check service ID (`vaultsecure-api`), audit export filenames (`vaultsecure-audit-*`), CI workflow, tests, and documentation to **VaultSecure**.
- Preserved `GENESIS_HASH` input (`TRUSTVAULT_AUDIT_GENESIS_V1`) in `server/src/services/audit.service.ts` to maintain backward hash-chain compatibility with existing PostgreSQL `AuditLog` entries.

---

## Database Migration: PostgreSQL & Prisma → Native MongoDB Atlas

### Changes Made
- Removed `prisma`, `@prisma/client`, `server/prisma/`, and all PostgreSQL references across codebase, `render.yaml`, and `.github/workflows/ci.yml`.
- Installed official `mongodb` Node.js driver and implemented `server/src/config/db.ts` (`MongoClient` singleton, majority read/write concern transactions, `ensureMongoIndexes()` including partial unique index `DocumentShare_active_unique`, and `wrapAppendOnlyAuditCollection` Proxy blocking `update*`/`delete*`/`replace*`/`drop` on `AuditLog`).
- Migrated all services, middleware, scripts (`setupMongo.ts`, `seedAdmin.ts`, `verifyAudit.ts`), and `server/tests/security.test.ts` to native MongoDB `ObjectId` and `ClientSession` transactions.

### Issues Discovered & Fixed During MongoDB Atlas Verification
1. **Prisma MongoDB `revokedAt: null` Omission & Interactive Transaction Timeouts**:
   - Initially tested Prisma's MongoDB connector, which suffered from omitted optional fields not matching `revokedAt: null` and 5s interactive transaction timeouts over remote Atlas RTT.
   - Switching to the native `mongodb` driver eliminated Prisma engine overhead and let `session.withTransaction` handle `WriteConflict` retries natively.
2. **Atlas Initial Heartbeat Timeout**:
   - `ensureMongoIndexes()` initially timed out on `serverSelectionTimeoutMS: 10000`. Increased `MongoClient` timeouts (`serverSelectionTimeoutMS: 30000`, `connectTimeoutMS: 30000`, `socketTimeoutMS: 45000`).
3. **Verification**:
   - Ran `npm --prefix server run db:setup`, `npm --prefix server run test` (23/23 passed), `npm --prefix server run audit:verify` (`115/115` entries verified), and `npm run test:e2e` (1/1 passed) against live MongoDB Atlas.
