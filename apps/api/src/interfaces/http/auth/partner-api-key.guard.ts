import * as crypto from 'crypto';
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ApiClientStatus } from '@criceco/shared';
import { Request } from 'express';
import { hashApiKey } from '../../../application/use-cases/admin/admin-operations.use-case';
import { UnauthorizedDomainError } from '../../../domain/errors/domain.error';
import { PrismaService } from '../../../infrastructure/persistence/prisma.service';

export interface PartnerClientContext {
  id: string;
  clientId: string;
  name: string;
}

export interface PartnerAuthenticatedRequest extends Request {
  partnerClient?: PartnerClientContext;
}

@Injectable()
export class PartnerApiKeyGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<PartnerAuthenticatedRequest>();
    const clientId = String(req.headers['x-client-id'] ?? '').trim();
    const apiKey = String(req.headers['x-api-key'] ?? '').trim();

    if (!clientId || !apiKey) {
      throw new UnauthorizedDomainError('Missing X-Client-Id or X-API-Key partner credentials.');
    }

    const client = await this.prisma.apiClient.findUnique({ where: { clientId } });
    if (!client || client.status !== ApiClientStatus.ACTIVE) {
      throw new UnauthorizedDomainError('Invalid or revoked partner API client.');
    }

    const providedHash = Buffer.from(hashApiKey(apiKey), 'utf8');
    const storedHash = Buffer.from(client.apiKeyHash, 'utf8');
    if (
      providedHash.length !== storedHash.length ||
      !crypto.timingSafeEqual(providedHash, storedHash)
    ) {
      throw new UnauthorizedDomainError('Invalid partner API key.');
    }

    req.partnerClient = {
      id: client.id,
      clientId: client.clientId,
      name: client.name,
    };
    return true;
  }
}
