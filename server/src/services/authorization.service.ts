import {
  DocumentDoc,
  DocumentShareDoc,
  getCollections,
  isValidObjectId,
  Role,
  SharePermission,
  toObjectId,
} from '../config/db.js';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../utils/errors.js';

export type DocumentAccessAction = 'VIEW' | 'DOWNLOAD' | 'MANAGE';

export interface DocumentAuthorizationResult {
  document: DocumentDoc & {
    id: string;
    owner: { id: string; name: string; email: string };
  };
  accessType: 'OWNER' | 'ADMIN' | 'SHARED';
  effectivePermission: 'OWNER' | 'ADMIN' | 'VIEW' | 'DOWNLOAD';
  share: DocumentShareDoc | null;
}

/**
 * Centralized server-side authorization check.
 * Queries MongoDB directly on every request with zero permission caching,
 * using parallelized lookups for minimal latency.
 */
export async function authorizeDocumentAccess(
  userId: string,
  documentId: string,
  requiredPermission: DocumentAccessAction
): Promise<DocumentAuthorizationResult> {
  if (!userId || !isValidObjectId(userId)) {
    throw new UnauthorizedError('Authentication required');
  }

  if (!documentId || !isValidObjectId(documentId)) {
    throw new NotFoundError('Document not found');
  }

  const userOid = toObjectId(userId);
  const docOid = toObjectId(documentId);
  const cols = await getCollections();

  const [user, document, activeShare] = await Promise.all([
    cols.users.findOne({ _id: userOid }, { projection: { role: 1, isActive: 1 } }),
    cols.documents.findOne({ _id: docOid }),
    cols.documentShares.findOne({
      documentId: docOid,
      sharedWithUserId: userOid,
      revokedAt: null,
    }),
  ]);

  if (!user) {
    throw new UnauthorizedError('Authentication required');
  }

  if (!user.isActive) {
    throw new ForbiddenError('Account is suspended');
  }

  if (!document) {
    throw new NotFoundError('Document not found');
  }

  const owner = await cols.users.findOne(
    { _id: document.ownerId },
    { projection: { name: 1, email: 1 } }
  );

  const enrichedDocument = {
    ...document,
    id: document._id.toHexString(),
    owner: {
      id: document.ownerId.toHexString(),
      name: owner?.name ?? 'Unknown',
      email: owner?.email ?? 'unknown',
    },
  };

  if (document.ownerId.equals(userOid)) {
    return {
      document: enrichedDocument,
      accessType: 'OWNER',
      effectivePermission: 'OWNER',
      share: null,
    };
  }

  if (user.role === Role.ADMIN) {
    return {
      document: enrichedDocument,
      accessType: 'ADMIN',
      effectivePermission: 'ADMIN',
      share: null,
    };
  }

  if (requiredPermission === 'MANAGE') {
    throw new ForbiddenError('Only the document owner or an administrator can manage this document');
  }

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
    document: enrichedDocument,
    accessType: 'SHARED',
    effectivePermission: activeShare.permission,
    share: activeShare,
  };
}
