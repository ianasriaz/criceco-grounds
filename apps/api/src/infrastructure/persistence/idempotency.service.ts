import * as crypto from 'crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  IdempotencyConflictError,
  ValidationDomainError,
} from '../../domain/errors/domain.error';
import { PrismaService } from './prisma.service';

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const IN_FLIGHT_WAIT_ATTEMPTS = 15;
const IN_FLIGHT_WAIT_MS = 150;

function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const rec = err as Record<string, unknown>;
  if (rec.code === 'P2002' || rec.code === '23505') return true;
  if (typeof rec.message === 'string' && rec.message.includes('idempotency_keys_scope_key_uniq')) {
    return true;
  }
  return false;
}

@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  private hashPayload(payload: unknown): string {
    const stable = JSON.stringify(payload ?? {});
    return crypto.createHash('sha256').update(stable, 'utf8').digest('hex');
  }

  /**
   * Concurrency-safe atomic claim-before-execute idempotency (closes Audit F-01):
   * 1. Atomically claims (scope, idempotencyKey) via INSERT with status='processing'.
   *    PostgreSQL's unique index guarantees only ONE concurrent request executes `run()`.
   * 2. Concurrent twins hitting P2002 verify requestHash, wait briefly for completion,
   *    and return the exact cached response without executing side effects twice.
   * 3. If `run()` throws, the processing lock row is released so retries can proceed.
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
    const expiresAt = new Date(now.getTime() + IDEMPOTENCY_TTL_MS);

    // Clean out an expired row with this exact key if one exists before claiming
    await this.prisma.idempotencyKey
      .deleteMany({
        where: {
          scope: params.scope,
          idempotencyKey: key,
          expiresAt: { lte: now },
        },
      })
      .catch(() => undefined);

    let claimedId: string | null = null;
    try {
      const created = await this.prisma.idempotencyKey.create({
        data: {
          scope: params.scope,
          idempotencyKey: key,
          requestHash,
          status: 'processing',
          statusCode: params.statusCode ?? 201,
          responseJson: {} as Prisma.InputJsonValue,
          expiresAt,
        },
        select: { id: true },
      });
      claimedId = created.id;
    } catch (err) {
      if (!isUniqueViolation(err)) {
        throw err;
      }

      // Another request already claimed or completed this key
      for (let attempt = 0; attempt < IN_FLIGHT_WAIT_ATTEMPTS; attempt++) {
        const existing = await this.prisma.idempotencyKey.findUnique({
          where: { scope_idempotencyKey: { scope: params.scope, idempotencyKey: key } },
        });
        if (!existing) {
          // The original holder failed and released the lock; retry claim once via recursive call
          return this.execute(params);
        }
        if (existing.requestHash !== requestHash) {
          throw new IdempotencyConflictError();
        }
        if (existing.status === 'completed') {
          return existing.responseJson as unknown as T;
        }
        await new Promise((resolve) => setTimeout(resolve, IN_FLIGHT_WAIT_MS));
      }

      throw new IdempotencyConflictError(
        'A request with this Idempotency-Key is currently in progress. Please retry shortly.',
      );
    }

    try {
      const result = await params.run();
      await this.prisma.idempotencyKey.update({
        where: { id: claimedId },
        data: {
          status: 'completed',
          statusCode: params.statusCode ?? 201,
          responseJson: result as unknown as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
        },
      });
      return result;
    } catch (err) {
      // Release lock row on failure so subsequent retries are not stuck
      await this.prisma.idempotencyKey.delete({ where: { id: claimedId } }).catch(() => undefined);
      throw err;
    }
  }
}
