import { AuditAction, SharePermission } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { BadRequestError, ConflictError, NotFoundError } from '../utils/errors.js';
import { recordAuditEvent } from './audit.service.js';
import { authorizeDocumentAccess } from './authorization.service.js';

export async function searchUsersByEmail(params: { requesterId: string; query: string }) {
  const q = params.query.trim().toLowerCase();
  if (q.length < 2) {
    return [];
  }

  return prisma.user.findMany({
    where: {
      id: { not: params.requesterId },
      isActive: true,
      email: { contains: q, mode: 'insensitive' },
    },
    take: 10,
    orderBy: { email: 'asc' },
    select: {
      id: true,
      name: true,
      email: true,
    },
  });
}

export async function listDocumentShares(params: { userId: string; documentId: string }) {
  await authorizeDocumentAccess(params.userId, params.documentId, 'MANAGE');

  const shares = await prisma.documentShare.findMany({
    where: { documentId: params.documentId },
    orderBy: { createdAt: 'desc' },
    include: {
      sharedWithUser: {
        select: { id: true, name: true, email: true },
      },
    },
  });

  return shares.map((s) => ({
    id: s.id,
    documentId: s.documentId,
    permission: s.permission,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    revokedAt: s.revokedAt,
    sharedWithUser: s.sharedWithUser,
  }));
}

function parseFutureExpiration(expiresAt?: string | null): Date | null {
  if (!expiresAt) return null;
  const parsed = new Date(expiresAt);
  if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
    throw new BadRequestError('Share expiration timestamp must be in the future');
  }
  return parsed;
}

export async function shareDocument(params: {
  actorId: string;
  documentId: string;
  recipientUserId: string;
  permission: SharePermission;
  expiresAt?: string | null;
}) {
  const authz = await authorizeDocumentAccess(params.actorId, params.documentId, 'MANAGE');
  const { document } = authz;
  const expiresAtDate = parseFutureExpiration(params.expiresAt);

  const recipient = await prisma.user.findUnique({
    where: { id: params.recipientUserId },
    select: { id: true, name: true, email: true, isActive: true },
  });

  if (!recipient) {
    throw new NotFoundError('Recipient user not found');
  }

  if (!recipient.isActive) {
    throw new BadRequestError('Cannot share a document with a suspended account');
  }

  if (recipient.id === document.ownerId) {
    throw new BadRequestError('Cannot share a document with its owner');
  }

  const share = await prisma.$transaction(async (tx) => {
    const existingActive = await tx.documentShare.findFirst({
      where: {
        documentId: document.id,
        sharedWithUserId: recipient.id,
        revokedAt: null,
      },
    });

    if (existingActive) {
      if (!existingActive.expiresAt || existingActive.expiresAt.getTime() > Date.now()) {
        throw new ConflictError('This document is already actively shared with that user');
      }
      await tx.documentShare.update({
        where: { id: existingActive.id },
        data: { revokedAt: existingActive.expiresAt },
      });
    }

    const created = await tx.documentShare.create({
      data: {
        documentId: document.id,
        ownerId: document.ownerId,
        sharedWithUserId: recipient.id,
        permission: params.permission,
        expiresAt: expiresAtDate,
      },
      include: {
        sharedWithUser: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: params.actorId,
      action: AuditAction.SHARE,
      documentId: document.id,
      metadata: {
        originalFileName: document.originalFileName,
        shareId: created.id,
        recipientUserId: recipient.id,
        recipientEmail: recipient.email,
        permission: params.permission,
        expiresAt: expiresAtDate ? expiresAtDate.toISOString() : null,
      },
    });

    return created;
  });

  return {
    id: share.id,
    documentId: share.documentId,
    permission: share.permission,
    createdAt: share.createdAt,
    expiresAt: share.expiresAt,
    revokedAt: share.revokedAt,
    sharedWithUser: share.sharedWithUser,
  };
}

export async function updateSharePermission(params: {
  actorId: string;
  documentId: string;
  shareId: string;
  permission: SharePermission;
  expiresAt?: string | null;
}) {
  const authz = await authorizeDocumentAccess(params.actorId, params.documentId, 'MANAGE');
  const { document } = authz;
  const hasExpiresAt = params.expiresAt !== undefined;
  const expiresAtDate = hasExpiresAt ? parseFutureExpiration(params.expiresAt) : undefined;

  return prisma.$transaction(async (tx) => {
    const share = await tx.documentShare.findFirst({
      where: {
        id: params.shareId,
        documentId: document.id,
        revokedAt: null,
      },
      include: {
        sharedWithUser: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    if (!share) {
      throw new NotFoundError('Active share record not found');
    }

    const updated = await tx.documentShare.update({
      where: { id: share.id },
      data: {
        permission: params.permission,
        ...(hasExpiresAt ? { expiresAt: expiresAtDate } : {}),
      },
      include: {
        sharedWithUser: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: params.actorId,
      action: AuditAction.SHARE,
      documentId: document.id,
      metadata: {
        originalFileName: document.originalFileName,
        shareId: share.id,
        recipientUserId: share.sharedWithUserId,
        recipientEmail: share.sharedWithUser.email,
        previousPermission: share.permission,
        newPermission: params.permission,
        expiresAt: updated.expiresAt ? updated.expiresAt.toISOString() : null,
        operation: 'PERMISSION_UPDATE',
      },
    });

    return {
      id: updated.id,
      documentId: updated.documentId,
      permission: updated.permission,
      createdAt: updated.createdAt,
      expiresAt: updated.expiresAt,
      revokedAt: updated.revokedAt,
      sharedWithUser: updated.sharedWithUser,
    };
  });
}

export async function revokeDocumentShare(params: {
  actorId: string;
  documentId: string;
  shareId: string;
}) {
  const authz = await authorizeDocumentAccess(params.actorId, params.documentId, 'MANAGE');
  const { document } = authz;

  return prisma.$transaction(async (tx) => {
    const share = await tx.documentShare.findFirst({
      where: {
        id: params.shareId,
        documentId: document.id,
      },
      include: {
        sharedWithUser: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    if (!share) {
      throw new NotFoundError('Share record not found');
    }

    if (share.revokedAt !== null) {
      throw new ConflictError('Access for this share has already been revoked');
    }

    const revoked = await tx.documentShare.update({
      where: { id: share.id },
      data: { revokedAt: new Date() },
      include: {
        sharedWithUser: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: params.actorId,
      action: AuditAction.REVOKE,
      documentId: document.id,
      metadata: {
        originalFileName: document.originalFileName,
        shareId: share.id,
        recipientUserId: share.sharedWithUserId,
        recipientEmail: share.sharedWithUser.email,
        previousPermission: share.permission,
      },
    });

    return {
      id: revoked.id,
      documentId: revoked.documentId,
      permission: revoked.permission,
      createdAt: revoked.createdAt,
      expiresAt: revoked.expiresAt,
      revokedAt: revoked.revokedAt,
      sharedWithUser: revoked.sharedWithUser,
    };
  });
}

export async function revokeAllDocumentShares(params: {
  actorId: string;
  documentId: string;
}) {
  const authz = await authorizeDocumentAccess(params.actorId, params.documentId, 'MANAGE');
  const { document } = authz;

  return prisma.$transaction(async (tx) => {
    const activeShares = await tx.documentShare.findMany({
      where: {
        documentId: document.id,
        revokedAt: null,
      },
      include: {
        sharedWithUser: {
          select: { id: true, email: true },
        },
      },
    });

    if (activeShares.length === 0) {
      return { revokedCount: 0 };
    }

    const revokedAt = new Date();
    await tx.documentShare.updateMany({
      where: {
        id: { in: activeShares.map((s) => s.id) },
        revokedAt: null,
      },
      data: { revokedAt },
    });

    for (const share of activeShares) {
      await recordAuditEvent(tx, {
        actorId: params.actorId,
        action: AuditAction.REVOKE,
        documentId: document.id,
        metadata: {
          originalFileName: document.originalFileName,
          shareId: share.id,
          recipientUserId: share.sharedWithUserId,
          recipientEmail: share.sharedWithUser.email,
          previousPermission: share.permission,
          bulkRevoke: true,
        },
      });
    }

    return { revokedCount: activeShares.length };
  });
}
