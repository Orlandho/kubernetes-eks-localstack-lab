export type LogLevel = 'info' | 'warn' | 'error';

export interface LogRecord {
  readonly service: string;
  readonly level: LogLevel;
  readonly event: string;
  readonly timestamp: string;
  readonly details?: Record<string, string | number | boolean>;
}

export interface Logger {
  info(event: string, details?: Record<string, string | number | boolean>): void;
  warn(event: string, details?: Record<string, string | number | boolean>): void;
  error(event: string, details?: Record<string, string | number | boolean>): void;
}

export function createStructuredLogger(service = 'kubeatlas-api', silent = false): Logger {
  const write = (
    level: LogLevel,
    event: string,
    details?: Record<string, string | number | boolean>,
  ): void => {
    if (silent) {
      return;
    }
    const payload: LogRecord = {
      service,
      level,
      event,
      timestamp: new Date().toISOString(),
      ...(details ? { details } : {}),
    };
    const serialized = `${JSON.stringify(payload)}\n`;
    if (level === 'error') {
      process.stderr.write(serialized);
    } else {
      process.stdout.write(serialized);
    }
  };

  return {
    info: (event, details) => write('info', event, details),
    warn: (event, details) => write('warn', event, details),
    error: (event, details) => write('error', event, details),
  };
}
