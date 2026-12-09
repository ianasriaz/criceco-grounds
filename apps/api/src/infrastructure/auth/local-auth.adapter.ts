import * as crypto from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@criceco/shared';
import {
  AuthenticatedPrincipal,
  AuthProviderPort,
  LoginResult,
  ProvisionOwnerUserInput,
  ProvisionOwnerUserResult,
} from '../../application/ports/auth.port';
import { UnauthorizedDomainError } from '../../domain/errors/domain.error';

interface SignedLocalPayload extends AuthenticatedPrincipal {
  exp: number;
}

/**
 * Fallback local JWT adapter strictly for isolated unit/test runs when AUTH_DRIVER=local.
 * Live development and production use CognitoAuthAdapter (AUTH_DRIVER=cognito).
 */
@Injectable()
export class LocalAuthAdapter implements AuthProviderPort {
  readonly driver = 'local' as const;
  private readonly logger = new Logger(LocalAuthAdapter.name);
  private readonly secret: string;

  constructor(private readonly config: ConfigService) {
    this.secret =
      this.config.get<string>('LOCAL_JWT_SECRET') ??
      'dev-only-change-in-prod-minimum-32-chars-secret';
  }

  signTokenForTest(principal: AuthenticatedPrincipal, ttlSeconds = 3600): string {
    const payload: SignedLocalPayload = {
      ...principal,
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
    const sig = crypto.createHmac('sha256', this.secret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  async provisionGroundOwner(input: ProvisionOwnerUserInput): Promise<ProvisionOwnerUserResult> {
    const sub = `local-owner-${crypto.randomUUID()}`;
    const temporaryPassword = `Ce!${crypto.randomBytes(4).toString('hex')}9A`;
    this.logger.log(`[LOCAL AUTH] Provisioned owner ${input.email} (sub=${sub})`);
    return { sub, temporaryPassword };
  }

  async verifyToken(token: string): Promise<AuthenticatedPrincipal> {
    const parts = token.split('.');
    if (parts.length !== 2) {
      throw new UnauthorizedDomainError('Invalid authentication token format.');
    }
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.secret)
      .update(encoded)
      .digest('base64url');
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
      throw new UnauthorizedDomainError('Invalid authentication token signature.');
    }
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as SignedLocalPayload;
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) {
      throw new UnauthorizedDomainError('Authentication token has expired.');
    }
    if (decoded.role !== UserRole.ADMIN && decoded.role !== UserRole.GROUND_OWNER) {
      throw new UnauthorizedDomainError('Invalid role in authentication token.');
    }
    return {
      sub: decoded.sub,
      email: decoded.email,
      role: decoded.role,
      fullName: decoded.fullName,
    };
  }

  async login(): Promise<LoginResult> {
    throw new UnauthorizedDomainError(
      'Interactive login requires AUTH_DRIVER=cognito configured with AWS Cognito.',
    );
  }

  async completeNewPassword(): Promise<LoginResult> {
    throw new UnauthorizedDomainError(
      'Password setup requires AUTH_DRIVER=cognito configured with AWS Cognito.',
    );
  }
}
