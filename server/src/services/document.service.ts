import crypto from 'node:crypto';
import { AuditAction, Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { sha256BufferHex, sha256StreamHex } from '../utils/crypto.js';
import { validateUploadedFile } from '../utils/fileValidation.js';
import { recordAuditEvent } from './audit.service.js';
import { authorizeDocumentAccess } from './authorization.service.js';
import { storageProvider } from './storage.service.js';

export async function uploadDocument(params: {
  ownerId: string;
  file: Express.Multer.File;
}) {
  const { safeOriginalName, extension, canonicalMimeType } = validateUploadedFile(params.file);

  const documentId = crypto.randomUUID();
  const storedFileName = `${crypto.randomUUID()}${extension}`;
  const storageKey = `documents/${crypto.randomUUID()}${extension}`;
  const contentSha256 = sha256BufferHex(params.file.buffer);

  await storageProvider.putObject({
    key: storageKey,
    body: params.file.buffer,
    contentType: canonicalMimeType,
  });

  try {
    const document = await prisma.$transaction(async (tx) => {
      const created = await tx.document.create({
        data: {
          id: documentId,
          ownerId: params.ownerId,
          originalFileName: safeOriginalName,
          storedFileName,
          mimeType: canonicalMimeType,
          fileSize: params.file.size,
          storageKey,
          contentSha256,
        },
      });

      await recordAuditEvent(tx, {
        actorId: params.ownerId,
        action: AuditAction.UPLOAD,
        documentId: created.id,
        metadata: {
          originalFileName: created.originalFileName,
          mimeType: created.mimeType,
          fileSize: created.fileSize,
          contentSha256: created.contentSha256,
        },
      });

      return created;
    });

    return {
      id: document.id,
      ownerId: document.ownerId,
      originalFileName: document.originalFileName,
      mimeType: document.mimeType,
      fileSize: document.fileSize,
      contentSha256: document.contentSha256,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
    };
  } catch (err) {
    // Compensating cleanup so failed DB writes never leave orphaned private objects
    await storageProvider.deleteObject(storageKey).catch(() => undefined);
    throw err;
  }
}

export async function listOwnedDocuments(params: {
  userId: string;
  search?: string;
  page: number;
  limit: number;
}) {
  const { userId, search, page, limit } = params;
  const skip = (page - 1) * limit;

  const where: Prisma.DocumentWhereInput = {
    ownerId: userId,
    ...(search
      ? {
          originalFileName: {
            contains: search,
            mode: 'insensitive',
          },
        }
      : {}),
  };

  const [total, documents] = await Promise.all([
    prisma.document.count({ where }),
    prisma.document.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
      include: {
        shares: {
          where: {
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          },
          select: {
            id: true,
            permission: true,
            expiresAt: true,
            sharedWithUser: {
              select: { id: true, name: true, email: true },
            },
          },
        },
      },
    }),
  ]);

  return {
    items: documents.map((doc) => ({
      id: doc.id,
      originalFileName: doc.originalFileName,
      mimeType: doc.mimeType,
      fileSize: doc.fileSize,
      contentSha256: doc.contentSha256,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      activeShareCount: doc.shares.length,
      activeShares: doc.shares,
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function listSharedWithMe(params: {
  userId: string;
  search?: string;
  page: number;
  limit: number;
}) {
  const { userId, search, page, limit } = params;
  const skip = (page - 1) * limit;

  const now = new Date();
  const where: Prisma.DocumentShareWhereInput = {
    sharedWithUserId: userId,
    revokedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    ...(search
      ? {
          document: {
            originalFileName: {
              contains: search,
              mode: 'insensitive',
            },
          },
        }
      : {}),
  };

  const [total, shares] = await Promise.all([
    prisma.documentShare.count({ where }),
    prisma.documentShare.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
      include: {
        document: {
          select: {
            id: true,
            originalFileName: true,
            mimeType: true,
            fileSize: true,
            contentSha256: true,
            createdAt: true,
          },
        },
        owner: {
          select: { id: true, name: true, email: true },
        },
      },
    }),
  ]);

  return {
    items: shares.map((share) => ({
      shareId: share.id,
      permission: share.permission,
      sharedAt: share.createdAt,
      expiresAt: share.expiresAt,
      owner: share.owner,
      document: share.document,
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getDocumentDetails(params: { userId: string; documentId: string }) {
  const authz = await authorizeDocumentAccess(params.userId, params.documentId, 'VIEW');
  const { document, accessType, effectivePermission } = authz;

  const isManager = accessType === 'OWNER' || accessType === 'ADMIN';

  const activeShares = isManager
    ? await prisma.documentShare.findMany({
        where: {
          documentId: document.id,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          permission: true,
          createdAt: true,
          expiresAt: true,
          sharedWithUser: {
            select: { id: true, name: true, email: true },
          },
        },
      })
    : undefined;

  return {
    id: document.id,
    originalFileName: document.originalFileName,
    mimeType: document.mimeType,
    fileSize: document.fileSize,
    contentSha256: document.contentSha256,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
    owner: document.owner,
    accessType,
    effectivePermission,
    expiresAt: authz.share?.expiresAt ?? null,
    canPreview: true,
    canDownload:
      effectivePermission === 'OWNER' ||
      effectivePermission === 'ADMIN' ||
      effectivePermission === 'DOWNLOAD',
    canManage: isManager,
    ...(activeShares ? { activeShares } : {}),
  };
}

export async function verifyDocumentStorageIntegrity(params: {
  userId: string;
  documentId: string;
}) {
  const authz = await authorizeDocumentAccess(params.userId, params.documentId, 'VIEW');
  const { document } = authz;

  const stream = await storageProvider.getObjectStream(document.storageKey);
  const actualSha256 = await sha256StreamHex(stream);

  return {
    documentId: document.id,
    expectedSha256: document.contentSha256,
    actualSha256,
    verified: actualSha256 === document.contentSha256,
    verifiedAt: new Date().toISOString(),
  };
}

export async function streamAuthorizedDocument(params: {
  userId: string;
  documentId: string;
  mode: 'preview' | 'download';
}) {
  const requiredAction = params.mode === 'preview' ? 'VIEW' : 'DOWNLOAD';
  const authz = await authorizeDocumentAccess(params.userId, params.documentId, requiredAction);
  const { document, accessType, effectivePermission } = authz;

  const stream = await storageProvider.getObjectStream(document.storageKey);

  await prisma.$transaction(async (tx) => {
    await recordAuditEvent(tx, {
      actorId: params.userId,
      action: params.mode === 'preview' ? AuditAction.VIEW : AuditAction.DOWNLOAD,
      documentId: document.id,
      metadata: {
        originalFileName: document.originalFileName,
        accessType,
        effectivePermission,
      },
    });
  });

  return {
    document: {
      id: document.id,
      originalFileName: document.originalFileName,
      mimeType: document.mimeType,
      fileSize: document.fileSize,
    },
    stream,
  };
}

export async function deleteDocument(params: { userId: string; documentId: string }) {
  const authz = await authorizeDocumentAccess(params.userId, params.documentId, 'MANAGE');
  const { document, accessType } = authz;

  await prisma.$transaction(async (tx) => {
    await recordAuditEvent(tx, {
      actorId: params.userId,
      action: AuditAction.DELETE,
      documentId: document.id,
      metadata: {
        originalFileName: document.originalFileName,
        ownerId: document.ownerId,
        deletedByRole: accessType,
      },
    });

    await tx.document.delete({
      where: { id: document.id },
    });
  });

  await storageProvider.deleteObject(document.storageKey).catch((err) => {
    console.error('Failed to delete private storage object after DB commit:', err);
  });
}

export async function getUserDashboardSummary(userId: string) {
  const now = new Date();
  const activeShareFilter = {
    revokedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
  };

  const [
    totalOwned,
    sharedWithOthersDocs,
    sharedWithMeCount,
    recentOwnedDocs,
    recentSharedDocs,
  ] = await Promise.all([
    prisma.document.count({ where: { ownerId: userId } }),
    prisma.documentShare.findMany({
      where: { ownerId: userId, ...activeShareFilter },
      distinct: ['documentId'],
      select: { documentId: true },
    }),
    prisma.documentShare.count({
      where: { sharedWithUserId: userId, ...activeShareFilter },
    }),
    prisma.document.findMany({
      where: { ownerId: userId },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        originalFileName: true,
        mimeType: true,
        fileSize: true,
        createdAt: true,
        _count: {
          select: {
            shares: { where: activeShareFilter },
          },
        },
      },
    }),
    prisma.documentShare.findMany({
      where: { sharedWithUserId: userId, ...activeShareFilter },
      orderBy: { createdAt: 'desc' },
      take: 5,
      include: {
        document: {
          select: {
            id: true,
            originalFileName: true,
            mimeType: true,
            fileSize: true,
          },
        },
        owner: {
          select: { id: true, name: true, email: true },
        },
      },
    }),
  ]);

  return {
    stats: {
      totalOwned,
      sharedWithOthers: sharedWithOthersDocs.length,
      sharedWithMe: sharedWithMeCount,
    },
    recentOwnedDocs: recentOwnedDocs.map((d) => ({
      id: d.id,
      originalFileName: d.originalFileName,
      mimeType: d.mimeType,
      fileSize: d.fileSize,
      createdAt: d.createdAt,
      activeShareCount: d._count.shares,
    })),
    recentSharedDocs: recentSharedDocs.map((s) => ({
      shareId: s.id,
      permission: s.permission,
      sharedAt: s.createdAt,
      owner: s.owner,
      document: s.document,
    })),
  };
}
