import { Request, Response } from 'express';
import {
  listDocumentShares,
  revokeAllDocumentShares,
  revokeDocumentShare,
  searchUsersByEmail,
  shareDocument,
  updateSharePermission,
} from '../services/share.service.js';
import { shareDocumentSchema, updateShareSchema } from '../validators/document.validators.js';

export async function searchUsersHandler(req: Request, res: Response): Promise<void> {
  const query = typeof req.query.email === 'string' ? req.query.email : '';
  const users = await searchUsersByEmail({
    requesterId: req.user!.id,
    query,
  });
  res.json({ users });
}

export async function listDocumentSharesHandler(req: Request, res: Response): Promise<void> {
  const shares = await listDocumentShares({
    userId: req.user!.id,
    documentId: req.params.id,
  });
  res.json({ shares });
}

export async function shareDocumentHandler(req: Request, res: Response): Promise<void> {
  const input = shareDocumentSchema.parse(req.body);
  const share = await shareDocument({
    actorId: req.user!.id,
    documentId: req.params.id,
    recipientUserId: input.recipientUserId,
    permission: input.permission,
    expiresAt: input.expiresAt,
  });
  res.status(201).json({ share });
}

export async function updateSharePermissionHandler(req: Request, res: Response): Promise<void> {
  const input = updateShareSchema.parse(req.body);
  const share = await updateSharePermission({
    actorId: req.user!.id,
    documentId: req.params.id,
    shareId: req.params.shareId,
    permission: input.permission,
    expiresAt: input.expiresAt,
  });
  res.json({ share });
}

export async function revokeShareHandler(req: Request, res: Response): Promise<void> {
  const share = await revokeDocumentShare({
    actorId: req.user!.id,
    documentId: req.params.id,
    shareId: req.params.shareId,
  });
  res.json({ share, message: 'Access revoked immediately' });
}

export async function revokeAllSharesHandler(req: Request, res: Response): Promise<void> {
  const result = await revokeAllDocumentShares({
    actorId: req.user!.id,
    documentId: req.params.id,
  });
  res.json({
    ...result,
    message:
      result.revokedCount > 0
        ? `Revoked access for ${result.revokedCount} recipient(s)`
        : 'No active shares to revoke',
  });
}
