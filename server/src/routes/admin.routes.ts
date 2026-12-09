import { Router } from 'express';
import {
  adminActivateUserHandler,
  adminAuditHandler,
  adminDocumentsHandler,
  adminOverviewHandler,
  adminSuspendUserHandler,
  adminUsersHandler,
} from '../controllers/admin.controller.js';
import { csrfProtection, requireAdmin, requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireAdmin);

adminRouter.get('/overview', asyncHandler(adminOverviewHandler));
adminRouter.get('/users', asyncHandler(adminUsersHandler));
adminRouter.post('/users/:id/suspend', csrfProtection, asyncHandler(adminSuspendUserHandler));
adminRouter.post('/users/:id/activate', csrfProtection, asyncHandler(adminActivateUserHandler));
adminRouter.get('/documents', asyncHandler(adminDocumentsHandler));
adminRouter.get('/audit', asyncHandler(adminAuditHandler));
