import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1),
  AUTH_DRIVER: z.enum(['local', 'cognito']).default('local'),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  MAIL_DRIVER: z.enum(['console', 'ses']).default('console'),
  LOCAL_JWT_SECRET: z.string().default('dev-only-change-in-prod-minimum-32-chars-secret'),
  INTERNAL_JOB_SECRET: z.string().default('dev-internal-job-secret-change-in-prod'),
  AWS_REGION: z.string().default('us-east-1'),
  COGNITO_USER_POOL_ID: z.string().optional(),
  COGNITO_CLIENT_ID: z.string().optional(),
  S3_BUCKET_PUBLIC_MEDIA: z.string().optional(),
  S3_BUCKET_PRIVATE_DOCS: z.string().optional(),
  CLOUDFRONT_DOMAIN: z.string().optional(),
  SES_FROM_EMAIL: z.string().default('no-reply@criceco.pk'),
});

export type AppEnvConfig = z.infer<typeof envSchema>;

export function loadEnvConfig(): AppEnvConfig {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Invalid environment configuration:\n${parsed.error.message}`);
  }
  return parsed.data;
}
