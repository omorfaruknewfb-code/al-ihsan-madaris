'use client';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { useOfflineSync } from '@/hooks/useOfflineSync';
import { useAuth } from '@/contexts/AuthContext';
import { offlineQueue } from '@/lib/offlineQueue';
import { type OfflineQueueItem } from '@/lib/db';
import { RefreshCw, AlertTriangle, Clock, CheckCircle } from 'lucide-react';

// ============================================================
// SyncStatus — Blueprint v1.3 §6.9
// Dashboard card — pending items-এর তালিকা
// ============================================================

export function SyncStatus() {
  const { userData } = useAuth();
  // বাগ ফিক্স — আগে TYPE_LABELS একটা module-level হার্ডকোড বাংলা map ছিল এবং
  // কোনো useTranslations() call ছিল না। এখন 'syncStatus.types' namespace থেকে আসছে।
  const t = useTranslations('syncStatus');
  const { pendingCount, isSyncing, lastSyncAt, lastSyncResult, syncNow } =
    useOfflineSync(userData?.madrasahId);
  const [activeItems, setActiveItems] = useState<OfflineQueueItem[]>([]);
  const [showFailed, setShowFailed] = useState(false);

  useEffect(() => {
    if (!userData?.madrasahId || pendingCount === 0) return;
    offlineQueue
      .getAllActive(userData.madrasahId)
      .then(setActiveItems)
      .catch(console.error);
  }, [userData?.madrasahId, pendingCount]);

  // কিছু নেই — card দেখাবে না
  if (pendingCount === 0 && !lastSyncResult) return null;

  const failedItems = activeItems.filter((i) => i.status === 'failed');
  const pendingItems = activeItems.filter((i) => i.status === 'pending');
  const typeLabel = (type: string) => {
    try {
      return t(`types.${type}` as never);
    } catch {
      return type;
    }
  };

  return (
    <div className="bg-white rounded-xl border border-yellow-200 shadow-sm p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-semibold text-gray-800 flex items-center gap-2">
          <Clock className="w-4 h-4 text-yellow-500" />
          {t('title')}
        </h3>
        <button
          onClick={syncNow}
          disabled={isSyncing}
          className="flex items-center gap-1 text-sm bg-[#1B4F72] text-white px-3 py-1 rounded-lg hover:bg-[#154066] disabled:opacity-50 transition-colors"
        >
          <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
          {isSyncing ? t('syncingButton') : t('syncNowButton')}
        </button>
      </div>

      {/* Pending by type */}
      {Object.entries(
        pendingItems.reduce<Record<string, number>>((acc, item) => {
          acc[item.type] = (acc[item.type] || 0) + 1;
          return acc;
        }, {})
      ).map(([type, count]) => (
        <div key={type} className="flex items-center gap-2 text-sm text-gray-600 mb-1">
          <Clock className="w-3 h-3 text-yellow-500 flex-shrink-0" />
          {typeLabel(type)}: {count}{t('pendingSuffix')}
        </div>
      ))}

      {/* Failed items */}
      {failedItems.length > 0 && (
        <div>
          <button
            onClick={() => setShowFailed(!showFailed)}
            className="flex items-center gap-2 text-sm text-red-600 mt-2 hover:underline"
          >
            <AlertTriangle className="w-3 h-3" />
            {failedItems.length}{t('failedSuffix')}
          </button>
          {showFailed && (
            <div className="mt-2 space-y-1">
              {failedItems.map((item) => (
                <div
                  key={item.id}
                  className="text-xs text-red-500 bg-red-50 px-2 py-1 rounded"
                >
                  {typeLabel(item.type)}: {item.errorMessage || t('unknownError')}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Last sync result */}
      {lastSyncResult && (
        <div className="mt-3 pt-3 border-t border-gray-100 flex items-center gap-2 text-xs text-gray-500">
          <CheckCircle className="w-3 h-3 text-green-500" />
          {t('lastSyncPrefix')} {lastSyncResult.synced}{t('syncedSuffix')}
          {lastSyncResult.failed > 0 && `, ${lastSyncResult.failed}${t('failedCommaSuffix')}`}
          {lastSyncAt && ` — ${lastSyncAt.toLocaleTimeString('bn-BD')}`}
        </div>
      )}
    </div>
  );
}
