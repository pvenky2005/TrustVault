import { Request, Response } from 'express';
import { exportAuditLogs, listAuditLogs, verifyAuditChain } from '../services/audit.service.js';
import { auditQuerySchema, uuidParamSchema } from '../validators/document.validators.js';

export async function listAuditLogsHandler(req: Request, res: Response): Promise<void> {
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

export async function listDocumentAuditLogsHandler(req: Request, res: Response): Promise<void> {
  const documentId = uuidParamSchema.parse(req.params.id);
  const query = auditQuerySchema.parse(req.query);
  const result = await listAuditLogs({
    requesterId: req.user!.id,
    requesterRole: req.user!.role,
    documentId,
    action: query.action,
    page: query.page,
    limit: query.limit,
  });
  res.json(result);
}

export async function verifyAuditChainHandler(_req: Request, res: Response): Promise<void> {
  const integrity = await verifyAuditChain();
  res.json({ integrity });
}

export async function exportAuditLogsHandler(req: Request, res: Response): Promise<void> {
  const query = auditQuerySchema.parse(req.query);
  const format = req.query.format === 'csv' ? 'csv' : 'json';
  const exported = await exportAuditLogs({
    requesterId: req.user!.id,
    requesterRole: req.user!.role,
    documentId: query.documentId,
    action: query.action,
    format,
  });

  res.setHeader('Content-Type', exported.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(exported.body);
}
