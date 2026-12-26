import * as cdk from 'aws-cdk-lib';
import { CricEcoCoreServicesStack } from '../lib/core-services-stack';
import { CricEcoDatabaseStack } from '../lib/database-stack';
import { CricEcoApiStack } from '../lib/ecs-api-stack';

const app = new cdk.App();

const account = process.env.CDK_DEFAULT_ACCOUNT ?? '855735869000';
const region = process.env.CDK_DEFAULT_REGION ?? 'us-east-1';
const devAllowedCidr =
  (app.node.tryGetContext('devAllowedCidr') as string | undefined) ?? '39.58.157.141/32';
const amplifyWebOrigin = 'https://main.d29bsuv4zq3mrq.amplifyapp.com';
const corsOrigin =
  (app.node.tryGetContext('corsOrigin') as string | undefined) ??
  `${amplifyWebOrigin},http://localhost:3000,http://127.0.0.1:3000`;
const githubRepo =
  (app.node.tryGetContext('githubRepo') as string | undefined) ?? 'ianasriaz/criceco-grounds';

// Ephemeral FinOps runtime toggle:
// -c runtimeEnabled=false -> deletes ALB + ECS + RDS ($0/hr idle) while keeping CloudFront URL, Cognito, S3, ECR & VPC
// -c runtimeEnabled=true -c restoreSnapshotId=<snap> -> restores full PostgreSQL 17 DB + live ECS/ALB in ~8-10 min
const runtimeCtx = app.node.tryGetContext('runtimeEnabled');
const runtimeEnabled = runtimeCtx === undefined ? true : String(runtimeCtx) !== 'false';
const restoreSnapshotId = app.node.tryGetContext('restoreSnapshotId') as string | undefined;
const retainedDbSecretArn =
  (app.node.tryGetContext('retainedDbSecretArn') as string | undefined) ??
  'arn:aws:secretsmanager:us-east-1:855735869000:secret:criceco/dev/db-credentials-NCoWjl';

const dbDevStack = new CricEcoDatabaseStack(app, 'CricEcoDatabaseDevStack', {
  env: { account, region },
  description: 'CricEco Ground Management Platform - Dev VPC and RDS PostgreSQL 17 database',
  environmentName: 'dev',
  publiclyAccessible: true,
  devAllowedCidr,
  runtimeEnabled,
  restoreSnapshotId,
  retainedDbSecretArn,
});

const coreDevStack = new CricEcoCoreServicesStack(app, 'CricEcoCoreServicesDevStack', {
  env: { account, region },
  description: 'CricEco Ground Management Platform - Dev Cognito, S3 buckets and CloudFront CDN',
  environmentName: 'dev',
  allowedCorsOrigins: [amplifyWebOrigin, 'http://localhost:3000', 'http://127.0.0.1:3000'],
});

const apiDevStack = new CricEcoApiStack(app, 'CricEcoApiDevStack', {
  env: { account, region },
  description: 'CricEco Ground Management Platform - ECS Fargate API, ALB, CloudFront HTTPS, OIDC and Worker',
  environmentName: 'dev',
  runtimeEnabled,
  vpc: dbDevStack.vpc,
  dbSecurityGroup: dbDevStack.dbSecurityGroup,
  dbInstance: dbDevStack.dbInstance,
  dbSecret: dbDevStack.dbSecret,
  userPool: coreDevStack.userPool,
  webAppClientId: coreDevStack.webAppClient.userPoolClientId,
  mediaBucket: coreDevStack.mediaBucket,
  privateDocsBucket: coreDevStack.privateDocsBucket,
  cloudFrontMediaDomain: coreDevStack.mediaDistribution.distributionDomainName,
  corsOrigin,
  githubRepo,
  initialDesiredCount: 1,
});

for (const stack of [dbDevStack, coreDevStack, apiDevStack]) {
  cdk.Tags.of(stack).add('Project', 'CricEco');
  cdk.Tags.of(stack).add('Module', 'GroundSystem');
  cdk.Tags.of(stack).add('Environment', 'dev');
  cdk.Tags.of(stack).add('ManagedBy', 'aws-cdk');
}
