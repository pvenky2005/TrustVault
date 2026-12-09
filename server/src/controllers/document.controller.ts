import { Request, Response } from 'express';
import {
  deleteDocument,
  getDocumentDetails,
  getUserDashboardSummary,
  listOwnedDocuments,
  listSharedWithMe,
  streamAuthorizedDocument,
  uploadDocument,
  verifyDocumentStorageIntegrity,
} from '../services/document.service.js';
import { BadRequestError } from '../utils/errors.js';
import { paginationQuerySchema } from '../validators/document.validators.js';

function buildContentDisposition(mode: 'preview' | 'download', originalFileName: string): string {
  const type = mode === 'preview' ? 'inline' : 'attachment';
  const asciiFallback = originalFileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const encoded = encodeURIComponent(originalFileName);
  return `${type}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export async function dashboardSummaryHandler(req: Request, res: Response): Promise<void> {
  const summary = await getUserDashboardSummary(req.user!.id);
  res.json(summary);
}

export async function uploadDocumentHandler(req: Request, res: Response): Promise<void> {
  if (!req.file) {
    throw new BadRequestError('Please attach a document file to upload', 'FILE_REQUIRED');
  }
  const document = await uploadDocument({
    ownerId: req.user!.id,
    file: req.file,
  });
  res.status(201).json({ document });
}

export async function listMyDocumentsHandler(req: Request, res: Response): Promise<void> {
  const query = paginationQuerySchema.parse(req.query);
  const result = await listOwnedDocuments({
    userId: req.user!.id,
    search: query.search,
    page: query.page,
    limit: query.limit,
  });
  res.json(result);
}

export async function listSharedWithMeHandler(req: Request, res: Response): Promise<void> {
  const query = paginationQuerySchema.parse(req.query);
  const result = await listSharedWithMe({
    userId: req.user!.id,
    search: query.search,
    page: query.page,
    limit: query.limit,
  });
  res.json(result);
}

export async function getDocumentDetailsHandler(req: Request, res: Response): Promise<void> {
  const document = await getDocumentDetails({
    userId: req.user!.id,
    documentId: req.params.id,
  });
  res.json({ document });
}

export async function previewDocumentHandler(req: Request, res: Response): Promise<void> {
  const { document, stream } = await streamAuthorizedDocument({
    userId: req.user!.id,
    documentId: req.params.id,
    mode: 'preview',
  });

  res.setHeader('Content-Type', document.mimeType);
  res.setHeader('Content-Length', String(document.fileSize));
  res.setHeader('Content-Disposition', buildContentDisposition('preview', document.originalFileName));
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

  stream.on('error', (err) => {
    if (!res.headersSent) {
      res.status(500).json({ error: { code: 'STREAM_ERROR', message: 'Failed to stream document' } });
    } else {
      res.destroy(err);
    }
  });

  stream.pipe(res);
}

export async function downloadDocumentHandler(req: Request, res: Response): Promise<void> {
  const { document, stream } = await streamAuthorizedDocument({
    userId: req.user!.id,
    documentId: req.params.id,
    mode: 'download',
  });

  res.setHeader('Content-Type', document.mimeType);
  res.setHeader('Content-Length', String(document.fileSize));
  res.setHeader('Content-Disposition', buildContentDisposition('download', document.originalFileName));
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  stream.on('error', (err) => {
    if (!res.headersSent) {
      res.status(500).json({ error: { code: 'STREAM_ERROR', message: 'Failed to stream document' } });
    } else {
      res.destroy(err);
    }
  });

  stream.pipe(res);
}

export async function deleteDocumentHandler(req: Request, res: Response): Promise<void> {
  await deleteDocument({
    userId: req.user!.id,
    documentId: req.params.id,
  });
  res.status(200).json({ message: 'Document deleted successfully' });
}

export async function verifyDocumentIntegrityHandler(req: Request, res: Response): Promise<void> {
  const integrity = await verifyDocumentStorageIntegrity({
    userId: req.user!.id,
    documentId: req.params.id,
  });
  res.json({ integrity });
}
