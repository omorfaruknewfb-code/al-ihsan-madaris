/**
 * Blueprint v1.0 R13 (Hard Constraint) — "Frontend, API, Firebase Function-এর
 * সব Error Sentry-তে" — কিন্তু আগে শুধু Frontend (Next.js/@sentry/nextjs)
 * cover হয়েছিল, Cloud Functions-এর কোনো Sentry integration ছিল না
 * (Sentry Config Audit-এ ধরা পড়েছে)।
 *
 * এই ফাইল Firebase Cloud Functions-এর জন্য Sentry init ও দুটো wrapper
 * (`withSentryCallable`, `withSentryScheduled`) দেয় — যেকোনো handler-এ
 * অপ্রত্যাশিত error হলে scrub করে Sentry-তে পাঠাবে, তারপর client-এর জন্য
 * স্বাভাবিক error semantics (HttpsError ইত্যাদি) বজায় রেখে rethrow করবে।
 *
 * PII Masking (v1.1 §৪.৪ / R13): নাম, মোবাইল, NID — frontend-এর
 * src/lib/sentry-scrub.ts-এর সাথে সামঞ্জস্যপূর্ণ নিয়ম (আলাদা TS project
 * হওয়ায় ফাইল share করা যায় না, তাই একই logic duplicate করা হয়েছে)।
 */
import * as Sentry from '@sentry/node';
import * as functions from 'firebase-functions';

const SENTRY_DSN = process.env.SENTRY_DSN || functions.config().sentry?.dsn;

let initialized = false;
function ensureInit() {
  if (initialized) return;
  initialized = true;
  if (!SENTRY_DSN) {
    console.warn('⚠️ SENTRY_DSN কনফিগার করা নেই — Cloud Function error Sentry-তে যাচ্ছে না। Production-এ অবশ্যই সেট করুন।');
    return;
  }
  Sentry.init({
    dsn: SENTRY_DSN,
    tracesSampleRate: 0.1,
    environment: process.env.GCLOUD_PROJECT ? 'production' : 'development',
  });
}

// ── PII Scrubbing (frontend src/lib/sentry-scrub.ts-এর সমতুল্য) ──
const PHONE_PATTERN = /(\+?880)?01[3-9]\d{8}\b/g;
const NID_PATTERN = /\b\d{17}\b|\b\d{13}\b|\b\d{10}\b/g;
const SENSITIVE_KEYS = new Set([
  'name', 'nameBangla', 'fullName', 'fatherName', 'motherName', 'guardianName',
  'phone', 'phoneNumber', 'mobile', 'mobileNumber', 'contactNumber',
  'nid', 'nidNumber', 'nationalId', 'password', 'newPassword', 'currentPassword',
]);

function maskString(value: string): string {
  return value.replace(PHONE_PATTERN, '[REDACTED_PHONE]').replace(NID_PATTERN, '[REDACTED_NID]');
}

function scrubValue(value: unknown, keyHint?: string): unknown {
  if (keyHint && SENSITIVE_KEYS.has(keyHint)) return '[REDACTED]';
  if (typeof value === 'string') return maskString(value);
  if (Array.isArray(value)) return value.map((v) => scrubValue(v));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = scrubValue(v, k);
    }
    return out;
  }
  return value;
}

function reportError(fnName: string, error: unknown, extra?: Record<string, unknown>) {
  ensureInit();
  functions.logger.error(`[${fnName}] ব্যর্থ হয়েছে`, error);
  if (!SENTRY_DSN) return;
  Sentry.withScope((scope) => {
    scope.setTag('cloudFunction', fnName);
    const madrasahId = (extra as { madrasahId?: string } | undefined)?.madrasahId;
    if (madrasahId) scope.setTag('madrasahId', madrasahId);
    if (extra) scope.setContext('functionData', scrubValue(extra) as Record<string, unknown>);
    Sentry.captureException(error);
  });
}

/**
 * .https.onCall(...) handler wrapper — data-তে madrasahId থাকলে tag হিসেবে যাবে।
 */
export function withSentryCallable<T extends(data: Record<string, unknown>, context: functions.https.CallableContext) => Promise<unknown>>(
  fnName: string,
  handler: T,
): T {
  return (async (data: Record<string, unknown>, context: functions.https.CallableContext) => {
    try {
      return await handler(data, context);
    } catch (error) {
      const madrasahId = (data && typeof data === 'object' && 'madrasahId' in data) ? (data as { madrasahId?: string }).madrasahId : undefined;
      reportError(fnName, error, { madrasahId });
      throw error;
    }
  }) as T;
}

/**
 * .pubsub.schedule(...).onRun(...) handler wrapper — Scheduled Function-এ
 * কোনো per-request madrasahId থাকে না (পুরো platform-এর জন্য চলে)।
 */
export function withSentryScheduled<T extends(context: functions.EventContext) => Promise<unknown>>(
  fnName: string,
  handler: T,
): T {
  return (async (context: functions.EventContext) => {
    try {
      return await handler(context);
    } catch (error) {
      reportError(fnName, error);
      throw error;
    }
  }) as T;
}

/**
 * .firestore.document(...).onCreate/.onWrite(...) handler wrapper — SMS
 * notification trigger-গুলোর জন্য (M04/M05)। context.params-এ document ID
 * চলে যায় extra হিসেবে — madrasahId per-doc আলাদা হওয়ায় handler নিজেই দরকার
 * হলে tag করে নিতে পারবে, তবে এখানে সাধারণভাবে শুধু error report করা হয়।
 */
export function withSentryFirestore<T extends(...args: never[]) => Promise<unknown>>(
  fnName: string,
  handler: T,
): T {
  return (async (...args: Parameters<T>) => {
    try {
      return await handler(...args);
    } catch (error) {
      const context = args[args.length - 1] as functions.EventContext | undefined;
      reportError(fnName, error, { docParams: context?.params });
      return null;
    }
  }) as T;
}
