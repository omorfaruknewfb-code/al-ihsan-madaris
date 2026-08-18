import * as Sentry from '@sentry/nextjs';
import { scrubSensitiveData } from './lib/sentry-scrub';

// Blueprint v1.0 R13 — Edge runtime (middleware ইত্যাদি) error monitoring
Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  enabled: !!process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: process.env.NODE_ENV === 'development' ? 1.0 : 0.1,
  debug: false,

  // R13 — sensitive তথ্য mask করে পাঠানো বাধ্যতামূলক
  beforeSend(event) {
    return scrubSensitiveData(event);
  },
});
