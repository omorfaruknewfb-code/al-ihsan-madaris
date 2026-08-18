import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb, verifyIdTokenFromRequest } from '@/lib/firebaseAdmin';
import { sendSms } from '@/lib/sms';
import { FieldValue } from 'firebase-admin/firestore';

// M11 — ফি Reminder SMS। Blueprint R19 Due Report থেকে Admin/Accountant
// নির্বাচিত ছাত্রদের জন্য ম্যানুয়ালি ট্রিগার করেন। শূন্য-খরচ Migration
// পদ্ধতি অনুসরণ করে (Cloud Functions/Blaze plan-এর বদলে Vercel API Route,
// দেখুন src/app/api/admin/create-user/route.ts-এর একই প্যাটার্ন)।
//
// নোট: functions/src/index.ts-এ একই কাজের একটা Cloud Function
// (sendFeeReminderSms) আছে Blaze plan activate হওয়ার পরের জন্য — এই মুহূর্তে
// এই Vercel API Route-ই আসল, কার্যকর পথ।

const ALLOWED_ROLES = ['madrasa_admin', 'principal', 'accountant'];
const MAX_STUDENTS_PER_REQUEST = 100;
const FIRESTORE_IN_QUERY_LIMIT = 30;

export async function POST(req: NextRequest) {
  try {
    const decoded = await verifyIdTokenFromRequest(req);
    if (!decoded) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const adminDb = getAdminDb();
    const callerDoc = await adminDb.collection('users').doc(decoded.uid).get();
    const callerData = callerDoc.data();
    if (!callerDoc.exists || !ALLOWED_ROLES.includes(callerData?.role)) {
      return NextResponse.json({ error: 'এই কাজের অনুমতি নেই' }, { status: 403 });
    }

    const madrasahId: string | undefined = callerData?.madrasahId;
    if (!madrasahId) {
      return NextResponse.json({ error: 'মাদ্রাসা তথ্য পাওয়া যায়নি' }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const studentIds: string[] = Array.isArray(body?.studentIds)
      ? (body.studentIds as unknown[]).filter((v): v is string => typeof v === 'string').slice(0, MAX_STUDENTS_PER_REQUEST)
      : [];
    if (studentIds.length === 0) {
      return NextResponse.json({ error: 'অন্তত একজন ছাত্র নির্বাচন করুন' }, { status: 400 });
    }

    let sentCount = 0;
    let skippedCount = 0;

    for (let i = 0; i < studentIds.length; i += FIRESTORE_IN_QUERY_LIMIT) {
      const chunk = studentIds.slice(i, i + FIRESTORE_IN_QUERY_LIMIT);
      const snap = await adminDb.collection('students')
        .where('__name__', 'in', chunk)
        .get();
      for (const doc of snap.docs) {
        const student = doc.data();
        // tenant isolation — নিজের মাদ্রাসার বাইরের ছাত্রকে reminder পাঠানো ঠেকাতে (Blueprint R01)
        if (student.madrasahId !== madrasahId || !student.phone) {
          skippedCount++;
          continue;
        }
        const studentName = student.nameBangla || student.name || '';
        const message = `প্রিয় অভিভাবক, ${studentName}-এর ফি বকেয়া রয়েছে। দয়া করে দ্রুত পরিশোধ করুন। ধন্যবাদ — আল-ইহসান মাদারিস।`;
        const result = await sendSms(student.phone, message);
        if (result.sent) sentCount++; else skippedCount++;
      }
    }

    // Audit trail — কে কতজনকে reminder পাঠিয়েছেন (Blueprint R11)
    await adminDb.collection('audit_logs').add({
      madrasahId,
      action: 'fee_reminder_sms_sent',
      performedBy: decoded.uid,
      performedByRole: callerData?.role,
      timestamp: FieldValue.serverTimestamp(),
      status: 'active',
      details: { requestedCount: studentIds.length, sentCount, skippedCount },
    });

    return NextResponse.json({ success: true, sent: sentCount, skipped: skippedCount });
  } catch (error) {
    console.error('send-reminder error:', error);
    const message = error instanceof Error ? error.message : 'Internal error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
