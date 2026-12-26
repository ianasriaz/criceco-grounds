import { execFileSync } from 'node:child_process';

// Construct DATABASE_URL from AWS Secrets Manager DB_CREDENTIALS_JSON if present (ECS Fargate)
if (!process.env.DATABASE_URL && process.env.DB_CREDENTIALS_JSON) {
  try {
    const creds = JSON.parse(process.env.DB_CREDENTIALS_JSON);
    const user = encodeURIComponent(creds.username);
    const pass = encodeURIComponent(creds.password);
    const host = process.env.DB_HOST || creds.host;
    const port = creds.port ?? 5432;
    const db = creds.dbname ?? 'criceco_grounds';
    process.env.DATABASE_URL = `postgresql://${user}:${pass}@${host}:${port}/${db}?sslmode=require`;
  } catch (err) {
    console.error('[start-prod] Failed to parse DB_CREDENTIALS_JSON:', err);
  }
}

if (process.env.DATABASE_URL) {
  console.log('[start-prod] Running prisma migrate deploy...');
  execFileSync(
    'npx',
    ['prisma', 'migrate', 'deploy', '--schema=apps/api/prisma/schema.prisma'],
    { stdio: 'inherit', env: process.env },
  );
}

console.log('[start-prod] Starting CricEco Grounds API...');
await import('../dist/src/main.js');
