import { UserRole } from '@criceco/shared';

export interface AuthenticatedPrincipal {
  sub: string;
  email: string;
  role: UserRole;
  fullName?: string;
}

export interface ProvisionOwnerUserInput {
  email: string;
  fullName: string;
  phone: string;
}

export interface ProvisionOwnerUserResult {
  sub: string;
  temporaryPassword?: string;
}

export type LoginResult =
  | {
      status: 'AUTHENTICATED';
      idToken: string;
      accessToken: string;
      refreshToken?: string;
      expiresInSeconds: number;
      principal: AuthenticatedPrincipal;
    }
  | {
      status: 'NEW_PASSWORD_REQUIRED';
      session: string;
      email: string;
    };

/**
 * Hexagonal port for Owner & Admin authentication.
 * AWS Cognito -> CognitoAuthAdapter (AUTH_DRIVER=cognito).
 */
export interface AuthProviderPort {
  readonly driver: 'local' | 'cognito';
  provisionGroundOwner(input: ProvisionOwnerUserInput): Promise<ProvisionOwnerUserResult>;
  verifyToken(token: string): Promise<AuthenticatedPrincipal>;
  login(email: string, password: string): Promise<LoginResult>;
  completeNewPassword(email: string, session: string, newPassword: string): Promise<LoginResult>;
}
