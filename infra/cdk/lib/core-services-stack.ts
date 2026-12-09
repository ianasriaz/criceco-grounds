import * as cdk from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

export interface CricEcoCoreServicesStackProps extends cdk.StackProps {
  readonly environmentName: 'dev' | 'prod';
  readonly allowedCorsOrigins: readonly string[];
}

export class CricEcoCoreServicesStack extends cdk.Stack {
  public readonly userPool: cognito.UserPool;
  public readonly webAppClient: cognito.UserPoolClient;
  public readonly mediaBucket: s3.Bucket;
  public readonly privateDocsBucket: s3.Bucket;
  public readonly mediaDistribution: cloudfront.Distribution;

  constructor(scope: Construct, id: string, props: CricEcoCoreServicesStackProps) {
    super(scope, id, props);

    const isProd = props.environmentName === 'prod';
    const removalPolicy = isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY;

    // 1. Amazon Cognito User Pool (Admin-provisioned accounts only; no self-signup)
    this.userPool = new cognito.UserPool(this, 'GroundsUserPool', {
      userPoolName: `criceco-grounds-${props.environmentName}-users`,
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      autoVerify: { email: true },
      standardAttributes: {
        email: { required: true, mutable: true },
        fullname: { required: true, mutable: true },
      },
      passwordPolicy: {
        minLength: 10,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
        tempPasswordValidity: cdk.Duration.days(7),
      },
      mfa: cognito.Mfa.OPTIONAL,
      mfaSecondFactor: { sms: false, otp: true },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy,
    });

    new cognito.CfnUserPoolGroup(this, 'AdminGroup', {
      userPoolId: this.userPool.userPoolId,
      groupName: 'admin',
      description: 'CricEco platform administrators',
      precedence: 1,
    });

    new cognito.CfnUserPoolGroup(this, 'GroundOwnerGroup', {
      userPoolId: this.userPool.userPoolId,
      groupName: 'ground_owner',
      description: 'Verified cricket ground owners',
      precedence: 2,
    });

    // Public client (no secret) with token revocation and short access-token TTL
    this.webAppClient = this.userPool.addClient('WebPortalClient', {
      userPoolClientName: `criceco-grounds-${props.environmentName}-web-client`,
      generateSecret: false,
      authFlows: {
        userPassword: true,
        userSrp: true,
        adminUserPassword: true,
      },
      accessTokenValidity: cdk.Duration.hours(1),
      idTokenValidity: cdk.Duration.hours(1),
      refreshTokenValidity: cdk.Duration.days(7),
      enableTokenRevocation: true,
      preventUserExistenceErrors: true,
    });

    const corsRules: s3.CorsRule[] = [
      {
        allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.GET, s3.HttpMethods.HEAD],
        allowedOrigins: [...props.allowedCorsOrigins],
        allowedHeaders: ['*'],
        exposedHeaders: ['ETag'],
        maxAge: 3600,
      },
    ];

    // 2. Ground Media Bucket (private S3 behind CloudFront OAC)
    this.mediaBucket = new s3.Bucket(this, 'GroundMediaBucket', {
      bucketName: `criceco-grounds-${props.environmentName}-media-${this.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      cors: corsRules,
      removalPolicy,
      autoDeleteObjects: !isProd,
    });

    this.mediaDistribution = new cloudfront.Distribution(this, 'GroundMediaCdn', {
      comment: `CricEco Grounds public media CDN (${props.environmentName})`,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(this.mediaBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
      },
    });

    // 3. Private KYC Documents & Payment Receipts Bucket (signed GET URLs only)
    this.privateDocsBucket = new s3.Bucket(this, 'PrivateDocsBucket', {
      bucketName: `criceco-grounds-${props.environmentName}-private-${this.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      cors: corsRules,
      removalPolicy,
      autoDeleteObjects: !isProd,
    });

    new cdk.CfnOutput(this, 'CognitoUserPoolId', {
      value: this.userPool.userPoolId,
      description: 'Amazon Cognito User Pool ID',
    });

    new cdk.CfnOutput(this, 'CognitoClientId', {
      value: this.webAppClient.userPoolClientId,
      description: 'Amazon Cognito Web App Client ID',
    });

    new cdk.CfnOutput(this, 'MediaBucketName', {
      value: this.mediaBucket.bucketName,
      description: 'S3 bucket for ground photos served through CloudFront OAC',
    });

    new cdk.CfnOutput(this, 'PrivateDocsBucketName', {
      value: this.privateDocsBucket.bucketName,
      description: 'Private S3 bucket for owner KYC docs and payment receipts',
    });

    new cdk.CfnOutput(this, 'CloudFrontDomain', {
      value: this.mediaDistribution.distributionDomainName,
      description: 'CloudFront domain name for public ground media',
    });
  }
}
