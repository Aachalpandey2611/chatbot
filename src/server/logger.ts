import { Request, Response, NextFunction } from "express";
import { randomUUID } from "crypto";

export type LogLevel = "info" | "warn" | "error";

export interface LogMeta {
  requestId?: string;
  userId?: string;
  path?: string;
  method?: string;
  [key: string]: any;
}

function baseLog(level: LogLevel, message: string, meta: LogMeta = {}): void {
  const timestamp = new Date().toISOString();
  const payload = {
    level,
    timestamp,
    message,
    ...meta,
  };

  const line = JSON.stringify(payload);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  info: (message: string, meta?: LogMeta) => baseLog("info", message, meta),
  warn: (message: string, meta?: LogMeta) => baseLog("warn", message, meta),
  error: (message: string, meta?: LogMeta) => baseLog("error", message, meta),
};

export interface RequestWithMeta extends Request {
  requestId?: string;
  userId?: string;
}

export const attachRequestMeta = (req: RequestWithMeta, _res: Response, next: NextFunction) => {
  if (!req.requestId) {
    try {
      req.requestId = randomUUID();
    } catch {
      req.requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
  }

  const userIdHeader = req.header("x-user-id");
  if (userIdHeader && typeof userIdHeader === "string") {
    req.userId = userIdHeader;
  }

  next();
};

export const requestLogger = (req: RequestWithMeta, res: Response, next: NextFunction) => {
  const start = Date.now();
  const { method, originalUrl } = req;

  logger.info("Incoming request", {
    requestId: req.requestId,
    userId: req.userId,
    method,
    path: originalUrl,
  });

  res.on("finish", () => {
    const durationMs = Date.now() - start;
    logger.info("Request completed", {
      requestId: req.requestId,
      userId: req.userId,
      method,
      path: originalUrl,
      statusCode: res.statusCode,
      durationMs,
    });
  });

  next();
};

export const errorHandler = (err: any, req: RequestWithMeta, res: Response, _next: NextFunction) => {
  logger.error("Unhandled error", {
    requestId: req.requestId,
    userId: req.userId,
    error: err?.message ?? String(err),
    stack: err?.stack,
  });

  if (res.headersSent) {
    return;
  }

  res.status(500).json({
    error: "An unexpected error occurred. Please try again later.",
    requestId: req.requestId,
  });
};
