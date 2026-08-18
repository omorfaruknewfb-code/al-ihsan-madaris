import {
  collection, addDoc, setDoc, doc,
  serverTimestamp
} from 'firebase/firestore';
import { db } from './firebase';
import { offlineQueue } from './offlineQueue';
import { offlineDb, type OfflineQueueItem } from './db';
import { checkConflict } from './conflictResolution';
import { COLLECTIONS } from '@/constants/collections';

// ============================================================
// syncEngine.ts — Blueprint v1.3 §6.5
// ============================================================

type SyncResult = {
  synced: number;
  failed: number;
  errors: string[];
};

type SyncListener = (result: SyncResult) => void;

class SyncEngine {
  private isSyncing = false;
  private listeners: SyncListener[] = [];

  onSyncComplete(listener: SyncListener) {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private notify(result: SyncResult) {
    this.listeners.forEach((l) => l(result));
  }

  /**
   * নেট ফিরলে সব pending items sync করা
   * Trigger: online event, Firebase restored, App foreground, manual call
   */
  async syncNow(madrasahId: string): Promise<SyncResult> {
    if (this.isSyncing) {
      return { synced: 0, failed: 0, errors: ['Sync ইতিমধ্যে চলছে'] };
    }

    this.isSyncing = true;
    const result: SyncResult = { synced: 0, failed: 0, errors: [] };

    try {
      // Pending + retryable failed items নাও
      const [pending, failed] = await Promise.all([
        offlineQueue.getPendingItems(madrasahId),
        offlineQueue.getFailedItems(madrasahId),
      ]);

      const items = [...pending, ...failed];
      if (items.length === 0) {
        return result;
      }

      // madrasahId isolation — v1.3 §13.3
      const safeItems = items.filter((item) => item.madrasahId === madrasahId);

      for (const item of safeItems) {
        await this.processItem(item, result);
      }

      // Sync log-এ record
      await offlineDb.syncLog.add({
        madrasahId,
        syncedCount: result.synced,
        failedCount: result.failed,
        syncedAt: Date.now(),
        details: result.errors.join(' | '),
      });

      // পুরনো synced entries মুছা
      await offlineQueue.clearOldSynced(madrasahId, 7);

    } finally {
      this.isSyncing = false;
      this.notify(result);
    }

    return result;
  }

  private async processItem(
    item: OfflineQueueItem,
    result: SyncResult
  ): Promise<void> {
    if (!item.id) return;

    await offlineQueue.markAsSyncing(item.id);

    // Exponential backoff — v1.3 §6.5
    const retryDelay = Math.pow(2, item.retryCount) * 1000;
    if (item.retryCount > 0) {
      await new Promise((r) => setTimeout(r, retryDelay));
    }

    try {
      const conflict = await checkConflict(item);

      if (conflict.hasConflict && conflict.action === 'block_offline') {
        // সার্ভারে ইতিমধ্যে বৈধ/নতুন data আছে — পুরনো/duplicate অফলাইন entry লেখা হবে না
        // কিন্তু queue থেকে সরিয়ে দেওয়া হবে (synced হিসেবেই গণ্য — conflict log-এ বিস্তারিত আছে)
        await offlineQueue.markAsSynced(item.id);
        result.synced++;
        return;
      }

      await this.writeToFirebase(item);
      await offlineQueue.markAsSynced(item.id);
      result.synced++;
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      await offlineQueue.markAsFailed(item.id, msg);
      result.failed++;
      result.errors.push(`[${item.type}] ${msg}`);

      // ৩ বার ব্যর্থ হলে Admin-কে notify (failed_sync_log-এ)
      if (item.retryCount >= 2) {
        await this.logFailedSync(item, msg);
      }
    }
  }

  private async writeToFirebase(item: OfflineQueueItem): Promise<void> {
    const { action, collectionPath, docId, data, madrasahId } = item;

    // madrasahId সবসময় data-তে ensure করা
    const safeData = {
      ...data,
      madrasahId,
      syncedFromOffline: true,
      syncedAt: serverTimestamp(),
    };

    if (action === 'create') {
      // Special cases — নির্দিষ্ট document ID দরকার
      if (collectionPath === 'student_attendance' && data.docId) {
        await setDoc(doc(db, collectionPath, data.docId as string), safeData);
      } else if (collectionPath === 'hostel_attendance' && data.docId) {
        await setDoc(doc(db, collectionPath, data.docId as string), safeData);
      } else if (collectionPath === 'teacher_gate_log' && data.id) {
        // Gate Log: Server Timestamp এবং নির্দিষ্ট ID — v1.0 §5
        await setDoc(doc(db, collectionPath, data.id as string), {
          ...safeData,
          timestamp: serverTimestamp(), // Client clock নয় — v1.0 Hard Constraint
        });
      } else {
        await addDoc(collection(db, collectionPath), safeData);
      }
    } else if (action === 'update' && docId) {
      await setDoc(doc(db, collectionPath, docId), safeData, { merge: true });
    }
  }

  private async logFailedSync(item: OfflineQueueItem, error: string) {
    try {
      // Blueprint v1.0 §8.9 — failed_sync_log collection
      await addDoc(collection(db, COLLECTIONS.FAILED_SYNC_LOG), {
        madrasahId: item.madrasahId,
        offlineQueueId: item.id,
        type: item.type,
        collectionPath: item.collectionPath,
        error,
        retryCount: item.retryCount,
        originalData: item.data,
        createdAt: serverTimestamp(),
        status: 'pending_review',
      });
    } catch {
      // silent — offline log fail হলে skip
    }
  }

  get syncing() {
    return this.isSyncing;
  }
}

export const syncEngine = new SyncEngine();
