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
    const matchesHash = (stored: string | null | undefined): boolean => {
      if (!stored) return false;
      const buf = Buffer.from(stored, 'utf8');
      return buf.length === providedHash.length && crypto.timingSafeEqual(providedHash, buf);
    };

    const isPrimaryMatch = matchesHash(client.apiKeyHash);
    // Allow previous rotated key for 24 hours unless explicitly revoked during rotation
    const inRotationGrace =
      Boolean(client.previousApiKeyHash) &&
      Boolean(client.keyRotatedAt) &&
      Date.now() - client.keyRotatedAt!.getTime() <= 24 * 60 * 60 * 1000;
    const isGraceMatch = inRotationGrace && matchesHash(client.previousApiKeyHash);

    if (!isPrimaryMatch && !isGraceMatch) {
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
