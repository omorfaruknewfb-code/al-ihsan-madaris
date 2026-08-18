/**
 * Blueprint v1.0 R13 (Hard Constraint) ও v1.1 §৪.৪ — Sentry-তে পাঠানোর আগে
 * নাম, মোবাইল নম্বর, NID-এর মতো sensitive তথ্য mask করা বাধ্যতামূলক।
 *
 * এই ফাইলটি client/server/edge — তিনটি Sentry config ফাইলেই reuse করা হয়।
 */

// বাংলাদেশি মোবাইল নম্বর প্যাটার্ন: 01XXXXXXXXX (১১ সংখ্যা) বা +8801XXXXXXXXX
const PHONE_PATTERN = /(\+?880)?01[3-9]\d{8}\b/g;
// NID প্যাটার্ন: ১০, ১৩, বা ১৭ সংখ্যার নম্বর (Bangladesh NID formats)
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
  if (keyHint && SENSITIVE_KEYS.has(keyHint)) {
    return '[REDACTED]';
  }
  if (typeof value === 'string') {
    return maskString(value);
  }
  if (Array.isArray(value)) {
    return value.map((v) => scrubValue(v));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = scrubValue(v, k);
    }
    return out;
  }
  return value;
}

/**
 * Sentry event বা breadcrumb-এর ভেতরের সব string/object field স্ক্রাব করে।
 * `beforeSend`/`beforeBreadcrumb` hook-এ ব্যবহারের জন্য।
 */
export function scrubSensitiveData<T extends object>(input: T): T {
  return scrubValue(input as Record<string, unknown>) as T;
}
