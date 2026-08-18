// M10 Promotion Service — Atomic Batched Write
// Blueprint M10: "সব ৪ ধাপ একটি Firestore Batched Write-এ Atomic — ব্যর্থ হলে Rollback"

import {
  collection, doc, getDocs, query, where, orderBy,
  writeBatch, serverTimestamp, updateDoc,
  limit, startAfter, type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import type { PromotionRecord, PromotionStudentRecord, FareegeenStatus } from '@/types/promotion.types';

export async function getAcademicYears(madrasahId: string) {
  const q = query(
    collection(db, COLLECTIONS.ACADEMIC_YEARS),
    where('madrasahId', '==', madrasahId),
    where('status', '==', 'active'),
    orderBy('createdAt', 'desc')
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function getClasses(madrasahId: string) {
  const q = query(
    collection(db, COLLECTIONS.CLASSES),
    where('madrasahId', '==', madrasahId),
    where('status', '==', 'active')
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function getEligibleStudentsForPromotion(
  madrasahId: string,
  classIds: string[]
): Promise<PromotionStudentRecord[]> {
  const students: PromotionStudentRecord[] = [];
  for (const classId of classIds) {
    const q = query(
      collection(db, COLLECTIONS.STUDENTS),
      where('madrasahId', '==', madrasahId),
      where('currentClassId', '==', classId),
      where('status', '==', 'active')
    );
    const snap = await getDocs(q);
    for (const sd of snap.docs) {
      const s = sd.data();
      // Get latest published result
      const rq = query(
        collection(db, COLLECTIONS.STUDENT_RESULTS),
        where('madrasahId', '==', madrasahId),
        where('studentId', '==', sd.id),
        where('status', '==', 'published'),
        orderBy('createdAt', 'desc')
      );
      const rSnap = await getDocs(rq);
      const result = rSnap.docs[0]?.data()?.overallGrade || null;

      students.push({
        studentId:        sd.id,
        studentName:      s.name || '',
        studentNameBn:    s.nameBangla || s.name || '',
        studentIdCode:    s.studentId || '',
        fromClassId:      classId,
        fromClassName:    s.currentClassName || '',
        fromSectionId:    s.currentSectionId,
        fromSectionName:  s.currentSectionName,
        result:           result,
        promotionStatus:  'eligible',
        isFareegeen:      false,
      });
    }
  }
  return students;
}

// Blueprint M10: Atomic Batched Write — ব্যর্থ হলে Rollback
export async function commitPromotion(
  madrasahId: string,
  userId: string,
  approvedByName: string,
  fromYearId: string,
  fromYearName: string,
  toYearId: string,
  toYearName: string,
  students: PromotionStudentRecord[]
): Promise<string> {
  const promoted   = students.filter(s => s.promotionStatus === 'promoted');
  const heldBack   = students.filter(s => s.promotionStatus === 'held_back');
  const fareegeen  = students.filter(s => s.isFareegeen);

  // Firestore-এর Single Batch সর্বোচ্চ ৫০০ write operation সমর্থন করে (Blueprint v1.0 R05)।
  // এই Wizard সব ধাপ একটি Atomic Batch-এ করে — তাই সীমা পার হলে আগেভাগে স্পষ্ট বার্তা দিয়ে থামানো
  // (চুপচাপ Firebase error দেখানোর বদলে), যাতে Admin ছোট ছোট ব্যাচে (ক্লাস ভিত্তিক) প্রমোশন করতে পারেন।
  const totalOps = 1 /* promotion record */
    + students.length /* T13 history archive per student */
    + promoted.length /* class update */
    + fareegeen.length /* fareegeen status update */;
  const FIRESTORE_BATCH_LIMIT = 500;
  if (totalOps > FIRESTORE_BATCH_LIMIT) {
    throw new Error(
      `একসাথে অনেক বেশি ছাত্র (${students.length} জন) Promote করার চেষ্টা হচ্ছে — Firestore-এর সীমার (৫০০ write/batch) কারণে ` +
      `Atomic Transaction সম্পন্ন করা যাচ্ছে না। অনুগ্রহ করে একসাথে কম সংখ্যক ক্লাস/ছাত্র (আনুমানিক ${Math.floor(FIRESTORE_BATCH_LIMIT / 3)} জনের কম) নিয়ে ধাপে ধাপে Promotion করুন।`
    );
  }

  const batch = writeBatch(db);

  // Step 1: Promotion Record
  const promotionRef = doc(collection(db, COLLECTIONS.PROMOTION_RECORDS));
  batch.set(promotionRef, {
    madrasahId,
    fromAcademicYearId:   fromYearId,
    fromAcademicYearName: fromYearName,
    toAcademicYearId:     toYearId,
    toAcademicYearName:   toYearName,
    promotedAt:           serverTimestamp(),
    approvedBy:           userId,
    approvedByName,
    totalStudents:        students.length,
    promotedCount:        promoted.length,
    heldBackCount:        heldBack.length,
    fareegeenCount:       fareegeen.length,
    status:               'active',
    createdAt:            serverTimestamp(),
    updatedAt:            serverTimestamp(),
    createdBy:            userId,
    updatedBy:            userId,
  });

  // Step 2: Archive to T13 student_academic_history
  for (const s of students) {
    const histRef = doc(collection(db, COLLECTIONS.STUDENT_ACADEMIC_HISTORY));
    batch.set(histRef, {
      madrasahId,
      studentId:        s.studentId,
      academicYearId:   fromYearId,
      academicYearName: fromYearName,
      classId:          s.fromClassId,
      className:        s.fromClassName,
      sectionId:        s.fromSectionId || null,
      sectionName:      s.fromSectionName || null,
      promotionStatus:  s.promotionStatus,
      fareegeenStatus:  s.fareegeenStatus || null,
      status:           'archived',
      createdAt:        serverTimestamp(),
      updatedAt:        serverTimestamp(),
      createdBy:        userId,
      updatedBy:        userId,
    });
  }

  // Step 3: Update promoted students' class
  for (const s of promoted) {
    if (!s.toClassId) continue;
    batch.update(doc(db, COLLECTIONS.STUDENTS, s.studentId), {
      currentClassId:        s.toClassId,
      currentClassName:      s.toClassName || '',
      currentAcademicYearId: toYearId,
      updatedAt:             serverTimestamp(),
      updatedBy:             userId,
    });
  }

  // Step 4: Mark fareegeen as inactive
  for (const s of fareegeen) {
    batch.update(doc(db, COLLECTIONS.STUDENTS, s.studentId), {
      status:          'inactive',
      fareegeenStatus: s.fareegeenStatus || 'unknown',
      fareegeenDate:   serverTimestamp(),
      updatedAt:       serverTimestamp(),
      updatedBy:       userId,
    });
  }

  // Atomic commit — ব্যর্থ হলে সম্পূর্ণ Rollback
  await batch.commit();
  return promotionRef.id;
}

// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page, cursor-based
export async function getPromotionRecords(
  madrasahId: string,
  pageSize = 50,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<{ records: PromotionRecord[]; lastDoc: QueryDocumentSnapshot<DocumentData> | null }> {
  const baseQuery = [
    collection(db, COLLECTIONS.PROMOTION_RECORDS),
    where('madrasahId', '==', madrasahId),
    where('status', '==', 'active'),
    orderBy('createdAt', 'desc'),
  ] as const;
  const q = cursor
    ? query(...baseQuery, startAfter(cursor), limit(pageSize))
    : query(...baseQuery, limit(pageSize));
  const snap = await getDocs(q);
  return {
    records: snap.docs.map(d => ({ id: d.id, ...d.data() }) as PromotionRecord),
    lastDoc: snap.docs[snap.docs.length - 1] ?? null,
  };
}

export async function getFareegeenStudents(
  madrasahId: string,
  pageSize = 50,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<{ students: Array<{ id: string; [key: string]: unknown }>; lastDoc: QueryDocumentSnapshot<DocumentData> | null }> {
  const baseQuery = [
    collection(db, COLLECTIONS.STUDENTS),
    where('madrasahId', '==', madrasahId),
    where('status', '==', 'inactive'),
    orderBy('fareegeenDate', 'desc'),
  ] as const;
  const q = cursor
    ? query(...baseQuery, startAfter(cursor), limit(pageSize))
    : query(...baseQuery, limit(pageSize));
  const snap = await getDocs(q);
  return {
    students: snap.docs.map(d => ({ id: d.id, ...d.data() })),
    lastDoc: snap.docs[snap.docs.length - 1] ?? null,
  };
}

export async function updateFareegeenStatus(
  studentId: string,
  fareegeenStatus: FareegeenStatus,
  userId: string
): Promise<void> {
  await updateDoc(doc(db, COLLECTIONS.STUDENTS, studentId), {
    fareegeenStatus,
    updatedAt: serverTimestamp(),
    updatedBy: userId,
  });
}
