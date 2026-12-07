import type { Request, Response, NextFunction } from 'express';

export interface RateLimiterOptions {
  windowMs?: number;
  maxAttempts?: number;
}

export function extractClientIp(req: Request): string {
  try {
    const xff = req.headers ? req.headers['x-forwarded-for'] : undefined;
    if (typeof xff === 'string' && xff.trim()) {
      const first = xff.split(',')[0].trim();
      if (first) return first;
    } else if (Array.isArray(xff) && xff.length > 0 && xff[0]) {
      const first = String(xff[0]).split(',')[0].trim();
      if (first) return first;
    }

    const xRealIp = req.headers ? req.headers['x-real-ip'] : undefined;
    if (typeof xRealIp === 'string' && xRealIp.trim()) {
      return xRealIp.trim();
    }

    if (req.socket && typeof req.socket.remoteAddress === 'string') {
      return req.socket.remoteAddress;
    }

    const ip = req.ip;
    if (ip) return ip;
  } catch {
    // fallback if req.connection is undefined in serverless wrapper
  }
  return '127.0.0.1';
}

export class SlidingWindowRateLimiter {
  private readonly windowMs: number;
  private readonly maxAttempts: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options: RateLimiterOptions = {}) {
    this.windowMs = options.windowMs ?? 60_000;
    this.maxAttempts = options.maxAttempts ?? 5;
  }

  check(key: string, nowMs = Date.now()): { allowed: boolean; retryAfterSeconds: number; remaining: number } {
    const cutoff = nowMs - this.windowMs;
    const prev = this.buckets.get(key) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);

    if (recent.length >= this.maxAttempts) {
      this.buckets.set(key, recent);
      const oldest = recent[0];
      const retryMs = Math.max(1000, oldest + this.windowMs - nowMs);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(retryMs / 1000),
        remaining: 0,
      };
    }

    recent.push(nowMs);
    this.buckets.set(key, recent);
    if (this.buckets.size > 5000) {
      for (const [k, list] of this.buckets.entries()) {
        if (list.every((ts) => ts <= cutoff)) {
          this.buckets.delete(k);
        }
      }
    }
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, this.maxAttempts - recent.length),
    };
  }
}

export function createIpRateLimitMiddleware(options: RateLimiterOptions = {}) {
  const limiter = new SlidingWindowRateLimiter(options);
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = extractClientIp(req);
    const result = limiter.check(ip);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.status(429).json({
        error: `Too many authentication attempts. Please try again in ${result.retryAfterSeconds}s.`,
      });
      return;
    }
    next();
  };
}
