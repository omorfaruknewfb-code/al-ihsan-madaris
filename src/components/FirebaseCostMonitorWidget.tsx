'use client';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { collection, query, orderBy, limit, getDocs } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import { DollarSign, Database, HardDrive, Zap, RefreshCcw, Info } from 'lucide-react';

// ============================================================
// Firebase Cost Monitor Widget — Blueprint v1.0 M02
// নিয়ম: প্রতিটি page visit-এ সরাসরি Firebase Billing API call করা হয় না।
// একটি Scheduled Cloud Function (collectCostSnapshot, functions/src/index.ts)
// দিনে একবার ডেটা সংগ্রহ করে cost_snapshots collection-এ সংরক্ষণ করে —
// এই Widget শুধু সেই সবচেয়ে সাম্প্রতিক Snapshot পড়ে।
// ============================================================

interface CostSnapshot {
  id: string;
  capturedAt?: { seconds: number; toDate?: () => Date };
  estimatedMonthlyCostUsd?: number;
  firestoreReads?: number;
  firestoreWrites?: number;
  firestoreDeletes?: number;
  storageUsedMb?: number;
  functionsInvocations?: number;
  costByService?: Record<string, number>;
  isPlaceholder?: boolean; // true হলে বোঝা যাবে এটি বাস্তব Billing API থেকে আসেনি
}

function formatDate(ts?: { seconds: number; toDate?: () => Date }): string {
  if (!ts) return '—';
  const d = ts.toDate ? ts.toDate() : new Date(ts.seconds * 1000);
  return d.toLocaleString('bn-BD', { dateStyle: 'medium', timeStyle: 'short' });
}

export function FirebaseCostMonitorWidget() {
  const t = useTranslations('costMonitor');
  const [snapshot, setSnapshot] = useState<CostSnapshot | null>(null);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        const q = query(
          collection(db, COLLECTIONS.COST_SNAPSHOTS),
          orderBy('capturedAt', 'desc'),
          limit(1)
        );
        const snap = await getDocs(q);
        if (!snap.empty) {
          setSnapshot({ id: snap.docs[0].id, ...snap.docs[0].data() } as CostSnapshot);
        }
      } catch (e) {
        console.error('Cost snapshot load failed:', e);
        setError(true);
      } finally {
        setFetching(false);
      }
    };
    load();
  }, []);

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="font-semibold text-gray-900 text-sm flex items-center gap-1.5">
            <DollarSign size={16} className="text-green-600" /> {t('title')}
          </h2>
          <p className="text-xs text-gray-400">
            {t('lastUpdatePrefix')} {fetching ? t('loading') : formatDate(snapshot?.capturedAt)}
          </p>
        </div>
        <RefreshCcw size={14} className="text-gray-300" />
      </div>

      {fetching ? (
        <div className="grid grid-cols-2 gap-3">
          {[...Array(4)].map((_, i) => <div key={i} className="h-16 bg-gray-100 rounded-lg animate-pulse" />)}
        </div>
      ) : error || !snapshot ? (
        <div className="text-center py-6">
          <p className="text-sm text-gray-400">{t('noSnapshotTitle')}</p>
          <p className="text-xs text-gray-300 mt-1">{t('noSnapshotSubtitle')}</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 mb-3">
            <div className="bg-green-50 rounded-lg p-3">
              <p className="text-xs text-green-700 flex items-center gap-1 mb-1"><DollarSign size={11} /> {t('monthlyEstCost')}</p>
              <p className="text-lg font-bold text-green-800">
                ${(snapshot.estimatedMonthlyCostUsd ?? 0).toFixed(2)}
              </p>
            </div>
            <div className="bg-blue-50 rounded-lg p-3">
              <p className="text-xs text-blue-700 flex items-center gap-1 mb-1"><Database size={11} /> {t('firestoreReads')}</p>
              <p className="text-lg font-bold text-blue-800">{(snapshot.firestoreReads ?? 0).toLocaleString('bn-BD')}</p>
            </div>
            <div className="bg-purple-50 rounded-lg p-3">
              <p className="text-xs text-purple-700 flex items-center gap-1 mb-1"><Zap size={11} /> {t('functionsInvocations')}</p>
              <p className="text-lg font-bold text-purple-800">{(snapshot.functionsInvocations ?? 0).toLocaleString('bn-BD')}</p>
            </div>
            <div className="bg-amber-50 rounded-lg p-3">
              <p className="text-xs text-amber-700 flex items-center gap-1 mb-1"><HardDrive size={11} /> {t('storageUsage')}</p>
              <p className="text-lg font-bold text-amber-800">{(snapshot.storageUsedMb ?? 0).toLocaleString('bn-BD')} MB</p>
            </div>
          </div>
          {!snapshot.isPlaceholder && snapshot.costByService && Object.keys(snapshot.costByService).length > 0 && (
            <div className="border border-gray-100 rounded-lg p-3 mb-3 space-y-1.5">
              <p className="text-xs font-medium text-gray-500 mb-1.5">{t('costByServiceTitle')}</p>
              {Object.entries(snapshot.costByService)
                .sort((a, b) => b[1] - a[1])
                .slice(0, 5)
                .map(([service, cost]) => (
                  <div key={service} className="flex justify-between text-xs">
                    <span className="text-gray-600">{service}</span>
                    <span className="font-medium text-gray-800">${cost.toFixed(2)}</span>
                  </div>
                ))}
            </div>
          )}
          {snapshot.isPlaceholder && (
            <div className="flex items-start gap-1.5 text-[11px] text-gray-400 bg-gray-50 rounded-lg px-2.5 py-2">
              <Info size={12} className="flex-shrink-0 mt-0.5" />
              <span>{t('placeholderNoteBefore')} <code className="bg-gray-100 px-1 rounded">functions/src/billing.ts</code>{t('placeholderNoteAfter')}</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
