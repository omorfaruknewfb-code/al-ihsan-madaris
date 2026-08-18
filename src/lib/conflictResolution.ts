import {
  collection, getDocs, getDoc, doc, query, where, addDoc, serverTimestamp,
} from 'firebase/firestore';
import { db } from './firebase';
import { COLLECTIONS } from '@/constants/collections';
import { logAuditEvent } from './auditLog';
import type { OfflineQueueItem } from './db';

// ============================================================
// conflictResolution.ts — Blueprint v1.3 §৯ Conflict Resolution নীতি
// ============================================================
//
// নিয়ম (v1.3 §৯.২):
//  - একই class, একই date-র হাজিরা        → সবচেয়ে নতুন createdAt জেতে
//  - একই ছাত্রের ফি, একই amount, একই date → আগেরটা থাকলে offline টা skip — duplicate alert
//  - নতুন ছাত্র — phone/name match         → Duplicate alert, Admin confirm করবেন (block করা হয় না)
//  - Expense — একই amount, একই সময়        → উভয়ই save, Admin-কে review করতে বলা হবে
//
// Conflict হলে: sync_conflicts collection-এ record + audit_logs (T38)-এ উভয় entry — কখনো Delete নয়।

export type ConflictAction = 'block_offline' | 'allow_both' | 'allow_with_flag';

export interface ConflictCheckResult {
  hasConflict: boolean;
  action: ConflictAction;
  reason?: string;
  serverData?: Record<string, unknown> | null;
  serverDocId?: string;
}

async function recordConflict(
  item: OfflineQueueItem,
  result: ConflictCheckResult
): Promise<void> {
  if (!result.hasConflict) return;
  try {
    await addDoc(collection(db, COLLECTIONS.SYNC_CONFLICTS), {
      madrasahId: item.madrasahId,
      type: item.type,
      collectionPath: item.collectionPath,
      conflictAction: result.action,
      reason: result.reason || '',
      offlineData: item.data,
      offlineCreatedAt: item.createdAt,
      serverData: result.serverData || null,
      serverDocId: result.serverDocId || null,
      status: 'pending', // 'pending' | 'resolved'
      resolution: null,
      resolvedBy: null,
      resolvedAt: null,
      createdAt: serverTimestamp(),
    });
  } catch (e) {
    console.error('Failed to record sync conflict:', e);
  }

  // v1.0 HARD CONSTRAINT (R11): Audit Log কখনো Delete করা যাবে না — Conflict-সহ
  await logAuditEvent({
    madrasahId: item.madrasahId,
    action: 'sync_conflict_detected',
    severity: 'warning',
    performedBy: 'system_sync_engine',
    targetCollection: item.collectionPath,
    targetId: item.docId,
    details: {
      conflictType: item.type,
      reason: result.reason,
      offlineCreatedAt: item.createdAt,
    },
  });
}

/**
 * হাজিরা (Academic বা Hostel) Conflict Check — v1.3 §৯.২ row 1
 * Document ID fixed (ATT_{classId}_{date}) — সবচেয়ে নতুন createdAt জেতে
 */
async function checkAttendanceConflict(item: OfflineQueueItem): Promise<ConflictCheckResult> {
  const docId = (item.data.docId as string) || item.docId;
  if (!docId) return { hasConflict: false, action: 'allow_both' };

  const existingSnap = await getDoc(doc(db, item.collectionPath, docId));
  if (!existingSnap.exists()) {
    return { hasConflict: false, action: 'allow_both' };
  }
  const serverData = existingSnap.data();
  const serverCreatedAt = serverData.syncedFromOffline
    ? (serverData.offlineCreatedAt as number) || 0
    : (serverData.createdAt && typeof serverData.createdAt.toMillis === 'function'
        ? serverData.createdAt.toMillis()
        : Date.now()); // server-timestamp doc-কে "এখনই" ধরা হয় — তুলনায় সবসময় জিতবে যদি সত্যিই সাম্প্রতিক হয়

  const offlineCreatedAt = item.createdAt;

  if (offlineCreatedAt > serverCreatedAt) {
    // নতুনটা (offline) জিতবে — overwrite হবে, কিন্তু এখনো conflict হিসেবে record রাখা হবে যাতে Admin জানতে পারেন
    return {
      hasConflict: true,
      action: 'allow_both', // overwrite করা হবে — block নয়
      reason: 'একই ক্লাস/তারিখের হাজিরা একাধিকবার এন্ট্রি হয়েছে — সাম্প্রতিক এন্ট্রি প্রাধান্য পেয়েছে',
      serverData,
      serverDocId: docId,
    };
  }
  // server data already newer → offline write block করা উচিত (পুরনো data দিয়ে overwrite নয়)
  return {
    hasConflict: true,
    action: 'block_offline',
    reason: 'সার্ভারে ইতিমধ্যে নতুন হাজিরা এন্ট্রি আছে — পুরনো অফলাইন এন্ট্রি বাতিল করা হয়েছে',
    serverData,
    serverDocId: docId,
  };
}

/**
 * ফি কালেকশন Conflict Check — v1.3 §৯.২ row 2
 * একই ছাত্র + একই amount + একই date থাকলে duplicate হিসেবে ধরা হবে
 */
async function checkFeeConflict(item: OfflineQueueItem): Promise<ConflictCheckResult> {
  const studentId = item.data.studentId as string | undefined;
  const paidAmount = item.data.paidAmount as number | undefined;
  const paymentDate = item.data.paymentDate as string | undefined;
  if (!studentId || paidAmount === undefined || !paymentDate) {
    return { hasConflict: false, action: 'allow_both' };
  }

  const q = query(
    collection(db, COLLECTIONS.STUDENT_FEES),
    where('madrasahId', '==', item.madrasahId),
    where('studentId', '==', studentId),
    where('status', '==', 'active')
  );
  const snap = await getDocs(q);
  const duplicate = snap.docs.find(d => {
    const v = d.data();
    return v.paidAmount === paidAmount && v.paymentDate === paymentDate;
  });

  if (duplicate) {
    return {
      hasConflict: true,
      action: 'block_offline',
      reason: 'একই ছাত্রের একই পরিমাণ ও তারিখের ফি ইতিমধ্যে জমা আছে — Duplicate entry হিসেবে স্কিপ করা হয়েছে',
      serverData: duplicate.data(),
      serverDocId: duplicate.id,
    };
  }
  return { hasConflict: false, action: 'allow_both' };
}

/**
 * ছাত্র ভর্তি Conflict Check — v1.3 §৯.২ row 3
 * phone match হলে duplicate alert — কিন্তু block করা হয় না, Admin confirm করবেন
 */
async function checkStudentAdmitConflict(item: OfflineQueueItem): Promise<ConflictCheckResult> {
  const phone = item.data.phone as string | undefined;
  if (!phone) return { hasConflict: false, action: 'allow_both' };

  const q = query(
    collection(db, COLLECTIONS.STUDENTS),
    where('madrasahId', '==', item.madrasahId),
    where('phone', '==', phone),
    where('status', '==', 'active')
  );
  const snap = await getDocs(q);
  if (!snap.empty) {
    return {
      hasConflict: true,
      action: 'allow_with_flag', // তবুও create হবে — শুধু flag করা হবে review-এর জন্য
      reason: 'একই মোবাইল নম্বরে আরেকজন ছাত্র ইতিমধ্যে আছে — Admin যাচাই করুন',
      serverData: snap.docs[0].data(),
      serverDocId: snap.docs[0].id,
    };
  }
  return { hasConflict: false, action: 'allow_both' };
}

/**
 * Expense Entry Conflict Check — v1.3 §৯.২ row 4
 * একই amount + একই দিনে একাধিক entry হলে উভয়ই save হবে, শুধু flag করা হবে
 */
async function checkExpenseConflict(item: OfflineQueueItem): Promise<ConflictCheckResult> {
  const amount = item.data.amount as number | undefined;
  const date = item.data.date as string | undefined;
  if (amount === undefined || !date) return { hasConflict: false, action: 'allow_both' };

  const q = query(
    collection(db, item.collectionPath),
    where('madrasahId', '==', item.madrasahId),
    where('status', '==', 'active')
  );
  const snap = await getDocs(q);
  const duplicate = snap.docs.find(d => {
    const v = d.data();
    return v.amount === amount && v.date === date;
  });
  if (duplicate) {
    return {
      hasConflict: true,
      action: 'allow_with_flag', // উভয়ই save — Admin review করবেন
      reason: 'একই পরিমাণ ও তারিখের আরেকটি খরচ এন্ট্রি পাওয়া গেছে — পর্যালোচনা প্রয়োজন',
      serverData: duplicate.data(),
      serverDocId: duplicate.id,
    };
  }
  return { hasConflict: false, action: 'allow_both' };
}

/**
 * মূল entry point — syncEngine থেকে কল হবে, লেখার আগে
 */
export async function checkConflict(item: OfflineQueueItem): Promise<ConflictCheckResult> {
  let result: ConflictCheckResult;

  switch (item.type) {
    case 'attendance':
    case 'hostel_attendance':
      result = await checkAttendanceConflict(item);
      break;
    case 'fee_collection':
      result = await checkFeeConflict(item);
      break;
    case 'student_admit':
      result = await checkStudentAdmitConflict(item);
      break;
    case 'expense_entry':
      result = await checkExpenseConflict(item);
      break;
    default:
      result = { hasConflict: false, action: 'allow_both' };
  }

  if (result.hasConflict) {
    await recordConflict(item, result);
  }
  return result;
}
