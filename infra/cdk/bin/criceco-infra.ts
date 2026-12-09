import * as cdk from 'aws-cdk-lib';
import { CricEcoAppRunnerStack } from '../lib/app-runner-stack';
import { CricEcoCoreServicesStack } from '../lib/core-services-stack';
import { CricEcoDatabaseStack } from '../lib/database-stack';

const app = new cdk.App();

const account = process.env.CDK_DEFAULT_ACCOUNT ?? '855735869000';
const region = process.env.CDK_DEFAULT_REGION ?? 'us-east-1';
const devAllowedCidr = (app.node.tryGetContext('devAllowedCidr') as string | undefined) ?? '39.58.169.213/32';
const corsOrigin = (app.node.tryGetContext('corsOrigin') as string | undefined) ?? 'http://localhost:3000';
const imageTag = (app.node.tryGetContext('imageTag') as string | undefined) ?? 'latest';

const dbDevStack = new CricEcoDatabaseStack(app, 'CricEcoDatabaseDevStack', {
  env: { account, region },
  description: 'CricEco Ground Management Platform - Dev VPC and RDS PostgreSQL 17 database',
  environmentName: 'dev',
  publiclyAccessible: true,
  devAllowedCidr,
});

const coreDevStack = new CricEcoCoreServicesStack(app, 'CricEcoCoreServicesDevStack', {
  env: { account, region },
  description: 'CricEco Ground Management Platform - Dev Cognito, S3 buckets and CloudFront CDN',
  environmentName: 'dev',
  allowedCorsOrigins: ['http://localhost:3000', 'http://127.0.0.1:3000'],
});

const appRunnerDevStack = new CricEcoAppRunnerStack(app, 'CricEcoAppRunnerDevStack', {
  env: { account, region },
  description: 'CricEco Ground Management Platform - App Runner API, EventBridge worker and CloudWatch',
  environmentName: 'dev',
  vpc: dbDevStack.vpc,
  dbSecurityGroup: dbDevStack.dbSecurityGroup,
  dbInstance: dbDevStack.dbInstance,
  dbSecret: dbDevStack.dbInstance.secret!,
  userPool: coreDevStack.userPool,
  webAppClientId: coreDevStack.webAppClient.userPoolClientId,
  mediaBucket: coreDevStack.mediaBucket,
  privateDocsBucket: coreDevStack.privateDocsBucket,
  cloudFrontDomain: coreDevStack.mediaDistribution.distributionDomainName,
  corsOrigin,
  imageTag,
});

for (const stack of [dbDevStack, coreDevStack, appRunnerDevStack]) {
  cdk.Tags.of(stack).add('Project', 'CricEco');
  cdk.Tags.of(stack).add('Module', 'GroundSystem');
  cdk.Tags.of(stack).add('Environment', 'dev');
  cdk.Tags.of(stack).add('ManagedBy', 'aws-cdk');
}
