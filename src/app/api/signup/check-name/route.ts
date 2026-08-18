import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebaseAdmin';
import { FieldValue } from 'firebase-admin/firestore';

// শূন্য-খরচ Migration — Cloud Function `checkMadrasaNameDuplicate`-এর বদলে Vercel API Route
// Blueprint v1.2 §2.5: "মাদ্রাসার নাম: Duplicate check — একই নামে দুটো নয়
// (warning দেবে, block করবে না)"। Signup Step 1 Firebase Auth account তৈরির
// আগে ঘটে, তাই unauthenticated request — শুধু boolean ফেরত দেয়, অন্য কোনো
// মাদ্রাসার তথ্য leak করে না।

function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('x-real-ip') || 'unknown';
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const nameBangla = typeof body?.nameBangla === 'string' ? body.nameBangla.trim() : '';
    if (!nameBangla || nameBangla.length < 2 || nameBangla.length > 200) {
      return NextResponse.json({ duplicate: false });
    }

    const adminDb = getAdminDb();
    const callerIp = getClientIp(req);
    const rateLimitRef = adminDb.collection('name_check_rate_limits').doc(callerIp.replace(/[.:]/g, '_'));
    const nowMs = Date.now();

    const allowed = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(rateLimitRef);
      const windowMs = 10 * 60 * 1000; // ১০ মিনিট
      const rlData = snap.exists ? snap.data()! : { attempts: [] as number[] };
      const recentTimestamps = (rlData.attempts || []).filter((ts: number) => nowMs - ts < windowMs);
      if (recentTimestamps.length >= 30) return false;
      recentTimestamps.push(nowMs);
      tx.set(rateLimitRef, { attempts: recentTimestamps, updatedAt: FieldValue.serverTimestamp() });
      return true;
    });

    if (!allowed) {
      // non-blocking UX hint — rate limit ছাড়িয়ে গেলে চুপচাপ false
      return NextResponse.json({ duplicate: false });
    }

    const dupSnap = await adminDb.collection('madrasas')
      .where('nameBangla', '==', nameBangla)
      .where('status', 'in', ['active', 'pending_approval', 'inactive'])
      .limit(1)
      .get();

    return NextResponse.json({ duplicate: !dupSnap.empty });
  } catch (error) {
    console.error('check-name error:', error);
    // non-blocking hint feature — error হলেও signup আটকাবে না
    return NextResponse.json({ duplicate: false });
  }
}
