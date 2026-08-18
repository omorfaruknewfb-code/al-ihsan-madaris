'use client';

import { useState, useEffect, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useOfflineSync } from '@/hooks/useOfflineSync';
import { useAuth } from '@/contexts/AuthContext';

// ============================================================
// OfflineBanner — Blueprint v1.3 §6.8
// Screen-এর একদম উপরে fixed banner
//
// FIX: Hydration mismatch রোধে mounted state ব্যবহার করা হয়েছে।
// SSR-এ navigator.onLine অনুপলব্ধ, তাই server ও client-এর
// initial render match করাতে হবে — mounted হওয়ার আগে null।
// ============================================================

const subscribeNoop = () => () => {};

export function OfflineBanner() {
  const t = useTranslations('offlineBanner');
  // useSyncExternalStore দিয়ে client-only detect — effect-এ setState নয়
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  const { effectivelyOnline } = useOnlineStatus();
  const { userData } = useAuth();
  const { pendingCount, isSyncing, lastSyncResult } = useOfflineSync(userData?.madrasahId);
  const [showSuccess, setShowSuccess] = useState(false);
  // lastSyncResult বদলালে (render-এর সময়) showSuccess সেট করা হয় —
  // React-এর অফিসিয়াল "Adjusting state when a prop changes" pattern।
  const [prevSyncResult, setPrevSyncResult] = useState(lastSyncResult);
  if (lastSyncResult !== prevSyncResult) {
    setPrevSyncResult(lastSyncResult);
    if (lastSyncResult && lastSyncResult.synced > 0 && effectivelyOnline) {
      setShowSuccess(true);
    }
  }

  // ৩ সেকেন্ড পর success message auto-hide — timer callback-এর ভেতরে setState (allowed)
  useEffect(() => {
    if (!showSuccess) return;
    const t = setTimeout(() => setShowSuccess(false), 3000);
    return () => clearTimeout(t);
  }, [showSuccess]);

  // SSR বা mount-এর আগে কিছুই দেখাবে না — server ও client match থাকবে
  if (!mounted) return null;

  // কিছু দেখাতে হবে না?
  if (effectivelyOnline && !isSyncing && !showSuccess && pendingCount === 0) {
    return null;
  }

  // ====== অফলাইন ======
  if (!effectivelyOnline) {
    return (
      <div className="sticky top-0 z-50 w-full bg-red-600 text-white text-center py-2 px-4 text-sm font-medium shadow-lg">
        {t('offlineMode')}
        {pendingCount > 0 && (
          <span className="ml-2 bg-red-800 px-2 py-0.5 rounded-full text-xs">
            {pendingCount}{t('pendingSuffix')}
          </span>
        )}
      </div>
    );
  }

  // ====== Sync চলছে ======
  if (isSyncing || (pendingCount > 0 && effectivelyOnline)) {
    return (
      <div className="sticky top-0 z-50 w-full bg-yellow-500 text-white text-center py-2 px-4 text-sm font-medium shadow-lg">
        <span className="inline-block animate-spin mr-2">🔄</span>
        {pendingCount}{t('syncing')}
      </div>
    );
  }

  // ====== Sync সম্পন্ন ======
  if (showSuccess) {
    return (
      <div className="sticky top-0 z-50 w-full bg-green-600 text-white text-center py-2 px-4 text-sm font-medium shadow-lg">
        {t('syncComplete')}
      </div>
    );
  }

  return null;
}
