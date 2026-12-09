import { Role } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import {
  deriveSessionCsrfToken,
  sha256Hex,
  timingSafeEqualHex,
  verifyPreAuthCsrfCookie,
} from '../utils/crypto.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

export const CSRF_COOKIE_NAME = 'tv_csrf_sig';

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
}

export interface ActiveSession {
  id: string;
  csrfSecret: string;
  expiresAt: Date;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      session?: ActiveSession;
    }
  }
}

export function getSessionCookieOptions(maxAgeMs?: number) {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    path: '/',
    ...(maxAgeMs !== undefined ? { maxAge: maxAgeMs } : {}),
  } as const;
}

export async function attachSession(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const rawToken = req.cookies?.[env.COOKIE_NAME];
    if (!rawToken || typeof rawToken !== 'string') {
      next();
      return;
    }

    const tokenHash = sha256Hex(rawToken);
    const session = await prisma.session.findUnique({
      where: { tokenHash },
      include: {
        user: {
          select: { id: true, name: true, email: true, role: true, isActive: true },
        },
      },
    });

    if (!session) {
      next();
      return;
    }

    if (session.expiresAt.getTime() <= Date.now()) {
      await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
      next();
      return;
    }

    if (!session.user.isActive) {
      await prisma.session.deleteMany({ where: { userId: session.user.id } }).catch(() => undefined);
      next(new ForbiddenError('Account is suspended. Contact an administrator.', 'ACCOUNT_SUSPENDED'));
      return;
    }

    req.user = session.user;
    req.session = {
      id: session.id,
      csrfSecret: session.csrfSecret,
      expiresAt: session.expiresAt,
    };
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user || !req.session) {
    next(new UnauthorizedError('Authentication required'));
    return;
  }
  next();
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user || !req.session) {
    next(new UnauthorizedError('Authentication required'));
    return;
  }
  if (req.user.role !== Role.ADMIN) {
    next(new ForbiddenError('Administrator privileges required'));
    return;
  }
  next();
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function csrfProtection(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const origin = req.headers.origin;
  if (origin && !env.allowedOrigins.includes(origin)) {
    next(new ForbiddenError('Origin not permitted', 'CSRF_ORIGIN_MISMATCH'));
    return;
  }

  const headerToken = req.headers['x-csrf-token'];
  if (typeof headerToken !== 'string' || !headerToken) {
    next(new ForbiddenError('Missing CSRF token', 'CSRF_INVALID'));
    return;
  }

  if (req.session) {
    const expected = deriveSessionCsrfToken(req.session.id, req.session.csrfSecret);
    if (!timingSafeEqualHex(headerToken, expected)) {
      next(new ForbiddenError('Invalid CSRF token', 'CSRF_INVALID'));
      return;
    }
    next();
    return;
  }

  const preAuthCookie = req.cookies?.[CSRF_COOKIE_NAME];
  if (!verifyPreAuthCsrfCookie(preAuthCookie, headerToken)) {
    next(new ForbiddenError('Invalid CSRF token', 'CSRF_INVALID'));
    return;
  }

  next();
}
