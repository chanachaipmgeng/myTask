import { LoggerService, LogLevel } from '@nestjs/common';
import { currentContext } from './request-context';

/**
 * Nest options for the app logger: JSON lines when LOG_FORMAT=json, or by default in production.
 * LOG_FORMAT=text keeps Nest's coloured console logger.
 */
export function loggerFor(production: boolean, service: string): { logger?: LoggerService } {
  const format = (process.env['LOG_FORMAT'] ?? '').trim().toLowerCase();
  const json = format === 'json' || (format !== 'text' && production);
  return json ? { logger: new JsonLogger(service) } : {};
}

/**
 * One JSON object per line for production log shipping (Loki / ELK / Azure Monitor).
 * Adds requestId/traceId automatically when the log happens inside a request.
 * Enterprise P2 #13.
 */
export class JsonLogger implements LoggerService {
  constructor(
    private readonly service = 'manday-api',
    private readonly write: (line: string, isError: boolean) => void = (line, isError) =>
      (isError ? process.stderr : process.stdout).write(`${line}\n`),
  ) {}

  log(message: unknown, ...optional: unknown[]): void {
    this.emit('info', message, optional);
  }

  error(message: unknown, ...optional: unknown[]): void {
    this.emit('error', message, optional);
  }

  warn(message: unknown, ...optional: unknown[]): void {
    this.emit('warn', message, optional);
  }

  debug(message: unknown, ...optional: unknown[]): void {
    this.emit('debug', message, optional);
  }

  verbose(message: unknown, ...optional: unknown[]): void {
    this.emit('verbose', message, optional);
  }

  fatal(message: unknown, ...optional: unknown[]): void {
    this.emit('fatal', message, optional);
  }

  setLogLevels(_levels: LogLevel[]): void {
    // Level filtering is left to the log pipeline.
  }

  private emit(level: string, message: unknown, optional: unknown[]): void {
    // Nest passes the context name as the last string argument, and a stack trace before it for errors.
    const args = [...optional];
    const context = typeof args[args.length - 1] === 'string' ? (args.pop() as string) : undefined;
    const stack = level === 'error' && typeof args[0] === 'string' ? (args.shift() as string) : undefined;
    const ctx = currentContext();
    const entry: Record<string, unknown> = {
      ts: new Date().toISOString(),
      level,
      service: this.service,
      ...(context ? { context } : {}),
      msg: message instanceof Error ? message.message : typeof message === 'string' ? message : JSON.stringify(message),
      ...(ctx ? { requestId: ctx.requestId, traceId: ctx.traceId } : {}),
      ...(stack ? { stack } : message instanceof Error && message.stack ? { stack: message.stack } : {}),
    };
    this.write(JSON.stringify(entry), level === 'error' || level === 'fatal');
  }
}
