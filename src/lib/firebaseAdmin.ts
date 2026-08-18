// শূন্য-খরচ Migration — Firebase Cloud Functions বদলে Vercel API Routes
// (src/app/api/**/route.ts)। এই ফাইল শুধু server-side (Route Handler /
// Node.js runtime)-এ import করা হবে — কখনো client component-এ নয়।
//
// দেখুন: PROMPT_2_শূন্য_খরচে_লাইভ.md ধাপ ৩.২
//
// FIREBASE_SERVICE_ACCOUNT_KEY env var (Vercel-এ set করা) না থাকলে module
// import হওয়ার সময়েই crash না করে — বরং প্রথম প্রকৃত ব্যবহারের সময় স্পষ্ট
// error ছোঁড়ে। এতে next build / route analysis-এর সময় env var অনুপস্থিত
// থাকলেও build ভাঙে না, শুধু runtime-এ (request আসলে) স্পষ্ট বার্তা পাওয়া যায়।

import { initializeApp, getApps, cert, App } from 'firebase-admin/app';
import { getAuth, Auth, DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, Firestore } from 'firebase-admin/firestore';

function ensureAdminApp(): App {
  const existing = getApps();
  if (existing.length > 0) return existing[0];

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (!raw) {
    throw new Error(
      'FIREBASE_SERVICE_ACCOUNT_KEY environment variable সেট করা নেই — ' +
      'Vercel Project Settings → Environment Variables-এ Firebase Service ' +
      'Account JSON যোগ করুন, তারপর redeploy করুন।'
    );
  }

  let serviceAccount: Record<string, unknown>;
  try {
    serviceAccount = JSON.parse(raw);
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY সঠিক JSON ফরম্যাটে নেই।');
  }

  return initializeApp({ credential: cert(serviceAccount as never) });
}

export function getAdminAuth(): Auth {
  return getAuth(ensureAdminApp());
}

export function getAdminDb(): Firestore {
  return getFirestore(ensureAdminApp());
}

/**
 * Request-এর Authorization: Bearer <idToken> হেডার থেকে Firebase ID Token
 * verify করে decoded token ফেরত দেয়। Invalid/অনুপস্থিত হলে null।
 *
 * (আগে Cloud Functions onCall নিজে থেকেই context.auth পপুলেট করত —
 * Vercel API Route-এ এটা manually করতে হয়।)
 */
export async function verifyIdTokenFromRequest(req: Request): Promise<DecodedIdToken | null> {
  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;
  try {
    return await getAdminAuth().verifyIdToken(token);
  } catch {
    return null;
  }
}
