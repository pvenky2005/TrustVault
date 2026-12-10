import { z } from 'zod';
import { AuditAction, SharePermission } from '../config/db.js';

const OBJECT_ID_REGEX = /^[a-f\d]{24}$/i;

export const objectIdSchema = z.string().regex(OBJECT_ID_REGEX, 'Invalid identifier');
export const uuidParamSchema = objectIdSchema;

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  search: z.string().trim().max(100).optional(),
});

export const shareDocumentSchema = z
  .object({
    recipientUserId: objectIdSchema,
    permission: z.nativeEnum(SharePermission),
    expiresAt: z
      .string()
      .datetime({ message: 'expiresAt must be a valid ISO timestamp' })
      .nullable()
      .optional(),
  })
  .strict();

export const updateShareSchema = z
  .object({
    permission: z.nativeEnum(SharePermission),
    expiresAt: z
      .string()
      .datetime({ message: 'expiresAt must be a valid ISO timestamp' })
      .nullable()
      .optional(),
  })
  .strict();

export const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  documentId: objectIdSchema.optional(),
  action: z.nativeEnum(AuditAction).optional(),
});
