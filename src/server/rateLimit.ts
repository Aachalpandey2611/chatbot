import { Request, Response, NextFunction } from "express";
import { logger } from "./logger";

export interface RateLimitOptions {
  windowMs: number;
  max: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Simple in-memory IP-based rate limiter.
 *
 * NOTE: This is per-process and not suitable for multi-instance deployments
 * without a shared store (Redis, etc.), but is sufficient for local/PoC use.
 */
export const createRateLimiter = (options: RateLimitOptions) => {
  const { windowMs, max } = options;
  const buckets = new Map<string, Bucket>();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = (req.ip || req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown") as string;
    const now = Date.now();
    const key = ip;

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;

    if (bucket.count > max) {
      logger.warn("Rate limit exceeded", {
        ip,
        max,
        windowMs,
      });
      res.status(429).json({ error: "Too many requests. Please try again later." });
      return;
    }

    next();
  };
};
