// Blueprint R10 — SMS Sandbox Mode। M04 (ভর্তি Confirmation), M05
// (অনুপস্থিতি Notification), M11 (ফি Reminder) — তিনটি ফিচারই এই একটা
// helper ব্যবহার করে (দেখুন src/app/api/notify/admission,
// src/app/api/notify/absence, src/app/api/fees/send-reminder)।
//
// আগে এটা আলাদা আলাদা Cloud Function (Firestore Trigger) ছিল, কিন্তু Cloud
// Function চালাতে Firebase Blaze Plan বাধ্যতামূলক — প্রজেক্টের শূন্য-খরচ
// (Spark Plan) লক্ষ্যের সাথে সাংঘর্ষিক ছিল (owner-এর সরাসরি প্রশ্নে ধরা
// পড়ে, দেখুন DEPLOYMENT_CHECKLIST.md §৯.৪.৩)। এখন Vercel API Route +
// Firebase Admin SDK দিয়ে — কোনো Blaze লাগে না।
//
// SMS_API_KEY env var (Vercel-এ set করা) না থাকলে Sandbox Mode-এ চলে:
// পাঠানোর "চেষ্টা" শুধু console-এ log হয় (ফোন নম্বর redact করা থাকে),
// বাস্তবে কোনো SMS যায় না — তাই sent: false ফেরত দেওয়া হয়, যাতে Admin
// Dashboard-এর কাউন্ট (sentCount) মিথ্যা "success" না দেখায়।
//
// প্রোডাকশনে সত্যিকারের SMS পাঠাতে (DEPLOYMENT_CHECKLIST.md §৯.৪.৪):
//   ১. SSLCOMMERZ SMS বা Twilio-তে account খুলে API key সংগ্রহ করুন
//   ২. Vercel Environment Variables-এ SMS_API_KEY সেট করুন
//   ৩. নিচের TODO কমেন্টের জায়গায় প্রকৃত provider-এর HTTP API call বসান
//   ৪. Redeploy করুন — M04+M05+M11 তিনটাই একসাথে আসল SMS পাঠানো শুরু করবে

export interface SendSmsResult {
  sent: boolean;
  sandbox: boolean;
  error?: string;
}

/**
 * বাংলাদেশি ফোন নম্বর log-এ redact করে (শুধু শেষ ২ ডিজিট দেখা যাবে) —
 * Blueprint R13 / v1.1 §৪.৪ PII masking নীতির সাথে সামঞ্জস্যপূর্ণ, যদিও
 * এটা Sentry নয়, plain console.log — তবু sensitive তথ্য raw log-এ যাওয়া
 * উচিত না।
 */
function redactPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '[REDACTED]';
  return `${digits.slice(0, 3)}XXXXX${digits.slice(-2)}`;
}

/**
 * একটা SMS পাঠানোর চেষ্টা করে। SMS_API_KEY কনফিগার করা না থাকলে
 * Sandbox Mode-এ চলে — শুধু log হয়, বাস্তবে কোনো SMS যায় না, sent: false।
 *
 * এই function কখনো throw করে না (caller-এর মূল flow — যেমন ভর্তি বা
 * হাজিরা save — কখনো SMS ব্যর্থতার কারণে আটকাবে না, দেখুন
 * notify/admission/route.ts-এর "fire-and-forget" কমেন্ট)।
 */
export async function sendSms(phone: string, message: string): Promise<SendSmsResult> {
  const apiKey = process.env.SMS_API_KEY;

  if (!apiKey) {
    console.log(
      `📱 [SMS Sandbox] পাঠানোর চেষ্টা → ${redactPhone(phone)} | বার্তা: "${message}" ` +
      `| ⚠️ SMS_API_KEY কনফিগার করা নেই — বাস্তবে কোনো SMS যায়নি (sandbox mode)।`
    );
    return { sent: false, sandbox: true };
  }

  try {
    // TODO (Production — DEPLOYMENT_CHECKLIST.md §৯.৪.৪):
    // এখানে SSLCOMMERZ SMS বা Twilio-র প্রকৃত HTTP API call বসাতে হবে।
    // উদাহরণ (SSLCOMMERZ SMS-এর মতো একটা সাধারণ REST প্যাটার্ন — প্রকৃত
    // endpoint/payload provider-এর ডকুমেন্টেশন অনুযায়ী পরিবর্তন করুন):
    //
    // const res = await fetch('https://sms-provider.example.com/api/send', {
    //   method: 'POST',
    //   headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    //   body: JSON.stringify({ to: phone, message }),
    // });
    // if (!res.ok) throw new Error(`SMS provider error: ${res.status}`);
    //
    // Provider বসানোর আগ পর্যন্ত এই ব্লক অনিচ্ছাকৃতভাবে un-configured অবস্থায়
    // থাকবে — তাই উপরের `if (!apiKey)` guard-এর কারণে এই কোড কখনো চলবে না।
    throw new Error('SMS provider integrate করা হয়নি — উপরের TODO দেখুন।');
  } catch (error) {
    const message2 = error instanceof Error ? error.message : 'SMS পাঠাতে ব্যর্থ';
    console.error(`❌ SMS পাঠাতে ব্যর্থ (${redactPhone(phone)}): ${message2}`);
    return { sent: false, sandbox: false, error: message2 };
  }
}
