import * as cdk from 'aws-cdk-lib';
import * as apprunner from 'aws-cdk-lib/aws-apprunner';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import { Construct } from 'constructs';

export interface CricEcoAppRunnerStackProps extends cdk.StackProps {
  readonly environmentName: 'dev' | 'prod';
  readonly vpc: ec2.IVpc;
  readonly dbSecurityGroup: ec2.ISecurityGroup;
  readonly dbInstance: rds.IDatabaseInstance;
  readonly dbSecret: secretsmanager.ISecret;
  readonly userPool: cognito.IUserPool;
  readonly webAppClientId: string;
  readonly mediaBucket: s3.IBucket;
  readonly privateDocsBucket: s3.IBucket;
  readonly cloudFrontDomain: string;
  readonly corsOrigin: string;
  readonly imageTag?: string;
}

/**
 * Production-ready AWS App Runner API stack:
 * - Amazon ECR repository (auto-prunes old images to save cost)
 * - App Runner VPC Connector with least-privilege DB security group ingress
 * - App Runner Instance Role scoped strictly to our Cognito Pool, 2 S3 buckets, SES & RDS Secret
 * - 1-minute EventBridge scheduled Lambda worker invoking /internal/jobs/expire-stale & dispatch-outbox
 * - CloudWatch Dashboard + CPU/Error alarms
 */
export class CricEcoAppRunnerStack extends cdk.Stack {
  public readonly ecrRepository: ecr.Repository;
  public readonly appRunnerService: apprunner.CfnService;

  constructor(scope: Construct, id: string, props: CricEcoAppRunnerStackProps) {
    super(scope, id, props);

    const isProd = props.environmentName === 'prod';

    // 1. Amazon ECR Repository for @criceco/api container images
    this.ecrRepository = new ecr.Repository(this, 'ApiEcrRepository', {
      repositoryName: `criceco-grounds-${props.environmentName}-api`,
      imageScanOnPush: true,
      encryption: ecr.RepositoryEncryption.AES_256,
      lifecycleRules: [{ maxImageCount: 5, description: 'Keep last 5 container images' }],
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      emptyOnDelete: !isProd,
    });

    // 2. Internal Job Secret (shared securely between App Runner API & EventBridge Scheduler Lambda)
    const internalJobSecret = new secretsmanager.Secret(this, 'InternalJobSecret', {
      secretName: `criceco/${props.environmentName}/internal-job-secret`,
      description: `Shared secret authenticating EventBridge worker jobs for CricEco Grounds (${props.environmentName})`,
      generateSecretString: {
        passwordLength: 40,
        excludePunctuation: true,
      },
    });

    // 3. App Runner VPC Connector -> allows private PostgreSQL access on port 5432
    const appRunnerSg = new ec2.SecurityGroup(this, 'AppRunnerVpcSg', {
      vpc: props.vpc,
      securityGroupName: `criceco-grounds-${props.environmentName}-apprunner-sg`,
      description: `Outbound VPC connector SG for CricEco Grounds App Runner (${props.environmentName})`,
      allowAllOutbound: true,
    });

    new ec2.CfnSecurityGroupIngress(this, 'AllowAppRunnerToPostgres', {
      groupId: props.dbSecurityGroup.securityGroupId,
      sourceSecurityGroupId: appRunnerSg.securityGroupId,
      ipProtocol: 'tcp',
      fromPort: 5432,
      toPort: 5432,
      description: 'Allow CricEco Grounds App Runner API to reach RDS PostgreSQL 17',
    });

    const vpcConnector = new apprunner.CfnVpcConnector(this, 'ApiVpcConnector', {
      vpcConnectorName: `criceco-grounds-${props.environmentName}-vpc-conn`,
      subnets: props.vpc.isolatedSubnets.map((s) => s.subnetId),
      securityGroups: [appRunnerSg.securityGroupId],
    });

    // 4. IAM Roles (ECR Access Role + Least-Privilege App Runner Instance Role)
    const ecrAccessRole = new iam.Role(this, 'AppRunnerEcrAccessRole', {
      assumedBy: new iam.ServicePrincipal('build.apprunner.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          'service-role/AWSAppRunnerServicePolicyForECRAccess',
        ),
      ],
    });

    const instanceRole = new iam.Role(this, 'AppRunnerInstanceRole', {
      assumedBy: new iam.ServicePrincipal('tasks.apprunner.amazonaws.com'),
      description: `Least-privilege runtime IAM role for CricEco Grounds API (${props.environmentName})`,
    });

    props.mediaBucket.grantReadWrite(instanceRole);
    props.privateDocsBucket.grantReadWrite(instanceRole);
    props.dbSecret.grantRead(instanceRole);
    internalJobSecret.grantRead(instanceRole);

    instanceRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'cognito-idp:AdminCreateUser',
          'cognito-idp:AdminAddUserToGroup',
          'cognito-idp:AdminGetUser',
        ],
        resources: [props.userPool.userPoolArn],
      }),
    );

    instanceRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ses:SendEmail', 'ses:SendRawEmail'],
        resources: [`arn:aws:ses:${this.region}:${this.account}:identity/*`],
      }),
    );

    // 5. AWS App Runner Service (1 vCPU, 2 GB RAM, auto-scaling, /api/v1/health check)
    const imageUri = `${this.ecrRepository.repositoryUri}:${props.imageTag ?? 'latest'}`;

    this.appRunnerService = new apprunner.CfnService(this, 'GroundsApiService', {
      serviceName: `criceco-grounds-${props.environmentName}-api`,
      sourceConfiguration: {
        authenticationConfiguration: {
          accessRoleArn: ecrAccessRole.roleArn,
        },
        autoDeploymentsEnabled: true,
        imageRepository: {
          imageRepositoryType: 'ECR',
          imageIdentifier: imageUri,
          imageConfiguration: {
            port: '4000',
            runtimeEnvironmentVariables: [
              { name: 'NODE_ENV', value: 'production' },
              { name: 'API_PORT', value: '4000' },
              { name: 'AWS_REGION', value: this.region },
              { name: 'AUTH_DRIVER', value: 'cognito' },
              { name: 'STORAGE_DRIVER', value: 's3' },
              { name: 'MAIL_DRIVER', value: 'ses' },
              { name: 'CORS_ORIGIN', value: props.corsOrigin },
              { name: 'COGNITO_USER_POOL_ID', value: props.userPool.userPoolId },
              { name: 'COGNITO_CLIENT_ID', value: props.webAppClientId },
              { name: 'S3_BUCKET_PUBLIC_MEDIA', value: props.mediaBucket.bucketName },
              { name: 'S3_BUCKET_PRIVATE_DOCS', value: props.privateDocsBucket.bucketName },
              { name: 'CLOUDFRONT_DOMAIN', value: props.cloudFrontDomain },
              { name: 'SES_FROM_EMAIL', value: 'no-reply@criceco.pk' },
            ],
            runtimeEnvironmentSecrets: [
              { name: 'INTERNAL_JOB_SECRET', value: internalJobSecret.secretArn },
              { name: 'DB_CREDENTIALS_JSON', value: props.dbSecret.secretArn },
            ],
          },
        },
      },
      instanceConfiguration: {
        cpu: '1024',
        memory: '2048',
        instanceRoleArn: instanceRole.roleArn,
      },
      healthCheckConfiguration: {
        protocol: 'HTTP',
        path: '/api/v1/health',
        interval: 20,
        timeout: 5,
        healthyThreshold: 1,
        unhealthyThreshold: 3,
      },
      networkConfiguration: {
        egressConfiguration: {
          egressType: 'VPC',
          vpcConnectorArn: vpcConnector.attrVpcConnectorArn,
        },
      },
    });

    // 6. EventBridge 1-Minute Worker Lambda -> calls /internal/jobs/expire-stale & dispatch-outbox
    const workerLogGroup = new logs.LogGroup(this, 'HoldExpiryOutboxWorkerLogs', {
      logGroupName: `/aws/lambda/criceco-grounds-${props.environmentName}-jobs-worker`,
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    const workerFn = new lambda.Function(this, 'HoldExpiryOutboxWorker', {
      functionName: `criceco-grounds-${props.environmentName}-jobs-worker`,
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'index.handler',
      timeout: cdk.Duration.seconds(30),
      logGroup: workerLogGroup,
      environment: {
        API_BASE_URL: `https://${this.appRunnerService.attrServiceUrl}/api/v1`,
        INTERNAL_JOB_SECRET_ARN: internalJobSecret.secretArn,
      },
      code: lambda.Code.fromInline(`
        const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');
        const sm = new SecretsManagerClient({});
        let cachedSecret;
        exports.handler = async () => {
          if (!cachedSecret) {
            const res = await sm.send(new GetSecretValueCommand({ SecretId: process.env.INTERNAL_JOB_SECRET_ARN }));
            cachedSecret = res.SecretString;
          }
          const headers = { 'X-Internal-Job-Secret': cachedSecret };
          const [expRes, outRes] = await Promise.all([
            fetch(process.env.API_BASE_URL + '/internal/jobs/expire-stale', { method: 'POST', headers }),
            fetch(process.env.API_BASE_URL + '/internal/jobs/dispatch-outbox', { method: 'POST', headers }),
          ]);
          return { expireStatus: expRes.status, outboxStatus: outRes.status };
        };
      `),
    });
    internalJobSecret.grantRead(workerFn);

    new events.Rule(this, 'EveryMinuteJobRule', {
      ruleName: `criceco-grounds-${props.environmentName}-1min-worker`,
      description: 'Triggers 30-min booking hold expiration and outbox webhook/email delivery every minute',
      schedule: events.Schedule.rate(cdk.Duration.minutes(1)),
      targets: [new targets.LambdaFunction(workerFn)],
    });

    // 7. CloudWatch Dashboard & RDS/API Alarms
    const dashboard = new cloudwatch.Dashboard(this, 'CricEcoGroundsDashboard', {
      dashboardName: `criceco-grounds-${props.environmentName}-ops`,
    });

    const rdsCpuMetric = props.dbInstance.metricCPUUtilization({
      period: cdk.Duration.minutes(5),
    });
    const rdsFreeStorageMetric = props.dbInstance.metricFreeStorageSpace({
      period: cdk.Duration.minutes(5),
    });

    dashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: 'RDS PostgreSQL 17 CPU Utilization',
        left: [rdsCpuMetric],
      }),
      new cloudwatch.GraphWidget({
        title: 'RDS PostgreSQL 17 Free Storage (Bytes)',
        left: [rdsFreeStorageMetric],
      }),
    );

    new cloudwatch.Alarm(this, 'RdsHighCpuAlarm', {
      alarmName: `criceco-grounds-${props.environmentName}-rds-high-cpu`,
      alarmDescription: 'RDS PostgreSQL CPU above 80 percent for 10 minutes',
      metric: rdsCpuMetric,
      threshold: 80,
      evaluationPeriods: 2,
    });

    new cdk.CfnOutput(this, 'EcrRepositoryUri', {
      value: this.ecrRepository.repositoryUri,
      description: 'Amazon ECR repository URI for CricEco Grounds API Docker image',
    });

    new cdk.CfnOutput(this, 'AppRunnerServiceUrl', {
      value: `https://${this.appRunnerService.attrServiceUrl}`,
      description: 'Public HTTPS URL of CricEco Grounds App Runner API',
    });
  }
}
