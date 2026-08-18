import * as Sentry from '@sentry/nextjs';
import { scrubSensitiveData } from './lib/sentry-scrub';

// Blueprint v1.0 R13 — Frontend error monitoring, madrasahId ট্যাগসহ,
// sensitive data (নাম/মোবাইল/NID) mask করে পাঠানো বাধ্যতামূলক।
Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  enabled: !!process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: process.env.NODE_ENV === 'development' ? 1.0 : 0.1,
  debug: false,

  // R13 — নাম/মোবাইল/NID ইত্যাদি sensitive তথ্য পাঠানোর আগে mask করা হচ্ছে
  beforeSend(event) {
    return scrubSensitiveData(event);
  },
  beforeBreadcrumb(breadcrumb) {
    return scrubSensitiveData(breadcrumb) as typeof breadcrumb;
  },
});

// App Router navigation instrumentation (Sentry-সুপারিশকৃত)
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
