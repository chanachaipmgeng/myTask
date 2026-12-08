import { BadRequestException, Logger } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function securityHeadersMiddleware(production: boolean) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    res.removeHeader('X-Powered-By');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    if (production) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  };
}

export function originCsrfMiddleware(allowedOrigins: ReadonlySet<string>, production: boolean) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const path = req.path || req.originalUrl || '';
    if (!path.startsWith('/api/') || !MUTATING_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }
    if (path === '/api/integrations/gitlab/webhook') {
      next();
      return;
    }

    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const refererHeader = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
    const hostHeader = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';

    const isAllowedOrigin = (candidate: string): boolean => {
      if (allowedOrigins.has(candidate)) {
        return true;
      }
      if (hostHeader) {
        try {
          const parsed = new URL(candidate);
          const reqProto =
            typeof req.headers['x-forwarded-proto'] === 'string'
              ? req.headers['x-forwarded-proto'].split(',')[0]?.trim().toLowerCase()
              : req.protocol?.toLowerCase();
          if (production && reqProto === 'https' && parsed.protocol !== 'https:') {
            return false;
          }
          if (parsed.host === hostHeader) {
            return true;
          }
        } catch {
          return false;
        }
      }
      return false;
    };

    if (originHeader) {
      if (!isAllowedOrigin(originHeader)) {
        res.status(403).json({ statusCode: 403, message: 'Forbidden origin' });
        return;
      }
      next();
      return;
    }

    if (production && refererHeader) {
      try {
        const refOrigin = new URL(refererHeader).origin;
        if (!isAllowedOrigin(refOrigin)) {
          res.status(403).json({ statusCode: 403, message: 'Forbidden referer origin' });
          return;
        }
      } catch {
        res.status(403).json({ statusCode: 403, message: 'Invalid referer header' });
        return;
      }
    } else if (production && !refererHeader && typeof req.headers.cookie === 'string' && req.headers.cookie.trim()) {
      res.status(403).json({ statusCode: 403, message: 'Missing Origin or Referer header' });
      return;
    }

    next();
  };
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const MAX_RATE_BUCKETS = 10_000;
const RATE_WINDOW_MS = 60_000;

/** One hit on a fixed-window counter. */
export interface RateHit {
  count: number;
  /** Epoch ms when the window ends. */
  resetAt: number;
}

/** Where rate-limit counters live. Memory = per instance; Redis = shared by every API instance. */
export interface RateLimitStore {
  readonly kind: 'memory' | 'redis';
  hit(key: string, windowMs: number): Promise<RateHit>;
}

export class MemoryRateLimitStore implements RateLimitStore {
  readonly kind = 'memory' as const;
  private readonly buckets = new Map<string, RateBucket>();

  constructor() {
    const cleanup = setInterval(() => {
      const now = Date.now();
      for (const [k, v] of this.buckets) {
        if (v.resetAt <= now) {
          this.buckets.delete(k);
        }
      }
    }, RATE_WINDOW_MS);
    cleanup.unref();
  }

  async hit(key: string, windowMs: number): Promise<RateHit> {
    const now = Date.now();
    let entry = this.buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      if (!entry && this.buckets.size >= MAX_RATE_BUCKETS) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey !== undefined) {
          this.buckets.delete(oldestKey);
        }
      }
      entry = { count: 0, resetAt: now + windowMs };
      this.buckets.set(key, entry);
    }
    entry.count++;
    return { count: entry.count, resetAt: entry.resetAt };
  }
}

/** The few Redis commands the limiter needs (ioredis satisfies it; tests pass a fake). */
export interface RedisRateLimitClient {
  incr(key: string): Promise<number>;
  pexpire(key: string, ms: number): Promise<number>;
  pttl(key: string): Promise<number>;
}

export class RedisRateLimitStore implements RateLimitStore {
  readonly kind = 'redis' as const;

  constructor(
    private readonly client: RedisRateLimitClient,
    private readonly prefix = 'manday:rl:',
  ) {}

  async hit(key: string, windowMs: number): Promise<RateHit> {
    const redisKey = `${this.prefix}${key}`;
    const count = await this.client.incr(redisKey);
    if (count === 1) {
      await this.client.pexpire(redisKey, windowMs);
      return { count, resetAt: Date.now() + windowMs };
    }
    let ttl = await this.client.pttl(redisKey);
    if (ttl < 0) {
      // Key lost its expiry (e.g. crash between INCR and PEXPIRE): give it one.
      await this.client.pexpire(redisKey, windowMs);
      ttl = windowMs;
    }
    return { count, resetAt: Date.now() + ttl };
  }
}

export type RedisClientFactory = (url: string) => RedisRateLimitClient;

/** Real client: fail fast when Redis is down so requests are not held in an offline queue. */
const ioredisFactory: RedisClientFactory = (url) => {
  // Loaded lazily so instances without REDIS_URL never touch ioredis.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Redis } = require('ioredis') as typeof import('ioredis');
  const client = new Redis(url, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2_000,
    commandTimeout: 500,
  });
  let lastLog = 0;
  client.on('error', (error: Error) => {
    const now = Date.now();
    if (now - lastLog > RATE_WINDOW_MS) {
      lastLog = now;
      rateLimitLogger.warn(`Redis rate limiter connection error: ${error.message}`);
    }
  });
  return client;
};

/** Redis when REDIS_URL is set, otherwise the in-memory Map. */
export function createRateLimitStore(
  redisUrl: string | undefined,
  factory: RedisClientFactory = ioredisFactory,
): RateLimitStore {
  const url = (redisUrl ?? '').trim();
  if (!url) {
    return new MemoryRateLimitStore();
  }
  return new RedisRateLimitStore(factory(url));
}

const rateLimitLogger = new Logger('RateLimiter');

/** Limits per minute per client IP. */
export function rateLimitBucket(path: string): { bucketName: string; limit: number } | null {
  if (!path.startsWith('/api/') || path === '/api/health' || path === '/api/health/live') {
    return null;
  }
  if (path.startsWith('/api/auth/') && path !== '/api/auth/me') {
    return { bucketName: 'auth', limit: 30 };
  }
  if (path.startsWith('/api/ai/') || path.startsWith('/api/analytics/')) {
    return { bucketName: 'heavy', limit: 20 };
  }
  if ((path.startsWith('/api/integrations/') && path.includes('/sync')) || path === '/api/integrations/gitlab/webhook') {
    return { bucketName: 'sync', limit: 30 };
  }
  return { bucketName: 'default', limit: 300 };
}

export interface RateLimiterOptions {
  store?: RateLimitStore;
  /** Warning sink when the store fails (requests are let through). */
  warn?: (message: string) => void;
}

export function createRateLimiterMiddleware(options: RateLimiterOptions = {}) {
  const store = options.store ?? new MemoryRateLimitStore();
  const warn = options.warn ?? ((message: string) => rateLimitLogger.warn(message));
  let lastWarn = 0;

  return (req: Request, res: Response, next: NextFunction): void => {
    const path = req.path || req.originalUrl || '';
    const bucket = rateLimitBucket(path);
    if (!bucket) {
      next();
      return;
    }

    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${bucket.bucketName}:${ip}`;
    store.hit(key, RATE_WINDOW_MS).then(
      (hit) => {
        if (hit.count > bucket.limit) {
          const retryAfterSec = Math.max(1, Math.ceil((hit.resetAt - Date.now()) / 1000));
          res.setHeader('Retry-After', String(retryAfterSec));
          res.status(429).json({
            statusCode: 429,
            message: 'Too many requests, please retry later',
          });
          return;
        }
        next();
      },
      (error: unknown) => {
        // Fail open: a Redis outage must not take the API down with it.
        const now = Date.now();
        if (now - lastWarn > RATE_WINDOW_MS) {
          lastWarn = now;
          warn(
            `rate limiter store (${store.kind}) failed, allowing request: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        next();
      },
    );
  };
}

const BLOCKED_HOSTS = new Set([
  '0.0.0.0',
  '169.254.169.254',
  'metadata.google.internal',
  'metadata',
]);

function isLoopbackHost(host: string): boolean {
  return (
    host === 'localhost' ||
    host === '::1' ||
    host.startsWith('127.') ||
    host.startsWith('::ffff:127.') ||
    /^::ffff:7f[0-9a-f]{2}:/i.test(host)
  );
}

function isLinkLocalOrUnspecified(host: string): boolean {
  return (
    BLOCKED_HOSTS.has(host) ||
    host.startsWith('169.254.') ||
    host.startsWith('fe80:') ||
    host === '::' ||
    host === '::ffff:0:0' ||
    /^::ffff:a9fe:/i.test(host)
  );
}

export function validateExternalUrl(
  raw: string,
  opts: { production: boolean; allowedHosts?: readonly string[]; allowEmpty?: boolean },
): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (opts.allowEmpty) return '';
    throw new BadRequestException('URL is required');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BadRequestException('Invalid URL format');
  }

  const protocol = parsed.protocol.toLowerCase();
  if (opts.production) {
    if (protocol !== 'https:') {
      throw new BadRequestException('HTTPS URL is required in production');
    }
  } else if (protocol !== 'https:' && protocol !== 'http:') {
    throw new BadRequestException('Only http/https URLs are allowed');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || isLinkLocalOrUnspecified(host)) {
    throw new BadRequestException('Disallowed target host');
  }
  if (opts.production && isLoopbackHost(host)) {
    throw new BadRequestException('Loopback host is not allowed in production');
  }

  if (opts.allowedHosts && opts.allowedHosts.length > 0 && !opts.allowedHosts.includes(host)) {
    throw new BadRequestException(`Host "${host}" is not in ALLOWED_INTEGRATION_HOSTS`);
  }

  return stripTrailingSlashes(trimmed);
}

/** Removes trailing '/' in linear time (a /\/+$/ regex is quadratic on long runs of '/'). */
export function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47 /* '/' */) end -= 1;
  return value.slice(0, end);
}

export function sanitizeEvidenceUrl(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const trimmed = String(raw).trim();
  if (!trimmed) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BadRequestException('Invalid evidenceUrl format');
  }
  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'https:' && protocol !== 'http:') {
    throw new BadRequestException('evidenceUrl must use http or https');
  }
  return trimmed;
}

const SAFE_INLINE_ATTACHMENT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/avif',
  'text/plain',
  'text/csv',
  'application/json',
  'text/markdown',
  'text/x-log',
  'application/pdf',
  'video/mp4',
  'video/webm',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
]);

function isDangerousAttachmentMime(mime: string): boolean {
  return (
    mime === 'text/html' ||
    mime === 'application/xhtml+xml' ||
    mime === 'image/svg+xml' ||
    mime === 'text/xml' ||
    mime === 'application/xml' ||
    mime.includes('javascript')
  );
}

/**
 * Determine Content-Disposition, MIME neutralization, and same-origin framing headers
 * for proxied ticket attachments so inline PDF/image preview works inside Ticket 360°.
 */
export function resolveAttachmentDeliveryPolicy(
  rawContentType: string | null | undefined,
  downloadFlag?: string,
): {
  forceDownload: boolean;
  contentType: string;
  xFrameOptions: 'SAMEORIGIN' | 'DENY';
  contentSecurityPolicy: string | null;
} {
  const mime = (rawContentType || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  const forceDownload = downloadFlag === '1' || !SAFE_INLINE_ATTACHMENT_MIMES.has(mime);
  const contentType =
    forceDownload && isDangerousAttachmentMime(mime)
      ? 'application/octet-stream'
      : mime || 'application/octet-stream';
  return {
    forceDownload,
    contentType,
    xFrameOptions: forceDownload ? 'DENY' : 'SAMEORIGIN',
    contentSecurityPolicy: forceDownload ? null : "frame-ancestors 'self'",
  };
}
