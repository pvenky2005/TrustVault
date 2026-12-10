import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
  CLIENT_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  SESSION_SECRET: z
    .string()
    .min(32, 'SESSION_SECRET must be at least 32 characters'),
  SESSION_TTL_HOURS: z.coerce.number().positive().default(24),
  COOKIE_NAME: z.string().min(1).default('tv_session'),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).optional(),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  ADMIN_NAME: z.string().min(2).optional(),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(12).optional(),
  STORAGE_PROVIDER: z.enum(['r2', 'local']).default('local'),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET_NAME: z.string().optional(),
  R2_ENDPOINT: z.string().optional(),
  MAX_FILE_SIZE_BYTES: z.coerce.number().int().positive().default(10 * 1024 * 1024),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const data = parsed.data;
const isProd = data.NODE_ENV === 'production';

if (data.STORAGE_PROVIDER === 'r2') {
  if (
    !data.R2_ACCESS_KEY_ID ||
    !data.R2_SECRET_ACCESS_KEY ||
    !data.R2_BUCKET_NAME ||
    (!data.R2_ENDPOINT && !data.R2_ACCOUNT_ID)
  ) {
    console.error('Missing required Cloudflare R2 credentials when STORAGE_PROVIDER=r2');
    process.exit(1);
  }
} else if (isProd) {
  console.warn(
    '[SECURITY WARNING] STORAGE_PROVIDER=local in production. Configure STORAGE_PROVIDER=r2 and R2_* credentials for persistent private object storage.'
  );
}

export const allowedOrigins = data.CLIENT_ORIGIN.split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

export const env = {
  ...data,
  COOKIE_SAME_SITE: data.COOKIE_SAME_SITE ?? (isProd ? 'none' : 'lax'),
  COOKIE_SECURE: data.COOKIE_SECURE ?? isProd,
  allowedOrigins,
  isProd,
  isTest: data.NODE_ENV === 'test',
};
