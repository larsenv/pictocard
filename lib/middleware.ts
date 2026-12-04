import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

interface RateLimitOptions {
  /** Rolling window length in milliseconds */
  windowMs: number;
  /** Maximum requests allowed per window per IP */
  max: number;
  /** Message to send when limit is exceeded */
  message?: string;
}

/** Cleanup timers of every limiter made, so tests can clear them. */
export const rateLimitIntervals: NodeJS.Timeout[] = [];

/** Minimal in-memory rate limiter middleware. */
export function rateLimit({ windowMs, max, message = 'Too many requests. Please try again later.' }: RateLimitOptions): RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>(); // ip -> { count, resetAt }

  // Periodically clean up expired entries to avoid unbounded memory growth
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [ip, data] of hits.entries()) {
      if (now >= data.resetAt) hits.delete(ip);
    }
  }, windowMs).unref();
  rateLimitIntervals.push(cleanupInterval);

  return function rateLimitMiddleware(req, res, next) {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const entry = hits.get(ip);

    if (!entry || now >= entry.resetAt) {
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      return next();
    }

    entry.count += 1;
    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      res.status(429).send(message);
      return;
    }
    next();
  };
}

function submittedToken(req: Request): string | undefined {
  const bodyToken = req.body && (req.body as Record<string, unknown>)._csrf;
  if (typeof bodyToken === 'string' && bodyToken) return bodyToken;
  const headerToken = req.headers['x-csrf-token'];
  if (typeof headerToken === 'string' && headerToken) return headerToken;
  return undefined;
}

/**
 * CSRF protection middleware (synchroniser token pattern).
 *
 * - On GET requests: generates a token (if absent), stores it in the session,
 *   and exposes it as `res.locals.csrfToken`.
 * - On state-changing requests (POST/PUT/PATCH/DELETE): validates the token
 *   submitted as `req.body._csrf` or the `X-CSRF-Token` header.
 *
 * Requires express-session to be configured before this middleware.
 */
export function csrf({ multipartPaths = [] }: { multipartPaths?: string[] } = {}): RequestHandler {
  return function csrfMiddleware(req, res, next) {
    // Ensure a token exists in the session
    if (!req.session.csrfToken) {
      req.session.csrfToken = randomBytes(24).toString('hex');
    }

    // Always expose to views
    res.locals.csrfToken = req.session.csrfToken;

    const method = req.method.toUpperCase();
    if (['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      return next();
    }

    // Only upload routes may defer validation until after their multipart parser.
    const contentType = req.headers['content-type'] || '';
    if (
      method === 'POST' &&
      contentType.includes('multipart/form-data') &&
      multipartPaths.includes(req.path.replace(/\/+$/, ''))
    ) {
      return next();
    }

    const submitted = submittedToken(req);
    if (!submitted || !req.session.csrfToken || !safeEqual(submitted, req.session.csrfToken)) {
      res.status(403).send('Invalid CSRF token.');
      return;
    }

    next();
  };
}

/**
 * Manual CSRF validation helper for routes that parse their own bodies (like multer).
 */
export function validateCsrf(req: Request, res: Response, next: NextFunction): void {
  const submitted = submittedToken(req);
  if (!submitted || !req.session.csrfToken || !safeEqual(submitted, req.session.csrfToken)) {
    res.status(403).send('Invalid CSRF token.');
    return;
  }
  next();
}

/** Constant-time string comparison (for codes and tokens). */
export function safeEqual(a: unknown, b: unknown): boolean {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}
