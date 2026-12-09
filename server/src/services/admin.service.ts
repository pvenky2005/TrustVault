import { AuditAction } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';
import { recordAuditEvent, verifyAuditChain } from './audit.service.js';

export async function getAdminOverview() {
  const [totalUsers, totalDocuments, activeShares, totalAuditLogs, integrity] = await Promise.all([
    prisma.user.count(),
    prisma.document.count(),
    prisma.documentShare.count({ where: { revokedAt: null } }),
    prisma.auditLog.count(),
    verifyAuditChain(),
  ]);

  return {
    stats: {
      totalUsers,
      totalDocuments,
      activeShares,
      totalAuditLogs,
    },
    integrity,
  };
}

export async function listAllUsers(params: { page: number; limit: number }) {
  const skip = (params.page - 1) * params.limit;
  const [total, users] = await Promise.all([
    prisma.user.count(),
    prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      skip,
      take: params.limit,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
        _count: {
          select: {
            documents: true,
            receivedShares: { where: { revokedAt: null } },
          },
        },
      },
    }),
  ]);

  return {
    items: users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      isActive: u.isActive,
      createdAt: u.createdAt,
      documentCount: u._count.documents,
      receivedShareCount: u._count.receivedShares,
    })),
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}

export async function setUserActiveStatus(params: {
  adminId: string;
  targetUserId: string;
  isActive: boolean;
}) {
  if (params.adminId === params.targetUserId) {
    throw new BadRequestError('Administrators cannot suspend or modify their own active status');
  }

  const target = await prisma.user.findUnique({
    where: { id: params.targetUserId },
    select: { id: true, email: true, role: true, isActive: true },
  });

  if (!target) {
    throw new NotFoundError('Target user not found');
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id: target.id },
      data: { isActive: params.isActive },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
      },
    });

    if (!params.isActive) {
      await tx.session.deleteMany({
        where: { userId: target.id },
      });
    }

    await recordAuditEvent(tx, {
      actorId: params.adminId,
      action: params.isActive ? AuditAction.ACCOUNT_ACTIVATE : AuditAction.ACCOUNT_SUSPEND,
      documentId: null,
      metadata: {
        targetUserId: target.id,
        targetEmail: target.email,
        isActive: params.isActive,
      },
    });

    return updated;
  });
}

export async function listAllDocuments(params: { page: number; limit: number }) {
  const skip = (params.page - 1) * params.limit;
  const [total, docs] = await Promise.all([
    prisma.document.count(),
    prisma.document.findMany({
      orderBy: { createdAt: 'desc' },
      skip,
      take: params.limit,
      select: {
        id: true,
        originalFileName: true,
        mimeType: true,
        fileSize: true,
        createdAt: true,
        owner: {
          select: { id: true, name: true, email: true },
        },
        _count: {
          select: {
            shares: { where: { revokedAt: null } },
          },
        },
      },
    }),
  ]);

  return {
    items: docs.map((d) => ({
      id: d.id,
      originalFileName: d.originalFileName,
      mimeType: d.mimeType,
      fileSize: d.fileSize,
      createdAt: d.createdAt,
      owner: d.owner,
      activeShareCount: d._count.shares,
    })),
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}
