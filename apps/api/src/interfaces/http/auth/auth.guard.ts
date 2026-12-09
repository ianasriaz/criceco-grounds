import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Request } from 'express';
import { AuthenticatedPrincipal, AuthProviderPort } from '../../../application/ports/auth.port';
import { PORT_TOKENS } from '../../../application/ports/tokens';
import { UnauthorizedDomainError } from '../../../domain/errors/domain.error';

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedPrincipal;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(PORT_TOKENS.AUTH_PROVIDER)
    private readonly authProvider: AuthProviderPort,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedDomainError('Missing Bearer authentication token.');
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new UnauthorizedDomainError('Empty Bearer authentication token.');
    }
    req.user = await this.authProvider.verifyToken(token);
    return true;
  }
}
