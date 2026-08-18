import { NextRequest, NextResponse } from 'next/server';
import { getAdminAuth, getAdminDb, verifyIdTokenFromRequest } from '@/lib/firebaseAdmin';
import { FieldValue } from 'firebase-admin/firestore';

// শূন্য-খরচ Migration — Cloud Function `createMadrasaUser`-এর বদলে Vercel API Route
// Madrasa Admin/Principal যখন Teacher/Accountant/Parent ইত্যাদি account তৈরি করেন।

const ALLOWED_ROLES = ['principal', 'teacher', 'accountant', 'auditor', 'hostel_manager', 'library_manager', 'parent', 'student', 'donor'];

export async function POST(req: NextRequest) {
  try {
    const decoded = await verifyIdTokenFromRequest(req);
    if (!decoded) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const adminDb = getAdminDb();
    const adminAuth = getAdminAuth();

    const callerDoc = await adminDb.collection('users').doc(decoded.uid).get();
    const callerData = callerDoc.data();
    if (!callerDoc.exists || !['madrasa_admin', 'principal'].includes(callerData?.role)) {
      return NextResponse.json({ error: 'শুধু Madrasa Admin ও Principal user তৈরি করতে পারবেন' }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const emailStr = typeof body?.email === 'string' ? body.email : '';
    const passwordStr = typeof body?.password === 'string' ? body.password : '';
    const nameStr = typeof body?.name === 'string' ? body.name : '';
    const roleStr = typeof body?.role === 'string' ? body.role : '';
    const phoneNumber = typeof body?.phoneNumber === 'string' ? body.phoneNumber : '';
    const madrasahIdStr = typeof body?.madrasahId === 'string' ? body.madrasahId : '';

    // madrasahId isolation — caller একই মাদ্রাসার হতে হবে (Blueprint R01 — tenant isolation)
    if (callerData?.madrasahId !== madrasahIdStr) {
      return NextResponse.json({ error: 'অন্য মাদ্রাসার user তৈরি করা যাবে না' }, { status: 403 });
    }

    if (!ALLOWED_ROLES.includes(roleStr)) {
      return NextResponse.json({ error: 'অনুমোদিত role নয়' }, { status: 400 });
    }

    // Self-permission escalation block (Blueprint R12)
    if (roleStr === 'super_admin' || roleStr === 'platform_admin' || roleStr === 'madrasa_admin') {
      return NextResponse.json({ error: 'এই role তৈরি করার অনুমতি নেই' }, { status: 403 });
    }

    if (!emailStr || !passwordStr || !nameStr || !madrasahIdStr) {
      return NextResponse.json({ error: 'email, password, name আবশ্যক' }, { status: 400 });
    }

    try {
      const userRecord = await adminAuth.createUser({
        email: emailStr,
        password: passwordStr,
        displayName: nameStr,
      });

      // Custom Claims — Security Rules token.role/madrasahId ছাড়া সব ব্যর্থ হবে
      await adminAuth.setCustomUserClaims(userRecord.uid, {
        role: roleStr,
        madrasahId: madrasahIdStr,
      });

      await adminDb.collection('users').doc(userRecord.uid).set({
        id: userRecord.uid,
        name: nameStr,
        email: emailStr,
        role: roleStr,
        madrasahId: madrasahIdStr,
        phone: phoneNumber || null,
        status: 'active',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        createdBy: decoded.uid,
        updatedBy: decoded.uid,
      });

      // Audit log — T38
      await adminDb.collection('audit_logs').add({
        madrasahId: madrasahIdStr,
        action: 'user_created',
        targetUserId: userRecord.uid,
        targetEmail: emailStr,
        targetRole: roleStr,
        performedBy: decoded.uid,
        performedByRole: callerData?.role,
        timestamp: FieldValue.serverTimestamp(),
        status: 'active',
      });

      return NextResponse.json({
        success: true,
        uid: userRecord.uid,
        message: 'ব্যবহারকারী account সফলভাবে তৈরি হয়েছে',
      });
    } catch (error: unknown) {
      console.error('❌ create-user error:', error);
      if (error instanceof Error && 'code' in error) {
        const fbError = error as { code: string; message: string };
        if (fbError.code === 'auth/email-already-exists') {
          return NextResponse.json({ error: 'এই ইমেইল দিয়ে আগেই account আছে' }, { status: 409 });
        }
      }
      return NextResponse.json({ error: 'Account তৈরিতে সমস্যা হয়েছে' }, { status: 500 });
    }
  } catch (error) {
    console.error('create-user outer error:', error);
    const message = error instanceof Error ? error.message : 'Internal error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
