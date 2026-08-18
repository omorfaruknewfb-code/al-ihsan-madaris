import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { getAuth, Auth, connectAuthEmulator } from 'firebase/auth';
import { getFirestore, Firestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getStorage, FirebaseStorage, connectStorageEmulator } from 'firebase/storage';
// firebase/functions — Cloud Functions সরানো হয়েছে (Vercel API Routes দিয়ে replace)
// getFunctions আর লাগবে না — Spark Plan-এ Cloud Functions চলে না

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

// FIX (Batch-42 Review): আগে কোনো NEXT_PUBLIC_FIREBASE_* env var Vercel-এ সেট
// করতে ভুলে গেলে Firebase SDK পরে গিয়ে cryptic error (যেমন "auth/invalid-api-key")
// দিতো, যা debug করা কঠিন। এখন module load হওয়ার সাথে সাথেই স্পষ্ট, actionable
// warning দেখানো হয় — কোন env var(s) missing তা নাম ধরে বলে দেয়। শুধু browser-এ
// (client) দেখানো হয়, build/SSR-এ noise এড়াতে।
if (typeof window !== 'undefined') {
  const missingKeys = Object.entries(firebaseConfig)
    .filter(([, value]) => !value)
    .map(([key]) => key);
  if (missingKeys.length > 0) {
    console.error(
      `❌ Firebase কনফিগারেশন অসম্পূর্ণ — নিচের environment variable(s) সেট করা নেই:\n` +
      missingKeys.map((k) => `NEXT_PUBLIC_FIREBASE_${k.replace(/([A-Z])/g, '_$1').toUpperCase()}`).join(', ') +
      `\nVercel Project Settings → Environment Variables-এ এগুলো যোগ করুন, তারপর redeploy করুন।`
    );
  }
}

// BUG FIX: both branches (typeof window check) were identical, so the
// client/server distinction did nothing useful, while also meaning this
// module runs full Firebase Client SDK initialization during SSR/build —
// which can throw or silently produce a broken Firestore instance when
// Next.js prerenders/streams pages on the server.
//
// The Firebase Client SDK is designed for the browser. We still export a
// single shared instance (works fine for client components / 'use client'
// pages, which is everything that uses these exports), but we guard the
// initialization so it only truly runs once and is safe under Next.js's
// module re-evaluation during dev/HMR.
const app: FirebaseApp = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const auth: Auth = getAuth(app);
const db: Firestore = getFirestore(app);
const storage: FirebaseStorage = getStorage(app);
// Cloud Functions সরানো হয়েছে — Vercel API Routes দিয়ে replace (শূন্য খরচ deploy)

// ── Firebase Emulator Suite (Supplement v1.1 §৮.৫) ──
// শুধুমাত্র NEXT_PUBLIC_USE_FIREBASE_EMULATOR=true সেট থাকলে চালু হবে —
// production deploy-এ এই flag থাকবে না, তাই zero impact।
if (typeof window !== 'undefined' && process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR === 'true') {
  try {
    const emulatorHost = process.env.NEXT_PUBLIC_FIREBASE_EMULATOR_HOST || 'localhost';
    connectAuthEmulator(auth, `http://${emulatorHost}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(db, emulatorHost, 8080);
    connectStorageEmulator(storage, emulatorHost, 9199);
    console.log('🔧 Firebase Emulator Suite-এ সংযুক্ত (local development mode)');
  } catch {
    // ইতিমধ্যে সংযুক্ত (hot-reload) — নিরাপদে ignore
  }
}

// functions export সরানো হয়েছে — src/app/api/ দেখুন
export { app, auth, db, storage };
