import cookieParser from 'cookie-parser';
import express from 'express';
import { getDb } from './config/db.js';
import { env } from './config/env.js';
import { attachSession } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { apiRateLimiter, corsMiddleware, helmetMiddleware } from './middleware/security.js';
import { adminRouter } from './routes/admin.routes.js';
import { auditRouter } from './routes/audit.routes.js';
import { authRouter } from './routes/auth.routes.js';
import { documentRouter } from './routes/document.routes.js';
import { userRouter } from './routes/user.routes.js';
import { NotFoundError } from './utils/errors.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(helmetMiddleware);
  app.use(corsMiddleware);
  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());
  app.use(apiRateLimiter);
  app.use(attachSession);

  app.get('/api/health', async (_req, res) => {
    try {
      const db = await getDb();
      await db.command({ ping: 1 });
      res.json({
        status: 'ok',
        service: 'vaultsecure-api',
        database: 'mongodb-atlas',
        storageProvider: env.STORAGE_PROVIDER,
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        status: 'degraded',
        service: 'vaultsecure-api',
      });
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/documents', documentRouter);
  app.use('/api/users', userRouter);
  app.use('/api/audit', auditRouter);
  app.use('/api/admin', adminRouter);

  app.use((_req, _res, next) => {
    next(new NotFoundError('API route not found'));
  });

  app.use(errorHandler);

  return app;
}
