# VaultSecure Threat Model & Security Analysis (`THREATS.md`)

> **"Your Documents. Your Control. Your Trust."**  
> This document analyzes 15 security threat classes against **VaultSecure**, maps each to the exact implemented controls and automated tests, and explicitly documents remaining trust assumptions and limitations.

---

## 1. IDOR / BOLA Attacks (Insecure Direct Object Reference / Broken Object Level Authorization)
- **Threat description**: An authenticated attacker supplies another user's document UUID or share UUID (`GET /api/documents/:id`, `GET /api/documents/:id/preview`, `DELETE /api/documents/:id`, `POST /api/documents/:id/shares`) hoping the backend trusts the ID without verifying ownership or share grants.
- **Potential impact**: Arbitrary read, download, modification, sharing, or deletion of private confidential documents belonging to other users.
- **Security control implemented**: Every document and share route invokes the centralized `authorizeDocumentAccess(userId, documentId, requiredAction)` service, which queries PostgreSQL directly using the authenticated server-side session's `req.user.id` and validates UUID format, ownership, admin role, or an active non-revoked share. Request body fields like `ownerId` are rejected via Zod `.strict()` schemas.
- **Relevant backend implementation**: `server/src/services/authorization.service.ts` (`authorizeDocumentAccess`), `server/src/services/document.service.ts`, `server/src/services/share.service.ts`, `server/src/validators/document.validators.ts`.
- **Automated test proving the protection**: `TEST 1`, `TEST 2`, `TEST 9`, `TEST 10`, `TEST 11`, `TEST 15` in `server/tests/security.test.ts`; E2E direct URL check in `e2e/vaultsecure.spec.ts`.
- **Remaining limitations**: UUID v4 document identifiers do not provide confidentiality on their own (and we do not rely on them as a secret), so authorization must always execute on every request; if a bug omits `authorizeDocumentAccess` on a future endpoint, IDOR would reappear. Code review and route-level integration tests mitigate regression.

## 2. Unauthorized Document Downloads
- **Threat description**: A user with `VIEW`-only share permission (or no permission) directly invokes the download endpoint (`GET /api/documents/:id/download`) or attempts to access underlying object storage directly.
- **Potential impact**: Exfiltration of original files by read-only recipients or unauthenticated attackers.
- **Security control implemented**:
  1. `authorizeDocumentAccess(userId, documentId, 'DOWNLOAD')` rejects `VIEW`-only recipients with HTTP `403`.
  2. Files are stored in a private Cloudflare R2 bucket (or isolated `.local-storage/` in dev/test) with zero public URLs and no static file serving; all bytes stream exclusively through the backend.
  3. Frontend hiding of the Download button is purely UX; enforcement is strictly server-side.
- **Relevant backend implementation**: `server/src/services/authorization.service.ts`, `server/src/services/document.service.ts` (`streamAuthorizedDocument`), `server/src/controllers/document.controller.ts` (`downloadDocumentHandler`), `server/src/services/storage.service.ts`.
- **Automated test proving the protection**: `TEST 3`, `TEST 5`, `TEST 6` in `server/tests/security.test.ts`; `VIEW` UI check in `e2e/vaultsecure.spec.ts`.
- **Remaining limitations**: Any client capable of previewing a document in a browser (`VIEW` permission) inherently receives the rendered bytes/pixels over the network (`preview` endpoint) and could screenshot or inspect browser network responses. VaultSecure prevents unauthorized `download` endpoint access and `Content-Disposition: attachment` delivery, not endpoint-device screen capture.

## 3. Permission Escalation
- **Threat description**: An ordinary user attempts to register as `ADMIN`, tamper with share permissions, or elevate their `VIEW` share to `DOWNLOAD`.
- **Potential impact**: Full system compromise or unauthorized ability to download/manage other users' files.
- **Security control implemented**:
  1. `registerUser` in `server/src/services/auth.service.ts` hardcodes `role: Role.USER`, and `registerSchema` uses Zod `.strict()` to reject unexpected fields such as `role`.
  2. Admin accounts are provisioned solely via controlled server-side environment bootstrap (`ensureBootstrapAdmin` / `seedAdmin.ts`).
  3. Only `OWNER` or `ADMIN` passes `authorizeDocumentAccess(..., 'MANAGE')` to create or update share permissions.
- **Relevant backend implementation**: `server/src/validators/auth.validators.ts`, `server/src/services/auth.service.ts`, `server/src/services/authorization.service.ts`, `server/src/services/share.service.ts`.
- **Automated test proving the protection**: `TEST 9`, `TEST 16` (public `role: 'ADMIN'` registration block), `TEST 17` in `server/tests/security.test.ts`.
- **Remaining limitations**: Anyone with access to production environment variables (`ADMIN_EMAIL` / `ADMIN_PASSWORD`) or direct database write privileges can provision or promote an admin; strict secret management on Render/Neon is required.

## 4. Revoked-Access Reuse
- **Threat description**: After an owner revokes access, a previously authorized recipient replays old API URLs (`/api/documents/:id/preview`, `/api/documents/:id/download`), cached tokens, or old share links.
- **Potential impact**: Continued unauthorized access after trust has been withdrawn.
- **Security control implemented**: VaultSecure issues zero long-lived signed R2 URLs, uses zero JWT permission claims, and performs zero authorization caching. Every request executes a fresh PostgreSQL query requiring `revokedAt: null`, and responses include `Cache-Control: no-store, no-cache, must-revalidate, private`.
- **Relevant backend implementation**: `server/src/services/share.service.ts` (`revokeDocumentShare`), `server/src/services/authorization.service.ts`, `server/src/controllers/document.controller.ts`.
- **Automated test proving the protection**: `TEST 7`, `TEST 8`, `TEST 18` in `server/tests/security.test.ts`; revocation + reload check in `e2e/vaultsecure.spec.ts`.
- **Remaining limitations**: Files already downloaded before revocation or bytes already delivered to the client's device/browser memory cannot be remotely deleted or recalled. Additionally, an HTTP stream that began *before* revocation committed may finish transferring its already-authorized response.

## 5. Session Hijacking
- **Threat description**: Attacker steals session tokens from `localStorage`, performs session fixation, reuses expired/logged-out sessions, or dumps the database `Session` table to impersonate active users.
- **Potential impact**: Full account takeover for the lifetime of the session.
- **Security control implemented**:
  1. Tokens are stored exclusively in `HttpOnly` cookies (never `localStorage` or `sessionStorage`), with `Secure` and `SameSite` flags configured for production.
  2. PostgreSQL stores only `SHA256(rawSessionToken)` (`tokenHash`), so passive DB read leaks do not yield usable cookie tokens.
  3. Login clears any pre-existing session token before minting a new session (prevents session fixation).
  4. Logout deletes the session row immediately; password change deletes all other sessions of the user; users can view and remotely terminate specific active sessions (`DELETE /api/auth/sessions/:sessionId`, guarded by `userId` ownership check); admin account suspension immediately purges all sessions for the user.
- **Relevant backend implementation**: `server/src/middleware/auth.ts`, `server/src/services/auth.service.ts`, `server/src/services/admin.service.ts`, `server/src/utils/crypto.ts`.
- **Automated test proving the protection**: `TEST 16`, `Enhancement 3`, and `Enhancement 4` in `server/tests/security.test.ts`.
- **Remaining limitations**: Cross-origin Vercel (`*.vercel.app`) to Render (`*.onrender.com`) deployments require `SameSite=None; Secure=true`, which places greater reliance on our CSRF token and `Origin` checks. If an attacker compromises a user's machine or browser extension, active cookies can still be used until expiration or logout.

## 6. CSRF Attacks (Cross-Site Request Forgery)
- **Threat description**: A malicious third-party website tricks an authenticated user's browser into issuing state-changing `POST`/`PATCH`/`DELETE` requests with ambient session cookies.
- **Potential impact**: Unauthorized sharing, revocation, document deletion, or password changes without the user's intent.
- **Security control implemented**:
  1. `csrfProtection` middleware inspects every mutating method (`POST`, `PUT`, `PATCH`, `DELETE`).
  2. Verifies `Origin` header against the strict `CLIENT_ORIGIN` allowlist when present.
  3. Requires an `X-CSRF-Token` header verified via constant-time `crypto.timingSafeEqual`: bound to `req.session.id + req.session.csrfSecret` for authenticated sessions, and verified against an HMAC-signed `HttpOnly` cookie (`tv_csrf_sig`) for pre-auth login/register routes.
  4. Frontend holds the CSRF token only in React memory (`client/src/services/api.ts`).
- **Relevant backend implementation**: `server/src/middleware/auth.ts` (`csrfProtection`), `server/src/utils/crypto.ts`, `server/src/controllers/auth.controller.ts`.
- **Automated test proving the protection**: `TEST 16` (mutating request missing `X-CSRF-Token` returns `403`) in `server/tests/security.test.ts`.
- **Remaining limitations**: Relies on `corsMiddleware` and strict `CLIENT_ORIGIN` configuration without wildcard (`*`) origins; misconfiguring `CLIENT_ORIGIN` to allow untrusted origins would weaken origin validation.

## 7. XSS Attacks (Cross-Site Scripting)
- **Threat description**: Attacker injects executable `<script>` payloads in filenames, user names, text documents, or uploaded HTML/SVG files to steal session state or execute actions as the victim.
- **Potential impact**: Arbitrary browser actions on behalf of the victim (forging CSRF-authenticated API calls).
- **Security control implemented**:
  1. React escapes all rendered text nodes by default (never using `dangerouslySetInnerHTML`); `.txt` previews render inside `<pre>` as plain text.
  2. Dangerous active web formats (`.html`, `.svg`, `.js`) are rejected on upload.
  3. Document previews set `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`.
  4. Session cookies are `HttpOnly` (unreadable from `document.cookie`), and API responses include Helmet CSP headers (`default-src 'none'; frame-ancestors 'none'`).
- **Relevant backend implementation**: `server/src/middleware/security.ts`, `server/src/utils/fileValidation.ts`, `server/src/controllers/document.controller.ts`, `client/src/pages/DocumentDetailsPage.tsx`.
- **Automated test proving the protection**: Upload hardening test rejecting `xss.html` in `server/tests/security.test.ts`.
- **Remaining limitations**: PDFs rendered inside an iframe depend on the browser's built-in PDF viewer security; CSP `sandbox` on the preview response restricts script execution in supported browsers, though keeping browsers patched remains essential.

## 8. NoSQL / MongoDB Injection
- **Threat description**: Attacker supplies MongoDB operator objects (e.g., `{"$ne": null}`, `{"$gt": ""}`) or regex injection in email, search, pagination, or ID parameters to bypass queries or cause ReDoS.
- **Potential impact**: Unauthorized data extraction, authentication bypass, or service degradation.
- **Security control implemented**: All request payloads and route parameters are strictly typed and validated via Zod schemas (`z.string()`, `objectIdSchema` 24-hex regex) before touching MongoDB, preventing arbitrary `$` operator objects from entering filters. Search strings are escaped via `escapeRegex()`.
- **Relevant backend implementation**: `server/src/validators/*.ts`, `server/src/services/*.ts`, `server/src/config/db.ts`.
- **Automated test proving the protection**: Input/ObjectId validation exercised across `server/tests/security.test.ts`.
- **Remaining limitations**: Future developers passing unvalidated `req.body` or `req.query` objects directly into MongoDB `find()` filters could reintroduce operator injection; prohibited by Zod validation rules.

## 9. Malicious File Uploads
- **Threat description**: Attacker uploads executables (`.exe`, `.sh`), HTML/JS scripts, oversized payloads (DoS), or renames an executable to `invoice.pdf` with a spoofed `Content-Type`.
- **Potential impact**: Stored XSS, malware distribution, or server memory exhaustion.
- **Security control implemented**:
  1. `multer` enforces memory limit and `MAX_FILE_SIZE_BYTES` (10 MB) and max 1 file per request.
  2. Strict allowlist of extensions (`.pdf`, `.doc`, `.docx`, `.txt`, `.png`, `.jpg`, `.jpeg`) and matching MIME types.
  3. Magic-byte signature inspection verifies actual binary headers (`%PDF-`, PNG, JPEG, OLE2 DOC, OOXML DOCX `PK\x03\x04` + OOXML markers, valid UTF-8 without NUL bytes for TXT).
  4. Storage key is a random UUID (`documents/<uuid>`), completely decoupled from the user-supplied filename.
- **Relevant backend implementation**: `server/src/middleware/upload.ts`, `server/src/utils/fileValidation.ts`, `server/src/services/document.service.ts`.
- **Automated test proving the protection**: Hardening test verifying `malware.pdf` (MZ executable header) and `xss.html` are rejected with HTTP `400` in `server/tests/security.test.ts`.
- **Remaining limitations**: VaultSecure validates file headers/signatures rather than running an external antivirus/CDR (Content Disarm & Reconstruction) engine; malicious macros inside valid `.doc`/`.docx` or PDF JavaScript exploits cannot be detected by magic bytes alone.

## 10. Path Traversal
- **Threat description**: Attacker submits filenames such as `../../etc/passwd.txt` or `..\secret.txt` aiming to read/overwrite arbitrary server filesystem paths or escape storage directories.
- **Potential impact**: Arbitrary file read or overwrite on the host filesystem.
- **Security control implemented**:
  1. `validateUploadedFile` rejects raw filenames containing `..`, `/`, `\`, or `\0` (note: `multer`'s multipart parser also strips directory segments).
  2. `sanitizeOriginalFileName` strips all path prefixes and unsafe characters for display metadata only.
  3. `storageKey` is generated server-side as `documents/${crypto.randomUUID()}${extension}`.
  4. `LocalPrivateStorageProvider.resolveSafePath` verifies resolved paths remain strictly inside `.local-storage/` and is disabled in production (`R2StorageProvider` uses object keys in Cloudflare R2).
- **Relevant backend implementation**: `server/src/utils/fileValidation.ts`, `server/src/services/storage.service.ts`.
- **Automated test proving the protection**: Hardening test in `server/tests/security.test.ts`.
- **Remaining limitations**: None known within the storage key generation path, since user input never forms any part of `storageKey`.

## 11. Audit Log Tampering
- **Threat description**: Attacker or buggy application code attempts to `UPDATE`, `DELETE`, or `TRUNCATE` historical `AuditLog` entries, or alter event payloads/timestamps to hide unauthorized access.
- **Potential impact**: Undetected breach or falsified compliance/forensic history.
- **Security control implemented**:
  1. No `UPDATE` or `DELETE` audit API endpoints exist.
  2. Application-layer append-only `Proxy` in `server/src/config/db.ts` (`wrapAppendOnlyAuditCollection`) rejects all `updateOne`, `updateMany`, `replaceOne`, `deleteOne`, `deleteMany`, `findOneAndUpdate`, `findOneAndDelete`, and `drop` calls on `AuditLog`.
  3. Every entry computes a SHA-256 chain hash over `previousHash | actorId | action | documentId | timestampISO | canonicalJson(metadata)` starting from `GENESIS_HASH`.
  4. `verifyAuditChain()` walks all entries in monotonic `sequence` order and detects any linkage break or payload modification.
  5. Deleting a `Document` never deletes or mutates `AuditLog` entries.
- **Relevant backend implementation**: `server/src/config/db.ts`, `server/src/services/audit.service.ts`.
- **Automated test proving the protection**: `TEST 12` (`updateOne` rejected), `TEST 13` (`deleteOne` rejected), `TEST 14` (completeness + `verifyAuditChain()`) in `server/tests/security.test.ts`.
- **Remaining limitations (Critical Trust Boundary)**: Because MongoDB does not have SQL `BEFORE UPDATE OR DELETE` triggers, database-engine-level immutability depends on configuring a least-privilege MongoDB Atlas custom role for the production connection string (`insert` + `find` only on `AuditLog`). Furthermore, a privileged Atlas administrator can still rewrite the entire `AuditLog` collection and recompute a valid hash chain; external WORM log shipping or external hash anchoring is required to defeat a malicious DBA.

## 12. Concurrent Access and Race Conditions
- **Threat description**:
  1. Parallel requests race to read the tail `AuditLog` hash and insert forked entries with the same `previousHash`.
  2. Parallel requests attempt to create duplicate active shares for the same recipient.
  3. Access requests race against revocation.
- **Potential impact**: Broken hash chain, duplicate shares bypassing revocation of one record, or stale access after revocation.
- **Security control implemented**:
  1. `recordAuditEvent` updates the singleton `AuditCounter` (`_id: "audit_chain_head"`) inside `runTransaction` (`session.withTransaction` with majority read/write concern), acquiring an exclusive WiredTiger document lock and automatically retrying transient `WriteConflict` errors.
  2. `DocumentShare_active_unique` partial unique index (`partialFilterExpression: { revokedAt: { $type: 'null' } }`) enforces uniqueness at the MongoDB engine level even under concurrent requests.
  3. `revokeDocumentShare` commits `revokedAt` + `REVOKE` audit atomically; `authorizeDocumentAccess` always performs a fresh MongoDB read per request.
- **Relevant backend implementation**: `server/src/services/audit.service.ts`, `server/src/services/share.service.ts`, `server/src/config/db.ts`.
- **Automated test proving the protection**: `TEST 18` (duplicate active share `409`, post-revocation parallel access denial, parallel audit writes preserving chain validity) in `server/tests/security.test.ts`.
- **Remaining limitations**: Under `READ COMMITTED`, a request that reads an active share *before* revocation commits can still stream that single response, whereas every request starting after revocation commits is immediately denied.

## 13. Unauthorized Administrative Actions
- **Threat description**: An ordinary `USER` directly calls `/api/admin/*` endpoints or navigates to `/admin` in the frontend to view all users, all documents, or system-wide audit logs.
- **Potential impact**: Cross-tenant metadata disclosure and administrative compromise.
- **Security control implemented**: All `/api/admin/*` routes are guarded on the backend by `requireAuth` followed by `requireAdmin` (`req.user.role === Role.ADMIN`), returning HTTP `403` to ordinary users. Mutating admin actions (`POST /api/admin/users/:id/suspend` and `/activate`) require `csrfProtection`, prevent self-suspension, revoke active sessions atomically, and record `ACCOUNT_SUSPEND`/`ACCOUNT_ACTIVATE` audit entries. Frontend `AdminRoute` is strictly UX convenience.
- **Relevant backend implementation**: `server/src/middleware/auth.ts` (`requireAdmin`), `server/src/routes/admin.routes.ts`, `server/src/services/admin.service.ts`.
- **Automated test proving the protection**: `TEST 17` and `Enhancement 4` in `server/tests/security.test.ts`; `/admin` redirect test in `e2e/vaultsecure.spec.ts`.
- **Remaining limitations**: Admins can read system-wide document metadata and suspend accounts; ensuring admin credentials are rotated and protected via environment secrets is critical.

## 14. Information Leakage
- **Threat description**: Stack traces, SQL errors, email enumeration during login, or other owners' filenames/audit histories leak through error responses or shared lists.
- **Potential impact**: Aids attackers in reconnaissance or leaks confidential existence/metadata of private documents.
- **Security control implemented**:
  1. `errorHandler` catches all errors and returns sanitized JSON `{ error: { code, message } }` without stack traces or Prisma internals.
  2. Login returns generic `"Invalid email or password"` and performs a dummy Argon2id verification when the email does not exist to reduce timing discrepancies.
  3. `listAuditLogs` scopes ordinary users strictly to their own `LOGIN` events and documents they own; `getDocumentDetails` omits share lists when viewed by a recipient rather than the owner/admin.
- **Relevant backend implementation**: `server/src/middleware/errorHandler.ts`, `server/src/services/auth.service.ts`, `server/src/services/audit.service.ts`.
- **Automated test proving the protection**: `TEST 15` (audit scoping), `TEST 1` (private document protection) in `server/tests/security.test.ts`.
- **Remaining limitations**: `GET /api/users/search?email=...` allows authenticated users to look up registered recipients by email substring (required for sharing UX), though limited to 10 results and >=2 query chars and rate-limited. Also, returning `403` vs `404` on `/api/documents/:id` reveals whether a valid UUID exists if someone guesses a UUID v4 (astronomically infeasible at 122 random bits, though unifying `403`/`404` to `404` is an option if hiding existence from unauthorized authenticated users is desired).

## 15. Credential Exposure
- **Threat description**: Passwords stored in plain text or weak hashes, secrets committed to Git, or credentials leaked via client bundles.
- **Potential impact**: Offline password cracking or full infrastructure takeover (Neon DB, Cloudflare R2).
- **Security control implemented**:
  1. Passwords hashed with Argon2id (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 1`).
  2. All secrets (`DATABASE_URL`, `SESSION_SECRET`, `R2_*`, `ADMIN_PASSWORD`) live exclusively in environment variables; `.env` is excluded by `.gitignore`, and only `.env.example` placeholders are committed.
  3. `select` projections explicitly exclude `passwordHash` from all API responses.
- **Relevant backend implementation**: `server/src/config/env.ts`, `server/src/utils/crypto.ts`, `.gitignore`, `.env.example`.
- **Automated test proving the protection**: Verified via `env.ts` Zod startup validation and response checks across `server/tests/security.test.ts`.
- **Remaining limitations**: Security of production credentials depends on proper secret storage in Render, Vercel, Neon, and Cloudflare R2 dashboards and periodic secret rotation.
