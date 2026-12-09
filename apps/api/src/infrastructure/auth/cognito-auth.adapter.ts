import * as crypto from 'crypto';
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminGetUserCommand,
  ChallengeNameType,
  CognitoIdentityProviderClient,
  InitiateAuthCommand,
  RespondToAuthChallengeCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { UserRole } from '@criceco/shared';
import {
  AuthenticatedPrincipal,
  AuthProviderPort,
  LoginResult,
  ProvisionOwnerUserInput,
  ProvisionOwnerUserResult,
} from '../../application/ports/auth.port';
import {
  ForbiddenDomainError,
  UnauthorizedDomainError,
  ValidationDomainError,
} from '../../domain/errors/domain.error';

function generateCompliantTempPassword(): string {
  const randomHex = crypto.randomBytes(4).toString('hex');
  return `Ce!${randomHex}9A`;
}

function resolveRoleFromGroups(groups: readonly string[] | undefined): UserRole {
  if (!groups || groups.length === 0) {
    throw new ForbiddenDomainError('Account has no assigned CricEco portal role.');
  }
  if (groups.includes(UserRole.ADMIN)) return UserRole.ADMIN;
  if (groups.includes(UserRole.GROUND_OWNER)) return UserRole.GROUND_OWNER;
  throw new ForbiddenDomainError('Account role is not authorized for this portal.');
}

@Injectable()
export class CognitoAuthAdapter implements AuthProviderPort {
  readonly driver = 'cognito' as const;
  private readonly logger = new Logger(CognitoAuthAdapter.name);
  private readonly client: CognitoIdentityProviderClient;
  private readonly userPoolId: string;
  private readonly clientId: string;
  private readonly idTokenVerifier: ReturnType<typeof CognitoJwtVerifier.create>;

  constructor(private readonly config: ConfigService) {
    const region = this.config.get<string>('AWS_REGION') ?? 'us-east-1';
    this.userPoolId = this.config.get<string>('COGNITO_USER_POOL_ID') ?? '';
    this.clientId = this.config.get<string>('COGNITO_CLIENT_ID') ?? '';

    if (!this.userPoolId || !this.clientId) {
      throw new Error(
        'COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID must be configured when AUTH_DRIVER=cognito.',
      );
    }

    this.client = new CognitoIdentityProviderClient({ region });
    this.idTokenVerifier = CognitoJwtVerifier.create({
      userPoolId: this.userPoolId,
      tokenUse: 'id',
      clientId: this.clientId,
    });
  }

  async provisionGroundOwner(input: ProvisionOwnerUserInput): Promise<ProvisionOwnerUserResult> {
    const email = input.email.trim().toLowerCase();
    const temporaryPassword = generateCompliantTempPassword();

    try {
      const created = await this.client.send(
        new AdminCreateUserCommand({
          UserPoolId: this.userPoolId,
          Username: email,
          TemporaryPassword: temporaryPassword,
          MessageAction: 'SUPPRESS',
          UserAttributes: [
            { Name: 'email', Value: email },
            { Name: 'email_verified', Value: 'true' },
            { Name: 'name', Value: input.fullName.trim() },
          ],
        }),
      );

      await this.client.send(
        new AdminAddUserToGroupCommand({
          UserPoolId: this.userPoolId,
          Username: email,
          GroupName: UserRole.GROUND_OWNER,
        }),
      );

      const sub =
        created.User?.Attributes?.find((a) => a.Name === 'sub')?.Value ??
        created.User?.Username ??
        email;

      this.logger.log(`Provisioned Cognito ground_owner account for ${email}`);
      return { sub, temporaryPassword };
    } catch (err: unknown) {
      const errorName = err instanceof Error ? err.name : '';
      if (errorName === 'UsernameExistsException') {
        const existing = await this.client.send(
          new AdminGetUserCommand({
            UserPoolId: this.userPoolId,
            Username: email,
          }),
        );
        await this.client.send(
          new AdminAddUserToGroupCommand({
            UserPoolId: this.userPoolId,
            Username: email,
            GroupName: UserRole.GROUND_OWNER,
          }),
        );
        const sub =
          existing.UserAttributes?.find((a) => a.Name === 'sub')?.Value ??
          existing.Username ??
          email;
        return { sub };
      }
      this.logger.error(`Cognito user provisioning failed: ${errorName}`);
      throw err;
    }
  }

  async verifyToken(token: string): Promise<AuthenticatedPrincipal> {
    try {
      const payload = await this.idTokenVerifier.verify(token);
      const groups = Array.isArray(payload['cognito:groups'])
        ? (payload['cognito:groups'] as string[])
        : undefined;
      const role = resolveRoleFromGroups(groups);
      return {
        sub: String(payload.sub),
        email: String(payload.email ?? ''),
        role,
        fullName: typeof payload.name === 'string' ? payload.name : undefined,
      };
    } catch (err) {
      if (err instanceof ForbiddenDomainError) throw err;
      throw new UnauthorizedDomainError('Invalid or expired Cognito authentication token.');
    }
  }

  async login(email: string, password: string): Promise<LoginResult> {
    const normalizedEmail = email.trim().toLowerCase();
    try {
      const res = await this.client.send(
        new InitiateAuthCommand({
          ClientId: this.clientId,
          AuthFlow: 'USER_PASSWORD_AUTH',
          AuthParameters: {
            USERNAME: normalizedEmail,
            PASSWORD: password,
          },
        }),
      );

      if (res.ChallengeName === ChallengeNameType.NEW_PASSWORD_REQUIRED && res.Session) {
        return {
          status: 'NEW_PASSWORD_REQUIRED',
          session: res.Session,
          email: normalizedEmail,
        };
      }

      const auth = res.AuthenticationResult;
      if (!auth?.IdToken || !auth.AccessToken) {
        throw new UnauthorizedDomainError('Authentication challenge not completed.');
      }

      const principal = await this.verifyToken(auth.IdToken);
      return {
        status: 'AUTHENTICATED',
        idToken: auth.IdToken,
        accessToken: auth.AccessToken,
        refreshToken: auth.RefreshToken,
        expiresInSeconds: auth.ExpiresIn ?? 3600,
        principal,
      };
    } catch (err: unknown) {
      if (err instanceof UnauthorizedDomainError || err instanceof ForbiddenDomainError) throw err;
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAuthorizedException' || name === 'UserNotFoundException') {
        throw new UnauthorizedDomainError('Incorrect email or password.');
      }
      if (name === 'PasswordResetRequiredException') {
        throw new UnauthorizedDomainError('Password reset required. Contact CricEco support.');
      }
      throw err;
    }
  }

  async completeNewPassword(
    email: string,
    session: string,
    newPassword: string,
  ): Promise<LoginResult> {
    const normalizedEmail = email.trim().toLowerCase();
    try {
      const res = await this.client.send(
        new RespondToAuthChallengeCommand({
          ClientId: this.clientId,
          ChallengeName: ChallengeNameType.NEW_PASSWORD_REQUIRED,
          Session: session,
          ChallengeResponses: {
            USERNAME: normalizedEmail,
            NEW_PASSWORD: newPassword,
          },
        }),
      );

      const auth = res.AuthenticationResult;
      if (!auth?.IdToken || !auth.AccessToken) {
        throw new UnauthorizedDomainError('Could not complete password setup.');
      }

      const principal = await this.verifyToken(auth.IdToken);
      return {
        status: 'AUTHENTICATED',
        idToken: auth.IdToken,
        accessToken: auth.AccessToken,
        refreshToken: auth.RefreshToken,
        expiresInSeconds: auth.ExpiresIn ?? 3600,
        principal,
      };
    } catch (err: unknown) {
      if (err instanceof UnauthorizedDomainError || err instanceof ForbiddenDomainError) throw err;
      const name = err instanceof Error ? err.name : '';
      if (name === 'InvalidPasswordException') {
        throw new ValidationDomainError(
          'Password must be at least 10 characters with uppercase, lowercase, number, and symbol.',
        );
      }
      if (name === 'NotAuthorizedException' || name === 'ExpiredCodeException') {
        throw new UnauthorizedDomainError('Password setup session expired. Please sign in again.');
      }
      throw err;
    }
  }
}
