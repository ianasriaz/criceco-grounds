import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';

export interface CricEcoDatabaseStackProps extends cdk.StackProps {
  readonly environmentName: 'dev' | 'prod';
  readonly publiclyAccessible: boolean;
  /**
   * Single-IP CIDR allowed to connect on TCP 5432 when publiclyAccessible is true (e.g. 203.0.113.10/32).
   * Must never be 0.0.0.0/0.
   */
  readonly devAllowedCidr?: string;
  /**
   * When false, the RDS instance is cleanly removed after a manual snapshot is taken,
   * dropping RDS compute, storage, and Public IPv4 billing to $0/hr while retaining VPC & Secrets.
   */
  readonly runtimeEnabled?: boolean;
  /**
   * Optional manual RDS snapshot identifier to restore from when bringing runtime back online.
   */
  readonly restoreSnapshotId?: string;
  /**
   * Existing retained Secrets Manager ARN holding RDS master credentials (used during snapshot restore).
   */
  readonly retainedDbSecretArn?: string;
}

export class CricEcoDatabaseStack extends cdk.Stack {
  public readonly vpc: ec2.Vpc;
  public readonly dbSecurityGroup: ec2.SecurityGroup;
  public readonly dbInstance?: rds.IDatabaseInstance;
  public readonly dbSecret: secretsmanager.ISecret;

  constructor(scope: Construct, id: string, props: CricEcoDatabaseStackProps) {
    super(scope, id, props);

    const isProd = props.environmentName === 'prod';
    const runtimeEnabled = props.runtimeEnabled ?? true;

    if (props.publiclyAccessible) {
      if (!props.devAllowedCidr || props.devAllowedCidr === '0.0.0.0/0') {
        throw new Error(
          'devAllowedCidr must be a specific IP CIDR (not 0.0.0.0/0) when publiclyAccessible is true.',
        );
      }
    }

    // Zero-NAT VPC ($0/month) with Public and Isolated subnets across 2 AZs.
    this.vpc = new ec2.Vpc(this, 'CricEcoVpc', {
      vpcName: `criceco-grounds-${props.environmentName}-vpc`,
      ipAddresses: ec2.IpAddresses.cidr('10.42.0.0/16'),
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        {
          name: 'public',
          subnetType: ec2.SubnetType.PUBLIC,
          cidrMask: 24,
        },
        {
          name: 'isolated',
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
          cidrMask: 24,
        },
      ],
    });

    this.dbSecurityGroup = new ec2.SecurityGroup(this, 'DbSecurityGroup', {
      vpc: this.vpc,
      securityGroupName: `criceco-grounds-${props.environmentName}-db-sg`,
      description: `PostgreSQL 17 access control for CricEco Grounds (${props.environmentName})`,
      allowAllOutbound: false,
    });

    if (props.publiclyAccessible && props.devAllowedCidr) {
      this.dbSecurityGroup.addIngressRule(
        ec2.Peer.ipv4(props.devAllowedCidr),
        ec2.Port.tcp(5432),
        'Allow PostgreSQL TLS access from approved developer workstation IP',
      );
    }

    // Enforce TLS in transit for all PostgreSQL connections
    const parameterGroup = new rds.ParameterGroup(this, 'Postgres17ParameterGroup', {
      engine: rds.DatabaseInstanceEngine.postgres({
        version: rds.PostgresEngineVersion.of('17.11', '17'),
      }),
      description: `CricEco Grounds PostgreSQL 17 parameter group with enforced TLS (${props.environmentName})`,
      parameters: {
        'rds.force_ssl': '1',
      },
    });

    const instanceType = ec2.InstanceType.of(
      ec2.InstanceClass.T4G,
      isProd ? ec2.InstanceSize.SMALL : ec2.InstanceSize.MICRO,
    );
    const vpcSubnets: ec2.SubnetSelection = {
      subnetType: props.publiclyAccessible
        ? ec2.SubnetType.PUBLIC
        : ec2.SubnetType.PRIVATE_ISOLATED,
    };

    if (runtimeEnabled && props.restoreSnapshotId) {
      // Restore full PostgreSQL 17 database cleanly from latest manual snapshot
      const restored = new rds.DatabaseInstanceFromSnapshot(this, 'GroundsPostgresRestored', {
        snapshotIdentifier: props.restoreSnapshotId,
        instanceIdentifier: `criceco-grounds-${props.environmentName}`,
        engine: rds.DatabaseInstanceEngine.postgres({
          version: rds.PostgresEngineVersion.of('17.11', '17'),
        }),
        instanceType,
        vpc: this.vpc,
        vpcSubnets,
        publiclyAccessible: props.publiclyAccessible,
        securityGroups: [this.dbSecurityGroup],
        parameterGroup,
        storageType: rds.StorageType.GP3,
        allocatedStorage: 20,
        maxAllocatedStorage: 50,
        multiAz: isProd,
        backupRetention: cdk.Duration.days(7),
        iamAuthentication: true,
        autoMinorVersionUpgrade: true,
        cloudwatchLogsExports: ['postgresql'],
        cloudwatchLogsRetention: logs.RetentionDays.ONE_WEEK,
        deletionProtection: isProd,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      });

      if (props.publiclyAccessible && !isProd && restored.node.defaultChild) {
        cdk.Annotations.of(restored.node.defaultChild).acknowledgeWarning(
          'CloudFormation-Validate::W9011',
          'Dev RDS instance is intentionally reachable only from the approved /32 CIDR with forced TLS (rds.force_ssl=1).',
        );
      }

      this.dbInstance = restored;
      this.dbSecret = props.retainedDbSecretArn
        ? secretsmanager.Secret.fromSecretCompleteArn(
            this,
            'RetainedDbSecret',
            props.retainedDbSecretArn,
          )
        : secretsmanager.Secret.fromSecretNameV2(
            this,
            'RetainedDbSecretByName',
            `criceco/${props.environmentName}/db-credentials`,
          );
    } else if (runtimeEnabled) {
      // Initial/live RDS PostgreSQL 17 instance; explicitly RETAIN generated secret so stop/start never loses DB credentials
      const fresh = new rds.DatabaseInstance(this, 'GroundsPostgres', {
        instanceIdentifier: `criceco-grounds-${props.environmentName}`,
        engine: rds.DatabaseInstanceEngine.postgres({
          version: rds.PostgresEngineVersion.of('17.11', '17'),
        }),
        instanceType,
        vpc: this.vpc,
        vpcSubnets,
        publiclyAccessible: props.publiclyAccessible,
        securityGroups: [this.dbSecurityGroup],
        parameterGroup,
        databaseName: 'criceco_grounds',
        credentials: rds.Credentials.fromGeneratedSecret('criceco_db_admin', {
          secretName: `criceco/${props.environmentName}/db-credentials`,
          excludeCharacters: '"\'@/\\`%#?&+= ',
        }),
        storageType: rds.StorageType.GP3,
        allocatedStorage: 20,
        maxAllocatedStorage: 50,
        storageEncrypted: true,
        multiAz: isProd,
        backupRetention: cdk.Duration.days(7),
        iamAuthentication: true,
        autoMinorVersionUpgrade: true,
        cloudwatchLogsExports: ['postgresql'],
        cloudwatchLogsRetention: logs.RetentionDays.ONE_WEEK,
        deletionProtection: isProd,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      });

      // Retain the Secrets Manager secret across RDS stop/restore cycles (no secret value ever leaves AWS)
      for (const child of fresh.node.findAll()) {
        if (child instanceof secretsmanager.CfnSecret) {
          child.applyRemovalPolicy(cdk.RemovalPolicy.RETAIN);
        }
      }

      if (props.publiclyAccessible && !isProd && fresh.node.defaultChild) {
        cdk.Annotations.of(fresh.node.defaultChild).acknowledgeWarning(
          'CloudFormation-Validate::W9011',
          'Dev RDS instance is intentionally reachable only from the approved /32 CIDR with forced TLS (rds.force_ssl=1).',
        );
      }

      this.dbInstance = fresh;
      this.dbSecret = fresh.secret!;
    } else {
      // Runtime stopped: RDS instance is omitted ($0/hr compute, storage, IPv4); reference retained secret cleanly
      this.dbSecret = props.retainedDbSecretArn
        ? secretsmanager.Secret.fromSecretCompleteArn(
            this,
            'RetainedDbSecretStopped',
            props.retainedDbSecretArn,
          )
        : secretsmanager.Secret.fromSecretNameV2(
            this,
            'RetainedDbSecretStoppedByName',
            `criceco/${props.environmentName}/db-credentials`,
          );
    }

    new cdk.CfnOutput(this, 'VpcId', {
      value: this.vpc.vpcId,
      description: 'VPC ID for CricEco Ground System',
    });

    new cdk.CfnOutput(this, 'DbSecurityGroupId', {
      value: this.dbSecurityGroup.securityGroupId,
      description: 'Security group ID attached to the RDS instance',
    });

    new cdk.CfnOutput(this, 'RuntimeEnabled', {
      value: String(runtimeEnabled),
      description: 'Whether paid RDS PostgreSQL runtime is currently provisioned',
    });

    if (this.dbInstance) {
      new cdk.CfnOutput(this, 'DbInstanceIdentifier', {
        value: this.dbInstance.instanceIdentifier,
        description: 'RDS PostgreSQL 17 instance identifier',
      });

      new cdk.CfnOutput(this, 'DbEndpoint', {
        value: this.dbInstance.dbInstanceEndpointAddress,
        description: 'RDS PostgreSQL 17 hostname',
      });

      new cdk.CfnOutput(this, 'DbPort', {
        value: this.dbInstance.dbInstanceEndpointPort,
        description: 'RDS PostgreSQL 17 port',
      });
    }

    new cdk.CfnOutput(this, 'DbName', {
      value: 'criceco_grounds',
      description: 'Initial PostgreSQL database name',
    });

    new cdk.CfnOutput(this, 'DbSecretArn', {
      value: this.dbSecret.secretArn,
      description: 'Retained Secrets Manager ARN holding RDS credentials',
    });
  }
}
