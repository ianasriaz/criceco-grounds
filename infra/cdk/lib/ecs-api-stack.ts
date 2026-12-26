import * as cdk from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';

export interface CricEcoApiStackProps extends cdk.StackProps {
  readonly environmentName: 'dev' | 'prod';
  readonly runtimeEnabled?: boolean;
  readonly vpc: ec2.IVpc;
  readonly dbSecurityGroup: ec2.ISecurityGroup;
  readonly dbInstance?: rds.IDatabaseInstance;
  readonly dbSecret: secretsmanager.ISecret;
  readonly userPool: cognito.IUserPool;
  readonly webAppClientId: string;
  readonly mediaBucket: s3.IBucket;
  readonly privateDocsBucket: s3.IBucket;
  readonly cloudFrontMediaDomain: string;
  readonly corsOrigin: string;
  readonly githubRepo: string;
  readonly initialDesiredCount?: number;
}

/**
 * Ephemeral Cost-Optimized AWS ECS Fargate API Stack:
 * - Always-On ($0/hr idle): ECR repo, empty ECS Cluster, CloudFront HTTPS URL (never changes), GitHub OIDC role, Dashboard
 * - Toggleable via runtimeEnabled (true = live at ~$0.074/hr; false = $0/hr idle):
 *   - ECS Fargate Service (downsized to 256 CPU / 512 MiB, Container Insights disabled for dev FinOps)
 *   - Application Load Balancer (deleted when stopped -> saves $23.73/mo incl. 2 Public IPv4 ENIs)
 *   - 1-minute EventBridge Scheduler Lambda worker + InternalJobSecret
 */
export class CricEcoApiStack extends cdk.Stack {
  public readonly ecrRepository: ecr.Repository;
  public readonly cluster: ecs.Cluster;
  public readonly service?: ecs.FargateService;
  public readonly apiDistribution: cloudfront.Distribution;
  public readonly githubDeployRole: iam.Role;

  constructor(scope: Construct, id: string, props: CricEcoApiStackProps) {
    super(scope, id, props);

    const isProd = props.environmentName === 'prod';
    const runtimeEnabled = props.runtimeEnabled ?? true;
    const removalPolicy = isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY;
    const clusterName = `criceco-grounds-${props.environmentName}-cluster`;
    const serviceName = `criceco-grounds-${props.environmentName}-api`;

    // 1. Always-On Amazon ECR Repository (~$0.02/mo, keeps built Docker image for fast Start)
    this.ecrRepository = new ecr.Repository(this, 'ApiEcrRepository', {
      repositoryName: `criceco-grounds-${props.environmentName}-api`,
      imageScanOnPush: true,
      encryption: ecr.RepositoryEncryption.AES_256,
      lifecycleRules: [{ maxImageCount: 3, description: 'Keep last 3 container images' }],
      removalPolicy,
      emptyOnDelete: !isProd,
    });

    // 2. Always-On ECS Cluster ($0/mo when empty; Container Insights disabled in dev to cut CloudWatch cost)
    this.cluster = new ecs.Cluster(this, 'GroundsApiCluster', {
      clusterName,
      vpc: props.vpc,
      containerInsightsV2: isProd ? ecs.ContainerInsights.ENABLED : ecs.ContainerInsights.DISABLED,
    });

    // 3. Always-On GitHub Actions OIDC Provider + Least-Privilege CI/CD Deploy Role ($0/mo)
    const githubOidc = new iam.OpenIdConnectProvider(this, 'GitHubOidcProvider', {
      url: 'https://token.actions.githubusercontent.com',
      clientIds: ['sts.amazonaws.com'],
    });

    this.githubDeployRole = new iam.Role(this, 'GitHubActionsDeployRole', {
      roleName: `criceco-grounds-${props.environmentName}-gh-deploy`,
      description: `OIDC role allowing GitHub Actions on ${props.githubRepo} main branch to push ECR and update ECS`,
      assumedBy: new iam.WebIdentityPrincipal(githubOidc.openIdConnectProviderArn, {
        StringEquals: {
          'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
          'token.actions.githubusercontent.com:sub': [
            `repo:${props.githubRepo}:ref:refs/heads/main`,
            'repo:ianasriaz@185269554/criceco-grounds@1490264145:ref:refs/heads/main',
          ],
        },
      }),
    });
    this.ecrRepository.grantPullPush(this.githubDeployRole);
    this.githubDeployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ecs:UpdateService', 'ecs:DescribeServices'],
        resources: [`arn:aws:ecs:${this.region}:${this.account}:service/${clusterName}/${serviceName}`],
      }),
    );

    // 4. Always-On CloudWatch Dashboard ($0/mo Always Free tier)
    const dashboard = new cloudwatch.Dashboard(this, 'CricEcoGroundsDashboard', {
      dashboardName: `criceco-grounds-${props.environmentName}-ops`,
    });

    if (runtimeEnabled) {
      // === LIVE RUNTIME RESOURCES (Created on Start, Deleted on Stop -> $0/hr when stopped) ===
      const internalJobSecret = new secretsmanager.Secret(this, 'InternalJobSecret', {
        secretName: `criceco/${props.environmentName}/internal-job-secret`,
        description: `Shared secret authenticating EventBridge worker jobs for CricEco Grounds (${props.environmentName})`,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
        generateSecretString: {
          passwordLength: 40,
          excludePunctuation: true,
        },
      });

      const albSg = new ec2.SecurityGroup(this, 'ApiAlbSg', {
        vpc: props.vpc,
        securityGroupName: `criceco-grounds-${props.environmentName}-alb-sg`,
        description: `Public ALB security group for CricEco Grounds API (${props.environmentName})`,
        allowAllOutbound: true,
      });
      albSg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), 'Allow HTTP from CloudFront and clients');

      const ecsTaskSg = new ec2.SecurityGroup(this, 'ApiEcsTaskSg', {
        vpc: props.vpc,
        securityGroupName: `criceco-grounds-${props.environmentName}-ecs-sg`,
        description: `ECS Fargate task security group for CricEco Grounds API (${props.environmentName})`,
        allowAllOutbound: true,
      });
      ecsTaskSg.addIngressRule(albSg, ec2.Port.tcp(4000), 'Allow ALB to reach NestJS API port 4000');

      new ec2.CfnSecurityGroupIngress(this, 'AllowEcsToPostgres', {
        groupId: props.dbSecurityGroup.securityGroupId,
        sourceSecurityGroupId: ecsTaskSg.securityGroupId,
        ipProtocol: 'tcp',
        fromPort: 5432,
        toPort: 5432,
        description: 'Allow CricEco Grounds ECS Fargate tasks to connect to RDS PostgreSQL 17',
      });

      const executionRole = new iam.Role(this, 'EcsExecutionRole', {
        assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
        managedPolicies: [
          iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AmazonECSTaskExecutionRolePolicy'),
        ],
      });
      props.dbSecret.grantRead(executionRole);
      internalJobSecret.grantRead(executionRole);

      const taskRole = new iam.Role(this, 'EcsTaskRole', {
        assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
        description: `Least-privilege runtime role for CricEco Grounds API tasks (${props.environmentName})`,
      });
      props.mediaBucket.grantReadWrite(taskRole);
      props.privateDocsBucket.grantReadWrite(taskRole);
      taskRole.addToPolicy(
        new iam.PolicyStatement({
          actions: [
            'cognito-idp:AdminCreateUser',
            'cognito-idp:AdminAddUserToGroup',
            'cognito-idp:AdminGetUser',
          ],
          resources: [props.userPool.userPoolArn],
        }),
      );
      taskRole.addToPolicy(
        new iam.PolicyStatement({
          actions: ['ses:SendEmail', 'ses:SendRawEmail'],
          resources: [`arn:aws:ses:${this.region}:${this.account}:identity/*`],
        }),
      );

      const apiLogGroup = new logs.LogGroup(this, 'ApiContainerLogs', {
        logGroupName: `/ecs/criceco-grounds-${props.environmentName}-api`,
        retention: logs.RetentionDays.ONE_WEEK,
        removalPolicy,
      });

      // Right-sized Fargate (256 CPU / 512 MiB in dev -> 50% lower hourly cost)
      const taskDef = new ecs.FargateTaskDefinition(this, 'ApiTaskDef', {
        family: serviceName,
        cpu: isProd ? 512 : 256,
        memoryLimitMiB: isProd ? 1024 : 512,
        executionRole,
        taskRole,
        runtimePlatform: {
          cpuArchitecture: ecs.CpuArchitecture.X86_64,
          operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
        },
      });

      taskDef.addContainer('api', {
        image: ecs.ContainerImage.fromEcrRepository(this.ecrRepository, 'latest'),
        essential: true,
        stopTimeout: cdk.Duration.seconds(60),
        portMappings: [{ containerPort: 4000, protocol: ecs.Protocol.TCP }],
        logging: ecs.LogDrivers.awsLogs({
          logGroup: apiLogGroup,
          streamPrefix: 'ecs',
        }),
        environment: {
          NODE_ENV: 'production',
          API_PORT: '4000',
          AWS_REGION: this.region,
          AUTH_DRIVER: 'cognito',
          STORAGE_DRIVER: 's3',
          MAIL_DRIVER: 'console',
          CORS_ORIGIN: props.corsOrigin,
          COGNITO_USER_POOL_ID: props.userPool.userPoolId,
          COGNITO_CLIENT_ID: props.webAppClientId,
          S3_BUCKET_PUBLIC_MEDIA: props.mediaBucket.bucketName,
          S3_BUCKET_PRIVATE_DOCS: props.privateDocsBucket.bucketName,
          CLOUDFRONT_DOMAIN: props.cloudFrontMediaDomain,
          SES_FROM_EMAIL: 'no-reply@criceco.pk',
          ...(props.dbInstance ? { DB_HOST: props.dbInstance.dbInstanceEndpointAddress } : {}),
        },
        secrets: {
          DB_CREDENTIALS_JSON: ecs.Secret.fromSecretsManager(props.dbSecret),
          INTERNAL_JOB_SECRET: ecs.Secret.fromSecretsManager(internalJobSecret),
        },
      });

      const alb = new elbv2.ApplicationLoadBalancer(this, 'ApiAlb', {
        loadBalancerName: `criceco-grounds-${props.environmentName}-alb`,
        vpc: props.vpc,
        vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
        internetFacing: true,
        securityGroup: albSg,
      });

      const targetGroup = new elbv2.ApplicationTargetGroup(this, 'ApiTargetGroup', {
        targetGroupName: `criceco-grounds-${props.environmentName}-tg`,
        vpc: props.vpc,
        port: 4000,
        protocol: elbv2.ApplicationProtocol.HTTP,
        targetType: elbv2.TargetType.IP,
        deregistrationDelay: cdk.Duration.seconds(15),
        healthCheck: {
          path: '/api/v1/health',
          interval: cdk.Duration.seconds(20),
          timeout: cdk.Duration.seconds(5),
          healthyThresholdCount: 2,
          unhealthyThresholdCount: 3,
        },
      });

      alb.addListener('HttpListener', {
        port: 80,
        protocol: elbv2.ApplicationProtocol.HTTP,
        defaultTargetGroups: [targetGroup],
      });

      this.service = new ecs.FargateService(this, 'GroundsApiService', {
        serviceName,
        cluster: this.cluster,
        taskDefinition: taskDef,
        desiredCount: props.initialDesiredCount ?? 1,
        assignPublicIp: true,
        vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
        securityGroups: [ecsTaskSg],
        healthCheckGracePeriod: cdk.Duration.seconds(60),
        circuitBreaker: { enable: true, rollback: true },
      });
      this.service.attachToApplicationTargetGroup(targetGroup);

      // CloudFront HTTPS pointing to live ALB (keeps exact same d10ucv6zqh2nlj.cloudfront.net URL)
      this.apiDistribution = new cloudfront.Distribution(this, 'ApiHttpsCdn', {
        comment: `CricEco Grounds HTTPS API entry (${props.environmentName})`,
        defaultBehavior: {
          origin: new origins.HttpOrigin(alb.loadBalancerDnsName, {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
            httpPort: 80,
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER,
        },
      });

      const apiPublicHttpsBase = `https://${this.apiDistribution.distributionDomainName}/api/v1`;

      const workerLogGroup = new logs.LogGroup(this, 'HoldExpiryOutboxWorkerLogs', {
        logGroupName: `/aws/lambda/criceco-grounds-${props.environmentName}-jobs-worker`,
        retention: logs.RetentionDays.ONE_WEEK,
        removalPolicy,
      });

      const workerFn = new lambda.Function(this, 'HoldExpiryOutboxWorker', {
        functionName: `criceco-grounds-${props.environmentName}-jobs-worker`,
        runtime: lambda.Runtime.NODEJS_22_X,
        handler: 'index.handler',
        timeout: cdk.Duration.seconds(30),
        logGroup: workerLogGroup,
        environment: {
          API_BASE_URL: apiPublicHttpsBase,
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
        description: 'Triggers 30-min booking hold expiration and outbox delivery every minute',
        schedule: events.Schedule.rate(cdk.Duration.minutes(1)),
        targets: [new targets.LambdaFunction(workerFn)],
      });

      const ecsCpu = this.service.metricCpuUtilization({ period: cdk.Duration.minutes(5) });
      const alb5xx = alb.metrics.httpCodeElb(elbv2.HttpCodeElb.ELB_5XX_COUNT, {
        period: cdk.Duration.minutes(5),
      });

      if (props.dbInstance) {
        const rdsCpu = props.dbInstance.metricCPUUtilization({ period: cdk.Duration.minutes(5) });
        dashboard.addWidgets(
          new cloudwatch.GraphWidget({ title: 'RDS PostgreSQL 17 CPU (%)', left: [rdsCpu] }),
          new cloudwatch.GraphWidget({ title: 'ECS Fargate API CPU (%)', left: [ecsCpu] }),
          new cloudwatch.GraphWidget({ title: 'ALB 5xx Errors', left: [alb5xx] }),
        );
        new cloudwatch.Alarm(this, 'RdsHighCpuAlarm', {
          alarmName: `criceco-grounds-${props.environmentName}-rds-high-cpu`,
          alarmDescription: 'RDS PostgreSQL CPU above 80 percent for 10 minutes',
          metric: rdsCpu,
          threshold: 80,
          evaluationPeriods: 2,
        });
      }

      new cdk.CfnOutput(this, 'AlbDnsName', {
        value: alb.loadBalancerDnsName,
        description: 'Application Load Balancer DNS name',
      });

      new cdk.CfnOutput(this, 'EcsServiceName', {
        value: this.service.serviceName,
        description: 'Amazon ECS Fargate Service name',
      });
    } else {
      // === STOPPED STATE ($0/hr): Keep same CloudFront URL pointed to zero-cost media CDN paused response ===
      this.apiDistribution = new cloudfront.Distribution(this, 'ApiHttpsCdn', {
        comment: `CricEco Grounds HTTPS API entry (${props.environmentName} - PAUSED)`,
        defaultBehavior: {
          origin: new origins.HttpOrigin(props.cloudFrontMediaDomain, {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        },
        errorResponses: [
          {
            httpStatus: 403,
            responseHttpStatus: 503,
            responsePagePath: '/system/paused.json',
            ttl: cdk.Duration.seconds(10),
          },
          {
            httpStatus: 404,
            responseHttpStatus: 503,
            responsePagePath: '/system/paused.json',
            ttl: cdk.Duration.seconds(10),
          },
        ],
      });
    }

    new cdk.CfnOutput(this, 'RuntimeEnabled', {
      value: String(runtimeEnabled),
      description: 'Whether paid ECS Fargate + ALB runtime is currently provisioned',
    });

    new cdk.CfnOutput(this, 'EcrRepositoryUri', {
      value: this.ecrRepository.repositoryUri,
      description: 'Amazon ECR repository URI for CricEco Grounds API Docker image',
    });

    new cdk.CfnOutput(this, 'ApiHttpsUrl', {
      value: `https://${this.apiDistribution.distributionDomainName}`,
      description: 'Public HTTPS base URL for CricEco Grounds API (stable across stop/start)',
    });

    new cdk.CfnOutput(this, 'EcsClusterName', {
      value: this.cluster.clusterName,
      description: 'Amazon ECS Cluster name',
    });

    new cdk.CfnOutput(this, 'GitHubDeployRoleArn', {
      value: this.githubDeployRole.roleArn,
      description: 'IAM OIDC Role ARN for GitHub Actions AWS_DEPLOY_ROLE_ARN variable',
    });
  }
}
