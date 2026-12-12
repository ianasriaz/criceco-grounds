import * as crypto from 'crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PresignedUploadResult,
  StorageBucketKind,
  StoragePort,
} from '../../application/ports/storage.port';

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

@Injectable()
export class S3PresignedStorageAdapter implements StoragePort {
  readonly driver = 's3' as const;
  private readonly client: S3Client;
  private readonly publicBucket: string;
  private readonly privateBucket: string;
  private readonly cloudFrontDomain: string;

  constructor(private readonly config: ConfigService) {
    const region = this.config.get<string>('AWS_REGION') ?? 'us-east-1';
    this.publicBucket = this.config.get<string>('S3_BUCKET_PUBLIC_MEDIA') ?? '';
    this.privateBucket = this.config.get<string>('S3_BUCKET_PRIVATE_DOCS') ?? '';
    this.cloudFrontDomain = (this.config.get<string>('CLOUDFRONT_DOMAIN') ?? '').replace(
      /^https?:\/\//,
      '',
    );

    if (!this.publicBucket || !this.privateBucket) {
      throw new Error(
        'S3_BUCKET_PUBLIC_MEDIA and S3_BUCKET_PRIVATE_DOCS must be set when STORAGE_DRIVER=s3.',
      );
    }

    this.client = new S3Client({ region });
  }

  private resolveBucketName(bucket: StorageBucketKind): string {
    return bucket === 'public-media' ? this.publicBucket : this.privateBucket;
  }

  async createPresignedUpload(params: {
    bucket: StorageBucketKind;
    folder: string;
    contentType: string;
    maxBytes: number;
  }): Promise<PresignedUploadResult> {
    const ext = EXTENSION_BY_MIME[params.contentType] ?? 'bin';
    const safeFolder = params.folder.replace(/^\/+|\/+$/g, '');
    const s3Key = `${safeFolder}/${crypto.randomUUID()}.${ext}`;
    const expiresInSeconds = 300;

    const command = new PutObjectCommand({
      Bucket: this.resolveBucketName(params.bucket),
      Key: s3Key,
      ContentType: params.contentType,
    });

    const uploadUrl = await getSignedUrl(this.client, command, {
      expiresIn: expiresInSeconds,
      signableHeaders: new Set(['content-type']),
    });

    return { s3Key, uploadUrl, expiresInSeconds };
  }

  async getReadableUrl(bucket: StorageBucketKind, s3Key: string): Promise<string> {
    if (bucket === 'public-media' && this.cloudFrontDomain) {
      return `https://${this.cloudFrontDomain}/${s3Key}`;
    }

    const command = new GetObjectCommand({
      Bucket: this.resolveBucketName(bucket),
      Key: s3Key,
    });
    return getSignedUrl(this.client, command, { expiresIn: 600 });
  }

  async deleteObject(bucket: StorageBucketKind, s3Key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.resolveBucketName(bucket),
        Key: s3Key,
      }),
    );
  }
}
