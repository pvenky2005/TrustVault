import crypto from 'node:crypto';
import { Filter, ObjectId } from 'mongodb';
import {
  AuditAction,
  DocumentDoc,
  DocumentShareDoc,
  getCollections,
  runTransaction,
  toObjectId,
} from '../config/db.js';
import { sha256BufferHex, sha256StreamHex } from '../utils/crypto.js';
import { validateUploadedFile } from '../utils/fileValidation.js';
import { recordAuditEvent } from './audit.service.js';
import { authorizeDocumentAccess } from './authorization.service.js';
import { storageProvider } from './storage.service.js';

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function uploadDocument(params: {
  ownerId: string;
  file: Express.Multer.File;
}) {
  const { safeOriginalName, extension, canonicalMimeType } = validateUploadedFile(params.file);

  const storedFileName = `${crypto.randomUUID()}${extension}`;
  const storageKey = `documents/${crypto.randomUUID()}${extension}`;
  const contentSha256 = sha256BufferHex(params.file.buffer);
  const cols = await getCollections();
  const ownerOid = toObjectId(params.ownerId);

  await storageProvider.putObject({
    key: storageKey,
    body: params.file.buffer,
    contentType: canonicalMimeType,
  });

  try {
    const now = new Date();
    const docRecord: DocumentDoc = {
      _id: new ObjectId(),
      ownerId: ownerOid,
      originalFileName: safeOriginalName,
      storedFileName,
      mimeType: canonicalMimeType,
      fileSize: params.file.size,
      storageKey,
      contentSha256,
      createdAt: now,
      updatedAt: now,
    };

    await runTransaction(async (txSession) => {
      await cols.documents.insertOne(docRecord, { session: txSession });

      await recordAuditEvent(txSession, {
        actorId: params.ownerId,
        action: AuditAction.UPLOAD,
        documentId: docRecord._id.toHexString(),
        metadata: {
          originalFileName: docRecord.originalFileName,
          mimeType: docRecord.mimeType,
          fileSize: docRecord.fileSize,
          contentSha256: docRecord.contentSha256,
        },
      });
    });

    return {
      id: docRecord._id.toHexString(),
      ownerId: params.ownerId,
      originalFileName: docRecord.originalFileName,
      mimeType: docRecord.mimeType,
      fileSize: docRecord.fileSize,
      contentSha256: docRecord.contentSha256,
      createdAt: docRecord.createdAt,
      updatedAt: docRecord.updatedAt,
    };
  } catch (err) {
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
  const cols = await getCollections();
  const ownerOid = toObjectId(userId);

  const filter: Filter<DocumentDoc> = {
    ownerId: ownerOid,
    ...(search ? { originalFileName: { $regex: escapeRegex(search), $options: 'i' } } : {}),
  };

  const [total, documents] = await Promise.all([
    cols.documents.countDocuments(filter),
    cols.documents.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
  ]);

  const docIds = documents.map((d) => d._id);
  const now = new Date();
  const activeShares = docIds.length
    ? await cols.documentShares
        .find({
          documentId: { $in: docIds },
          revokedAt: null,
          $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
        })
        .toArray()
    : [];

  const recipientIds = Array.from(
    new Set(activeShares.map((s) => s.sharedWithUserId.toHexString()))
  ).map(toObjectId);
  const recipients = recipientIds.length
    ? await cols.users
        .find({ _id: { $in: recipientIds } }, { projection: { name: 1, email: 1 } })
        .toArray()
    : [];
  const recipientMap = new Map(
    recipients.map((u) => [u._id.toHexString(), { id: u._id.toHexString(), name: u.name, email: u.email }])
  );

  const sharesByDoc = new Map<string, typeof activeShares>();
  for (const s of activeShares) {
    const key = s.documentId.toHexString();
    const list = sharesByDoc.get(key) ?? [];
    list.push(s);
    sharesByDoc.set(key, list);
  }

  return {
    items: documents.map((doc) => {
      const docShares = sharesByDoc.get(doc._id.toHexString()) ?? [];
      return {
        id: doc._id.toHexString(),
        originalFileName: doc.originalFileName,
        mimeType: doc.mimeType,
        fileSize: doc.fileSize,
        contentSha256: doc.contentSha256,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
        activeShareCount: docShares.length,
        activeShares: docShares.map((s) => ({
          id: s._id.toHexString(),
          permission: s.permission,
          expiresAt: s.expiresAt,
          sharedWithUser: recipientMap.get(s.sharedWithUserId.toHexString()) ?? {
            id: s.sharedWithUserId.toHexString(),
            name: 'Unknown',
            email: 'unknown',
          },
        })),
      };
    }),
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
  const cols = await getCollections();
  const userOid = toObjectId(userId);
  const now = new Date();

  let matchingDocIds: ObjectId[] | undefined;
  if (search) {
    const matchingDocs = await cols.documents
      .find(
        { originalFileName: { $regex: escapeRegex(search), $options: 'i' } },
        { projection: { _id: 1 } }
      )
      .toArray();
    matchingDocIds = matchingDocs.map((d) => d._id);
  }

  const filter: Filter<DocumentShareDoc> = {
    sharedWithUserId: userOid,
    revokedAt: null,
    $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    ...(matchingDocIds ? { documentId: { $in: matchingDocIds } } : {}),
  };

  const [total, shares] = await Promise.all([
    cols.documentShares.countDocuments(filter),
    cols.documentShares.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
  ]);

  const docIds = Array.from(new Set(shares.map((s) => s.documentId.toHexString()))).map(toObjectId);
  const ownerIds = Array.from(new Set(shares.map((s) => s.ownerId.toHexString()))).map(toObjectId);

  const [docs, owners] = await Promise.all([
    docIds.length ? cols.documents.find({ _id: { $in: docIds } }).toArray() : Promise.resolve([]),
    ownerIds.length
      ? cols.users.find({ _id: { $in: ownerIds } }, { projection: { name: 1, email: 1 } }).toArray()
      : Promise.resolve([]),
  ]);

  const docMap = new Map(docs.map((d) => [d._id.toHexString(), d]));
  const ownerMap = new Map(
    owners.map((o) => [o._id.toHexString(), { id: o._id.toHexString(), name: o.name, email: o.email }])
  );

  return {
    items: shares
      .map((share) => {
        const doc = docMap.get(share.documentId.toHexString());
        if (!doc) return null;
        return {
          shareId: share._id.toHexString(),
          permission: share.permission,
          sharedAt: share.createdAt,
          expiresAt: share.expiresAt,
          owner: ownerMap.get(share.ownerId.toHexString()) ?? {
            id: share.ownerId.toHexString(),
            name: 'Unknown',
            email: 'unknown',
          },
          document: {
            id: doc._id.toHexString(),
            originalFileName: doc.originalFileName,
            mimeType: doc.mimeType,
            fileSize: doc.fileSize,
            contentSha256: doc.contentSha256,
            createdAt: doc.createdAt,
          },
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null),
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

  let activeShares;
  if (isManager) {
    const cols = await getCollections();
    const now = new Date();
    const shares = await cols.documentShares
      .find({
        documentId: document._id,
        revokedAt: null,
        $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
      })
      .sort({ createdAt: -1 })
      .toArray();

    const recipientIds = shares.map((s) => s.sharedWithUserId);
    const recipients = recipientIds.length
      ? await cols.users
          .find({ _id: { $in: recipientIds } }, { projection: { name: 1, email: 1 } })
          .toArray()
      : [];
    const recipientMap = new Map(
      recipients.map((u) => [u._id.toHexString(), { id: u._id.toHexString(), name: u.name, email: u.email }])
    );

    activeShares = shares.map((s) => ({
      id: s._id.toHexString(),
      permission: s.permission,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      sharedWithUser: recipientMap.get(s.sharedWithUserId.toHexString()) ?? {
        id: s.sharedWithUserId.toHexString(),
        name: 'Unknown',
        email: 'unknown',
      },
    }));
  }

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

  await runTransaction((txSession) =>
    recordAuditEvent(txSession, {
      actorId: params.userId,
      action: params.mode === 'preview' ? AuditAction.VIEW : AuditAction.DOWNLOAD,
      documentId: document.id,
      metadata: {
        originalFileName: document.originalFileName,
        accessType,
        effectivePermission,
      },
    })
  );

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
  const cols = await getCollections();

  await runTransaction(async (txSession) => {
    await recordAuditEvent(txSession, {
      actorId: params.userId,
      action: AuditAction.DELETE,
      documentId: document.id,
      metadata: {
        originalFileName: document.originalFileName,
        ownerId: document.ownerId.toHexString(),
        deletedByRole: accessType,
      },
    });

    await cols.documentShares.deleteMany({ documentId: document._id }, { session: txSession });
    await cols.documents.deleteOne({ _id: document._id }, { session: txSession });
  });

  await storageProvider.deleteObject(document.storageKey).catch((err) => {
    console.error('Failed to delete private storage object after DB commit:', err);
  });
}

export async function getUserDashboardSummary(userId: string) {
  const now = new Date();
  const userOid = toObjectId(userId);
  const cols = await getCollections();
  const activeShareFilter = {
    revokedAt: null,
    $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
  };

  const [
    totalOwned,
    sharedWithOthersDocIds,
    sharedWithMeCount,
    recentOwnedDocs,
    recentSharedRows,
  ] = await Promise.all([
    cols.documents.countDocuments({ ownerId: userOid }),
    cols.documentShares.distinct('documentId', { ownerId: userOid, ...activeShareFilter }),
    cols.documentShares.countDocuments({ sharedWithUserId: userOid, ...activeShareFilter }),
    cols.documents.find({ ownerId: userOid }).sort({ createdAt: -1 }).limit(5).toArray(),
    cols.documentShares
      .find({ sharedWithUserId: userOid, ...activeShareFilter })
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray(),
  ]);

  const ownedDocIds = recentOwnedDocs.map((d) => d._id);
  const ownedShares = ownedDocIds.length
    ? await cols.documentShares
        .find({ documentId: { $in: ownedDocIds }, ...activeShareFilter })
        .toArray()
    : [];
  const shareCountMap = new Map<string, number>();
  for (const s of ownedShares) {
    const k = s.documentId.toHexString();
    shareCountMap.set(k, (shareCountMap.get(k) ?? 0) + 1);
  }

  const sharedDocIds = recentSharedRows.map((s) => s.documentId);
  const sharedOwnerIds = recentSharedRows.map((s) => s.ownerId);
  const [sharedDocs, sharedOwners] = await Promise.all([
    sharedDocIds.length ? cols.documents.find({ _id: { $in: sharedDocIds } }).toArray() : Promise.resolve([]),
    sharedOwnerIds.length
      ? cols.users.find({ _id: { $in: sharedOwnerIds } }, { projection: { name: 1, email: 1 } }).toArray()
      : Promise.resolve([]),
  ]);
  const sharedDocMap = new Map(sharedDocs.map((d) => [d._id.toHexString(), d]));
  const sharedOwnerMap = new Map(
    sharedOwners.map((o) => [o._id.toHexString(), { id: o._id.toHexString(), name: o.name, email: o.email }])
  );

  return {
    stats: {
      totalOwned,
      sharedWithOthers: sharedWithOthersDocIds.length,
      sharedWithMe: sharedWithMeCount,
    },
    recentOwnedDocs: recentOwnedDocs.map((d) => ({
      id: d._id.toHexString(),
      originalFileName: d.originalFileName,
      mimeType: d.mimeType,
      fileSize: d.fileSize,
      createdAt: d.createdAt,
      activeShareCount: shareCountMap.get(d._id.toHexString()) ?? 0,
    })),
    recentSharedDocs: recentSharedRows
      .map((s) => {
        const doc = sharedDocMap.get(s.documentId.toHexString());
        if (!doc) return null;
        return {
          shareId: s._id.toHexString(),
          permission: s.permission,
          sharedAt: s.createdAt,
          owner: sharedOwnerMap.get(s.ownerId.toHexString()) ?? {
            id: s.ownerId.toHexString(),
            name: 'Unknown',
            email: 'unknown',
          },
          document: {
            id: doc._id.toHexString(),
            originalFileName: doc.originalFileName,
            mimeType: doc.mimeType,
            fileSize: doc.fileSize,
          },
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null),
  };
}
