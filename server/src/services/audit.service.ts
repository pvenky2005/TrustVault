import { ClientSession, Filter, ObjectId } from 'mongodb';
import {
  AuditAction,
  AuditLogDoc,
  getCollections,
  isValidObjectId,
  Role,
  toObjectId,
} from '../config/db.js';
import { sha256Hex } from '../utils/crypto.js';
import { ForbiddenError, NotFoundError } from '../utils/errors.js';

export const GENESIS_HASH = sha256Hex('TRUSTVAULT_AUDIT_GENESIS_V1');
const AUDIT_COUNTER_ID = 'audit_chain_head';

type JsonPrimitive = string | number | boolean | null;
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

function toCanonicalValue(value: unknown): JsonValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => toCanonicalValue(item));
  }
  if (typeof value === 'object') {
    const sorted: Record<string, JsonValue> = {};
    const keys = Object.keys(value as Record<string, unknown>).sort();
    for (const key of keys) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        sorted[key] = toCanonicalValue(v);
      }
    }
    return sorted;
  }
  return String(value);
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(toCanonicalValue(value));
}

export function computeAuditHash(params: {
  previousHash: string;
  actorId: string;
  action: AuditAction;
  documentId: string | null;
  timestamp: Date;
  metadata: unknown;
}): string {
  const payload = [
    params.previousHash,
    params.actorId,
    params.action,
    params.documentId ?? 'NONE',
    params.timestamp.toISOString(),
    canonicalJson(params.metadata ?? {}),
  ].join('|');

  return sha256Hex(payload);
}

export interface RecordAuditParams {
  actorId: string;
  action: AuditAction;
  documentId?: string | null;
  metadata?: Record<string, unknown>;
}

export async function ensureAuditCounterExists(): Promise<void> {
  const cols = await getCollections();
  await cols.auditCounters.updateOne(
    { _id: AUDIT_COUNTER_ID },
    { $setOnInsert: { sequence: 0, latestHash: GENESIS_HASH } },
    { upsert: true }
  );
}

/**
 * Appends a tamper-evident audit entry within an active MongoDB ACID transaction.
 * Acquires an exclusive WiredTiger document lock on the singleton AuditCounter
 * document so concurrent writes cannot fork or corrupt the SHA-256 hash chain.
 */
export async function recordAuditEvent(
  session: ClientSession,
  params: RecordAuditParams
) {
  const cols = await getCollections();

  let incremented = await cols.auditCounters.findOneAndUpdate(
    { _id: AUDIT_COUNTER_ID },
    { $inc: { sequence: 1 } },
    { session, returnDocument: 'after' }
  );

  if (!incremented) {
    await cols.auditCounters.insertOne(
      { _id: AUDIT_COUNTER_ID, sequence: 0, latestHash: GENESIS_HASH },
      { session }
    );
    incremented = await cols.auditCounters.findOneAndUpdate(
      { _id: AUDIT_COUNTER_ID },
      { $inc: { sequence: 1 } },
      { session, returnDocument: 'after' }
    );
  }

  if (!incremented) {
    throw new Error('Failed to acquire audit sequence counter');
  }

  const previousHash = incremented.latestHash;
  const timestamp = new Date(Date.now());
  const documentId = params.documentId ?? null;
  const normalizedMetadata = toCanonicalValue(params.metadata ?? {}) as Record<string, unknown>;

  const currentHash = computeAuditHash({
    previousHash,
    actorId: params.actorId,
    action: params.action,
    documentId,
    timestamp,
    metadata: normalizedMetadata,
  });

  const entry: AuditLogDoc = {
    _id: new ObjectId(),
    sequence: incremented.sequence,
    actorId: toObjectId(params.actorId),
    action: params.action,
    documentId: documentId ? toObjectId(documentId) : null,
    metadata: normalizedMetadata,
    timestamp,
    previousHash,
    currentHash,
  };

  await cols.auditLogs.insertOne(entry, { session });

  await cols.auditCounters.updateOne(
    { _id: AUDIT_COUNTER_ID },
    { $set: { latestHash: currentHash } },
    { session }
  );

  return entry;
}

export interface AuditVerificationResult {
  valid: boolean;
  totalEntries: number;
  verifiedEntries: number;
  genesisHash: string;
  latestHash: string;
  brokenEntryId?: string;
  brokenSequence?: string;
  reason?: string;
}

export async function verifyAuditChain(): Promise<AuditVerificationResult> {
  const cols = await getCollections();
  const entries = await cols.auditLogs.find({}).sort({ sequence: 1 }).toArray();

  let expectedPreviousHash = GENESIS_HASH;
  let verifiedEntries = 0;

  for (const entry of entries) {
    if (entry.previousHash !== expectedPreviousHash) {
      return {
        valid: false,
        totalEntries: entries.length,
        verifiedEntries,
        genesisHash: GENESIS_HASH,
        latestHash: expectedPreviousHash,
        brokenEntryId: entry._id.toHexString(),
        brokenSequence: entry.sequence.toString(),
        reason: 'Previous hash linkage mismatch detected',
      };
    }

    const recomputed = computeAuditHash({
      previousHash: entry.previousHash,
      actorId: entry.actorId.toHexString(),
      action: entry.action,
      documentId: entry.documentId ? entry.documentId.toHexString() : null,
      timestamp: entry.timestamp,
      metadata: entry.metadata,
    });

    if (entry.currentHash !== recomputed) {
      return {
        valid: false,
        totalEntries: entries.length,
        verifiedEntries,
        genesisHash: GENESIS_HASH,
        latestHash: expectedPreviousHash,
        brokenEntryId: entry._id.toHexString(),
        brokenSequence: entry.sequence.toString(),
        reason: 'Entry payload hash mismatch detected',
      };
    }

    expectedPreviousHash = entry.currentHash;
    verifiedEntries += 1;
  }

  return {
    valid: true,
    totalEntries: entries.length,
    verifiedEntries,
    genesisHash: GENESIS_HASH,
    latestHash: expectedPreviousHash,
  };
}

async function buildAuditScopeFilter(params: {
  requesterId: string;
  requesterRole: Role;
  documentId?: string;
  action?: AuditAction;
}): Promise<Filter<AuditLogDoc>> {
  const { requesterId, requesterRole, documentId, action } = params;
  const cols = await getCollections();

  if (requesterRole === Role.ADMIN) {
    return {
      ...(documentId && isValidObjectId(documentId) ? { documentId: toObjectId(documentId) } : {}),
      ...(action ? { action } : {}),
    };
  }

  const requesterOid = toObjectId(requesterId);

  if (documentId) {
    if (!isValidObjectId(documentId)) {
      throw new NotFoundError('Document audit history not found');
    }
    const docOid = toObjectId(documentId);
    const doc = await cols.documents.findOne({ _id: docOid }, { projection: { ownerId: 1 } });

    if (doc) {
      if (!doc.ownerId.equals(requesterOid)) {
        throw new ForbiddenError(
          'Only the document owner or an admin can inspect this document audit log'
        );
      }
    } else {
      const uploadEvent = await cols.auditLogs.findOne(
        { documentId: docOid, action: AuditAction.UPLOAD },
        { projection: { actorId: 1 } }
      );
      if (!uploadEvent) {
        throw new NotFoundError('Document audit history not found');
      }
      if (!uploadEvent.actorId.equals(requesterOid)) {
        throw new ForbiddenError(
          'Only the document owner or an admin can inspect this document audit log'
        );
      }
    }

    return {
      documentId: docOid,
      ...(action ? { action } : {}),
    };
  }

  const [ownedDocs, uploadedDocIds] = await Promise.all([
    cols.documents.find({ ownerId: requesterOid }, { projection: { _id: 1 } }).toArray(),
    cols.auditLogs
      .find(
        { actorId: requesterOid, action: AuditAction.UPLOAD, documentId: { $ne: null } },
        { projection: { documentId: 1 } }
      )
      .toArray(),
  ]);

  const docIdMap = new Map<string, ObjectId>();
  for (const d of ownedDocs) docIdMap.set(d._id.toHexString(), d._id);
  for (const u of uploadedDocIds) {
    if (u.documentId) docIdMap.set(u.documentId.toHexString(), u.documentId);
  }
  const ownedDocOids = Array.from(docIdMap.values());

  return {
    ...(action ? { action } : {}),
    $or: [
      { action: AuditAction.LOGIN, actorId: requesterOid },
      ...(ownedDocOids.length > 0 ? [{ documentId: { $in: ownedDocOids } }] : []),
    ],
  };
}

export async function listAuditLogs(params: {
  requesterId: string;
  requesterRole: Role;
  documentId?: string;
  action?: AuditAction;
  page: number;
  limit: number;
}) {
  const { page, limit } = params;
  const skip = (page - 1) * limit;
  const cols = await getCollections();
  const filter = await buildAuditScopeFilter(params);

  const [total, logs] = await Promise.all([
    cols.auditLogs.countDocuments(filter),
    cols.auditLogs.find(filter).sort({ sequence: -1 }).skip(skip).limit(limit).toArray(),
  ]);

  const actorIds = Array.from(new Set(logs.map((l) => l.actorId.toHexString()))).map(toObjectId);
  const docIds = Array.from(
    new Set(logs.map((l) => l.documentId?.toHexString()).filter((id): id is string => Boolean(id)))
  ).map(toObjectId);

  const [actors, docs] = await Promise.all([
    actorIds.length
      ? cols.users
          .find({ _id: { $in: actorIds } }, { projection: { name: 1, email: 1, role: 1 } })
          .toArray()
      : Promise.resolve([]),
    docIds.length
      ? cols.documents
          .find({ _id: { $in: docIds } }, { projection: { originalFileName: 1 } })
          .toArray()
      : Promise.resolve([]),
  ]);

  const actorMap = new Map(
    actors.map((a) => [
      a._id.toHexString(),
      { id: a._id.toHexString(), name: a.name, email: a.email, role: a.role },
    ])
  );
  const docNameMap = new Map(docs.map((d) => [d._id.toHexString(), d.originalFileName]));

  return {
    items: logs.map((log) => {
      const docIdStr = log.documentId ? log.documentId.toHexString() : null;
      return {
        id: log._id.toHexString(),
        sequence: log.sequence.toString(),
        action: log.action,
        actor: actorMap.get(log.actorId.toHexString()) ?? {
          id: log.actorId.toHexString(),
          name: 'Unknown',
          email: 'unknown',
          role: Role.USER,
        },
        documentId: docIdStr,
        documentName:
          (docIdStr ? docNameMap.get(docIdStr) : undefined) ??
          ((log.metadata as Record<string, unknown> | null)?.originalFileName as string | undefined) ??
          null,
        metadata: log.metadata,
        timestamp: log.timestamp.toISOString(),
        previousHash: log.previousHash,
        currentHash: log.currentHash,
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

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const formulaSafe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

export async function exportAuditLogs(params: {
  requesterId: string;
  requesterRole: Role;
  documentId?: string;
  action?: AuditAction;
  format: 'json' | 'csv';
}) {
  const cols = await getCollections();
  const filter = await buildAuditScopeFilter(params);
  const logs = await cols.auditLogs.find(filter).sort({ sequence: 1 }).limit(5000).toArray();

  const actorIds = Array.from(new Set(logs.map((l) => l.actorId.toHexString()))).map(toObjectId);
  const actors = actorIds.length
    ? await cols.users
        .find({ _id: { $in: actorIds } }, { projection: { email: 1, role: 1 } })
        .toArray()
    : [];
  const actorMap = new Map(actors.map((a) => [a._id.toHexString(), a]));

  const rows = logs.map((log) => {
    const actor = actorMap.get(log.actorId.toHexString());
    return {
      sequence: log.sequence.toString(),
      id: log._id.toHexString(),
      action: log.action,
      actorId: log.actorId.toHexString(),
      actorEmail: actor?.email ?? 'unknown',
      actorRole: actor?.role ?? Role.USER,
      documentId: log.documentId ? log.documentId.toHexString() : null,
      timestamp: log.timestamp.toISOString(),
      metadata: log.metadata,
      previousHash: log.previousHash,
      currentHash: log.currentHash,
    };
  });

  if (params.format === 'json') {
    return {
      contentType: 'application/json; charset=utf-8',
      filename: `vaultsecure-audit-${new Date().toISOString().slice(0, 10)}.json`,
      body: JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          genesisHash: GENESIS_HASH,
          count: rows.length,
          entries: rows,
        },
        null,
        2
      ),
    };
  }

  const header = [
    'sequence',
    'id',
    'action',
    'actorId',
    'actorEmail',
    'actorRole',
    'documentId',
    'timestamp',
    'metadata',
    'previousHash',
    'currentHash',
  ].join(',');

  const lines = rows.map((r) =>
    [
      escapeCsvCell(r.sequence),
      escapeCsvCell(r.id),
      escapeCsvCell(r.action),
      escapeCsvCell(r.actorId),
      escapeCsvCell(r.actorEmail),
      escapeCsvCell(r.actorRole),
      escapeCsvCell(r.documentId ?? ''),
      escapeCsvCell(r.timestamp),
      escapeCsvCell(canonicalJson(r.metadata)),
      escapeCsvCell(r.previousHash),
      escapeCsvCell(r.currentHash),
    ].join(',')
  );

  return {
    contentType: 'text/csv; charset=utf-8',
    filename: `vaultsecure-audit-${new Date().toISOString().slice(0, 10)}.csv`,
    body: [header, ...lines].join('\n'),
  };
}
