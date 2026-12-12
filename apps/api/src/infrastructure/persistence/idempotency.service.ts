import * as crypto from 'crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  IdempotencyConflictError,
  ValidationDomainError,
} from '../../domain/errors/domain.error';
import { PrismaService } from './prisma.service';

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  private hashPayload(payload: unknown): string {
    const stable = JSON.stringify(payload ?? {});
    return crypto.createHash('sha256').update(stable, 'utf8').digest('hex');
  }

  /**
   * Executes an operation with idempotency protection when `idempotencyKey` is supplied.
   * Identical retries return the exact cached JSON response without re-running side effects.
   * Reusing the same key with a different payload throws 409 IDEMPOTENCY_CONFLICT.
   */
  async execute<T>(params: {
    scope: string;
    idempotencyKey?: string;
    payload: unknown;
    statusCode?: number;
    run: () => Promise<T>;
  }): Promise<T> {
    const key = params.idempotencyKey?.trim();
    if (!key) {
      return params.run();
    }
    if (key.length > 128) {
      throw new ValidationDomainError('Idempotency-Key header must be 128 characters or fewer.');
    }

    const requestHash = this.hashPayload(params.payload);
    const now = new Date();

    const existing = await this.prisma.idempotencyKey.findUnique({
      where: { scope_idempotencyKey: { scope: params.scope, idempotencyKey: key } },
    });

    if (existing && existing.expiresAt > now) {
      if (existing.requestHash !== requestHash) {
        throw new IdempotencyConflictError();
      }
      return existing.responseJson as unknown as T;
    }

    const result = await params.run();

    try {
      await this.prisma.idempotencyKey.upsert({
        where: { scope_idempotencyKey: { scope: params.scope, idempotencyKey: key } },
        update: {
          requestHash,
          statusCode: params.statusCode ?? 201,
          responseJson: result as unknown as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
        },
        create: {
          scope: params.scope,
          idempotencyKey: key,
          requestHash,
          statusCode: params.statusCode ?? 201,
          responseJson: result as unknown as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
        },
      });
    } catch {
      // Non-fatal if a concurrent identical retry raced to save the same idempotency row
    }

    return result;
  }
}
