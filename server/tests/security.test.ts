import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { disconnectDb, getCollections, toObjectId } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { setupMongoDatabase } from '../src/scripts/setupMongo.js';
import { verifyAuditChain } from '../src/services/audit.service.js';
import { sha256Hex } from '../src/utils/crypto.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');

const VALID_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
const VALID_TXT_BUFFER = Buffer.from('VaultSecure confidential security specification.\n');

async function getCsrf(agent: ReturnType<typeof request.agent>): Promise<string> {
  const res = await agent.get('/api/auth/csrf');
  expect(res.status).toBe(200);
  return res.body.csrfToken as string;
}

async function registerAndLogin(params: {
  name: string;
  email: string;
  password: string;
}) {
  const agent = request.agent(app);
  const csrfReg = await getCsrf(agent);
  const regRes = await agent
    .post('/api/auth/register')
    .set('X-CSRF-Token', csrfReg)
    .send({
      name: params.name,
      email: params.email,
      password: params.password,
      confirmPassword: params.password,
    });
  expect(regRes.status).toBe(201);

  const csrfLogin = await getCsrf(agent);
  const loginRes = await agent
    .post('/api/auth/login')
    .set('X-CSRF-Token', csrfLogin)
    .send({
      email: params.email,
      password: params.password,
    });
  expect(loginRes.status).toBe(200);

  return {
    agent,
    user: loginRes.body.user as { id: string; name: string; email: string; role: string },
    csrfToken: loginRes.body.csrfToken as string,
  };
}

describe('VaultSecure Adversarial Security Suite (Tests 1–18 + Hardening)', () => {
  const strongPassword = 'VaultSecure!StrongPassword#2026';

  let userA: Awaited<ReturnType<typeof registerAndLogin>>;
  let userB: Awaited<ReturnType<typeof registerAndLogin>>;
  let userC: Awaited<ReturnType<typeof registerAndLogin>>;
  let adminAgent: ReturnType<typeof request.agent>;
  let adminCsrf: string;

  let docAViewId: string;
  let docADownloadId: string;
  let docAPrivateId: string;
  let docAShareForCId: string;

  beforeAll(async () => {
    await setupMongoDatabase();

    userA = await registerAndLogin({
      name: 'Alice Owner',
      email: `alice.${runId}@vaultsecure.test`,
      password: strongPassword,
    });
    userB = await registerAndLogin({
      name: 'Bob Recipient',
      email: `bob.${runId}@vaultsecure.test`,
      password: strongPassword,
    });
    userC = await registerAndLogin({
      name: 'Charlie Collaborator',
      email: `charlie.${runId}@vaultsecure.test`,
      password: strongPassword,
    });

    adminAgent = request.agent(app);
    const csrf = await getCsrf(adminAgent);
    const adminLogin = await adminAgent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrf)
      .send({
        email: env.ADMIN_EMAIL,
        password: env.ADMIN_PASSWORD,
      });
    expect(adminLogin.status).toBe(200);
    adminCsrf = adminLogin.body.csrfToken as string;

    // Upload private documents owned by User A
    const up1 = await userA.agent
      .post('/api/documents')
      .set('X-CSRF-Token', userA.csrfToken)
      .attach('file', VALID_PDF_BUFFER, { filename: 'secret-view.pdf', contentType: 'application/pdf' });
    expect(up1.status).toBe(201);
    docAViewId = up1.body.document.id;

    const up2 = await userA.agent
      .post('/api/documents')
      .set('X-CSRF-Token', userA.csrfToken)
      .attach('file', VALID_TXT_BUFFER, { filename: 'secret-download.txt', contentType: 'text/plain' });
    expect(up2.status).toBe(201);
    docADownloadId = up2.body.document.id;

    const up3 = await userA.agent
      .post('/api/documents')
      .set('X-CSRF-Token', userA.csrfToken)
      .attach('file', VALID_PDF_BUFFER, { filename: 'strictly-private.pdf', contentType: 'application/pdf' });
    expect(up3.status).toBe(201);
    docAPrivateId = up3.body.document.id;
  });

  afterAll(async () => {
    await disconnectDb();
  });

  it('TEST 1: Private document protection — User B cannot inspect User A private document metadata', async () => {
    const res = await userB.agent.get(`/api/documents/${docAPrivateId}`);
    expect([403, 404]).toContain(res.status);
  });

  it('TEST 2: Direct API access — User B manually calling preview endpoint on User A private document is DENIED', async () => {
    const res = await userB.agent.get(`/api/documents/${docAPrivateId}/preview`);
    expect([403, 404]).toContain(res.status);
  });

  it('TEST 3: Unauthorized download — User B manually calling download endpoint on User A private document is DENIED', async () => {
    const res = await userB.agent.get(`/api/documents/${docAPrivateId}/download`);
    expect([403, 404]).toContain(res.status);
  });

  it('TEST 4: VIEW permission — User A shares document with VIEW permission and User B preview succeeds', async () => {
    const shareRes = await userA.agent
      .post(`/api/documents/${docAViewId}/shares`)
      .set('X-CSRF-Token', userA.csrfToken)
      .send({ recipientUserId: userB.user.id, permission: 'VIEW' });
    expect(shareRes.status).toBe(201);

    const previewRes = await userB.agent.get(`/api/documents/${docAViewId}/preview`);
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers['cache-control']).toContain('no-store');
    expect(previewRes.headers['content-disposition']).toContain('inline');
  });

  it('TEST 5: VIEW cannot download — User B with VIEW permission is DENIED on download endpoint', async () => {
    const dlRes = await userB.agent.get(`/api/documents/${docAViewId}/download`);
    expect(dlRes.status).toBe(403);
  });

  it('TEST 6: DOWNLOAD permission — User A shares another document with DOWNLOAD and User B preview & download succeed', async () => {
    const shareRes = await userA.agent
      .post(`/api/documents/${docADownloadId}/shares`)
      .set('X-CSRF-Token', userA.csrfToken)
      .send({ recipientUserId: userB.user.id, permission: 'DOWNLOAD' });
    expect(shareRes.status).toBe(201);

    const previewRes = await userB.agent.get(`/api/documents/${docADownloadId}/preview`);
    expect(previewRes.status).toBe(200);

    const dlRes = await userB.agent.get(`/api/documents/${docADownloadId}/download`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['content-disposition']).toContain('attachment');
    expect(dlRes.text).toBe(VALID_TXT_BUFFER.toString('utf8'));
  });

  it('TEST 7 & TEST 8: Immediate revocation & old URL protection — User B is immediately blocked after revocation', async () => {
    // Capture exact URLs User B accessed previously
    const oldMetaUrl = `/api/documents/${docADownloadId}`;
    const oldPreviewUrl = `/api/documents/${docADownloadId}/preview`;
    const oldDownloadUrl = `/api/documents/${docADownloadId}/download`;

    // Find User B's share ID on docADownloadId
    const sharesRes = await userA.agent.get(`/api/documents/${docADownloadId}/shares`);
    expect(sharesRes.status).toBe(200);
    const bobShare = (sharesRes.body.shares as Array<{ id: string; revokedAt: string | null; sharedWithUser: { id: string } }>)
      .find((s) => s.sharedWithUser.id === userB.user.id && s.revokedAt === null);
    expect(bobShare).toBeDefined();

    // Revoke immediately
    const revokeRes = await userA.agent
      .post(`/api/documents/${docADownloadId}/shares/${bobShare!.id}/revoke`)
      .set('X-CSRF-Token', userA.csrfToken);
    expect(revokeRes.status).toBe(200);

    // Retry all previously working URLs immediately
    expect((await userB.agent.get(oldMetaUrl)).status).toBe(403);
    expect((await userB.agent.get(oldPreviewUrl)).status).toBe(403);
    expect((await userB.agent.get(oldDownloadUrl)).status).toBe(403);
  });

  it('TEST 9: Ownership protection — User B cannot share User A document (even if spoofing ownerId)', async () => {
    const res1 = await userB.agent
      .post(`/api/documents/${docAPrivateId}/shares`)
      .set('X-CSRF-Token', userB.csrfToken)
      .send({ recipientUserId: userC.user.id, permission: 'DOWNLOAD' });
    expect(res1.status).toBe(403);

    const res2 = await userB.agent
      .post(`/api/documents/${docAViewId}/shares`)
      .set('X-CSRF-Token', userB.csrfToken)
      .send({ recipientUserId: userC.user.id, permission: 'VIEW', ownerId: userB.user.id });
    expect([400, 403]).toContain(res2.status);
  });

  it('TEST 10: Unauthorized revocation — User B cannot revoke User C share on User A document', async () => {
    const shareRes = await userA.agent
      .post(`/api/documents/${docAViewId}/shares`)
      .set('X-CSRF-Token', userA.csrfToken)
      .send({ recipientUserId: userC.user.id, permission: 'VIEW' });
    expect(shareRes.status).toBe(201);
    docAShareForCId = shareRes.body.share.id;

    const unauthRevoke = await userB.agent
      .post(`/api/documents/${docAViewId}/shares/${docAShareForCId}/revoke`)
      .set('X-CSRF-Token', userB.csrfToken);
    expect(unauthRevoke.status).toBe(403);
  });

  it('TEST 11: Unauthorized deletion — User B cannot delete User A document', async () => {
    const delRes = await userB.agent
      .delete(`/api/documents/${docAViewId}`)
      .set('X-CSRF-Token', userB.csrfToken);
    expect(delRes.status).toBe(403);

    // Document must still exist for User A
    const check = await userA.agent.get(`/api/documents/${docAViewId}`);
    expect(check.status).toBe(200);
  });

  it('TEST 12: Audit integrity — Append-only guard rejects UPDATE on existing AuditLog entry', async () => {
    const cols = await getCollections();
    const latest = await cols.auditLogs.findOne({}, { sort: { sequence: -1 } });
    expect(latest).not.toBeNull();

    await expect(
      cols.auditLogs.updateOne({ _id: latest!._id }, { $set: { action: 'DELETE' } })
    ).rejects.toThrow(/append-only/i);
  });

  it('TEST 13: Audit deletion — Append-only guard rejects DELETE on existing AuditLog entry', async () => {
    const cols = await getCollections();
    const latest = await cols.auditLogs.findOne({}, { sort: { sequence: -1 } });
    expect(latest).not.toBeNull();

    await expect(cols.auditLogs.deleteOne({ _id: latest!._id })).rejects.toThrow(/append-only/i);
  });

  it('TEST 14: Audit completeness & hash chain verification — every LOGIN, UPLOAD, SHARE, REVOKE, VIEW, DOWNLOAD produces exactly 1 entry', async () => {
    const cols = await getCollections();
    const docOid = toObjectId(docADownloadId);
    const userAOid = toObjectId(userA.user.id);

    const [docUploads, docShares, docRevokes, docViews, docDownloads, userALogins] =
      await Promise.all([
        cols.auditLogs.countDocuments({ documentId: docOid, action: 'UPLOAD' }),
        cols.auditLogs.countDocuments({ documentId: docOid, action: 'SHARE' }),
        cols.auditLogs.countDocuments({ documentId: docOid, action: 'REVOKE' }),
        cols.auditLogs.countDocuments({ documentId: docOid, action: 'VIEW' }),
        cols.auditLogs.countDocuments({ documentId: docOid, action: 'DOWNLOAD' }),
        cols.auditLogs.countDocuments({ actorId: userAOid, action: 'LOGIN' }),
      ]);

    expect(docUploads).toBe(1);
    expect(docShares).toBe(1);
    expect(docRevokes).toBe(1);
    expect(docViews).toBe(1);
    expect(docDownloads).toBe(1);
    expect(userALogins).toBe(1);

    const verification = await verifyAuditChain();
    expect(verification.valid).toBe(true);
    expect(verification.verifiedEntries).toBe(verification.totalEntries);
  });

  it('TEST 15: Unauthorized audit access — User B cannot read User A document audit history', async () => {
    const res1 = await userB.agent.get(`/api/audit/documents/${docAViewId}`);
    expect(res1.status).toBe(403);

    const res2 = await userB.agent.get(`/api/audit?documentId=${docAViewId}`);
    expect(res2.status).toBe(403);

    const bobAuditRes = await userB.agent.get('/api/audit');
    expect(bobAuditRes.status).toBe(200);
    const leakedDocIds = (bobAuditRes.body.items as Array<{ documentId: string | null }>).filter(
      (i) => i.documentId === docAPrivateId || i.documentId === docAViewId
    );
    expect(leakedDocIds.length).toBe(0);
  });

  it('TEST 16: Session security, CSRF enforcement & public ADMIN escalation block', async () => {
    // Unauthenticated request blocked
    expect((await request(app).get('/api/documents')).status).toBe(401);

    // Forged session cookie blocked
    expect(
      (await request(app).get('/api/documents').set('Cookie', `${env.COOKIE_NAME}=forgedtoken123`))
        .status
    ).toBe(401);

    // Expired session in DB is rejected
    const cols = await getCollections();
    const tempSessionToken = crypto.randomBytes(32).toString('hex');
    const now = new Date();
    await cols.sessions.insertOne({
      _id: new ObjectId(),
      userId: toObjectId(userB.user.id),
      tokenHash: sha256Hex(tempSessionToken),
      csrfSecret: 'secret',
      data: {},
      ipAddress: null,
      userAgent: null,
      expiresAt: new Date(Date.now() - 60_000),
      createdAt: now,
      updatedAt: now,
    });
    expect(
      (
        await request(app)
          .get('/api/documents')
          .set('Cookie', `${env.COOKIE_NAME}=${tempSessionToken}`)
      ).status
    ).toBe(401);

    // CSRF protection rejects state-changing request with missing/invalid X-CSRF-Token
    const noCsrf = await userA.agent
      .post(`/api/documents/${docAPrivateId}/shares`)
      .send({ recipientUserId: userB.user.id, permission: 'VIEW' });
    expect(noCsrf.status).toBe(403);

    // Public registration cannot supply role: ADMIN
    const anonAgent = request.agent(app);
    const anonCsrf = await getCsrf(anonAgent);
    const escalationRes = await anonAgent
      .post('/api/auth/register')
      .set('X-CSRF-Token', anonCsrf)
      .send({
        name: 'Attacker',
        email: `attacker.${runId}@vaultsecure.test`,
        password: strongPassword,
        confirmPassword: strongPassword,
        role: 'ADMIN',
      });
    expect(escalationRes.status).toBe(400);
  });

  it('TEST 17: Admin restrictions — ordinary users cannot access admin endpoints; ADMIN can', async () => {
    expect((await userA.agent.get('/api/admin/overview')).status).toBe(403);
    expect((await userA.agent.get('/api/admin/users')).status).toBe(403);
    expect((await userA.agent.get('/api/admin/documents')).status).toBe(403);
    expect((await userA.agent.get('/api/admin/audit')).status).toBe(403);

    const adminRes = await adminAgent.get('/api/admin/overview');
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.integrity.valid).toBe(true);
    expect(adminCsrf.length).toBeGreaterThan(10);
  });

  it('TEST 18: Concurrent revocation & concurrent audit chain integrity', async () => {
    // Upload fresh doc and share with User B (DOWNLOAD)
    const up = await userA.agent
      .post('/api/documents')
      .set('X-CSRF-Token', userA.csrfToken)
      .attach('file', VALID_TXT_BUFFER, { filename: 'concurrent-test.txt', contentType: 'text/plain' });
    expect(up.status).toBe(201);
    const docId = up.body.document.id as string;

    const share = await userA.agent
      .post(`/api/documents/${docId}/shares`)
      .set('X-CSRF-Token', userA.csrfToken)
      .send({ recipientUserId: userB.user.id, permission: 'DOWNLOAD' });
    expect(share.status).toBe(201);
    const shareId = share.body.share.id as string;

    // Duplicate active share must be rejected
    const dupShare = await userA.agent
      .post(`/api/documents/${docId}/shares`)
      .set('X-CSRF-Token', userA.csrfToken)
      .send({ recipientUserId: userB.user.id, permission: 'VIEW' });
    expect(dupShare.status).toBe(409);

    // Revoke and immediately fire parallel preview/download requests post-commit
    const revokeRes = await userA.agent
      .post(`/api/documents/${docId}/shares/${shareId}/revoke`)
      .set('X-CSRF-Token', userA.csrfToken);
    expect(revokeRes.status).toBe(200);

    const postRevokeAttempts = await Promise.all([
      userB.agent.get(`/api/documents/${docId}/preview`),
      userB.agent.get(`/api/documents/${docId}/download`),
      userB.agent.get(`/api/documents/${docId}`),
    ]);
    for (const attempt of postRevokeAttempts) {
      expect(attempt.status).toBe(403);
    }

    // Also test concurrent audit writes (multiple parallel previews by owner) keep chain linear and valid
    const ownerPreviews = await Promise.all([
      userA.agent.get(`/api/documents/${docId}/preview`),
      userA.agent.get(`/api/documents/${docId}/preview`),
      userA.agent.get(`/api/documents/${docId}/preview`),
    ]);
    for (const p of ownerPreviews) {
      expect(p.status).toBe(200);
    }

    const chainCheck = await verifyAuditChain();
    expect(chainCheck.valid).toBe(true);
  });

  it('Hardening: Rejects spoofed magic bytes, dangerous extensions, and path traversal filenames', async () => {
    const fakePdf = Buffer.from('MZ\x90\x00ThisIsAnExecutableNotAPdf');
    const spoofRes = await userA.agent
      .post('/api/documents')
      .set('X-CSRF-Token', userA.csrfToken)
      .attach('file', fakePdf, { filename: 'malware.pdf', contentType: 'application/pdf' });
    expect(spoofRes.status).toBe(400);

    const htmlRes = await userA.agent
      .post('/api/documents')
      .set('X-CSRF-Token', userA.csrfToken)
      .attach('file', Buffer.from('<script>alert(1)</script>'), {
        filename: 'xss.html',
        contentType: 'text/html',
      });
    expect(htmlRes.status).toBe(400);

    const explicitDotsRes = await userA.agent
      .post('/api/documents')
      .set('X-CSRF-Token', userA.csrfToken)
      .attach('file', VALID_TXT_BUFFER, {
        filename: '..passwd.txt',
        contentType: 'text/plain',
      });
    expect(explicitDotsRes.status).toBe(400);

    const traversalRes = await userA.agent
      .post('/api/documents')
      .set('X-CSRF-Token', userA.csrfToken)
      .attach('file', VALID_TXT_BUFFER, {
        filename: '../../etc/passwd.txt',
        contentType: 'text/plain',
      });
    // Either rejected (400) or stripped to safe basename by multipart parser (never retains traversal)
    expect([201, 400]).toContain(traversalRes.status);
    if (traversalRes.status === 201) {
      expect(traversalRes.body.document.originalFileName).toBe('passwd.txt');
    }
  });

  it('Enhancement 1: SHA-256 storage integrity verification works for owner and blocks unauthorized user', async () => {
    const ownerVerify = await userA.agent.get(`/api/documents/${docAViewId}/verify-integrity`);
    expect(ownerVerify.status).toBe(200);
    expect(ownerVerify.body.integrity.verified).toBe(true);
    expect(ownerVerify.body.integrity.expectedSha256).toBe(sha256Hex(VALID_PDF_BUFFER.toString('utf8')));

    const unauthVerify = await userB.agent.get(`/api/documents/${docAPrivateId}/verify-integrity`);
    expect(unauthVerify.status).toBe(403);
  });

  it('Enhancement 2: Time-limited share expiration denies access automatically once expired', async () => {
    const pastExpiry = new Date(Date.now() - 10_000).toISOString();
    const badShare = await userA.agent
      .post(`/api/documents/${docAPrivateId}/shares`)
      .set('X-CSRF-Token', userA.csrfToken)
      .send({ recipientUserId: userB.user.id, permission: 'VIEW', expiresAt: pastExpiry });
    expect(badShare.status).toBe(400);

    const shortExpiry = new Date(Date.now() + 8000).toISOString();
    const okShare = await userA.agent
      .post(`/api/documents/${docAPrivateId}/shares`)
      .set('X-CSRF-Token', userA.csrfToken)
      .send({ recipientUserId: userB.user.id, permission: 'VIEW', expiresAt: shortExpiry });
    expect(okShare.status).toBe(201);

    const beforeExpiry = await userB.agent.get(`/api/documents/${docAPrivateId}/preview`);
    expect(beforeExpiry.status).toBe(200);

    await new Promise((r) => setTimeout(r, 8200));

    const afterExpiry = await userB.agent.get(`/api/documents/${docAPrivateId}/preview`);
    expect(afterExpiry.status).toBe(403);
  });

  it('Enhancement 3: Remote session revocation & cross-user session termination protection', async () => {
    const secondAgent = request.agent(app);
    const csrf = await getCsrf(secondAgent);
    const login2 = await secondAgent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrf)
      .send({ email: userA.user.email, password: strongPassword });
    expect(login2.status).toBe(200);
    const secondSessionId = login2.body.session.id as string;

    const listRes = await userA.agent.get('/api/auth/sessions');
    expect(listRes.status).toBe(200);
    expect((listRes.body.sessions as Array<{ id: string }>).some((s) => s.id === secondSessionId)).toBe(
      true
    );

    // User B cannot terminate User A's session
    const crossKill = await userB.agent
      .delete(`/api/auth/sessions/${secondSessionId}`)
      .set('X-CSRF-Token', userB.csrfToken);
    expect(crossKill.status).toBe(404);

    // User A terminates their second session
    const ownerKill = await userA.agent
      .delete(`/api/auth/sessions/${secondSessionId}`)
      .set('X-CSRF-Token', userA.csrfToken);
    expect(ownerKill.status).toBe(200);

    // Terminated session immediately fails authentication
    expect((await secondAgent.get('/api/documents')).status).toBe(401);
  });

  it('Enhancement 4: Admin account suspension revokes active sessions and blocks login; audit export is scoped', async () => {
    // Ordinary user cannot suspend another user
    const userAttempt = await userB.agent
      .post(`/api/admin/users/${userC.user.id}/suspend`)
      .set('X-CSRF-Token', userB.csrfToken);
    expect(userAttempt.status).toBe(403);

    // Admin suspends User C
    const suspendRes = await adminAgent
      .post(`/api/admin/users/${userC.user.id}/suspend`)
      .set('X-CSRF-Token', adminCsrf);
    expect(suspendRes.status).toBe(200);

    // User C's existing session was purged and is immediately rejected (401)
    expect((await userC.agent.get('/api/documents')).status).toBe(401);

    // User C cannot log in while suspended
    const loginAttempt = request.agent(app);
    const csrf1 = await getCsrf(loginAttempt);
    const blockedLogin = await loginAttempt
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrf1)
      .send({ email: userC.user.email, password: strongPassword });
    expect(blockedLogin.status).toBe(403);

    // Admin reactivates User C and User C can log in again
    const activateRes = await adminAgent
      .post(`/api/admin/users/${userC.user.id}/activate`)
      .set('X-CSRF-Token', adminCsrf);
    expect(activateRes.status).toBe(200);

    const reloginCsrf = await getCsrf(userC.agent);
    const reloginRes = await userC.agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', reloginCsrf)
      .send({ email: userC.user.email, password: strongPassword });
    expect(reloginRes.status).toBe(200);
    userC.csrfToken = reloginRes.body.csrfToken as string;

    // Scoped CSV audit export for User B never leaks User A's private document ID
    const exportRes = await userB.agent.get('/api/audit/export?format=csv');
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers['content-type']).toContain('text/csv');
    expect(exportRes.text).not.toContain(docAViewId);

    const chain = await verifyAuditChain();
    expect(chain.valid).toBe(true);
  });

  it('Enhancement 5: Bulk revoke-all is owner-only, revokes all active recipients immediately, and updates profile stats', async () => {
    const up = await userA.agent
      .post('/api/documents')
      .set('X-CSRF-Token', userA.csrfToken)
      .attach('file', VALID_TXT_BUFFER, { filename: 'bulk-lockdown.txt', contentType: 'text/plain' });
    expect(up.status).toBe(201);
    const docId = up.body.document.id as string;

    const s1 = await userA.agent
      .post(`/api/documents/${docId}/shares`)
      .set('X-CSRF-Token', userA.csrfToken)
      .send({ recipientUserId: userB.user.id, permission: 'VIEW' });
    const s2 = await userA.agent
      .post(`/api/documents/${docId}/shares`)
      .set('X-CSRF-Token', userA.csrfToken)
      .send({ recipientUserId: userC.user.id, permission: 'DOWNLOAD' });
    expect(s1.status).toBe(201);
    expect(s2.status).toBe(201);

    // Non-owner cannot trigger bulk revoke-all
    const unauthBulk = await userB.agent
      .post(`/api/documents/${docId}/shares/revoke-all`)
      .set('X-CSRF-Token', userB.csrfToken);
    expect(unauthBulk.status).toBe(403);

    // Owner triggers bulk revoke-all
    const ownerBulk = await userA.agent
      .post(`/api/documents/${docId}/shares/revoke-all`)
      .set('X-CSRF-Token', userA.csrfToken);
    expect(ownerBulk.status).toBe(200);
    expect(ownerBulk.body.revokedCount).toBe(2);

    // Both recipients immediately lose access
    expect((await userB.agent.get(`/api/documents/${docId}/preview`)).status).toBe(403);
    expect((await userC.agent.get(`/api/documents/${docId}/download`)).status).toBe(403);

    // Profile info endpoint returns rich user profile & stats
    const meRes = await userA.agent.get('/api/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.profileStats.ownedDocumentsCount).toBeGreaterThanOrEqual(1);
    expect(meRes.body.profileStats.lastLoginAt).toBeTruthy();

    const chain = await verifyAuditChain();
    expect(chain.valid).toBe(true);
  });
});
