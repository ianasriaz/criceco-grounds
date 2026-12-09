import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Injectable } from '@nestjs/common';
import {
  PresignedUploadResult,
  StorageBucketKind,
  StoragePort,
} from '../../application/ports/storage.port';

@Injectable()
export class LocalStorageAdapter implements StoragePort {
  readonly driver = 'local' as const;
  private readonly baseDir = path.resolve(process.cwd(), 'local_uploads');

  async createPresignedUpload(params: {
    bucket: StorageBucketKind;
    folder: string;
    contentType: string;
    maxBytes: number;
  }): Promise<PresignedUploadResult> {
    const ext = params.contentType.split('/')[1]?.replace('jpeg', 'jpg') ?? 'bin';
    const s3Key = `${params.folder}/${crypto.randomUUID()}.${ext}`;
    return {
      s3Key,
      uploadUrl: `http://localhost:${process.env.API_PORT ?? 4000}/api/v1/local-storage/${params.bucket}/${encodeURIComponent(s3Key)}`,
      expiresInSeconds: 300,
    };
  }

  async getReadableUrl(bucket: StorageBucketKind, s3Key: string): Promise<string> {
    return `http://localhost:${process.env.API_PORT ?? 4000}/api/v1/local-storage/${bucket}/${encodeURIComponent(s3Key)}`;
  }

  async deleteObject(bucket: StorageBucketKind, s3Key: string): Promise<void> {
    const target = path.join(this.baseDir, bucket, s3Key);
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  }
}
