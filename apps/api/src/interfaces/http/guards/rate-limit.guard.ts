import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import { RateLimitExceededError } from '../../../domain/errors/domain.error';

export interface RateLimitOptions {
  limit: number;
  ttlMs: number;
}

export const RATE_LIMIT_KEY = 'criceco_rate_limit';

export const RateLimit = (options: RateLimitOptions) => SetMetadata(RATE_LIMIT_KEY, options);

const DEFAULT_RATE_LIMIT: RateLimitOptions = { limit: 120, ttlMs: 60_000 };

interface BucketEntry {
  count: number;
  resetAt: number;
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, BucketEntry>();
  private lastCleanupAt = Date.now();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();

    // Never throttle health checks or authenticated internal EventBridge worker jobs
    if (req.path.endsWith('/health') || req.path.includes('/internal/jobs/')) {
      return true;
    }

    const opts =
      this.reflector.getAllAndOverride<RateLimitOptions>(RATE_LIMIT_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? DEFAULT_RATE_LIMIT;

    const forwarded = req.headers['x-forwarded-for'];
    const ip =
      (Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0])?.trim() ||
      req.ip ||
      'unknown';
    const clientKey = String(req.headers['x-client-id'] ?? '').trim();
    const bucketKey = `${clientKey || ip}:${context.getClass().name}:${context.getHandler().name}`;

    const now = Date.now();
    this.maybeCleanup(now);

    let entry = this.buckets.get(bucketKey);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 1, resetAt: now + opts.ttlMs };
      this.buckets.set(bucketKey, entry);
    } else {
      entry.count += 1;
    }

    const remaining = Math.max(0, opts.limit - entry.count);
    res.setHeader('X-RateLimit-Limit', String(opts.limit));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > opts.limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      throw new RateLimitExceededError(retryAfterSeconds);
    }

    return true;
  }

  private maybeCleanup(now: number) {
    if (now - this.lastCleanupAt < 60_000 && this.buckets.size < 5_000) return;
    this.lastCleanupAt = now;
    for (const [key, entry] of this.buckets.entries()) {
      if (entry.resetAt <= now) this.buckets.delete(key);
    }
  }
}
