import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb, verifyIdTokenFromRequest } from '@/lib/firebaseAdmin';

// শূন্য-খরচ Migration — Cloud Function `checkMadrasaSuspension`-এর বদলে Vercel API Route
// AuthContext.tsx-এর signIn()-এ কল হয়, login করার সাথে সাথেই মাদ্রাসা suspended কিনা যাচাই করতে।
// (AuthContext.tsx-এ ইতিমধ্যে onIdTokenChanged listener-এও client-side একই
// চেক আছে — এই route শুধু login-এর মুহূর্তে দ্রুত/নির্ভরযোগ্য confirmation দেয়।)

export async function POST(req: NextRequest) {
  try {
    const decoded = await verifyIdTokenFromRequest(req);
    if (!decoded) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const uid = typeof body?.uid === 'string' && body.uid ? body.uid : decoded.uid;

    // শুধু নিজের suspension status চেক করা যাবে
    if (uid !== decoded.uid) {
      return NextResponse.json({ error: 'শুধু নিজের status চেক করা যাবে' }, { status: 403 });
    }

    const adminDb = getAdminDb();
    const userDoc = await adminDb.collection('users').doc(uid).get();
    if (!userDoc.exists) {
      return NextResponse.json({ suspended: false });
    }

    const userData = userDoc.data() || {};
    const role = typeof userData.role === 'string' ? userData.role : '';
    const madrasahId = typeof userData.madrasahId === 'string' ? userData.madrasahId : '';

    if (!madrasahId || role === 'super_admin' || role === 'platform_admin') {
      return NextResponse.json({ suspended: false });
    }

    const madrasaDoc = await adminDb.collection('madrasas').doc(madrasahId).get();
    const suspended = madrasaDoc.exists && madrasaDoc.data()?.status === 'suspended';

    return NextResponse.json({ suspended });
  } catch (error) {
    console.error('check-suspension error:', error);
    // গ্রেসফুল ডিগ্রেডেশন — এই চেক ব্যর্থ হলেও login আটকাবে না
    // (AuthContext.tsx-এর onIdTokenChanged-এ একই চেক আবার হবে)
    return NextResponse.json({ suspended: false });
  }
}
