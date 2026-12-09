import { Router } from 'express';
import {
  exportAuditLogsHandler,
  listAuditLogsHandler,
  listDocumentAuditLogsHandler,
  verifyAuditChainHandler,
} from '../controllers/audit.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const auditRouter = Router();

auditRouter.use(requireAuth);

auditRouter.get('/', asyncHandler(listAuditLogsHandler));
auditRouter.get('/verify', asyncHandler(verifyAuditChainHandler));
auditRouter.get('/export', asyncHandler(exportAuditLogsHandler));
auditRouter.get('/documents/:id', asyncHandler(listDocumentAuditLogsHandler));
