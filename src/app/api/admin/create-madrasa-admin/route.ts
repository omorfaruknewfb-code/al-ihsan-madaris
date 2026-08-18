import { NextRequest, NextResponse } from 'next/server';
import { getAdminAuth, getAdminDb, verifyIdTokenFromRequest } from '@/lib/firebaseAdmin';
import { FieldValue } from 'firebase-admin/firestore';

// শূন্য-খরচ Migration — Cloud Function `createMadrasaAdmin`-এর বদলে Vercel API Route
// Super Admin নতুন মাদ্রাসা তৈরির সময় Firebase Auth user + Firestore users doc তৈরি করেন।

export async function POST(req: NextRequest) {
  try {
    const decoded = await verifyIdTokenFromRequest(req);
    if (!decoded) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const adminDb = getAdminDb();
    const adminAuth = getAdminAuth();

    // Caller অবশ্যই super_admin হতে হবে
    const callerDoc = await adminDb.collection('users').doc(decoded.uid).get();
    if (!callerDoc.exists || callerDoc.data()?.role !== 'super_admin') {
      return NextResponse.json({ error: 'Only Super Admin can create madrasa accounts' }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const emailStr = typeof body?.email === 'string' ? body.email : '';
    const passwordStr = typeof body?.password === 'string' ? body.password : '';
    const nameStr = typeof body?.name === 'string' ? body.name : '';
    const phoneNumberStr = typeof body?.phoneNumber === 'string' ? body.phoneNumber : '';
    const madrasahIdStr = typeof body?.madrasahId === 'string' ? body.madrasahId : '';
    const madrasaNameBanglaStr = typeof body?.madrasaNameBangla === 'string' ? body.madrasaNameBangla : '';

    if (!emailStr || !passwordStr || !nameStr || !madrasahIdStr) {
      return NextResponse.json({ error: 'email, password, name এবং madrasahId আবশ্যক' }, { status: 400 });
    }
    if (passwordStr.length < 8) {
      return NextResponse.json({ error: 'পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে' }, { status: 400 });
    }

    try {
      // Step 1: Firebase Auth user তৈরি
      const userRecord = await adminAuth.createUser({
        email: emailStr,
        password: passwordStr,
        displayName: nameStr,
        phoneNumber: phoneNumberStr ? `+88${phoneNumberStr.replace(/^0/, '')}` : undefined,
      });

      // Step 2: Custom Claims (Blueprint v1.1 §4.2, R12) — Security Rules-এ
      // request.auth.token.role/madrasahId ছাড়া সব read/write ব্যর্থ হবে
      await adminAuth.setCustomUserClaims(userRecord.uid, {
        role: 'madrasa_admin',
        madrasahId: madrasahIdStr,
      });

      // Step 3: Firestore users doc (T05)
      await adminDb.collection('users').doc(userRecord.uid).set({
        id: userRecord.uid,
        name: nameStr,
        email: emailStr,
        role: 'madrasa_admin',
        madrasahId: madrasahIdStr,
        phone: phoneNumberStr || null,
        status: 'active',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        createdBy: decoded.uid,
        updatedBy: decoded.uid,
      });

      // Step 3.5: T06 settings
      await adminDb.collection('settings').doc(madrasahIdStr).set({
        madrasahId: madrasahIdStr,
        nameBangla: madrasaNameBanglaStr,
        name: nameStr,
        attendanceThreshold: 75,
        libraryFineRate: 5,
        currentAcademicYear: new Date().getFullYear().toString(),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });

      // Step 4: Audit log — T04 platform_audit_logs
      await adminDb.collection('platform_audit_logs').add({
        action: 'madrasa_admin_created',
        targetUserId: userRecord.uid,
        targetEmail: emailStr,
        madrasahId: madrasahIdStr,
        madrasaName: madrasaNameBanglaStr,
        performedBy: decoded.uid,
        performedByRole: 'super_admin',
        timestamp: FieldValue.serverTimestamp(),
        status: 'active',
      });

      console.log(`✅ Madrasa admin created: ${userRecord.uid} for madrasahId: ${madrasahIdStr}`);

      return NextResponse.json({
        success: true,
        uid: userRecord.uid,
        message: 'মাদ্রাসা Admin account সফলভাবে তৈরি হয়েছে',
      });
    } catch (error: unknown) {
      console.error('❌ create-madrasa-admin error:', error);
      if (error instanceof Error && 'code' in error) {
        const fbError = error as { code: string; message: string };
        if (fbError.code === 'auth/email-already-exists') {
          return NextResponse.json({ error: 'এই ইমেইল দিয়ে আগেই account আছে' }, { status: 409 });
        }
        if (fbError.code === 'auth/invalid-phone-number') {
          return NextResponse.json({ error: 'মোবাইল নম্বর সঠিক নয়' }, { status: 400 });
        }
      }
      return NextResponse.json({ error: 'Account তৈরিতে সমস্যা হয়েছে' }, { status: 500 });
    }
  } catch (error) {
    console.error('create-madrasa-admin outer error:', error);
    const message = error instanceof Error ? error.message : 'Internal error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
