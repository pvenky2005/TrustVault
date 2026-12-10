import { AuditAction, Role } from '@prisma/client';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import {
  deriveSessionCsrfToken,
  generateRandomToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../utils/crypto.js';
import { ConflictError, ForbiddenError, NotFoundError, UnauthorizedError } from '../utils/errors.js';
import { recordAuditEvent } from './audit.service.js';

// Precomputed Argon2id hash used to equalize timing when an email is not found
const DUMMY_ARGON2_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$c29tZXNhbHRmb3J0aW1pbmc$AAAAAAAAAAAAAAAAAAAAAA';

export async function registerUser(input: { name: string; email: string; password: string }) {
  const email = input.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) {
    throw new ConflictError('An account with this email already exists', 'EMAIL_EXISTS');
  }

  const passwordHash = await hashPassword(input.password);

  // Public registration ALWAYS assigns Role.USER regardless of any external input.
  const user = await prisma.user.create({
    data: {
      name: input.name.trim(),
      email,
      passwordHash,
      role: Role.USER,
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      createdAt: true,
    },
  });

  return user;
}

export async function loginUser(input: {
  email: string;
  password: string;
  previousToken?: string;
  ipAddress?: string;
  userAgent?: string;
}) {
  const email = input.email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });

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
  const expiresAt = new Date(Date.now() + ttlMs);

  const session = await prisma.$transaction(async (tx) => {
    // Prevent session fixation by invalidating any prior session cookie
    if (input.previousToken) {
      await tx.session.deleteMany({
        where: { tokenHash: sha256Hex(input.previousToken) },
      });
    }

    const createdSession = await tx.session.create({
      data: {
        userId: user.id,
        tokenHash,
        csrfSecret,
        data: { loginAt: new Date().toISOString() },
        ipAddress: input.ipAddress?.slice(0, 64) ?? null,
        userAgent: input.userAgent?.slice(0, 256) ?? null,
        expiresAt,
      },
    });

    await recordAuditEvent(tx, {
      actorId: user.id,
      action: AuditAction.LOGIN,
      documentId: null,
      metadata: {
        email: user.email,
        role: user.role,
        ipAddress: input.ipAddress ?? 'unknown',
      },
    });

    return createdSession;
  });

  const csrfToken = deriveSessionCsrfToken(session.id, session.csrfSecret);

  return {
    rawSessionToken,
    ttlMs,
    csrfToken,
    session: {
      id: session.id,
      expiresAt: session.expiresAt,
      createdAt: session.createdAt,
    },
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      createdAt: user.createdAt,
    },
  };
}

export async function logoutSession(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  await prisma.session.deleteMany({
    where: { tokenHash: sha256Hex(rawToken) },
  });
}

export async function updateUserProfile(userId: string, name: string) {
  return prisma.user.update({
    where: { id: userId },
    data: { name: name.trim() },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      createdAt: true,
      updatedAt: true,
    },
  });
}

export async function changeUserPassword(params: {
  userId: string;
  currentSessionId: string;
  currentPassword: string;
  newPassword: string;
}) {
  const user = await prisma.user.findUnique({ where: { id: params.userId } });
  if (!user) {
    throw new UnauthorizedError('User not found');
  }

  const valid = await verifyPassword(user.passwordHash, params.currentPassword);
  if (!valid) {
    throw new UnauthorizedError('Current password is incorrect', 'INVALID_CREDENTIALS');
  }

  const newHash = await hashPassword(params.newPassword);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash: newHash },
    });

    // Invalidate other sessions so stolen sessions cannot persist after password change
    await tx.session.deleteMany({
      where: {
        userId: user.id,
        id: { not: params.currentSessionId },
      },
    });
  });
}

export async function listActiveSessions(userId: string, currentSessionId: string) {
  const sessions = await prisma.session.findMany({
    where: {
      userId,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      ipAddress: true,
      userAgent: true,
      createdAt: true,
      expiresAt: true,
    },
  });

  return sessions.map((s) => ({
    ...s,
    isCurrent: s.id === currentSessionId,
  }));
}

export async function revokeSessionById(userId: string, sessionId: string) {
  const result = await prisma.session.deleteMany({
    where: {
      id: sessionId,
      userId,
    },
  });

  if (result.count === 0) {
    throw new NotFoundError('Session not found');
  }
}

export async function revokeOtherSessions(userId: string, currentSessionId: string) {
  const result = await prisma.session.deleteMany({
    where: {
      userId,
      id: { not: currentSessionId },
    },
  });
  return { revokedCount: result.count };
}

export async function getAccountProfileSummary(userId: string) {
  const now = new Date();
  const activeShareFilter = {
    revokedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
  };

  const [
    user,
    activeSessionsCount,
    ownedDocumentsCount,
    activeSharesGrantedCount,
    receivedSharesCount,
    lastLoginAudit,
  ] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.session.count({
      where: { userId, expiresAt: { gt: now } },
    }),
    prisma.document.count({ where: { ownerId: userId } }),
    prisma.documentShare.count({ where: { ownerId: userId, ...activeShareFilter } }),
    prisma.documentShare.count({ where: { sharedWithUserId: userId, ...activeShareFilter } }),
    prisma.auditLog.findFirst({
      where: { actorId: userId, action: AuditAction.LOGIN },
      orderBy: { sequence: 'desc' },
      select: { timestamp: true, metadata: true },
    }),
  ]);

  const lastLoginMeta = lastLoginAudit?.metadata as Record<string, unknown> | null;

  return {
    user,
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
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true } });
  if (existing) {
    if (existing.role !== Role.ADMIN) {
      await prisma.user.update({
        where: { id: existing.id },
        data: { role: Role.ADMIN },
      });
    }
    return;
  }

  const passwordHash = await hashPassword(env.ADMIN_PASSWORD);
  await prisma.user.create({
    data: {
      name: env.ADMIN_NAME ?? 'VaultSecure Security Admin',
      email,
      passwordHash,
      role: Role.ADMIN,
    },
  });
}
