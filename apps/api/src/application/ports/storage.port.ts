export type StorageBucketKind = 'public-media' | 'private-docs';

export interface PresignedUploadResult {
  s3Key: string;
  uploadUrl: string;
  expiresInSeconds: number;
}

/**
 * Hexagonal port for file uploads (ground photos, CNIC docs, payment receipts).
 * AWS S3 + CloudFront -> S3PresignedStorageAdapter (STORAGE_DRIVER=s3).
 */
export interface StoragePort {
  readonly driver: 'local' | 's3';
  createPresignedUpload(params: {
    bucket: StorageBucketKind;
    folder: string;
    contentType: string;
    maxBytes: number;
  }): Promise<PresignedUploadResult>;
  getReadableUrl(bucket: StorageBucketKind, s3Key: string): Promise<string>;
  deleteObject(bucket: StorageBucketKind, s3Key: string): Promise<void>;
}
