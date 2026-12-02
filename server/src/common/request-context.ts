import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';

/**
 * Per-request context (Enterprise P2 #13): request id + W3C trace context, available to any
 * code running inside the request (logger, outgoing HTTP calls) without passing it around.
 */
export interface RequestContext {
  requestId: string;
  traceId: string;
  spanId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function currentContext(): RequestContext | undefined {
  return storage.getStore();
}

const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;

/** Parses a W3C `traceparent` header. Returns null for malformed or all-zero ids. */
export function parseTraceparent(raw: unknown): { traceId: string; parentSpanId: string } | null {
  if (typeof raw !== 'string') return null;
  const m = TRACEPARENT_RE.exec(raw.trim().toLowerCase());
  if (!m) return null;
  const [, traceId, parentSpanId] = m as unknown as [string, string, string];
  if (/^0+$/.test(traceId) || /^0+$/.test(parentSpanId)) return null;
  return { traceId, parentSpanId };
}

export function newTraceId(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function newSpanId(): string {
  return crypto.randomBytes(8).toString('hex');
}

export function formatTraceparent(traceId: string, spanId: string): string {
  return `00-${traceId}-${spanId}-01`;
}

/** Headers to forward on outgoing calls so downstream services join the same trace. */
export function outgoingTraceHeaders(): Record<string, string> {
  const ctx = currentContext();
  if (!ctx) return {};
  return {
    traceparent: formatTraceparent(ctx.traceId, newSpanId()),
    'x-request-id': ctx.requestId,
  };
}
