import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { UserRole } from '@criceco/shared';
import { AuthenticatedPrincipal } from '../../../application/ports/auth.port';

export const ROLES_KEY = 'criceco_roles';

export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedPrincipal => {
    const req = ctx.switchToHttp().getRequest<{ user?: AuthenticatedPrincipal }>();
    if (!req.user) {
      throw new Error('CurrentUser decorator used on a route without AuthGuard.');
    }
    return req.user;
  },
);
