import { offlineDb, type OfflineEntryType, type OfflineQueueItem } from './db';

// ============================================================
// offlineQueue.ts — Blueprint v1.3 §6.4
// ============================================================

export const offlineQueue = {
  /**
   * Queue-এ নতুন entry যোগ করুন
   * madrasahId বাধ্যতামূলক — v1.3 §13.3
   */
  async addToQueue(params: {
    madrasahId: string;
    type: OfflineEntryType;
    action: 'create' | 'update';
    collectionPath: string;
    data: Record<string, unknown>;
    docId?: string;
  }): Promise<number> {
    const id = await offlineDb.offlineQueue.add({
      madrasahId: params.madrasahId,
      type: params.type,
      action: params.action,
      collectionPath: params.collectionPath,
      docId: params.docId,
      data: params.data,
      createdAt: Date.now(),
      status: 'pending',
      retryCount: 0,
    });
    return id as number;
  },

  /**
   * Pending items — sync হয়নি এমন সব
   */
  async getPendingItems(madrasahId: string): Promise<OfflineQueueItem[]> {
    return offlineDb.offlineQueue
      .where('[madrasahId+status]')
      .equals([madrasahId, 'pending'])
      .toArray();
  },

  /**
   * Failed items — retry সম্ভব
   */
  async getFailedItems(madrasahId: string): Promise<OfflineQueueItem[]> {
    return offlineDb.offlineQueue
      .where('[madrasahId+status]')
      .equals([madrasahId, 'failed'])
      .filter((item) => item.retryCount < 3)
      .toArray();
  },

  /**
   * কতটি pending আছে
   */
  async getPendingCount(madrasahId: string): Promise<number> {
    const [pending, failed] = await Promise.all([
      offlineDb.offlineQueue
        .where('[madrasahId+status]')
        .equals([madrasahId, 'pending'])
        .count(),
      offlineDb.offlineQueue
        .where('[madrasahId+status]')
        .equals([madrasahId, 'failed'])
        .filter((item) => item.retryCount < 3)
        .count(),
    ]);
    return pending + failed;
  },

  async markAsSyncing(id: number): Promise<void> {
    await offlineDb.offlineQueue.update(id, { status: 'syncing' });
  },

  async markAsSynced(id: number): Promise<void> {
    await offlineDb.offlineQueue.update(id, {
      status: 'synced',
      syncedAt: Date.now(),
    });
  },

  async markAsFailed(id: number, errorMessage: string): Promise<void> {
    const item = await offlineDb.offlineQueue.get(id);
    if (!item) return;
    await offlineDb.offlineQueue.update(id, {
      status: 'failed',
      retryCount: (item.retryCount || 0) + 1,
      errorMessage,
    });
  },

  async resetForRetry(id: number): Promise<void> {
    await offlineDb.offlineQueue.update(id, {
      status: 'pending',
      errorMessage: undefined,
    });
  },

  /**
   * পুরনো synced entries মুছা (X দিন পুরনো)
   */
  async clearOldSynced(madrasahId: string, daysOld = 7): Promise<void> {
    const cutoff = Date.now() - daysOld * 24 * 60 * 60 * 1000;
    await offlineDb.offlineQueue
      .where('[madrasahId+status]')
      .equals([madrasahId, 'synced'])
      .filter((item) => (item.syncedAt ?? 0) < cutoff)
      .delete();
  },

  /**
   * সব pending + failed items (একটি madrasahId-এর)
   */
  async getAllActive(madrasahId: string): Promise<OfflineQueueItem[]> {
    return offlineDb.offlineQueue
      .where('madrasahId')
      .equals(madrasahId)
      .filter((item) => item.status === 'pending' || item.status === 'failed')
      .toArray();
  },
};
