import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export interface IR2Service {
  createPresignedUploadUrl(
    key: string,
    contentType: string,
    expiresInSec?: number
  ): Promise<string>;
  createPresignedDownloadUrl(
    key: string,
    expiresInSec?: number
  ): Promise<string>;
}

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  endpoint?: string;
}

export const DEFAULT_UPLOAD_EXPIRES_IN_SEC = 900; // 15 minutes verbatim
export const DEFAULT_DOWNLOAD_EXPIRES_IN_SEC = 3600; // 60 minutes verbatim

export class R2Service implements IR2Service {
  private client: S3Client;
  private bucketName: string;

  constructor(config: R2Config, client?: S3Client) {
    this.bucketName = config.bucketName;
    const endpoint =
      config.endpoint ??
      `https://${config.accountId}.r2.cloudflarestorage.com`;

    this.client =
      client ??
      new S3Client({
        region: 'auto',
        endpoint,
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      });
  }

  async createPresignedUploadUrl(
    key: string,
    contentType: string,
    expiresInSec: number = DEFAULT_UPLOAD_EXPIRES_IN_SEC
  ): Promise<string> {
    const command = new PutObjectCommand({
      Bucket: this.bucketName,
      Key: key,
      ContentType: contentType,
    });
    return getSignedUrl(this.client, command, { expiresIn: expiresInSec });
  }

  async createPresignedDownloadUrl(
    key: string,
    expiresInSec: number = DEFAULT_DOWNLOAD_EXPIRES_IN_SEC
  ): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucketName,
      Key: key,
    });
    return getSignedUrl(this.client, command, { expiresIn: expiresInSec });
  }
}

export class MockR2Service implements IR2Service {
  private baseUrl: string;

  constructor(baseUrl: string = 'https://r2.test.mock') {
    this.baseUrl = baseUrl;
  }

  async createPresignedUploadUrl(
    key: string,
    contentType: string,
    expiresInSec: number = DEFAULT_UPLOAD_EXPIRES_IN_SEC
  ): Promise<string> {
    return `${this.baseUrl}/upload/${key}?contentType=${encodeURIComponent(contentType)}&expiresIn=${expiresInSec}`;
  }

  async createPresignedDownloadUrl(
    key: string,
    expiresInSec: number = DEFAULT_DOWNLOAD_EXPIRES_IN_SEC
  ): Promise<string> {
    return `${this.baseUrl}/download/${key}?expiresIn=${expiresInSec}`;
  }
}
