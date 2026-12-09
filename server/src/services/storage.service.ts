import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { env } from '../config/env.js';
import { NotFoundError } from '../utils/errors.js';

export interface StorageProvider {
  putObject(params: { key: string; body: Buffer; contentType: string }): Promise<void>;
  getObjectStream(key: string): Promise<Readable>;
  deleteObject(key: string): Promise<void>;
}

class R2StorageProvider implements StorageProvider {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor() {
    const endpoint =
      env.R2_ENDPOINT || `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
    this.bucket = env.R2_BUCKET_NAME!;
    this.client = new S3Client({
      region: 'auto',
      endpoint,
      credentials: {
        accessKeyId: env.R2_ACCESS_KEY_ID!,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
      },
    });
  }

  async putObject(params: { key: string; body: Buffer; contentType: string }): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: params.key,
        Body: params.body,
        ContentType: params.contentType,
      })
    );
  }

  async getObjectStream(key: string): Promise<Readable> {
    const resp = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      })
    );
    if (!resp.Body) {
      throw new NotFoundError('Stored file not found');
    }
    return resp.Body as Readable;
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      })
    );
  }
}

/**
 * Private non-public disk adapter strictly for local development & automated tests
 * when Cloudflare R2 credentials are not configured. Never permitted in production.
 */
class LocalPrivateStorageProvider implements StorageProvider {
  private readonly rootDir: string;

  constructor() {
    if (env.isProd) {
      throw new Error('LocalPrivateStorageProvider cannot be used in production');
    }
    this.rootDir = path.resolve(process.cwd(), '.local-storage');
  }

  private resolveSafePath(key: string): string {
    const normalized = key.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
      throw new Error('Invalid storage key');
    }
    const target = path.resolve(this.rootDir, normalized);
    if (!target.startsWith(this.rootDir + path.sep)) {
      throw new Error('Storage key escapes private root directory');
    }
    return target;
  }

  async putObject(params: { key: string; body: Buffer; contentType: string }): Promise<void> {
    const filePath = this.resolveSafePath(params.key);
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    await fsp.writeFile(filePath, params.body, { mode: 0o600 });
  }

  async getObjectStream(key: string): Promise<Readable> {
    const filePath = this.resolveSafePath(key);
    try {
      await fsp.access(filePath, fs.constants.R_OK);
    } catch {
      throw new NotFoundError('Stored file not found');
    }
    return fs.createReadStream(filePath);
  }

  async deleteObject(key: string): Promise<void> {
    const filePath = this.resolveSafePath(key);
    await fsp.unlink(filePath).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err;
    });
  }
}

export const storageProvider: StorageProvider =
  env.STORAGE_PROVIDER === 'r2'
    ? new R2StorageProvider()
    : new LocalPrivateStorageProvider();
