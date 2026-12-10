import { ObjectId } from 'mongodb';
import {
  AuditAction,
  DocumentShareDoc,
  getCollections,
  isValidObjectId,
  runTransaction,
  SharePermission,
  toObjectId,
} from '../config/db.js';
import { BadRequestError, ConflictError, NotFoundError } from '../utils/errors.js';
import { recordAuditEvent } from './audit.service.js';
import { authorizeDocumentAccess } from './authorization.service.js';

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function searchUsersByEmail(params: { requesterId: string; query: string }) {
  const q = params.query.trim().toLowerCase();
  if (q.length < 2) {
    return [];
  }

  const cols = await getCollections();
  const users = await cols.users
    .find(
      {
        _id: { $ne: toObjectId(params.requesterId) },
        isActive: true,
        email: { $regex: escapeRegex(q), $options: 'i' },
      },
      { projection: { name: 1, email: 1 } }
    )
    .sort({ email: 1 })
    .limit(10)
    .toArray();

  return users.map((u) => ({
    id: u._id.toHexString(),
    name: u.name,
    email: u.email,
  }));
}

export async function listDocumentShares(params: { userId: string; documentId: string }) {
  await authorizeDocumentAccess(params.userId, params.documentId, 'MANAGE');
  const cols = await getCollections();
  const shares = await cols.documentShares
    .find({ documentId: toObjectId(params.documentId) })
    .sort({ createdAt: -1 })
    .toArray();

  const recipientIds = Array.from(
    new Set(shares.map((s) => s.sharedWithUserId.toHexString()))
  ).map(toObjectId);
  const recipients = recipientIds.length
    ? await cols.users
        .find({ _id: { $in: recipientIds } }, { projection: { name: 1, email: 1 } })
        .toArray()
    : [];
  const recipientMap = new Map(
    recipients.map((u) => [u._id.toHexString(), { id: u._id.toHexString(), name: u.name, email: u.email }])
  );

  return shares.map((s) => ({
    id: s._id.toHexString(),
    documentId: s.documentId.toHexString(),
    permission: s.permission,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    revokedAt: s.revokedAt,
    sharedWithUser: recipientMap.get(s.sharedWithUserId.toHexString()) ?? {
      id: s.sharedWithUserId.toHexString(),
      name: 'Unknown',
      email: 'unknown',
    },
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
  const cols = await getCollections();

  if (!isValidObjectId(params.recipientUserId)) {
    throw new NotFoundError('Recipient user not found');
  }

  const recipientOid = toObjectId(params.recipientUserId);
  const recipient = await cols.users.findOne(
    { _id: recipientOid },
    { projection: { name: 1, email: 1, isActive: 1 } }
  );

  if (!recipient) {
    throw new NotFoundError('Recipient user not found');
  }

  if (!recipient.isActive) {
    throw new BadRequestError('Cannot share a document with a suspended account');
  }

  if (recipient._id.equals(document.ownerId)) {
    throw new BadRequestError('Cannot share a document with its owner');
  }

  const created = await runTransaction(async (txSession) => {
    const existingActive = await cols.documentShares.findOne(
      {
        documentId: document._id,
        sharedWithUserId: recipient._id,
        revokedAt: null,
      },
      { session: txSession }
    );

    if (existingActive) {
      if (!existingActive.expiresAt || existingActive.expiresAt.getTime() > Date.now()) {
        throw new ConflictError('This document is already actively shared with that user');
      }
      await cols.documentShares.updateOne(
        { _id: existingActive._id },
        { $set: { revokedAt: existingActive.expiresAt } },
        { session: txSession }
      );
    }

    const shareDoc: DocumentShareDoc = {
      _id: new ObjectId(),
      documentId: document._id,
      ownerId: document.ownerId,
      sharedWithUserId: recipient._id,
      permission: params.permission,
      createdAt: new Date(),
      expiresAt: expiresAtDate,
      revokedAt: null,
    };

    try {
      await cols.documentShares.insertOne(shareDoc, { session: txSession });
    } catch (err) {
      if ((err as { code?: number })?.code === 11000) {
        throw new ConflictError('This document is already actively shared with that user');
      }
      throw err;
    }

    await recordAuditEvent(txSession, {
      actorId: params.actorId,
      action: AuditAction.SHARE,
      documentId: document.id,
      metadata: {
        originalFileName: document.originalFileName,
        shareId: shareDoc._id.toHexString(),
        recipientUserId: recipient._id.toHexString(),
        recipientEmail: recipient.email,
        permission: params.permission,
        expiresAt: expiresAtDate ? expiresAtDate.toISOString() : null,
      },
    });

    return shareDoc;
  });

  return {
    id: created._id.toHexString(),
    documentId: created.documentId.toHexString(),
    permission: created.permission,
    createdAt: created.createdAt,
    expiresAt: created.expiresAt,
    revokedAt: created.revokedAt,
    sharedWithUser: {
      id: recipient._id.toHexString(),
      name: recipient.name,
      email: recipient.email,
    },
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
  if (!isValidObjectId(params.shareId)) {
    throw new NotFoundError('Active share record not found');
  }

  const hasExpiresAt = params.expiresAt !== undefined;
  const expiresAtDate = hasExpiresAt ? parseFutureExpiration(params.expiresAt) : undefined;
  const cols = await getCollections();
  const shareOid = toObjectId(params.shareId);

  return runTransaction(async (txSession) => {
    const share = await cols.documentShares.findOne(
      { _id: shareOid, documentId: document._id, revokedAt: null },
      { session: txSession }
    );

    if (!share) {
      throw new NotFoundError('Active share record not found');
    }

    const updated = await cols.documentShares.findOneAndUpdate(
      { _id: share._id },
      {
        $set: {
          permission: params.permission,
          ...(hasExpiresAt ? { expiresAt: expiresAtDate ?? null } : {}),
        },
      },
      { session: txSession, returnDocument: 'after' }
    );

    const recipient = await cols.users.findOne(
      { _id: share.sharedWithUserId },
      { projection: { name: 1, email: 1 }, session: txSession }
    );

    await recordAuditEvent(txSession, {
      actorId: params.actorId,
      action: AuditAction.SHARE,
      documentId: document.id,
      metadata: {
        originalFileName: document.originalFileName,
        shareId: share._id.toHexString(),
        recipientUserId: share.sharedWithUserId.toHexString(),
        recipientEmail: recipient?.email ?? 'unknown',
        previousPermission: share.permission,
        newPermission: params.permission,
        expiresAt: updated?.expiresAt ? updated.expiresAt.toISOString() : null,
        operation: 'PERMISSION_UPDATE',
      },
    });

    return {
      id: share._id.toHexString(),
      documentId: share.documentId.toHexString(),
      permission: updated!.permission,
      createdAt: share.createdAt,
      expiresAt: updated!.expiresAt,
      revokedAt: updated!.revokedAt,
      sharedWithUser: {
        id: share.sharedWithUserId.toHexString(),
        name: recipient?.name ?? 'Unknown',
        email: recipient?.email ?? 'unknown',
      },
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
  if (!isValidObjectId(params.shareId)) {
    throw new NotFoundError('Share record not found');
  }

  const cols = await getCollections();
  const shareOid = toObjectId(params.shareId);

  return runTransaction(async (txSession) => {
    const share = await cols.documentShares.findOne(
      { _id: shareOid, documentId: document._id },
      { session: txSession }
    );

    if (!share) {
      throw new NotFoundError('Share record not found');
    }

    if (share.revokedAt !== null) {
      throw new ConflictError('Access for this share has already been revoked');
    }

    const revokedAt = new Date();
    await cols.documentShares.updateOne(
      { _id: share._id },
      { $set: { revokedAt } },
      { session: txSession }
    );

    const recipient = await cols.users.findOne(
      { _id: share.sharedWithUserId },
      { projection: { name: 1, email: 1 }, session: txSession }
    );

    await recordAuditEvent(txSession, {
      actorId: params.actorId,
      action: AuditAction.REVOKE,
      documentId: document.id,
      metadata: {
        originalFileName: document.originalFileName,
        shareId: share._id.toHexString(),
        recipientUserId: share.sharedWithUserId.toHexString(),
        recipientEmail: recipient?.email ?? 'unknown',
        previousPermission: share.permission,
      },
    });

    return {
      id: share._id.toHexString(),
      documentId: share.documentId.toHexString(),
      permission: share.permission,
      createdAt: share.createdAt,
      expiresAt: share.expiresAt,
      revokedAt,
      sharedWithUser: {
        id: share.sharedWithUserId.toHexString(),
        name: recipient?.name ?? 'Unknown',
        email: recipient?.email ?? 'unknown',
      },
    };
  });
}

export async function revokeAllDocumentShares(params: {
  actorId: string;
  documentId: string;
}) {
  const authz = await authorizeDocumentAccess(params.actorId, params.documentId, 'MANAGE');
  const { document } = authz;
  const cols = await getCollections();

  return runTransaction(async (txSession) => {
    const activeShares = await cols.documentShares
      .find({ documentId: document._id, revokedAt: null }, { session: txSession })
      .toArray();

    if (activeShares.length === 0) {
      return { revokedCount: 0 };
    }

    const revokedAt = new Date();
    await cols.documentShares.updateMany(
      { _id: { $in: activeShares.map((s) => s._id) }, revokedAt: null },
      { $set: { revokedAt } },
      { session: txSession }
    );

    const recipientIds = activeShares.map((s) => s.sharedWithUserId);
    const recipients = await cols.users
      .find({ _id: { $in: recipientIds } }, { projection: { email: 1 }, session: txSession })
      .toArray();
    const emailMap = new Map(recipients.map((u) => [u._id.toHexString(), u.email]));

    for (const share of activeShares) {
      await recordAuditEvent(txSession, {
        actorId: params.actorId,
        action: AuditAction.REVOKE,
        documentId: document.id,
        metadata: {
          originalFileName: document.originalFileName,
          shareId: share._id.toHexString(),
          recipientUserId: share.sharedWithUserId.toHexString(),
          recipientEmail: emailMap.get(share.sharedWithUserId.toHexString()) ?? 'unknown',
          previousPermission: share.permission,
          bulkRevoke: true,
        },
      });
    }

    return { revokedCount: activeShares.length };
  });
}
