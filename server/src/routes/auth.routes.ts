import { Router } from 'express';
import {
  changePasswordHandler,
  getCsrfTokenHandler,
  listSessionsHandler,
  loginHandler,
  logoutHandler,
  meHandler,
  registerHandler,
  revokeOtherSessionsHandler,
  revokeSessionHandler,
  sessionStatusHandler,
  updateProfileHandler,
} from '../controllers/auth.controller.js';
import { csrfProtection, requireAuth } from '../middleware/auth.js';
import { authRateLimiter } from '../middleware/security.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const authRouter = Router();

authRouter.get('/csrf', getCsrfTokenHandler);
authRouter.get('/session', asyncHandler(sessionStatusHandler));
authRouter.post('/register', authRateLimiter, csrfProtection, asyncHandler(registerHandler));
authRouter.post('/login', authRateLimiter, csrfProtection, asyncHandler(loginHandler));
authRouter.post('/logout', csrfProtection, asyncHandler(logoutHandler));
authRouter.get('/me', requireAuth, asyncHandler(meHandler));
authRouter.patch('/profile', requireAuth, csrfProtection, asyncHandler(updateProfileHandler));
authRouter.post('/change-password', requireAuth, csrfProtection, asyncHandler(changePasswordHandler));
authRouter.get('/sessions', requireAuth, asyncHandler(listSessionsHandler));
authRouter.delete('/sessions/:sessionId', requireAuth, csrfProtection, asyncHandler(revokeSessionHandler));
authRouter.post('/sessions/revoke-others', requireAuth, csrfProtection, asyncHandler(revokeOtherSessionsHandler));
