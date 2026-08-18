import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb, verifyIdTokenFromRequest } from '@/lib/firebaseAdmin';
import { sendSms } from '@/lib/sms';

// M04 — ভর্তি Confirmation SMS। ছাত্র তৈরি হওয়ার পরে client থেকে call হয় (দেখুন
// students/page.tsx-এর handleSubmit)। আগে এটা Cloud Function Firestore Trigger
// (onStudentAdmitted) ছিল, কিন্তু যেকোনো Cloud Function চালাতে Firebase Blaze
// Plan বাধ্যতামূলক — প্রজেক্টের ঘোষিত শূন্য-খরচ (Spark Plan) লক্ষ্যের সাথে
// সাংঘর্ষিক ছিল। এখন Vercel API Route হিসেবে করা হলো (দেখুন
// src/app/api/fees/send-reminder/route.ts-এর একই প্যাটার্ন) — কোনো Blaze
// Plan ছাড়াই কাজ করে।
//
// নোট: এটা client-triggered (fire-and-forget) — ছাত্র তৈরি সফল হওয়ার পরে call
// হয়, তাই এই API ব্যর্থ হলেও (নেট সমস্যা ইত্যাদি) মূল ভর্তি প্রক্রিয়া কখনো
// আটকায় না, কারণ students document তৈরি ইতিমধ্যে সফল হয়ে গেছে ততক্ষণে।

export async function POST(req: NextRequest) {
  try {
    const decoded = await verifyIdTokenFromRequest(req);
    if (!decoded) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const adminDb = getAdminDb();
    const callerDoc = await adminDb.collection('users').doc(decoded.uid).get();
    const callerData = callerDoc.data();
    if (!callerDoc.exists || !['madrasa_admin', 'principal'].includes(callerData?.role)) {
      return NextResponse.json({ error: 'এই কাজের অনুমতি নেই' }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const studentId: string | undefined = typeof body?.studentId === 'string' ? body.studentId : undefined;
    if (!studentId) {
      return NextResponse.json({ error: 'studentId প্রয়োজন' }, { status: 400 });
    }

    const studentDoc = await adminDb.collection('students').doc(studentId).get();
    const student = studentDoc.data();
    if (!studentDoc.exists || !student) {
      return NextResponse.json({ error: 'ছাত্র পাওয়া যায়নি' }, { status: 404 });
    }
    // tenant isolation — নিজের মাদ্রাসার বাইরের ছাত্রের জন্য SMS পাঠানো ঠেকাতে (Blueprint R01)
    if (student.madrasahId !== callerData?.madrasahId || !student.phone) {
      return NextResponse.json({ success: true, sent: false });
    }

    const madrasaDoc = await adminDb.collection('madrasas').doc(student.madrasahId).get();
    const madrasaName = madrasaDoc.data()?.nameBangla || madrasaDoc.data()?.name || 'মাদ্রাসা';
    const studentName = student.nameBangla || student.name || '';
    const message = `${studentName}-কে ${madrasaName}-এ সফলভাবে ভর্তি করা হয়েছে। ছাত্র আইডি: ${student.studentId || ''}। ধন্যবাদ — আল-ইহসান মাদারিস।`;

    const result = await sendSms(student.phone, message);
    return NextResponse.json({ success: true, sent: result.sent });
  } catch (error) {
    console.error('notify/admission error:', error);
    // fire-and-forget — client কখনো ব্যর্থতার জন্য মূল admission flow আটকাবে না,
    // তবু debug-এর জন্য error status ফেরত দেওয়া হচ্ছে
    return NextResponse.json({ error: 'internal error' }, { status: 500 });
  }
}
