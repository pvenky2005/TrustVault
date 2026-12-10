import { ClientSession, Collection, Db, MongoClient, ObjectId } from 'mongodb';
import { env } from './env.js';

export const Role = {
  USER: 'USER',
  ADMIN: 'ADMIN',
} as const;
export type Role = (typeof Role)[keyof typeof Role];

export const SharePermission = {
  VIEW: 'VIEW',
  DOWNLOAD: 'DOWNLOAD',
} as const;
export type SharePermission = (typeof SharePermission)[keyof typeof SharePermission];

export const AuditAction = {
  LOGIN: 'LOGIN',
  UPLOAD: 'UPLOAD',
  SHARE: 'SHARE',
  REVOKE: 'REVOKE',
  VIEW: 'VIEW',
  DOWNLOAD: 'DOWNLOAD',
  DELETE: 'DELETE',
  ACCOUNT_SUSPEND: 'ACCOUNT_SUSPEND',
  ACCOUNT_ACTIVATE: 'ACCOUNT_ACTIVATE',
} as const;
export type AuditAction = (typeof AuditAction)[keyof typeof AuditAction];

export interface UserDoc {
  _id: ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  role: Role;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SessionDoc {
  _id: ObjectId;
  userId: ObjectId;
  tokenHash: string;
  csrfSecret: string;
  data: Record<string, unknown>;
  ipAddress: string | null;
  userAgent: string | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface DocumentDoc {
  _id: ObjectId;
  ownerId: ObjectId;
  originalFileName: string;
  storedFileName: string;
  mimeType: string;
  fileSize: number;
  storageKey: string;
  contentSha256: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface DocumentShareDoc {
  _id: ObjectId;
  documentId: ObjectId;
  ownerId: ObjectId;
  sharedWithUserId: ObjectId;
  permission: SharePermission;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

export interface AuditCounterDoc {
  _id: string;
  sequence: number;
  latestHash: string;
}

export interface AuditLogDoc {
  _id: ObjectId;
  sequence: number;
  actorId: ObjectId;
  action: AuditAction;
  documentId: ObjectId | null;
  metadata: Record<string, unknown>;
  timestamp: Date;
  previousHash: string;
  currentHash: string;
}

const OBJECT_ID_REGEX = /^[a-f\d]{24}$/i;

export function isValidObjectId(id: string): boolean {
  return OBJECT_ID_REGEX.test(id);
}

export function toObjectId(id: string): ObjectId {
  return new ObjectId(id);
}

let clientInstance: MongoClient | null = null;
let connectPromise: Promise<MongoClient> | null = null;

function resolveDbNameFromUri(uri: string): string {
  try {
    const withoutQuery = uri.split('?')[0];
    const parts = withoutQuery.split('/');
    if (parts.length >= 4 && parts[3]) {
      return parts[3];
    }
  } catch {
    // Fallback below
  }
  return 'vaultsecure';
}

export async function getMongoClient(): Promise<MongoClient> {
  if (clientInstance) return clientInstance;
  if (!connectPromise) {
    const client = new MongoClient(env.DATABASE_URL, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 30000,
      connectTimeoutMS: 30000,
      socketTimeoutMS: 45000,
      family: 4,
    });
    connectPromise = client
      .connect()
      .then((connected) => {
        clientInstance = connected;
        return connected;
      })
      .catch((err) => {
        connectPromise = null;
        if (err instanceof Error && err.message.includes('tlsv1 alert internal error')) {
          console.error(
            'MongoDB Atlas rejected the TLS handshake (SSL alert 80). Verify MongoDB Atlas -> Network Access allows Render outbound IPs (e.g. 0.0.0.0/0).'
          );
        }
        throw err;
      });
  }
  return connectPromise;
}

export async function getDb(): Promise<Db> {
  const client = await getMongoClient();
  return client.db(resolveDbNameFromUri(env.DATABASE_URL));
}

export async function disconnectDb(): Promise<void> {
  if (clientInstance) {
    await clientInstance.close();
    clientInstance = null;
    connectPromise = null;
  }
}

export async function runTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
  const client = await getMongoClient();
  const session = client.startSession();
  try {
    let result!: T;
    await session.withTransaction(
      async () => {
        result = await fn(session);
      },
      {
        readConcern: { level: 'majority' },
        writeConcern: { w: 'majority' },
      }
    );
    return result;
  } finally {
    await session.endSession();
  }
}

const BLOCKED_AUDIT_MUTATION_METHODS = new Set([
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
  'drop',
]);

function wrapAppendOnlyAuditCollection(col: Collection<AuditLogDoc>): Collection<AuditLogDoc> {
  return new Proxy(col, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && BLOCKED_AUDIT_MUTATION_METHODS.has(prop)) {
        return () => {
          const op = prop.toLowerCase().includes('delete') || prop === 'drop' ? 'DELETE' : 'UPDATE';
          return Promise.reject(
            new Error(`AuditLog is strictly append-only: ${op} operations are prohibited`)
          );
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

export async function getCollections() {
  const db = await getDb();
  return {
    users: db.collection<UserDoc>('User'),
    sessions: db.collection<SessionDoc>('Session'),
    documents: db.collection<DocumentDoc>('Document'),
    documentShares: db.collection<DocumentShareDoc>('DocumentShare'),
    auditCounters: db.collection<AuditCounterDoc>('AuditCounter'),
    auditLogs: wrapAppendOnlyAuditCollection(db.collection<AuditLogDoc>('AuditLog')),
  };
}

export async function ensureMongoIndexes(): Promise<void> {
  const cols = await getCollections();
  await Promise.all([
    cols.users.createIndex({ email: 1 }, { name: 'User_email_key', unique: true }),
    cols.sessions.createIndex({ tokenHash: 1 }, { name: 'Session_tokenHash_key', unique: true }),
    cols.sessions.createIndex({ userId: 1 }, { name: 'Session_userId_idx' }),
    cols.sessions.createIndex({ expiresAt: 1 }, { name: 'Session_expiresAt_idx' }),
    cols.documents.createIndex({ storageKey: 1 }, { name: 'Document_storageKey_key', unique: true }),
    cols.documents.createIndex({ ownerId: 1, createdAt: 1 }, { name: 'Document_ownerId_createdAt_idx' }),
    cols.documentShares.createIndex(
      { documentId: 1, sharedWithUserId: 1 },
      {
        name: 'DocumentShare_active_unique',
        unique: true,
        partialFilterExpression: { revokedAt: { $type: 'null' } },
      }
    ),
    cols.documentShares.createIndex(
      { documentId: 1, sharedWithUserId: 1, revokedAt: 1 },
      { name: 'DocumentShare_documentId_sharedWithUserId_revokedAt_idx' }
    ),
    cols.documentShares.createIndex(
      { sharedWithUserId: 1, revokedAt: 1 },
      { name: 'DocumentShare_sharedWithUserId_revokedAt_idx' }
    ),
    cols.documentShares.createIndex({ expiresAt: 1 }, { name: 'DocumentShare_expiresAt_idx' }),
    cols.documentShares.createIndex({ ownerId: 1 }, { name: 'DocumentShare_ownerId_idx' }),
    cols.auditLogs.createIndex({ sequence: 1 }, { name: 'AuditLog_sequence_key', unique: true }),
    cols.auditLogs.createIndex({ currentHash: 1 }, { name: 'AuditLog_currentHash_key', unique: true }),
    cols.auditLogs.createIndex({ actorId: 1, timestamp: 1 }, { name: 'AuditLog_actorId_timestamp_idx' }),
    cols.auditLogs.createIndex({ documentId: 1, timestamp: 1 }, { name: 'AuditLog_documentId_timestamp_idx' }),
    cols.auditLogs.createIndex({ action: 1, timestamp: 1 }, { name: 'AuditLog_action_timestamp_idx' }),
  ]);
}
