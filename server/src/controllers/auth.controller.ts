import { Request, Response } from 'express';
import { env } from '../config/env.js';
import { CSRF_COOKIE_NAME, getSessionCookieOptions } from '../middleware/auth.js';
import {
  changeUserPassword,
  getAccountProfileSummary,
  listActiveSessions,
  loginUser,
  logoutSession,
  registerUser,
  revokeOtherSessions,
  revokeSessionById,
  updateUserProfile,
} from '../services/auth.service.js';
import { uuidParamSchema } from '../validators/document.validators.js';
import {
  createPreAuthCsrfToken,
  deriveSessionCsrfToken,
} from '../utils/crypto.js';
import {
  changePasswordSchema,
  loginSchema,
  registerSchema,
  updateProfileSchema,
} from '../validators/auth.validators.js';

export function getCsrfTokenHandler(req: Request, res: Response): void {
  if (req.session) {
    const csrfToken = deriveSessionCsrfToken(req.session.id, req.session.csrfSecret);
    res.json({ csrfToken });
    return;
  }

  const csrfToken = createPreAuthCsrfToken();
  res.json({ csrfToken });
}

export async function sessionStatusHandler(req: Request, res: Response): Promise<void> {
  if (!req.user || !req.session) {
    res.json({
      authenticated: false,
      user: null,
      session: null,
      profileStats: null,
      csrfToken: createPreAuthCsrfToken(),
    });
    return;
  }

  const { user, activeSessionsCount, profileStats } = await getAccountProfileSummary(req.user.id);
  res.json({
    authenticated: true,
    user,
    session: {
      id: req.session.id,
      expiresAt: req.session.expiresAt,
      activeSessionsCount,
    },
    profileStats,
    csrfToken: deriveSessionCsrfToken(req.session.id, req.session.csrfSecret),
  });
}

export async function registerHandler(req: Request, res: Response): Promise<void> {
  const input = registerSchema.parse(req.body);
  const user = await registerUser(input);
  res.status(201).json({ user });
}

export async function loginHandler(req: Request, res: Response): Promise<void> {
  const input = loginSchema.parse(req.body);
  const previousToken = req.cookies?.[env.COOKIE_NAME];
  const result = await loginUser({
    email: input.email,
    password: input.password,
    previousToken: typeof previousToken === 'string' ? previousToken : undefined,
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
  });

  res.cookie(env.COOKIE_NAME, result.rawSessionToken, getSessionCookieOptions(result.ttlMs));
  res.clearCookie(CSRF_COOKIE_NAME, getSessionCookieOptions());
  res.status(200).json({
    user: result.user,
    session: result.session,
    csrfToken: result.csrfToken,
  });
}

export async function logoutHandler(req: Request, res: Response): Promise<void> {
  const rawToken = req.cookies?.[env.COOKIE_NAME];
  await logoutSession(typeof rawToken === 'string' ? rawToken : undefined);
  res.clearCookie(env.COOKIE_NAME, getSessionCookieOptions());
  res.clearCookie(CSRF_COOKIE_NAME, getSessionCookieOptions());
  res.status(200).json({ message: 'Logged out successfully' });
}

export async function meHandler(req: Request, res: Response): Promise<void> {
  const { user, activeSessionsCount, profileStats } = await getAccountProfileSummary(req.user!.id);
  res.json({
    user,
    session: {
      id: req.session!.id,
      expiresAt: req.session!.expiresAt,
      activeSessionsCount,
    },
    profileStats,
    csrfToken: deriveSessionCsrfToken(req.session!.id, req.session!.csrfSecret),
  });
}

export async function updateProfileHandler(req: Request, res: Response): Promise<void> {
  const input = updateProfileSchema.parse(req.body);
  const user = await updateUserProfile(req.user!.id, input.name);
  res.json({ user });
}

export async function changePasswordHandler(req: Request, res: Response): Promise<void> {
  const input = changePasswordSchema.parse(req.body);
  await changeUserPassword({
    userId: req.user!.id,
    currentSessionId: req.session!.id,
    currentPassword: input.currentPassword,
    newPassword: input.newPassword,
  });
  res.json({ message: 'Password updated successfully' });
}

export async function listSessionsHandler(req: Request, res: Response): Promise<void> {
  const sessions = await listActiveSessions(req.user!.id, req.session!.id);
  res.json({ sessions });
}

export async function revokeSessionHandler(req: Request, res: Response): Promise<void> {
  const sessionId = uuidParamSchema.parse(req.params.sessionId);
  await revokeSessionById(req.user!.id, sessionId);
  res.json({ message: 'Session terminated successfully' });
}

export async function revokeOtherSessionsHandler(req: Request, res: Response): Promise<void> {
  const result = await revokeOtherSessions(req.user!.id, req.session!.id);
  res.json({ ...result, message: 'All other sessions terminated' });
}
