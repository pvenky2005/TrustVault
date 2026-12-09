import multer from 'multer';
import { env } from '../config/env.js';

export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.MAX_FILE_SIZE_BYTES,
    files: 1,
    fields: 5,
  },
});
