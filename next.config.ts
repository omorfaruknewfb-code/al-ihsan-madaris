import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  // Firebase Storage-এ রাখা ছাত্র/শিক্ষক ছবি next/image দিয়ে optimize করার জন্য
  images: {
    remotePatterns: [
      // নোট — নতুন upload সব Cloudinary-তে যায় (src/lib/cloudinary.ts), কিন্তু
      // migration-এর আগে তৈরি কোনো ছাত্র/শিক্ষক প্রোফাইলে যদি এখনো পুরনো Firebase
      // Storage URL সংরক্ষিত থাকে, সেগুলো render করার জন্য এই entry রাখা হলো।
      // নিশ্চিত হওয়ার পর (সব legacy URL Cloudinary-তে migrate হয়েছে) মুছে ফেলা যাবে।
      { protocol: 'https', hostname: 'firebasestorage.googleapis.com' },
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
      // শূন্য-খরচ Migration — Firebase Storage বদলে Cloudinary (দেখুন src/lib/cloudinary.ts)
      { protocol: 'https', hostname: 'res.cloudinary.com' },
    ],
  },
  // লোকাল WiFi-তে মোবাইল ডিভাইস থেকে IP দিয়ে dev server অ্যাক্সেস করার অনুমতি
  // (Next.js 15+ ডিফল্টভাবে শুধু localhost থেকে অনুমোদন দেয়)
  // ⚠️ এটা শুধু Development-এর জন্য — production build/deploy-এ এই সমস্যা থাকে না
  allowedDevOrigins: [
    'localhost',
    '192.168.0.0/16',
    '10.0.0.0/8',
    '172.16.0.0/12',
  ],
  // Security Headers — Blueprint v1.1 §4.2
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          // SECURITY FIX: এখানে আগে একটা static Content-Security-Policy header ছিল
          // (script-src 'unsafe-inline' 'unsafe-eval' সহ) যা src/middleware.ts-এর
          // nonce-based CSP (Audit H-05 ফিক্স)-এর সাথে ডুপ্লিকেট/সাংঘর্ষিক ছিল —
          // দুটো আলাদা CSP header একসাথে response-এ যেত। middleware.ts-ই এখন
          // একমাত্র source of truth (nonce-ভিত্তিক, unsafe-inline/unsafe-eval ছাড়া),
          // তাই এখান থেকে সরিয়ে ফেলা হলো যেন দ্বৈত/বিভ্রান্তিকর header না থাকে।
        ],
      },
      // Service Worker — must be served with correct headers
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      // Manifest
      {
        source: "/manifest.json",
        headers: [
          { key: "Cache-Control", value: "public, max-age=86400" },
          { key: "Content-Type", value: "application/manifest+json" },
        ],
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  // Blueprint v1.0 R13 — Source map upload (readable stack trace) production error-এ
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  // শুধু CI-তে upload log দেখাবে, local dev build-এ noise কমাতে
  silent: !process.env.CI,
  // Ad-blocker এড়াতে নিজের সার্ভারের মাধ্যমে Sentry request route করা (v1.1 §৪.২ CSP-এর সাথে সামঞ্জস্যপূর্ণ)
  tunnelRoute: "/monitoring-tunnel",
});
