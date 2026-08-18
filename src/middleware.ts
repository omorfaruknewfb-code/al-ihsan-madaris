import { NextRequest, NextResponse } from 'next/server';

// ─────────────────────────────────────────────────────────────────────────
// SECURITY FIX (Audit H-05): পূর্বে next.config.ts-এর স্ট্যাটিক
// Content-Security-Policy-তে script-src 'unsafe-inline' 'unsafe-eval'
// ব্যবহার করা হতো, যা CSP-এর মূল উদ্দেশ্য (inline/injected script ব্লক করা)
// অনেকাংশে অকার্যকর করে দিতো — Financial ও PII ডেটা থাকা এই App-এ এটি একটি
// গুরুত্বপূর্ণ XSS mitigation gap ছিল।
//
// প্রতিটি request-এ nonce তৈরি করে request header-এ পাঠানো হয়। তবে Next.js-এর
// static/ISR page-এ framework bootstrap script সবসময় nonce-সহ বের হয় না। তাই
// production login/bootstrap ভেঙে না দিতে script-src-এ unsafe-inline রাখা হয়েছে;
// unsafe-eval রাখা হয়নি এবং external script origin সীমাবদ্ধ রাখা হয়েছে।
// ─────────────────────────────────────────────────────────────────────────

export function middleware(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');

  const cspHeader = [
    "default-src 'self'",
    // Next.js static/ISR pages emit bootstrap inline scripts without the request nonce.
    // Allow those framework-owned inline bootstraps; keep external script origins explicit
    // and continue to omit unsafe-eval.
    "script-src 'self' 'unsafe-inline' https://www.gstatic.com https://www.google.com https://apis.google.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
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
