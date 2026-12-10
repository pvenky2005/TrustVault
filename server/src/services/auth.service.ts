import { ObjectId } from 'mongodb';
import {
  AuditAction,
  getCollections,
  isValidObjectId,
  Role,
  runTransaction,
  toObjectId,
} from '../config/db.js';
import { env } from '../config/env.js';
import {
  deriveSessionCsrfToken,
  generateRandomToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../utils/crypto.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../utils/errors.js';
import { recordAuditEvent } from './audit.service.js';

const DUMMY_ARGON2_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$c29tZXNhbHRmb3J0aW1pbmc$AAAAAAAAAAAAAAAAAAAAAA';

export async function registerUser(input: { name: string; email: string; password: string }) {
  const email = input.email.trim().toLowerCase();
  const cols = await getCollections();
  const existing = await cols.users.findOne({ email }, { projection: { _id: 1 } });
  if (existing) {
    throw new ConflictError('An account with this email already exists', 'EMAIL_EXISTS');
  }

  const passwordHash = await hashPassword(input.password);
  const now = new Date();
  const doc = {
    _id: new ObjectId(),
    name: input.name.trim(),
    email,
    passwordHash,
    role: Role.USER,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await cols.users.insertOne(doc);
  } catch (err) {
    if ((err as { code?: number })?.code === 11000) {
      throw new ConflictError('An account with this email already exists', 'EMAIL_EXISTS');
    }
    throw err;
  }

  return {
    id: doc._id.toHexString(),
    name: doc.name,
    email: doc.email,
    role: doc.role,
    createdAt: doc.createdAt,
  };
}

export async function loginUser(input: {
  email: string;
  password: string;
  previousToken?: string;
  ipAddress?: string;
  userAgent?: string;
}) {
  const email = input.email.trim().toLowerCase();
  const cols = await getCollections();
  const user = await cols.users.findOne({ email });

  if (!user) {
    await verifyPassword(DUMMY_ARGON2_HASH, input.password);
    throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const valid = await verifyPassword(user.passwordHash, input.password);
  if (!valid) {
    throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  if (!user.isActive) {
    throw new ForbiddenError('Account is suspended. Contact an administrator.', 'ACCOUNT_SUSPENDED');
  }

  const rawSessionToken = generateRandomToken(32);
  const tokenHash = sha256Hex(rawSessionToken);
  const csrfSecret = generateRandomToken(32);
  const ttlMs = env.SESSION_TTL_HOURS * 60 * 60 * 1000;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);

  const createdSession = await runTransaction(async (txSession) => {
    if (input.previousToken) {
      await cols.sessions.deleteMany(
        { tokenHash: sha256Hex(input.previousToken) },
        { session: txSession }
      );
    }

    const sessionDoc = {
      _id: new ObjectId(),
      userId: user._id,
      tokenHash,
      csrfSecret,
      data: { loginAt: now.toISOString() },
      ipAddress: input.ipAddress?.slice(0, 64) ?? null,
      userAgent: input.userAgent?.slice(0, 256) ?? null,
      expiresAt,
      createdAt: now,
      updatedAt: now,
    };

    await cols.sessions.insertOne(sessionDoc, { session: txSession });

    await recordAuditEvent(txSession, {
      actorId: user._id.toHexString(),
      action: AuditAction.LOGIN,
      documentId: null,
      metadata: {
        email: user.email,
        role: user.role,
        ipAddress: input.ipAddress ?? 'unknown',
      },
    });

    return sessionDoc;
  });

  const sessionId = createdSession._id.toHexString();
  const csrfToken = deriveSessionCsrfToken(sessionId, createdSession.csrfSecret);

  return {
    rawSessionToken,
    ttlMs,
    csrfToken,
    session: {
      id: sessionId,
      expiresAt: createdSession.expiresAt,
      createdAt: createdSession.createdAt,
    },
    user: {
      id: user._id.toHexString(),
      name: user.name,
      email: user.email,
      role: user.role,
      createdAt: user.createdAt,
    },
  };
}

export async function logoutSession(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  const cols = await getCollections();
  await cols.sessions.deleteMany({ tokenHash: sha256Hex(rawToken) });
}

export async function updateUserProfile(userId: string, name: string) {
  const cols = await getCollections();
  const updated = await cols.users.findOneAndUpdate(
    { _id: toObjectId(userId) },
    { $set: { name: name.trim(), updatedAt: new Date() } },
    {
      returnDocument: 'after',
      projection: { name: 1, email: 1, role: 1, createdAt: 1, updatedAt: 1 },
    }
  );
  if (!updated) throw new UnauthorizedError('User not found');
  return {
    id: updated._id.toHexString(),
    name: updated.name,
    email: updated.email,
    role: updated.role,
    createdAt: updated.createdAt,
    updatedAt: updated.updatedAt,
  };
}

export async function changeUserPassword(params: {
  userId: string;
  currentSessionId: string;
  currentPassword: string;
  newPassword: string;
}) {
  const cols = await getCollections();
  const userOid = toObjectId(params.userId);
  const user = await cols.users.findOne({ _id: userOid });
  if (!user) {
    throw new UnauthorizedError('User not found');
  }

  const valid = await verifyPassword(user.passwordHash, params.currentPassword);
  if (!valid) {
    throw new UnauthorizedError('Current password is incorrect', 'INVALID_CREDENTIALS');
  }

  const newHash = await hashPassword(params.newPassword);

  await runTransaction(async (txSession) => {
    await cols.users.updateOne(
      { _id: userOid },
      { $set: { passwordHash: newHash, updatedAt: new Date() } },
      { session: txSession }
    );

    await cols.sessions.deleteMany(
      { userId: userOid, _id: { $ne: toObjectId(params.currentSessionId) } },
      { session: txSession }
    );
  });
}

export async function listActiveSessions(userId: string, currentSessionId: string) {
  const cols = await getCollections();
  const sessions = await cols.sessions
    .find(
      { userId: toObjectId(userId), expiresAt: { $gt: new Date() } },
      { projection: { ipAddress: 1, userAgent: 1, createdAt: 1, expiresAt: 1 } }
    )
    .sort({ createdAt: -1 })
    .toArray();

  return sessions.map((s) => ({
    id: s._id.toHexString(),
    ipAddress: s.ipAddress,
    userAgent: s.userAgent,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    isCurrent: s._id.toHexString() === currentSessionId,
  }));
}

export async function revokeSessionById(userId: string, sessionId: string) {
  if (!isValidObjectId(sessionId)) {
    throw new NotFoundError('Session not found');
  }
  const cols = await getCollections();
  const result = await cols.sessions.deleteOne({
    _id: toObjectId(sessionId),
    userId: toObjectId(userId),
  });

  if (result.deletedCount === 0) {
    throw new NotFoundError('Session not found');
  }
}

export async function revokeOtherSessions(userId: string, currentSessionId: string) {
  const cols = await getCollections();
  const result = await cols.sessions.deleteMany({
    userId: toObjectId(userId),
    _id: { $ne: toObjectId(currentSessionId) },
  });
  return { revokedCount: result.deletedCount };
}

export async function getAccountProfileSummary(userId: string) {
  const now = new Date();
  const userOid = toObjectId(userId);
  const cols = await getCollections();

  const activeShareFilter = {
    revokedAt: null,
    $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
  };

  const [
    user,
    activeSessionsCount,
    ownedDocumentsCount,
    activeSharesGrantedCount,
    receivedSharesCount,
    lastLoginAudit,
  ] = await Promise.all([
    cols.users.findOne(
      { _id: userOid },
      {
        projection: {
          name: 1,
          email: 1,
          role: 1,
          isActive: 1,
          createdAt: 1,
          updatedAt: 1,
        },
      }
    ),
    cols.sessions.countDocuments({ userId: userOid, expiresAt: { $gt: now } }),
    cols.documents.countDocuments({ ownerId: userOid }),
    cols.documentShares.countDocuments({ ownerId: userOid, ...activeShareFilter }),
    cols.documentShares.countDocuments({ sharedWithUserId: userOid, ...activeShareFilter }),
    cols.auditLogs.findOne(
      { actorId: userOid, action: AuditAction.LOGIN },
      { sort: { sequence: -1 }, projection: { timestamp: 1, metadata: 1 } }
    ),
  ]);

  const lastLoginMeta = lastLoginAudit?.metadata as Record<string, unknown> | undefined;

  return {
    user: user
      ? {
          id: user._id.toHexString(),
          name: user.name,
          email: user.email,
          role: user.role,
          isActive: user.isActive,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        }
      : null,
    activeSessionsCount,
    profileStats: {
      ownedDocumentsCount,
      activeSharesGrantedCount,
      receivedSharesCount,
      lastLoginAt: lastLoginAudit?.timestamp?.toISOString() ?? null,
      lastLoginIp:
        typeof lastLoginMeta?.ipAddress === 'string' ? lastLoginMeta.ipAddress : null,
    },
  };
}

export async function ensureBootstrapAdmin(): Promise<void> {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) return;
  const email = env.ADMIN_EMAIL.trim().toLowerCase();
  const cols = await getCollections();
  const existing = await cols.users.findOne({ email }, { projection: { role: 1 } });

  if (existing) {
    if (existing.role !== Role.ADMIN) {
      await cols.users.updateOne(
        { _id: existing._id },
        { $set: { role: Role.ADMIN, updatedAt: new Date() } }
      );
    }
    return;
  }

  const passwordHash = await hashPassword(env.ADMIN_PASSWORD);
  const now = new Date();
  await cols.users.insertOne({
    _id: new ObjectId(),
    name: env.ADMIN_NAME ?? 'VaultSecure Security Admin',
    email,
    passwordHash,
    role: Role.ADMIN,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
}
