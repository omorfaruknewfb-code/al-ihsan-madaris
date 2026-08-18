import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';
import { COLLECTIONS } from '@/constants/collections';

// ─── Audit Log helper — Blueprint v1.0 R11 / M24 ───
// সব Create/Update/Soft-Delete এ IP, Device, User-সহ Record করতে হবে।
// HARD CONSTRAINT: কেউ Audit Log Delete করতে পারবে না — তাই এখানে শুধু create আছে, delete/update নেই।

export interface AuditLogParams {
  madrasahId: string;
  action: string;            // যেমন: 'sync_conflict_detected', 'sync_conflict_resolved'
  severity?: 'info' | 'warning' | 'critical';
  performedBy: string;       // userId, বা 'system' (offline sync engine-এর জন্য)
  targetCollection?: string;
  targetId?: string;
  details?: Record<string, unknown>;
}

export async function logAuditEvent(params: AuditLogParams): Promise<void> {
  try {
    await addDoc(collection(db, COLLECTIONS.AUDIT_LOGS), {
      madrasahId: params.madrasahId,
      action: params.action,
      severity: params.severity || 'info',
      performedBy: params.performedBy,
      targetCollection: params.targetCollection || null,
      targetId: params.targetId || null,
      details: params.details || {},
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'server',
      createdAt: serverTimestamp(),
      status: 'active',
    });
  } catch (e) {
    // Audit log write ব্যর্থ হলেও মূল কাজ থেমে থাকবে না — শুধু console-এ log
    console.error('Audit log write failed:', e);
  }
}
