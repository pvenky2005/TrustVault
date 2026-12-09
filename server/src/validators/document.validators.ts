import { AuditAction, SharePermission } from '@prisma/client';
import { z } from 'zod';

export const uuidParamSchema = z.string().uuid('Invalid identifier');

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  search: z.string().trim().max(100).optional(),
});

export const shareDocumentSchema = z
  .object({
    recipientUserId: z.string().uuid('Valid recipient user ID is required'),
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
  documentId: z.string().uuid().optional(),
  action: z.nativeEnum(AuditAction).optional(),
});
