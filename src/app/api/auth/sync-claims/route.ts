import { NextRequest, NextResponse } from 'next/server';
import { getAdminAuth, getAdminDb, verifyIdTokenFromRequest } from '@/lib/firebaseAdmin';

// শূন্য-খরচ Migration — Cloud Function `syncUserClaims`-এর বদলে Vercel API Route
// দেখুন: functions/src/index.ts (আগের সংস্করণ) ও PROMPT_2_শূন্য_খরচে_লাইভ.md ধাপ ৩.৩

export async function POST(req: NextRequest) {
  try {
    const decoded = await verifyIdTokenFromRequest(req);
    if (!decoded) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const uid = typeof body?.uid === 'string' && body.uid ? body.uid : decoded.uid;

    const adminDb = getAdminDb();
    const adminAuth = getAdminAuth();

    // SECURITY: caller নিজের claims sync করতে পারবেন, অথবা Super/Platform Admin
    // অন্য কারো claims sync করতে পারবেন — Blueprint R12 self-modification নীতি
    if (uid !== decoded.uid) {
      const callerDoc = await adminDb.collection('users').doc(decoded.uid).get();
      const callerRole = callerDoc.exists ? callerDoc.data()?.role : undefined;
      if (callerRole !== 'super_admin' && callerRole !== 'platform_admin') {
        return NextResponse.json(
          { error: 'নিজের claims ছাড়া অন্য কারো claims sync করার অনুমতি নেই' },
          { status: 403 }
        );
      }
    }

    const userDoc = await adminDb.collection('users').doc(uid).get();
    if (!userDoc.exists) {
      return NextResponse.json({ success: false, message: 'User doc not found' });
    }

    const userData = userDoc.data() || {};
    const role = typeof userData.role === 'string' ? userData.role : 'guest';
    const madrasahId = typeof userData.madrasahId === 'string' ? userData.madrasahId : undefined;

    const claims: Record<string, unknown> = { role };
    if (madrasahId) claims.madrasahId = madrasahId;

    await adminAuth.setCustomUserClaims(uid, claims);
    return NextResponse.json({ success: true, role, madrasahId: madrasahId || null });
  } catch (error) {
    console.error('sync-claims error:', error);
    const message = error instanceof Error ? error.message : 'Internal error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
