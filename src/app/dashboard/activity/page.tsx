'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import {
  collection, query, where, orderBy, limit, startAfter, getDocs,
  QueryDocumentSnapshot, DocumentData, Timestamp, QueryConstraint,
} from 'firebase/firestore';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { ArrowLeft, History, Clock } from 'lucide-react';

// Blueprint Supplement v1.2 §৬.২[O] — Activity Log (User নিজে দেখতে পারবেন)
// /settings/activity → নিজের শেষ ১০০টি action
//
// নোট: audit_logs (T38) collection Blueprint v1.0 §৩.১০ Permission Matrix
// অনুযায়ী ইতিমধ্যে "same madrasah-এর যেকোনো authenticated user" পড়তে
// পারেন (firestore.rules দেখুন — token.madrasahId মিলে গেলেই read allowed)।
// তাই এই পেজের জন্য নতুন কোনো Security Rule লাগেনি — শুধু client-side
// `performedBy == নিজের uid` filter করে "নিজের" action-গুলো আলাদা করা হয়েছে।

const PAGE_SIZE = 50;

interface LogRow {
  id: string;
  action: string;
  targetCollection?: string | null;
  targetId?: string | null;
  createdAt?: Timestamp;
}

function formatAction(action: string): string {
  // 'student_created' → 'Student Created' style fallback যখন নির্দিষ্ট অনুবাদ নেই
  return action.replace(/_/g, ' ');
}

export default function ActivityLogPage() {
  const { userData } = useAuth();
  const t = useTranslations('activityLog');

  const [rows, setRows] = useState<LogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const fetchedRef = useRef(false);

  const fetchPage = useCallback(async (after?: QueryDocumentSnapshot<DocumentData>) => {
    if (!userData?.madrasahId || !userData.id) return;
    const constraints: QueryConstraint[] = [
      where('madrasahId', '==', userData.madrasahId),
      where('performedBy', '==', userData.id),
      orderBy('createdAt', 'desc'),
      limit(PAGE_SIZE),
    ];
    if (after) constraints.push(startAfter(after));
    const snap = await getDocs(query(collection(db, COLLECTIONS.AUDIT_LOGS), ...constraints));
    const newRows = snap.docs.map(d => ({ id: d.id, ...d.data() } as LogRow));
    setRows(prev => after ? [...prev, ...newRows] : newRows);
    setCursor(snap.docs[snap.docs.length - 1] || null);
    setHasMore(snap.docs.length === PAGE_SIZE);
  }, [userData]);

  useEffect(() => {
    if (userData?.id && !fetchedRef.current) {
      fetchedRef.current = true;
      fetchPage().finally(() => setLoading(false));
    }
  }, [userData?.id, fetchPage]);

  const handleLoadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      await fetchPage(cursor);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/profile" className="p-2 rounded-lg hover:bg-gray-100 text-gray-500">
            <ArrowLeft size={20} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
              <History size={20} /> {t('title')}
            </h1>
            <p className="text-sm text-gray-500">{t('subtitle')}</p>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-gray-100 divide-y divide-gray-50">
          {loading ? (
            <div className="p-6 space-y-3">
              {[...Array(5)].map((_, i) => <div key={i} className="h-10 skeleton rounded" />)}
            </div>
          ) : rows.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-10">{t('empty')}</p>
          ) : (
            rows.map(row => (
              <div key={row.id} className="flex items-start gap-3 px-4 py-3">
                <Clock size={16} className="text-gray-300 mt-0.5 flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm text-gray-800 capitalize">{formatAction(row.action)}</p>
                  {row.targetCollection && (
                    <p className="text-xs text-gray-400">{row.targetCollection}{row.targetId ? ` · ${row.targetId}` : ''}</p>
                  )}
                  {row.createdAt && (
                    <p className="text-xs text-gray-400 mt-0.5">
                      {row.createdAt.toDate().toLocaleString('bn-BD')}
                    </p>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {!loading && hasMore && rows.length > 0 && (
          <div className="text-center">
            <button
              onClick={handleLoadMore}
              disabled={loadingMore}
              className="px-4 py-2 text-sm text-[#1B4F72] border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-60"
            >
              {loadingMore ? t('loading') : t('loadMore')}
            </button>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
