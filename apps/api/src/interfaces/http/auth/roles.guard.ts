import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@criceco/shared';
import { ForbiddenDomainError, UnauthorizedDomainError } from '../../../domain/errors/domain.error';
import { AuthenticatedRequest } from './auth.guard';
import { ROLES_KEY } from './decorators';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles || requiredRoles.length === 0) return true;

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.user) {
      throw new UnauthorizedDomainError('Authentication required.');
    }
    if (!requiredRoles.includes(req.user.role)) {
      throw new ForbiddenDomainError('You do not have permission to perform this action.');
    }
    return true;
  }
}
