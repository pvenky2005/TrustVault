import { Router } from 'express';
import {
  dashboardSummaryHandler,
  deleteDocumentHandler,
  downloadDocumentHandler,
  getDocumentDetailsHandler,
  listMyDocumentsHandler,
  listSharedWithMeHandler,
  previewDocumentHandler,
  uploadDocumentHandler,
  verifyDocumentIntegrityHandler,
} from '../controllers/document.controller.js';
import {
  listDocumentSharesHandler,
  revokeAllSharesHandler,
  revokeShareHandler,
  shareDocumentHandler,
  updateSharePermissionHandler,
} from '../controllers/share.controller.js';
import { csrfProtection, requireAuth } from '../middleware/auth.js';
import { uploadMiddleware } from '../middleware/upload.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const documentRouter = Router();

documentRouter.use(requireAuth);

documentRouter.get('/dashboard/summary', asyncHandler(dashboardSummaryHandler));
documentRouter.get('/', asyncHandler(listMyDocumentsHandler));
documentRouter.get('/shared-with-me', asyncHandler(listSharedWithMeHandler));
documentRouter.post(
  '/',
  csrfProtection,
  uploadMiddleware.single('file'),
  asyncHandler(uploadDocumentHandler)
);

documentRouter.get('/:id', asyncHandler(getDocumentDetailsHandler));
documentRouter.get('/:id/verify-integrity', asyncHandler(verifyDocumentIntegrityHandler));
documentRouter.get('/:id/preview', asyncHandler(previewDocumentHandler));
documentRouter.get('/:id/download', asyncHandler(downloadDocumentHandler));
documentRouter.delete('/:id', csrfProtection, asyncHandler(deleteDocumentHandler));

documentRouter.get('/:id/shares', asyncHandler(listDocumentSharesHandler));
documentRouter.post('/:id/shares', csrfProtection, asyncHandler(shareDocumentHandler));
documentRouter.post('/:id/shares/revoke-all', csrfProtection, asyncHandler(revokeAllSharesHandler));
documentRouter.patch('/:id/shares/:shareId', csrfProtection, asyncHandler(updateSharePermissionHandler));
documentRouter.post(
  '/:id/shares/:shareId/revoke',
  csrfProtection,
  asyncHandler(revokeShareHandler)
);
