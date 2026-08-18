import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb, verifyIdTokenFromRequest } from '@/lib/firebaseAdmin';
import { sendSms } from '@/lib/sms';

// M05 — অনুপস্থিতি Notification SMS। হাজিরা সফলভাবে save হওয়ার পরে client থেকে
// call হয় (দেখুন attendance/page.tsx-এর performSave) — client নিজেই before/after
// attendance map compare করে শুধু "নতুন করে absent হওয়া" ছাত্রদের ID পাঠায়, যাতে
// একই দিনে হাজিরা সংশোধন (edit) হলে বারবার SMS না যায়।
//
// আগে এটা Cloud Function Firestore Trigger (onAttendanceRecorded) ছিল, কিন্তু
// Cloud Function চালাতে Firebase Blaze Plan বাধ্যতামূলক — শূন্য-খরচ (Spark
// Plan) লক্ষ্যের সাথে সাংঘর্ষিক ছিল। এখন Vercel API Route (কোনো Blaze লাগে না)।

const FIRESTORE_IN_QUERY_LIMIT = 30;
const MAX_STUDENTS_PER_REQUEST = 100;

export async function POST(req: NextRequest) {
  try {
    const decoded = await verifyIdTokenFromRequest(req);
    if (!decoded) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const adminDb = getAdminDb();
    const callerDoc = await adminDb.collection('users').doc(decoded.uid).get();
    const callerData = callerDoc.data();
    const madrasahId: string | undefined = callerData?.madrasahId;
    if (!callerDoc.exists || !madrasahId) {
      return NextResponse.json({ error: 'মাদ্রাসা তথ্য পাওয়া যায়নি' }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const date: string = typeof body?.date === 'string' ? body.date : '';
    const studentIds: string[] = Array.isArray(body?.studentIds)
      ? (body.studentIds as unknown[]).filter((v): v is string => typeof v === 'string').slice(0, MAX_STUDENTS_PER_REQUEST)
      : [];
    if (studentIds.length === 0) {
      return NextResponse.json({ success: true, sent: 0 });
    }

    let sentCount = 0;
    for (let i = 0; i < studentIds.length; i += FIRESTORE_IN_QUERY_LIMIT) {
      const chunk = studentIds.slice(i, i + FIRESTORE_IN_QUERY_LIMIT);
      const snap = await adminDb.collection('students')
        .where('__name__', 'in', chunk)
        .get();
      for (const doc of snap.docs) {
        const student = doc.data();
        // tenant isolation (Blueprint R01)
        if (student.madrasahId !== madrasahId || !student.phone) continue;
        const studentName = student.nameBangla || student.name || '';
        const message = `${studentName} আজ (${date}) মাদ্রাসায় অনুপস্থিত ছিল। প্রয়োজনে মাদ্রাসায় যোগাযোগ করুন — আল-ইহসান মাদারিস।`;
        const result = await sendSms(student.phone, message);
        if (result.sent) sentCount++;
      }
    }

    return NextResponse.json({ success: true, sent: sentCount });
  } catch (error) {
    console.error('notify/absence error:', error);
    return NextResponse.json({ error: 'internal error' }, { status: 500 });
  }
}
