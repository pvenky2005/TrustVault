import { Document, DocumentShare, Role, SharePermission } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../utils/errors.js';

export type DocumentAccessAction = 'VIEW' | 'DOWNLOAD' | 'MANAGE';

export interface DocumentAuthorizationResult {
  document: Document & {
    owner: { id: string; name: string; email: string };
  };
  accessType: 'OWNER' | 'ADMIN' | 'SHARED';
  effectivePermission: 'OWNER' | 'ADMIN' | 'VIEW' | 'DOWNLOAD';
  share: DocumentShare | null;
}

const uuidSchema = z.string().uuid();

/**
 * Centralized server-side authorization check.
 * Queries PostgreSQL directly on every request with zero permission caching,
 * using parallelized lookup + single share join for minimal latency.
 */
export async function authorizeDocumentAccess(
  userId: string,
  documentId: string,
  requiredPermission: DocumentAccessAction
): Promise<DocumentAuthorizationResult> {
  if (!userId || !uuidSchema.safeParse(userId).success) {
    throw new UnauthorizedError('Authentication required');
  }

  if (!documentId || !uuidSchema.safeParse(documentId).success) {
    throw new NotFoundError('Document not found');
  }

  const [user, documentWithShare] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, isActive: true },
    }),
    prisma.document.findUnique({
      where: { id: documentId },
      include: {
        owner: {
          select: { id: true, name: true, email: true },
        },
        shares: {
          where: {
            sharedWithUserId: userId,
            revokedAt: null,
          },
          take: 1,
        },
      },
    }),
  ]);

  if (!user) {
    throw new UnauthorizedError('Authentication required');
  }

  if (!user.isActive) {
    throw new ForbiddenError('Account is suspended');
  }

  if (!documentWithShare) {
    throw new NotFoundError('Document not found');
  }

  const { shares, ...document } = documentWithShare;

  if (document.ownerId === user.id) {
    return {
      document,
      accessType: 'OWNER',
      effectivePermission: 'OWNER',
      share: null,
    };
  }

  if (user.role === Role.ADMIN) {
    return {
      document,
      accessType: 'ADMIN',
      effectivePermission: 'ADMIN',
      share: null,
    };
  }

  if (requiredPermission === 'MANAGE') {
    throw new ForbiddenError('Only the document owner or an administrator can manage this document');
  }

  const activeShare = shares[0] ?? null;

  if (!activeShare) {
    throw new ForbiddenError('You do not have permission to access this document');
  }

  if (activeShare.expiresAt && activeShare.expiresAt.getTime() <= Date.now()) {
    throw new ForbiddenError('Your share access has expired');
  }

  if (requiredPermission === 'DOWNLOAD' && activeShare.permission !== SharePermission.DOWNLOAD) {
    throw new ForbiddenError('Your VIEW permission does not allow downloading this document');
  }

  return {
    document,
    accessType: 'SHARED',
    effectivePermission: activeShare.permission,
    share: activeShare,
  };
}
