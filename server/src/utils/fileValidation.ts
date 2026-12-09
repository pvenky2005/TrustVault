import path from 'node:path';
import { BadRequestError } from './errors.js';

export interface AllowedFormatRule {
  extensions: string[];
  mimeTypes: string[];
  canonicalMimeType: string;
}

const ALLOWED_FORMATS: AllowedFormatRule[] = [
  {
    extensions: ['.pdf'],
    mimeTypes: ['application/pdf'],
    canonicalMimeType: 'application/pdf',
  },
  {
    extensions: ['.png'],
    mimeTypes: ['image/png'],
    canonicalMimeType: 'image/png',
  },
  {
    extensions: ['.jpg', '.jpeg'],
    mimeTypes: ['image/jpeg', 'image/jpg'],
    canonicalMimeType: 'image/jpeg',
  },
  {
    extensions: ['.txt'],
    mimeTypes: ['text/plain'],
    canonicalMimeType: 'text/plain',
  },
  {
    extensions: ['.doc'],
    mimeTypes: ['application/msword'],
    canonicalMimeType: 'application/msword',
  },
  {
    extensions: ['.docx'],
    mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    canonicalMimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
];

function startsWithBytes(buf: Buffer, bytes: number[]): boolean {
  if (buf.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i += 1) {
    if (buf[i] !== bytes[i]) return false;
  }
  return true;
}

function verifyMagicBytes(ext: string, buf: Buffer): boolean {
  switch (ext) {
    case '.pdf':
      // %PDF-
      return startsWithBytes(buf, [0x25, 0x50, 0x44, 0x46, 0x2d]);
    case '.png':
      // 89 50 4E 47 0D 0A 1A 0A
      return startsWithBytes(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case '.jpg':
    case '.jpeg':
      // FF D8 FF
      return startsWithBytes(buf, [0xff, 0xd8, 0xff]);
    case '.doc':
      // OLE2 Compound File Binary Format: D0 CF 11 E0 A1 B1 1A E1
      return startsWithBytes(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case '.docx': {
      // ZIP header (PK\x03\x04) + OOXML marker
      if (!startsWithBytes(buf, [0x50, 0x4b, 0x03, 0x04])) return false;
      const sample = buf.toString('latin1');
      return sample.includes('[Content_Types].xml') || sample.includes('word/');
    }
    case '.txt': {
      // Reject NUL bytes and invalid UTF-8 sequences
      if (buf.includes(0x00)) return false;
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(buf);
        return true;
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}

/**
 * Sanitizes a user-supplied filename for metadata display and Content-Disposition headers.
 * Strips directory paths, traversal sequences, null bytes, and control characters.
 */
export function sanitizeOriginalFileName(rawName: string): string {
  const withoutNulls = rawName.replace(/\0/g, '');
  const baseName = path.posix.basename(withoutNulls.replace(/\\/g, '/'));
  const cleaned = baseName
    .replace(/[\r\n\t<>:"/\\|?*\x00-\x1f\x7f]/g, '_')
    .replace(/^\.+/, '')
    .trim();

  if (!cleaned) {
    throw new BadRequestError('Invalid filename', 'INVALID_FILENAME');
  }
  return cleaned.slice(0, 180);
}

export function validateUploadedFile(file: Express.Multer.File): {
  safeOriginalName: string;
  extension: string;
  canonicalMimeType: string;
} {
  if (!file || !file.buffer || file.size === 0 || file.buffer.length === 0) {
    throw new BadRequestError('Uploaded file is empty or missing', 'EMPTY_FILE');
  }

  // Reject explicit path traversal attempts or path separators in raw filename
  if (
    file.originalname.includes('..') ||
    file.originalname.includes('/') ||
    file.originalname.includes('\\') ||
    file.originalname.includes('\0')
  ) {
    throw new BadRequestError('Invalid file path in filename', 'INVALID_FILENAME');
  }

  const safeOriginalName = sanitizeOriginalFileName(file.originalname);
  const ext = path.extname(safeOriginalName).toLowerCase();

  const rule = ALLOWED_FORMATS.find((f) => f.extensions.includes(ext));
  if (!rule) {
    throw new BadRequestError(
      'Unsupported file extension. Allowed formats: PDF, DOC, DOCX, TXT, PNG, JPG, JPEG',
      'INVALID_FILE_TYPE'
    );
  }

  const declaredMime = (file.mimetype || '').toLowerCase().split(';')[0].trim();
  if (!rule.mimeTypes.includes(declaredMime)) {
    throw new BadRequestError(
      `MIME type "${declaredMime || 'unknown'}" does not match file extension "${ext}"`,
      'MIME_MISMATCH'
    );
  }

  if (!verifyMagicBytes(ext, file.buffer)) {
    throw new BadRequestError(
      'File content signature does not match declared file type',
      'INVALID_FILE_SIGNATURE'
    );
  }

  return {
    safeOriginalName,
    extension: ext,
    canonicalMimeType: rule.canonicalMimeType,
  };
}
