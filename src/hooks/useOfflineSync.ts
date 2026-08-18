'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useOnlineStatus } from './useOnlineStatus';
import { offlineQueue } from '@/lib/offlineQueue';
import { syncEngine } from '@/lib/syncEngine';

// ============================================================
// useOfflineSync — Blueprint v1.3 §6.7
// ============================================================

export interface OfflineSyncStatus {
  pendingCount: number;
  isSyncing: boolean;
  lastSyncAt: Date | null;
  lastSyncResult: { synced: number; failed: number } | null;
  syncNow: () => Promise<void>;
}

export function useOfflineSync(madrasahId: string | undefined): OfflineSyncStatus {
  const [pendingCount, setPendingCount] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);
  const [lastSyncResult, setLastSyncResult] = useState<{ synced: number; failed: number } | null>(null);
  const { effectivelyOnline } = useOnlineStatus();
  const prevOnline = useRef(false);

  const updateCount = useCallback(async () => {
    if (!madrasahId) return;
    const count = await offlineQueue.getPendingCount(madrasahId);
    setPendingCount(count);
  }, [madrasahId]);

  const syncNow = useCallback(async () => {
    if (!madrasahId || !effectivelyOnline || isSyncing) return;
    setIsSyncing(true);
    try {
      const result = await syncEngine.syncNow(madrasahId);
      setLastSyncAt(new Date());
      setLastSyncResult({ synced: result.synced, failed: result.failed });
      await updateCount();
    } finally {
      setIsSyncing(false);
    }
  }, [madrasahId, effectivelyOnline, isSyncing, updateCount]);

  // নেট ফিরলে auto sync
  useEffect(() => {
    if (effectivelyOnline && !prevOnline.current && madrasahId) {
      syncNow();
    }
    prevOnline.current = effectivelyOnline;
  }, [effectivelyOnline, madrasahId, syncNow]);

  // Pending count — প্রতিবার
  useEffect(() => {
    // effect body-তে সরাসরি setState-ভিত্তিক async ফাংশন কল না করে deferred task হিসেবে চালানো হয়
    queueMicrotask(updateCount);
    const interval = setInterval(updateCount, 10_000);
    return () => clearInterval(interval);
  }, [updateCount]);

  return {
    pendingCount,
    isSyncing: isSyncing || syncEngine.syncing,
    lastSyncAt,
    lastSyncResult,
    syncNow,
  };
}
