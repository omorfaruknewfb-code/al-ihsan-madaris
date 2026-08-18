// Blueprint M04 — Student ID Format: STU-{YEAR}-{serial}
//
// বাগ ফিক্স (session6 রিভিউ): আগে getCountFromServer() দিয়ে সরাসরি সিরিয়াল
// বের করা হতো, কোনো lock ছাড়াই — দুইজন Admin (বা একই সাথে single admission
// ও bulk CSV import) একই সময়ে ছাত্র ভর্তি করলে দুইজনেই একই serial পেতে
// পারতেন, ফলে duplicate STU-ID তৈরি হতো। এখন একটা transaction-safe counter
// document (student_id_counters) ব্যবহার করা হচ্ছে — Firestore runTransaction
// দিয়ে read + increment atomic, তাই race condition সম্ভব না।
//
// firestore.rules-এ ইতিমধ্যে এই collection-এর জন্য rule আছে:
//   match /student_id_counters/{counterId} {
//     allow read: if isMadrasaUser(resource.data.madrasahId) || isSuperAdmin();
//     allow create, update: if isMadrasaAdminOrPrincipal(request.resource.data.madrasahId)
//                   && isMadrasaWriteAllowed(request.resource.data.madrasahId);
//     allow delete: if false;
//   }
// — তাই প্রতিটি counter document-এ madrasahId field বাধ্যতামূলক।

import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';

function counterId(madrasahId: string, year: number): string {
  return `${madrasahId}_${year}`;
}

/**
 * একটি নির্দিষ্ট মাদ্রাসা ও শিক্ষাবর্ষের জন্য `count`-সংখ্যক Student ID
 * atomically reserve করে এবং reservation-এর *আগের* শেষ ব্যবহৃত serial
 * ফেরত দেয়।
 *
 * ব্যবহার (single admission — count=1):
 *   const startSerial = await reserveStudentIdRange(madrasahId, year, 1);
 *   const serial = String(startSerial + 1).padStart(3, '0');
 *
 * ব্যবহার (bulk import — count=N):
 *   let serial = await reserveStudentIdRange(madrasahId, year, parsedRows.length);
 *   for (const row of parsedRows) {
 *     serial += 1;
 *     const studentId = `STU-${year}-${String(serial).padStart(3, '0')}`;
 *     ...
 *   }
 *
 * অর্থাৎ ফেরত আসা মান সবসময় "শেষ ব্যবহৃত সিরিয়াল" — কলার নিজে +1 করে
 * প্রথম নতুন ID বের করবে। এতে ranges কখনো overlap করবে না, কারণ পুরো
 * read-increment-write একই Firestore Transaction-এর ভেতরে atomic।
 */
export async function reserveStudentIdRange(
  madrasahId: string,
  year: number,
  count: number,
): Promise<number> {
  if (count < 1) {
    throw new Error('reserveStudentIdRange: count কমপক্ষে ১ হতে হবে');
  }

  const ref = doc(db, COLLECTIONS.STUDENT_ID_COUNTERS, counterId(madrasahId, year));

  return runTransaction(db, async (transaction) => {
    const snap = await transaction.get(ref);
    const lastSerial: number = snap.exists() ? (snap.data().lastSerial as number) || 0 : 0;
    const newLastSerial = lastSerial + count;

    if (snap.exists()) {
      transaction.update(ref, {
        lastSerial: newLastSerial,
        updatedAt: serverTimestamp(),
      });
    } else {
      transaction.set(ref, {
        madrasahId,
        year,
        lastSerial: newLastSerial,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        status: 'active',
      });
    }

    return lastSerial;
  });
}
