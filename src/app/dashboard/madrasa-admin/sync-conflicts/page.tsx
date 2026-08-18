'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import {
  collection, getDocs, query, where, orderBy, limit, startAfter, doc, updateDoc, setDoc, serverTimestamp,
  getCountFromServer, type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import { logAuditEvent } from '@/lib/auditLog';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { AlertTriangle, Check, Smartphone, Cloud, History, ChevronLeft, ChevronRight } from 'lucide-react';

// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page, cursor-based
const PAGE_SIZE = 50;

// ─── Conflict Resolution UI — Blueprint v1.3 §৯.৩ ───
// দুটো entry পাশাপাশি দেখাবে, Admin বেছে নেবেন কোনটা রাখবেন — T38-এ final decision record

interface SyncConflict {
  id: string;
  madrasahId: string;
  type: string;
  collectionPath: string;
  conflictAction: 'block_offline' | 'allow_both' | 'allow_with_flag';
  reason: string;
  offlineData: Record<string, unknown>;
  offlineCreatedAt: number;
  serverData: Record<string, unknown> | null;
  serverDocId: string | null;
  status: 'pending' | 'resolved';
  createdAt: unknown;
}

function formatValue(v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'object') {
    const obj = v as { toDate?: () => Date; seconds?: number };
    if (typeof obj.toDate === 'function') return obj.toDate().toLocaleString('bn-BD');
    if (typeof obj.seconds === 'number') return new Date(obj.seconds * 1000).toLocaleString('bn-BD');
    return JSON.stringify(v);
  }
  return String(v);
}

// গুরুত্বপূর্ণ field গুলোই দেখাবে — পুরো raw object নয়
const DISPLAY_FIELDS = [
  'studentId', 'name', 'nameBangla', 'phone', 'classId', 'date', 'paymentDate',
  'paidAmount', 'totalAmount', 'amount', 'feeType', 'category', 'attendance', 'createdAt', 'createdBy',
];

function DataCard({ title, icon, data, accent }: {
  title: string; icon: React.ReactNode; data: Record<string, unknown> | null; accent: string;
}) {
  const t = useTranslations('syncConflicts');
  return (
    <div className={`flex-1 rounded-xl border p-3 ${accent}`}>
      <p className="text-xs font-semibold mb-2 flex items-center gap-1.5">{icon} {title}</p>
      {!data ? (
        <p className="text-xs text-gray-400">{t('noDataAvailable')}</p>
      ) : (
        <div className="space-y-1">
          {DISPLAY_FIELDS.filter(f => f in data).map(f => (
            <div key={f} className="flex justify-between text-xs gap-2">
              <span className="text-gray-500 flex-shrink-0">{f}:</span>
              <span className="text-gray-800 font-medium text-right break-all">
                {f === 'attendance' ? `${Object.keys(data[f] as object || {}).length} ${t('personsSuffix')}` : formatValue(data[f])}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function SyncConflictsPage() {
  const t = useTranslations('syncConflicts');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();

  // Role-gate audit ফিক্স — Blueprint v1.3 §৯: Conflict Resolution UI-তে
  // "Admin বেছে নেবেন কোনটা রাখবেন" — এই পেজে আগে কোনো role check ছিল না।
  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin') && !hasRole('principal')) {
      router.push('/dashboard');
    }
  }, [loading, hasRole, router]);

  const TYPE_LABELS: Record<string, string> = {
    attendance: t('typeAttendance'),
    hostel_attendance: t('typeHostelAttendance'),
    fee_collection: t('typeFeeCollection'),
    student_admit: t('typeStudentAdmit'),
    expense_entry: t('typeExpenseEntry'),
  };
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [fetching, setFetching] = useState(true);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);

  // Pagination — Blueprint R04
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [totalCount, setTotalCount] = useState(0);

  const fetchConflicts = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const statusVal = showResolved ? 'resolved' : 'pending';
      const cursor = cursors[targetPageIndex] || null;
      const baseQuery = [
        collection(db, COLLECTIONS.SYNC_CONFLICTS),
        where('madrasahId', '==', mid),
        where('status', '==', statusVal),
        orderBy('offlineCreatedAt', 'desc'),
      ] as const;
      const conflictQuery = cursor
        ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE))
        : query(...baseQuery, limit(PAGE_SIZE));

      const [snap, countSnap] = await Promise.all([
        getDocs(conflictQuery),
        getCountFromServer(query(collection(db, COLLECTIONS.SYNC_CONFLICTS), where('madrasahId', '==', mid), where('status', '==', statusVal))),
      ]);
      setConflicts(snap.docs.map(d => ({ ...(d.data() as SyncConflict), id: d.id })));
      setTotalCount(countSnap.data().count);
      setHasNextPage(snap.docs.length === PAGE_SIZE);

      const lastDoc = snap.docs[snap.docs.length - 1] || null;
      setPageCursors(prev => {
        const base = targetPageIndex === 0 ? cursors : prev; // filter বদলালে cursor reset
        const next = [...base];
        next[targetPageIndex + 1] = lastDoc;
        return next;
      });
      setPageIndex(targetPageIndex);
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, showResolved, pageCursors]);

  useEffect(() => {
    fetchConflicts(0, [null]).catch(e => { console.error(e); showToast('error', t('loadFailed')); });
  }, [userData?.madrasahId, showResolved]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => hasNextPage && fetchConflicts(pageIndex + 1).catch(e => { console.error(e); showToast('error', t('loadFailed')); });
  const goToPrevPage = () => pageIndex > 0 && fetchConflicts(pageIndex - 1).catch(e => { console.error(e); showToast('error', t('loadFailed')); });

  const handleResolve = async (conflict: SyncConflict, resolution: 'keep_offline' | 'keep_server' | 'reviewed') => {
    if (!userData) return;
    setResolvingId(conflict.id);
    try {
      // Admin সরাসরি "অফলাইন ডেটা রাখুন" বেছে নিলে — এবং এই entry আগে block হয়ে থাকলে —
      // এখন স্পষ্ট Admin সিদ্ধান্তে সেটা Firestore-এ লিখে দেওয়া হবে
      if (resolution === 'keep_offline') {
        const targetDocId = conflict.serverDocId || (conflict.offlineData.docId as string | undefined);
        const writeData = {
          ...conflict.offlineData,
          madrasahId: conflict.madrasahId,
          syncedFromOffline: true,
          conflictResolvedBy: userData.id,
          updatedAt: serverTimestamp(),
        };
        if (targetDocId) {
          await setDoc(doc(db, conflict.collectionPath, targetDocId), writeData, { merge: true });
        }
      }

      // T38 Audit Log-এ চূড়ান্ত সিদ্ধান্ত — HARD CONSTRAINT: Conflict record কখনো Delete নয়
      await logAuditEvent({
        madrasahId: conflict.madrasahId,
        action: 'sync_conflict_resolved',
        severity: 'info',
        performedBy: userData.id,
        targetCollection: conflict.collectionPath,
        targetId: conflict.serverDocId || undefined,
        details: { conflictId: conflict.id, resolution, conflictType: conflict.type },
      });

      await updateDoc(doc(db, COLLECTIONS.SYNC_CONFLICTS, conflict.id), {
        status: 'resolved',
        resolution,
        resolvedBy: userData.id,
        resolvedAt: serverTimestamp(),
      });

      showToast('success', t('resolvedSuccess'));
      fetchConflicts();
    } catch (e) {
      console.error(e);
      showToast('error', t('resolveFailed'));
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
              <AlertTriangle size={22} className="text-amber-500" /> {t('title')}
            </h1>
            <p className="text-sm text-gray-500">{t('subtitle')}</p>
          </div>
          <div className="flex bg-gray-100 rounded-xl p-1">
            <button
              onClick={() => setShowResolved(false)}
              className={`px-4 py-2 rounded-lg text-sm font-medium ${!showResolved ? 'bg-white shadow-sm text-[#1B4F72]' : 'text-gray-500'}`}
            >
              {t('unresolved')}
            </button>
            <button
              onClick={() => setShowResolved(true)}
              className={`px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-1.5 ${showResolved ? 'bg-white shadow-sm text-[#1B4F72]' : 'text-gray-500'}`}
            >
              <History size={13} /> {t('resolved')}
            </button>
          </div>
        </div>

        {fetching && <p className="text-sm text-gray-400">{tc('loading')}</p>}

        {!fetching && conflicts.length === 0 && (
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-10 text-center">
            <Check size={32} className="mx-auto text-green-500 mb-2" />
            <p className="text-sm text-gray-500">
              {showResolved ? t('noResolvedYet') : t('noUnresolvedConflicts')}
            </p>
          </div>
        )}

        <div className="space-y-4">
          {conflicts.map(c => (
            <div key={c.id} className="bg-white rounded-xl border border-amber-100 shadow-sm p-4">
              <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-50 text-amber-700">
                  {TYPE_LABELS[c.type] || c.type}
                </span>
                <span className="text-xs text-gray-400">
                  {t('offlineEntryTimeLabel', { time: new Date(c.offlineCreatedAt).toLocaleString('bn-BD') })}
                </span>
              </div>
              <p className="text-sm text-gray-700 mb-3">{c.reason}</p>

              <div className="flex flex-col sm:flex-row gap-3 mb-4">
                <DataCard
                  title={t('offlineDataTitle')}
                  icon={<Smartphone size={13} />}
                  data={c.offlineData}
                  accent="bg-blue-50 border-blue-100"
                />
                <DataCard
                  title={t('onlineDataTitle')}
                  icon={<Cloud size={13} />}
                  data={c.serverData}
                  accent="bg-gray-50 border-gray-100"
                />
              </div>

              {c.status === 'pending' ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    disabled={resolvingId === c.id}
                    onClick={() => handleResolve(c, 'keep_server')}
                    className="px-3 py-1.5 border border-gray-300 rounded-lg text-xs font-medium hover:bg-gray-50 disabled:opacity-50"
                  >
                    {t('keepServerData')}
                  </button>
                  <button
                    disabled={resolvingId === c.id}
                    onClick={() => handleResolve(c, 'keep_offline')}
                    className="px-3 py-1.5 border border-gray-300 rounded-lg text-xs font-medium hover:bg-gray-50 disabled:opacity-50"
                  >
                    {t('keepOfflineData')}
                  </button>
                  <button
                    disabled={resolvingId === c.id}
                    onClick={() => handleResolve(c, 'reviewed')}
                    className="px-3 py-1.5 bg-[#1B4F72] text-white rounded-lg text-xs font-semibold hover:bg-[#154066] disabled:opacity-50"
                  >
                    {resolvingId === c.id ? tc('saving') : t('reviewedBothOk')}
                  </button>
                </div>
              ) : (
                <p className="text-xs text-green-600 flex items-center gap-1"><Check size={13} /> {t('resolutionComplete')}</p>
              )}
            </div>
          ))}
        </div>

        {/* Pagination — Blueprint R04 */}
        {conflicts.length > 0 && (
          <div className="flex items-center justify-between mt-4 text-sm">
            <span className="text-gray-500">{t('pageInfo', { page: pageIndex + 1, count: conflicts.length, total: totalCount })}</span>
            <div className="flex gap-2">
              <button onClick={goToPrevPage} disabled={pageIndex === 0 || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                <ChevronLeft size={14} /> {tc('previous')}
              </button>
              <button onClick={goToNextPage} disabled={!hasNextPage || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                {tc('next')} <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
