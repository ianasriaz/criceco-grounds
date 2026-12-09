import * as crypto from 'crypto';
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { UnauthorizedDomainError } from '../../../domain/errors/domain.error';

@Injectable()
export class InternalJobGuard implements CanActivate {
  private readonly expectedSecret: string;

  constructor(private readonly config: ConfigService) {
    this.expectedSecret =
      this.config.get<string>('INTERNAL_JOB_SECRET') ??
      'dev-internal-job-secret-change-in-prod';
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const provided = String(req.headers['x-internal-job-secret'] ?? '').trim();
    if (!provided) {
      throw new UnauthorizedDomainError('Missing X-Internal-Job-Secret header.');
    }
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(this.expectedSecret, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new UnauthorizedDomainError('Invalid internal job secret.');
    }
    return true;
  }
}
