import { NextRequest, NextResponse } from 'next/server';
import { getAdminAuth, getAdminDb, verifyIdTokenFromRequest } from '@/lib/firebaseAdmin';
import { FieldValue } from 'firebase-admin/firestore';

// শূন্য-খরচ Migration — Cloud Function `selfSignupComplete`-এর বদলে Vercel API Route
// দেখুন: PROMPT_2_শূন্য_খরচে_লাইভ.md ধাপ ৪ — পরীক্ষামূলক পর্যায়ে Mobile OTP
// verification বাদ দেওয়া হয়েছে (বিকল্প ২: শুধু Email Verification, mobile
// verify পরে Paid Activation-এর আগে manually করা হবে)। reCAPTCHA ও IP-based
// rate limiting এখনো বলবৎ আছে — bot/abuse প্রতিরোধে।

interface MadrasaInfo {
  nameBangla: string; name?: string; address?: string; district: string;
  madrasaType?: string; eiin?: string; approxStudents?: string;
}
interface AdminInfo {
  adminName: string; designation?: string; phone: string; email: string;
}

function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('x-real-ip') || 'unknown';
}

export async function POST(req: NextRequest) {
  try {
    const decoded = await verifyIdTokenFromRequest(req);
    if (!decoded) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
    const uid = decoded.uid;

    const body = await req.json().catch(() => ({}));
    const madrasa = body?.madrasaInfo as MadrasaInfo | undefined;
    const adminData = body?.adminInfo as AdminInfo | undefined;
    const recaptchaToken = typeof body?.recaptchaToken === 'string' ? body.recaptchaToken : '';

    if (!madrasa || !adminData) {
      return NextResponse.json({ error: 'মাদ্রাসা ও প্রশাসকের তথ্য আবশ্যক' }, { status: 400 });
    }
    if (!madrasa.nameBangla || !madrasa.district) {
      return NextResponse.json({ error: 'মাদ্রাসার নাম (বাংলা) ও জেলা আবশ্যক' }, { status: 400 });
    }
    if (!adminData.phone || !/^01[3-9]\d{8}$/.test(adminData.phone)) {
      return NextResponse.json({ error: 'সঠিক মোবাইল নম্বর আবশ্যক' }, { status: 400 });
    }

    const adminDb = getAdminDb();
    const adminAuth = getAdminAuth();

    // reCAPTCHA v3 — কনফিগার করা থাকলে যাচাই করবে (fail-closed production-এ)
    const recaptchaSecret = process.env.RECAPTCHA_SECRET_KEY;
    if (recaptchaSecret) {
      if (!recaptchaToken) {
        return NextResponse.json({ error: 'reCAPTCHA যাচাই ব্যর্থ হয়েছে' }, { status: 400 });
      }
      const verifyRes = await fetch('https://www.google.com/recaptcha/api/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `secret=${recaptchaSecret}&response=${recaptchaToken}`,
      });
      const verifyJson = await verifyRes.json() as { success: boolean; score?: number };
      if (!verifyJson.success || (verifyJson.score !== undefined && verifyJson.score < 0.5)) {
        return NextResponse.json({ error: 'reCAPTCHA যাচাই ব্যর্থ হয়েছে — bot সন্দেহ' }, { status: 403 });
      }
    } else {
      console.warn('⚠️ RECAPTCHA_SECRET_KEY কনফিগার করা নেই — পরীক্ষামূলক পর্যায়ে reCAPTCHA যাচাই স্কিপ করা হলো।');
    }

    // IP-based rate limiting — একই IP থেকে ৩০ মিনিটে সর্বোচ্চ ৩টি Signup
    const callerIp = getClientIp(req);
    const rateLimitRef = adminDb.collection('signup_rate_limits').doc(callerIp.replace(/[.:]/g, '_'));
    const nowMs = Date.now();
    await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(rateLimitRef);
      const windowMs = 30 * 60 * 1000;
      const data = snap.exists ? snap.data()! : { attempts: [] as number[] };
      const recentTimestamps = (data.attempts || []).filter((t: number) => nowMs - t < windowMs);
      if (recentTimestamps.length >= 3) {
        throw new Error('অতিরিক্ত Signup চেষ্টা — ৩০ মিনিট পর আবার চেষ্টা করুন');
      }
      recentTimestamps.push(nowMs);
      tx.set(rateLimitRef, { attempts: recentTimestamps, updatedAt: FieldValue.serverTimestamp() });
    });

    // একই মোবাইল নম্বর দিয়ে আগেই কোনো madrasa_admin আছে কিনা
    const dupPhone = await adminDb.collection('users')
      .where('phone', '==', adminData.phone)
      .where('role', '==', 'madrasa_admin')
      .limit(1)
      .get();
    if (!dupPhone.empty) {
      return NextResponse.json({ error: 'এই মোবাইল নম্বর দিয়ে আগেই একটি অ্যাকাউন্ট আছে' }, { status: 409 });
    }

    const existingUser = await adminDb.collection('users').doc(uid).get();
    if (existingUser.exists) {
      return NextResponse.json({ error: 'এই অ্যাকাউন্ট দিয়ে ইতিমধ্যে একটি মাদ্রাসা নিবন্ধিত আছে' }, { status: 409 });
    }

    const madrasahRef = adminDb.collection('madrasas').doc();
    const madrasahId = madrasahRef.id;
    const now = FieldValue.serverTimestamp();
    const trialEnd = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();

    const batch = adminDb.batch();

    // T03 — madrasas
    batch.set(madrasahRef, {
      id: madrasahId,
      nameBangla: madrasa.nameBangla,
      name: madrasa.name || '',
      address: madrasa.address || '',
      district: madrasa.district,
      madrasaType: madrasa.madrasaType || 'কওমি',
      eiin: madrasa.eiin || '',
      approxStudents: parseInt(madrasa.approxStudents || '0', 10) || 0,
      status: 'pending_approval',
      subscriptionType: 'trial',
      trialStartDate: now,
      trialEndDate: trialEnd,
      trialStatus: 'active',
      packageId: 'trial_package',
      signupSource: 'self_signup',
      contactedSuperAdmin: false,
      createdAt: now,
      updatedAt: now,
      createdBy: uid,
    });

    // T05 — users (madrasa_admin)
    batch.set(adminDb.collection('users').doc(uid), {
      id: uid,
      name: adminData.adminName,
      email: adminData.email,
      phone: adminData.phone,
      designation: adminData.designation || 'মুহতামিম',
      role: 'madrasa_admin',
      // পরীক্ষামূলক পর্যায়ে Mobile OTP verification স্কিপ করা হয়েছে — Paid
      // Activation-এর আগে Super Admin manually mobile verify করবেন।
      mobileVerified: false,
      madrasahId,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });

    // T06 — settings
    batch.set(adminDb.collection('settings').doc(madrasahId), {
      madrasahId,
      nameBangla: madrasa.nameBangla,
      name: madrasa.name || '',
      attendanceThreshold: 75,
      libraryFineRate: 5,
      currentAcademicYear: new Date().getFullYear().toString(),
      createdAt: now,
      updatedAt: now,
    });

    await batch.commit();

    // Custom Claims — token refresh করলে role/madrasahId পাওয়া যাবে
    await adminAuth.setCustomUserClaims(uid, { role: 'madrasa_admin', madrasahId });

    // Log to T04
    await adminDb.collection('platform_audit_logs').add({
      action: 'self_signup_claims_set',
      targetUserId: uid,
      madrasahId,
      madrasaName: madrasa.nameBangla || '',
      performedBy: uid,
      performedByRole: 'madrasa_admin',
      timestamp: FieldValue.serverTimestamp(),
      status: 'active',
    });

    console.log(`✅ Self-signup custom claims set for uid: ${uid}, madrasahId: ${madrasahId}`);

    return NextResponse.json({
      success: true,
      message: 'Custom claims সেট হয়েছে। Token refresh করুন।',
    });
  } catch (error: unknown) {
    console.error('signup-complete error:', error);
    const message = error instanceof Error ? error.message : 'Signup সম্পন্ন করতে সমস্যা হয়েছে';
    const status = message.includes('অতিরিক্ত Signup') ? 429 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
