import {
  AuditAction,
  getCollections,
  isValidObjectId,
  runTransaction,
  toObjectId,
} from '../config/db.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';
import { recordAuditEvent, verifyAuditChain } from './audit.service.js';

export async function getAdminOverview() {
  const cols = await getCollections();
  const [totalUsers, totalDocuments, activeShares, totalAuditLogs, integrity] = await Promise.all([
    cols.users.countDocuments({}),
    cols.documents.countDocuments({}),
    cols.documentShares.countDocuments({ revokedAt: null }),
    cols.auditLogs.countDocuments({}),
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
  const cols = await getCollections();
  const [total, users] = await Promise.all([
    cols.users.countDocuments({}),
    cols.users
      .find({}, { projection: { name: 1, email: 1, role: 1, isActive: 1, createdAt: 1 } })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(params.limit)
      .toArray(),
  ]);

  const userIds = users.map((u) => u._id);
  const [ownedDocs, receivedShares] = userIds.length
    ? await Promise.all([
        cols.documents
          .find({ ownerId: { $in: userIds } }, { projection: { ownerId: 1 } })
          .toArray(),
        cols.documentShares
          .find(
            { sharedWithUserId: { $in: userIds }, revokedAt: null },
            { projection: { sharedWithUserId: 1 } }
          )
          .toArray(),
      ])
    : [[], []];

  const docCountMap = new Map<string, number>();
  for (const d of ownedDocs) {
    const k = d.ownerId.toHexString();
    docCountMap.set(k, (docCountMap.get(k) ?? 0) + 1);
  }
  const shareCountMap = new Map<string, number>();
  for (const s of receivedShares) {
    const k = s.sharedWithUserId.toHexString();
    shareCountMap.set(k, (shareCountMap.get(k) ?? 0) + 1);
  }

  return {
    items: users.map((u) => ({
      id: u._id.toHexString(),
      name: u.name,
      email: u.email,
      role: u.role,
      isActive: u.isActive,
      createdAt: u.createdAt,
      documentCount: docCountMap.get(u._id.toHexString()) ?? 0,
      receivedShareCount: shareCountMap.get(u._id.toHexString()) ?? 0,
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

  if (!isValidObjectId(params.targetUserId)) {
    throw new NotFoundError('Target user not found');
  }

  const cols = await getCollections();
  const targetOid = toObjectId(params.targetUserId);
  const target = await cols.users.findOne(
    { _id: targetOid },
    { projection: { name: 1, email: 1, role: 1, isActive: 1 } }
  );

  if (!target) {
    throw new NotFoundError('Target user not found');
  }

  return runTransaction(async (txSession) => {
    await cols.users.updateOne(
      { _id: target._id },
      { $set: { isActive: params.isActive, updatedAt: new Date() } },
      { session: txSession }
    );

    if (!params.isActive) {
      await cols.sessions.deleteMany({ userId: target._id }, { session: txSession });
    }

    await recordAuditEvent(txSession, {
      actorId: params.adminId,
      action: params.isActive ? AuditAction.ACCOUNT_ACTIVATE : AuditAction.ACCOUNT_SUSPEND,
      documentId: null,
      metadata: {
        targetUserId: target._id.toHexString(),
        targetEmail: target.email,
        isActive: params.isActive,
      },
    });

    return {
      id: target._id.toHexString(),
      name: target.name,
      email: target.email,
      role: target.role,
      isActive: params.isActive,
    };
  });
}

export async function listAllDocuments(params: { page: number; limit: number }) {
  const skip = (params.page - 1) * params.limit;
  const cols = await getCollections();
  const [total, docs] = await Promise.all([
    cols.documents.countDocuments({}),
    cols.documents.find({}).sort({ createdAt: -1 }).skip(skip).limit(params.limit).toArray(),
  ]);

  const ownerIds = Array.from(new Set(docs.map((d) => d.ownerId.toHexString()))).map(toObjectId);
  const docIds = docs.map((d) => d._id);

  const [owners, activeShares] = await Promise.all([
    ownerIds.length
      ? cols.users.find({ _id: { $in: ownerIds } }, { projection: { name: 1, email: 1 } }).toArray()
      : Promise.resolve([]),
    docIds.length
      ? cols.documentShares
          .find({ documentId: { $in: docIds }, revokedAt: null }, { projection: { documentId: 1 } })
          .toArray()
      : Promise.resolve([]),
  ]);

  const ownerMap = new Map(
    owners.map((o) => [o._id.toHexString(), { id: o._id.toHexString(), name: o.name, email: o.email }])
  );
  const shareCountMap = new Map<string, number>();
  for (const s of activeShares) {
    const k = s.documentId.toHexString();
    shareCountMap.set(k, (shareCountMap.get(k) ?? 0) + 1);
  }

  return {
    items: docs.map((d) => ({
      id: d._id.toHexString(),
      originalFileName: d.originalFileName,
      mimeType: d.mimeType,
      fileSize: d.fileSize,
      createdAt: d.createdAt,
      owner: ownerMap.get(d.ownerId.toHexString()) ?? {
        id: d.ownerId.toHexString(),
        name: 'Unknown',
        email: 'unknown',
      },
      activeShareCount: shareCountMap.get(d._id.toHexString()) ?? 0,
    })),
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}
