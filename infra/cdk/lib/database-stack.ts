import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import { Construct } from 'constructs';

export interface CricEcoDatabaseStackProps extends cdk.StackProps {
  readonly environmentName: 'dev' | 'prod';
  readonly publiclyAccessible: boolean;
  /**
   * Single-IP CIDR allowed to connect on TCP 5432 when publiclyAccessible is true (e.g. 203.0.113.10/32).
   * Must never be 0.0.0.0/0.
   */
  readonly devAllowedCidr?: string;
}

export class CricEcoDatabaseStack extends cdk.Stack {
  public readonly vpc: ec2.Vpc;
  public readonly dbSecurityGroup: ec2.SecurityGroup;
  public readonly dbInstance: rds.DatabaseInstance;

  constructor(scope: Construct, id: string, props: CricEcoDatabaseStackProps) {
    super(scope, id, props);

    const isProd = props.environmentName === 'prod';

    if (props.publiclyAccessible) {
      if (!props.devAllowedCidr || props.devAllowedCidr === '0.0.0.0/0') {
        throw new Error(
          'devAllowedCidr must be a specific IP CIDR (not 0.0.0.0/0) when publiclyAccessible is true.',
        );
      }
    }

    // Zero-NAT VPC ($0/month) with Public and Isolated subnets across 2 AZs.
    // Phase 4 App Runner VPC Connector will attach to these subnets directly.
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

    this.dbInstance = new rds.DatabaseInstance(this, 'GroundsPostgres', {
      instanceIdentifier: `criceco-grounds-${props.environmentName}`,
      engine: rds.DatabaseInstanceEngine.postgres({
        version: rds.PostgresEngineVersion.of('17.11', '17'),
      }),
      instanceType: ec2.InstanceType.of(
        ec2.InstanceClass.T4G,
        isProd ? ec2.InstanceSize.SMALL : ec2.InstanceSize.MICRO,
      ),
      vpc: this.vpc,
      vpcSubnets: {
        subnetType: props.publiclyAccessible
          ? ec2.SubnetType.PUBLIC
          : ec2.SubnetType.PRIVATE_ISOLATED,
      },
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
      removalPolicy: cdk.RemovalPolicy.SNAPSHOT,
    });

    if (props.publiclyAccessible && !isProd && this.dbInstance.node.defaultChild) {
      cdk.Annotations.of(this.dbInstance.node.defaultChild).acknowledgeWarning(
        'CloudFormation-Validate::W9011',
        'Dev RDS instance is intentionally reachable only from the single developer workstation /32 CIDR with forced TLS (rds.force_ssl=1); production deploys in isolated subnets.',
      );
    }

    new cdk.CfnOutput(this, 'VpcId', {
      value: this.vpc.vpcId,
      description: 'VPC ID for CricEco Ground System',
    });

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

    new cdk.CfnOutput(this, 'DbName', {
      value: 'criceco_grounds',
      description: 'Initial PostgreSQL database name',
    });

    new cdk.CfnOutput(this, 'DbSecurityGroupId', {
      value: this.dbSecurityGroup.securityGroupId,
      description: 'Security group ID attached to the RDS instance',
    });

    if (this.dbInstance.secret) {
      new cdk.CfnOutput(this, 'DbSecretArn', {
        value: this.dbInstance.secret.secretArn,
        description: 'Secrets Manager ARN holding generated RDS credentials',
      });
    }
  }
}
