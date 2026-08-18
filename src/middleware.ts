import { NextRequest, NextResponse } from 'next/server';

// ─────────────────────────────────────────────────────────────────────────
// SECURITY FIX (Audit H-05): পূর্বে next.config.ts-এর স্ট্যাটিক
// Content-Security-Policy-তে script-src 'unsafe-inline' 'unsafe-eval'
// ব্যবহার করা হতো, যা CSP-এর মূল উদ্দেশ্য (inline/injected script ব্লক করা)
// অনেকাংশে অকার্যকর করে দিতো — Financial ও PII ডেটা থাকা এই App-এ এটি একটি
// গুরুত্বপূর্ণ XSS mitigation gap ছিল।
//
// এখন প্রতিটি request-এ একটি র‍্যান্ডম nonce তৈরি করে CSP header-এ
// 'nonce-xxxx' বসানো হয় (unsafe-inline নয়) এবং x-nonce header-এর মাধ্যমে
// Next.js-কে জানানো হয় — Next.js নিজের ইনজেক্ট করা script/style tag-এ
// স্বয়ংক্রিয়ভাবে এই nonce বসিয়ে দেয় (Next.js official nonce pattern)।
// 'unsafe-eval' সরিয়ে ফেলা হয়েছে — কোনো ফিচারই eval()/Function() ব্যবহার করে
// না (dynamic import ব্যবহারে unsafe-eval প্রয়োজন হয় না)।
// ─────────────────────────────────────────────────────────────────────────

export function middleware(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');

  const cspHeader = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://www.gstatic.com https://www.google.com https://apis.google.com`,
    `style-src 'self' 'nonce-${nonce}' https://fonts.googleapis.com`,
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https://firebasestorage.googleapis.com https://*.googleusercontent.com https://res.cloudinary.com",
    "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://firebasestorage.googleapis.com https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://*.cloudfunctions.net https://api.cloudinary.com",
    "frame-src 'self' https://www.google.com https://*.firebaseapp.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    'upgrade-insecure-requests',
  ].join('; ');

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', cspHeader);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set('Content-Security-Policy', cspHeader);
  return response;
}

export const config = {
  matcher: [
    // সব পাথে চলবে, স্ট্যাটিক ফাইল/ইমেজ অপটিমাইজেশন এন্ডপয়েন্ট বাদে
    '/((?!_next/static|_next/image|favicon.ico|icons/|sw.js|manifest.json).*)',
  ],
};
