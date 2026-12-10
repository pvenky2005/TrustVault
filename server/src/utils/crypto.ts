import crypto from 'node:crypto';
import argon2 from 'argon2';
import { env } from '../config/env.js';

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export function generateRandomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function hmacSha256Hex(secret: string, message: string): string {
  return crypto.createHmac('sha256', secret).update(message, 'utf8').digest('hex');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || a.length === 0) {
    return false;
  }
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function deriveSessionCsrfToken(sessionId: string, csrfSecret: string): string {
  return hmacSha256Hex(env.SESSION_SECRET, `session:${sessionId}:${csrfSecret}`);
}

export function createPreAuthCsrfToken(): string {
  const nonce = generateRandomToken(16);
  const ts = Date.now().toString(36);
  const sig = hmacSha256Hex(env.SESSION_SECRET, `preauth:${nonce}:${ts}`);
  return `${nonce}.${ts}.${sig}`;
}

export function verifyPreAuthCsrfToken(headerToken: string | undefined): boolean {
  if (!headerToken) return false;
  const parts = headerToken.split('.');
  if (parts.length !== 3) return false;
  const [nonce, ts, sig] = parts;
  if (!nonce || !ts || !sig) return false;
  const issuedAt = Number.parseInt(ts, 36);
  if (Number.isNaN(issuedAt) || Date.now() - issuedAt > 2 * 60 * 60 * 1000) {
    return false;
  }
  const expectedSig = hmacSha256Hex(env.SESSION_SECRET, `preauth:${nonce}:${ts}`);
  return timingSafeEqualHex(sig, expectedSig);
}

export function signPreAuthCsrfNonce(nonce: string): string {
  const sig = hmacSha256Hex(env.SESSION_SECRET, `preauth:${nonce}`);
  return `${nonce}.${sig}`;
}

export function verifyPreAuthCsrfCookie(cookieValue: string | undefined, headerToken: string | undefined): boolean {
  if (!cookieValue || !headerToken) return false;
  const parts = cookieValue.split('.');
  if (parts.length !== 2) return false;
  const [nonce, sig] = parts;
  if (!nonce || !sig) return false;
  const expectedSig = hmacSha256Hex(env.SESSION_SECRET, `preauth:${nonce}`);
  return timingSafeEqualHex(sig, expectedSig) && timingSafeEqualHex(nonce, headerToken);
}

export function sha256BufferHex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function sha256StreamHex(stream: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', (err) => reject(err));
  });
}
