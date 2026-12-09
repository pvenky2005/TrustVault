import { Request, Response } from 'express';
import {
  getAdminOverview,
  listAllDocuments,
  listAllUsers,
  setUserActiveStatus,
} from '../services/admin.service.js';
import { listAuditLogs } from '../services/audit.service.js';
import {
  auditQuerySchema,
  paginationQuerySchema,
  uuidParamSchema,
} from '../validators/document.validators.js';

export async function adminOverviewHandler(_req: Request, res: Response): Promise<void> {
  const overview = await getAdminOverview();
  res.json(overview);
}

export async function adminUsersHandler(req: Request, res: Response): Promise<void> {
  const query = paginationQuerySchema.parse(req.query);
  const result = await listAllUsers({ page: query.page, limit: query.limit });
  res.json(result);
}

export async function adminDocumentsHandler(req: Request, res: Response): Promise<void> {
  const query = paginationQuerySchema.parse(req.query);
  const result = await listAllDocuments({ page: query.page, limit: query.limit });
  res.json(result);
}

export async function adminAuditHandler(req: Request, res: Response): Promise<void> {
  const query = auditQuerySchema.parse(req.query);
  const result = await listAuditLogs({
    requesterId: req.user!.id,
    requesterRole: req.user!.role,
    documentId: query.documentId,
    action: query.action,
    page: query.page,
    limit: query.limit,
  });
  res.json(result);
}

export async function adminSuspendUserHandler(req: Request, res: Response): Promise<void> {
  const targetUserId = uuidParamSchema.parse(req.params.id);
  const user = await setUserActiveStatus({
    adminId: req.user!.id,
    targetUserId,
    isActive: false,
  });
  res.json({ user, message: 'User account suspended and active sessions revoked' });
}

export async function adminActivateUserHandler(req: Request, res: Response): Promise<void> {
  const targetUserId = uuidParamSchema.parse(req.params.id);
  const user = await setUserActiveStatus({
    adminId: req.user!.id,
    targetUserId,
    isActive: true,
  });
  res.json({ user, message: 'User account reactivated' });
}
