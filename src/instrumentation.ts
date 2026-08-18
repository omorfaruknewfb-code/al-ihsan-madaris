import * as Sentry from '@sentry/nextjs';

// Next.js Instrumentation Hook — server ও edge runtime-এর Sentry config
// register করে (Blueprint v1.0 R13)
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config');
  }
  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config');
  }
}

// React Server Component/data-fetching error capture (Next.js 15+)
export const onRequestError = Sentry.captureRequestError;
