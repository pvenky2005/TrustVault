import { AuditAction, Prisma, Role } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { sha256Hex } from '../utils/crypto.js';
import { ForbiddenError, NotFoundError } from '../utils/errors.js';

export const GENESIS_HASH = sha256Hex('TRUSTVAULT_AUDIT_GENESIS_V1');
const AUDIT_ADVISORY_LOCK_ID = 98421001;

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

/**
 * Appends a tamper-evident audit entry within an active database transaction.
 * Uses a transaction-scoped PostgreSQL advisory lock so concurrent writes
 * cannot fork or corrupt the SHA-256 hash chain.
 */
export async function recordAuditEvent(
  tx: Prisma.TransactionClient,
  params: RecordAuditParams
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${AUDIT_ADVISORY_LOCK_ID})`;

  const lastEntry = await tx.auditLog.findFirst({
    orderBy: { sequence: 'desc' },
    select: { currentHash: true },
  });

  const previousHash = lastEntry?.currentHash ?? GENESIS_HASH;
  const timestamp = new Date(Date.now());
  const documentId = params.documentId ?? null;
  const normalizedMetadata = toCanonicalValue(params.metadata ?? {}) as Prisma.InputJsonValue;

  const currentHash = computeAuditHash({
    previousHash,
    actorId: params.actorId,
    action: params.action,
    documentId,
    timestamp,
    metadata: normalizedMetadata,
  });

  return tx.auditLog.create({
    data: {
      actorId: params.actorId,
      action: params.action,
      documentId,
      metadata: normalizedMetadata,
      timestamp,
      previousHash,
      currentHash,
    },
  });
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
  const entries = await prisma.auditLog.findMany({
    orderBy: { sequence: 'asc' },
  });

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
        brokenEntryId: entry.id,
        brokenSequence: entry.sequence.toString(),
        reason: 'Previous hash linkage mismatch detected',
      };
    }

    const recomputed = computeAuditHash({
      previousHash: entry.previousHash,
      actorId: entry.actorId,
      action: entry.action,
      documentId: entry.documentId,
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
        brokenEntryId: entry.id,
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

async function buildAuditScopeWhere(params: {
  requesterId: string;
  requesterRole: Role;
  documentId?: string;
  action?: AuditAction;
}): Promise<Prisma.AuditLogWhereInput> {
  const { requesterId, requesterRole, documentId, action } = params;

  if (requesterRole === Role.ADMIN) {
    return {
      ...(documentId ? { documentId } : {}),
      ...(action ? { action } : {}),
    };
  }

  if (documentId) {
    const doc = await prisma.document.findUnique({
      where: { id: documentId },
      select: { ownerId: true },
    });

    if (doc) {
      if (doc.ownerId !== requesterId) {
        throw new ForbiddenError('Only the document owner or an admin can inspect this document audit log');
      }
    } else {
      const uploadEvent = await prisma.auditLog.findFirst({
        where: { documentId, action: AuditAction.UPLOAD },
        select: { actorId: true },
      });
      if (!uploadEvent) {
        throw new NotFoundError('Document audit history not found');
      }
      if (uploadEvent.actorId !== requesterId) {
        throw new ForbiddenError('Only the document owner or an admin can inspect this document audit log');
      }
    }

    return {
      documentId,
      ...(action ? { action } : {}),
    };
  }

  const [ownedDocs, uploadedRecords] = await Promise.all([
    prisma.document.findMany({
      where: { ownerId: requesterId },
      select: { id: true },
    }),
    prisma.auditLog.findMany({
      where: { actorId: requesterId, action: AuditAction.UPLOAD, documentId: { not: null } },
      distinct: ['documentId'],
      select: { documentId: true },
    }),
  ]);

  const ownedDocIds = Array.from(
    new Set([
      ...ownedDocs.map((d) => d.id),
      ...uploadedRecords.map((r) => r.documentId).filter((id): id is string => Boolean(id)),
    ])
  );

  return {
    ...(action ? { action } : {}),
    OR: [
      { action: AuditAction.LOGIN, actorId: requesterId },
      ...(ownedDocIds.length > 0 ? [{ documentId: { in: ownedDocIds } }] : []),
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
  const where = await buildAuditScopeWhere(params);

  const [total, logs] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { sequence: 'desc' },
      skip,
      take: limit,
      include: {
        actor: {
          select: { id: true, name: true, email: true, role: true },
        },
      },
    }),
  ]);

  const docIds = Array.from(
    new Set(logs.map((l) => l.documentId).filter((id): id is string => Boolean(id)))
  );
  const docs = docIds.length
    ? await prisma.document.findMany({
        where: { id: { in: docIds } },
        select: { id: true, originalFileName: true },
      })
    : [];
  const docNameMap = new Map(docs.map((d) => [d.id, d.originalFileName]));

  return {
    items: logs.map((log) => ({
      id: log.id,
      sequence: log.sequence.toString(),
      action: log.action,
      actor: log.actor,
      documentId: log.documentId,
      documentName:
        (log.documentId ? docNameMap.get(log.documentId) : undefined) ??
        ((log.metadata as Record<string, unknown> | null)?.originalFileName as string | undefined) ??
        null,
      metadata: log.metadata,
      timestamp: log.timestamp.toISOString(),
      previousHash: log.previousHash,
      currentHash: log.currentHash,
    })),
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
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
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
  const where = await buildAuditScopeWhere(params);
  const logs = await prisma.auditLog.findMany({
    where,
    orderBy: { sequence: 'asc' },
    take: 5000,
    include: {
      actor: {
        select: { id: true, name: true, email: true, role: true },
      },
    },
  });

  const rows = logs.map((log) => ({
    sequence: log.sequence.toString(),
    id: log.id,
    action: log.action,
    actorId: log.actorId,
    actorEmail: log.actor.email,
    actorRole: log.actor.role,
    documentId: log.documentId,
    timestamp: log.timestamp.toISOString(),
    metadata: log.metadata,
    previousHash: log.previousHash,
    currentHash: log.currentHash,
  }));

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
