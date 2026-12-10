import * as Sentry from '@sentry/node';

let enabled = false;

export function initSentry(dsn: string | undefined, network: string): void {
  if (!dsn) return;
  Sentry.init({ dsn, environment: network });
  enabled = true;
}

export function reportError(
  error: unknown,
  context?: Record<string, unknown>,
): void {
  if (!enabled) return;
  Sentry.captureException(error, context ? { extra: context } : undefined);
}

export async function flushSentry(): Promise<void> {
  if (!enabled) return;
  await Sentry.flush(2000);
}
