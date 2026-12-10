import { NextFunction, Request, Response } from 'express';
import { getCollections, Role } from '../config/db.js';
import { env } from '../config/env.js';
import {
  deriveSessionCsrfToken,
  sha256Hex,
  timingSafeEqualHex,
  verifyPreAuthCsrfCookie,
  verifyPreAuthCsrfToken,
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
    const cols = await getCollections();
    const session = await cols.sessions.findOne({ tokenHash });

    if (!session) {
      next();
      return;
    }

    if (session.expiresAt.getTime() <= Date.now()) {
      await cols.sessions.deleteOne({ _id: session._id }).catch(() => undefined);
      next();
      return;
    }

    const user = await cols.users.findOne(
      { _id: session.userId },
      { projection: { name: 1, email: 1, role: 1, isActive: 1 } }
    );

    if (!user) {
      next();
      return;
    }

    if (!user.isActive) {
      await cols.sessions.deleteMany({ userId: user._id }).catch(() => undefined);
      next(new ForbiddenError('Account is suspended. Contact an administrator.', 'ACCOUNT_SUSPENDED'));
      return;
    }

    req.user = {
      id: user._id.toHexString(),
      name: user.name,
      email: user.email,
      role: user.role,
      isActive: user.isActive,
    };
    req.session = {
      id: session._id.toHexString(),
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
  if (
    !verifyPreAuthCsrfToken(headerToken) &&
    !verifyPreAuthCsrfCookie(preAuthCookie, headerToken)
  ) {
    next(new ForbiddenError('Invalid CSRF token', 'CSRF_INVALID'));
    return;
  }

  next();
}
