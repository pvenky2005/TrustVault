# VaultSecure

> **"Your Documents. Your Control. Your Trust."**  
> Security-first document sharing platform featuring strict server-side Role-Based Access Control (RBAC), immediate access revocation, private object storage, and tamper-evident SHA-256 hash-chained audit logging.

---

## Links & Screenshots

- **Live Deployment URL**: `https://vaultsecure-placeholder.vercel.app` *(update after Vercel + Render deployment)*
- **Backend API Health URL**: `https://vaultsecure-api-placeholder.onrender.com/api/health`
- **GitHub Repository URL**: https://github.com/pvenky2005/TrustVault

### Screenshots
> *Add production dashboard screenshots here after deployment:*
- Landing Page & Security Architecture Overview
- User Dashboard & Recent Audit Activity
- Document Details (Authenticated Preview vs. VIEW-Only Lock)
- Share & Immediate Revocation Console
- Tamper-Evident Audit Logs & SHA-256 Hash-Chain Verifier
- Admin Security Console

---

## Main Features

- **Secure Authentication & Sessions**: Argon2id password hashing, password strength enforcement, HTTP-only server-side sessions (SHA-256 hashed tokens in PostgreSQL), session fixation prevention, login rate limiting, and session-bound CSRF protection.
- **Owner-Controlled Private Storage & Digest Verification**: Uploaded documents are private by default, validated by extension, MIME type, and magic-byte file signatures, fingerprinted with SHA-256 (`contentSha256`) with on-demand storage integrity verification (`GET /api/documents/:id/verify-integrity`), stored under random UUID keys in private Cloudflare R2, and streamed strictly through authenticated endpoints.
- **Centralized Server-Side Authorization**: Every view, download, share, revocation, deletion, and audit request executes `authorizeDocumentAccess()` directly against PostgreSQL with zero cached permissions or signed URLs.
- **Granular `VIEW` vs. `DOWNLOAD` & Time-Limited Shares**: `VIEW` recipients can inspect documents through the authenticated preview endpoint (`Content-Disposition: inline`, `Cache-Control: no-store`) and are blocked (`403 Forbidden`) from the download endpoint. Owners can also attach optional automatic expiration windows (`expiresAt`) enforced at request time.
- **Immediate Revocation & Session Governance**: Revoking a share updates `revokedAt` and records a `REVOKE` audit entry inside a single transaction; users can inspect and terminate individual active sessions in Settings, and admins can suspend/reactivate accounts (immediately revoking all active sessions).
- **Tamper-Evident Audit Logging & Export**: Every `LOGIN`, `UPLOAD`, `SHARE`, `REVOKE`, `VIEW`, `DOWNLOAD`, `DELETE`, `ACCOUNT_SUSPEND`, and `ACCOUNT_ACTIVATE` event is serialized inside MongoDB multi-document ACID transactions using an exclusive `AuditCounter` document lock, SHA-256 hash-chained from a genesis hash, protected against application `UPDATE`/`DELETE` by an append-only `AuditLog` wrapper, verifiable via `GET /api/audit/verify` or `npm --prefix server run audit:verify`, and exportable as CSV/JSON (with formula-injection escaping).
- **12-Page React SaaS UI**: Responsive light-theme navy/indigo dashboard covering Landing, Register, Login, Dashboard, My Documents, Shared With Me, Upload, Document Details, Share/Revoke, Audit Logs, Profile & Settings, and Admin Console.

---

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, Vite, TypeScript, Tailwind CSS v4, React Router v7, Axios, Lucide React |
| Backend | Node.js, Express, TypeScript, Zod, Helmet, CORS, Express Rate Limit, Multer v2 |
| Auth & Crypto | Argon2id (`argon2`), Node `crypto` (CSPRNG, SHA-256, HMAC-SHA256, `timingSafeEqual`) |
| Database | MongoDB Atlas (Official `mongodb` Node.js Driver) |
| Private Storage | Cloudflare R2 (`@aws-sdk/client-s3`) |
| Testing | Vitest, Supertest, Playwright |
| Deployment | Vercel (Frontend), Render (Backend), MongoDB Atlas (Database), Cloudflare R2 (Object Storage) |

---

## Architecture

```mermaid
flowchart LR
  Browser["React SPA (Vercel)"] -->|"HTTPS + HttpOnly Cookie + X-CSRF-Token"| API["Express API (Render)"]
  API -->|"authorizeDocumentAccess() + ACID Transactions"| DB[("MongoDB Atlas")]
  API -->|"Private S3 API (Stream Only, No Public URLs)"| R2[("Cloudflare R2 Private Bucket")]
```

---

## Database Design

Implemented in `server/src/config/db.ts` using the official `mongodb` Node.js driver:

- **`User`**: `_id`, `name`, `email` (unique), `passwordHash`, `role` (`USER` | `ADMIN`), `isActive`, timestamps.
- **`Session`**: `_id`, `userId`, `tokenHash` (SHA-256 of cookie token), `csrfSecret`, `data`, `ipAddress`, `userAgent`, `expiresAt`.
- **`Document`**: `_id`, `ownerId`, `originalFileName`, `storedFileName`, `mimeType`, `fileSize`, `storageKey` (unique), `contentSha256`, timestamps.
- **`DocumentShare`**: `_id`, `documentId`, `ownerId`, `sharedWithUserId`, `permission` (`VIEW` | `DOWNLOAD`), `createdAt`, `expiresAt`, `revokedAt`. Enforces uniqueness of active shares via partial unique index `DocumentShare_active_unique` (`partialFilterExpression: { revokedAt: { $type: 'null' } }`).
- **`AuditCounter` & `AuditLog`**: `AuditCounter` (`_id: "audit_chain_head"`) serializes concurrent transactions; `AuditLog` stores `_id`, `sequence` (unique), `actorId`, `action`, `documentId` (nullable `ObjectId` so document deletion preserves audit records), `metadata`, `timestamp`, `previousHash`, `currentHash`. Wrapped by an append-only `Proxy` blocking all `update*`/`delete*`/`replace*`/`drop` operations in application code.

---

## Authentication, Authorization & Audit Logging

- **Authentication**: Public `/api/auth/register` always creates `Role.USER` (Zod `.strict()` rejects any `role` field). Admins are provisioned exclusively via server-side environment bootstrap (`ensureBootstrapAdmin` / `npm run seed:admin`). Cookies are `HttpOnly`, paired with `X-CSRF-Token` verification (`deriveSessionCsrfToken` for authenticated sessions and signed double-submit cookie `tv_csrf_sig` for pre-auth routes).
- **Authorization (`server/src/services/authorization.service.ts`)**: `authorizeDocumentAccess(userId, documentId, requiredPermission)` checks session identity -> document existence -> `OWNER` -> `ADMIN` -> active `DocumentShare` (`revokedAt IS NULL`) -> permission match (`VIEW` vs `DOWNLOAD` vs `MANAGE`).
- **Audit Hash Chain (`server/src/services/audit.service.ts`)**: Updates `AuditCounter` (`_id: "audit_chain_head"`) inside `runTransaction` (`session.withTransaction` with majority read/write concern) to acquire an exclusive WiredTiger document lock, reads `latestHash`, canonicalizes metadata recursively, computes `SHA256(previousHash|actorId|action|documentId|timestampISO|canonicalJson(metadata))`, and inserts the `AuditLog` document.

---

## Local Setup & Running

### 1. Prerequisites
- Node.js >= 20
- MongoDB Atlas cluster (or local MongoDB replica set)

### 2. Install Dependencies
```bash
npm --prefix server install
npm --prefix client install
npm install
```

### 3. Configure Environment Variables
Copy `.env.example` into `server/.env` (and optionally `client/.env`):
```bash
cp .env.example server/.env
```
Key variables:
| Variable | Purpose |
|---|---|
| `NODE_ENV` | `development`, `test`, or `production` |
| `CLIENT_ORIGIN` | Allowed frontend origin(s) for CORS & CSRF Origin check |
| `DATABASE_URL` | MongoDB Atlas SRV connection string (`mongodb+srv://...`) |
| `SESSION_SECRET` | Random secret >= 32 characters |
| `COOKIE_SAME_SITE` | `lax` locally; `none` for cross-origin Vercel -> Render production |
| `COOKIE_SECURE` | `false` on HTTP localhost; `true` in HTTPS production |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Server-side admin bootstrap credentials |
| `STORAGE_PROVIDER` | `local` (dev/test only) or `r2` (required in production) |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_ENDPOINT` | Private Cloudflare R2 credentials |

### 4. Database Setup & Admin Seed
```bash
cd server
npm run db:setup
```

### 5. Start Development Servers
```bash
# Terminal 1 (Backend on :4000)
npm run dev:server

# Terminal 2 (Frontend on :5173)
npm run dev:client
```

---

## Running Tests

### Adversarial Backend Security Suite (22 Tests — Vitest + Supertest)
```bash
npm run test:server
```
Covers private document isolation, direct API bypass attempts, `VIEW` vs `DOWNLOAD` enforcement, immediate revocation & old URL reuse, ownership protection, unauthorized revocation/deletion, DB trigger rejection of `UPDATE`/`DELETE` on `AuditLog`, exact-once audit completeness, SHA-256 chain verification, unauthorized audit access, expired/forged sessions, CSRF enforcement, public `ADMIN` escalation block, admin endpoint isolation, concurrent revocation, malicious upload rejection, SHA-256 storage integrity verification, time-limited share expiration, remote session revocation, and admin account suspension + scoped CSV export.

### End-to-End Browser Suite (Playwright)
```bash
npm run build
npm run test:e2e
```

---

## Production Deployment (MongoDB Atlas + Cloudflare R2 + Render + Vercel)

1. **MongoDB Atlas**:
   - Create an Atlas cluster and database user (for stricter audit immutability, restrict the production DB user on the `AuditLog` collection to `insert` and `find` only).
   - Copy your `mongodb+srv://...` connection string into Render's `DATABASE_URL` environment variable.
2. **Cloudflare R2**:
   - Create a **private** R2 bucket (do NOT enable public bucket access or custom public domains).
   - Generate an R2 API token with Object Read & Write permissions scoped to that bucket.
3. **Render (Backend)**:
   - Connect the repository using `render.yaml` (`rootDir: server`).
   - Set environment variables: `NODE_ENV=production`, `DATABASE_URL`, `CLIENT_ORIGIN=https://<your-vercel-app>.vercel.app`, `SESSION_SECRET`, `COOKIE_SAME_SITE=none`, `COOKIE_SECURE=true`, `STORAGE_PROVIDER=r2`, `R2_*`, `ADMIN_*`.
   - Render runs `npm run db:setup` on deploy to ensure indexes/admin bootstrap and verifies `/api/health`.
4. **Vercel (Frontend)**:
   - Import `client/` as the Root Directory in Vercel (`client/vercel.json` provides SPA rewrites).
   - Set `VITE_API_URL=https://<your-render-service>.onrender.com/api`.
5. **Post-Deploy E2E Verification**:
   - Run `E2E_BASE_URL=https://<your-vercel-app>.vercel.app npx playwright test` against the live deployed environment.

---

## Security Limitations (Honest Disclosure)

- A privileged MongoDB Atlas administrator with direct database write privileges can rewrite the entire `AuditLog` collection and hash chain; external WORM log shipping or external hash anchoring is required to defend against a compromised DBA. Unlike SQL triggers, MongoDB enforces collection-level immutability via Atlas custom DB user roles (`insert` + `find` only on `AuditLog`), paired with our application-level append-only `Proxy`.
- `VIEW` permission prevents calling the `/download` endpoint, but bytes rendered inside the browser preview can still be captured by client-side screenshots or network inspection; previously downloaded files cannot be remotely recalled after revocation.
- Upload validation inspects extensions, MIME types, and binary magic bytes, not full antivirus/macro scanning of `.doc`/`.docx` or PDF JavaScript.

See [THREATS.md](./THREATS.md) for the complete 15-threat analysis.
