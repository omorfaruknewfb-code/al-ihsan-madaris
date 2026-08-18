'use client';

// M10 — Promotion & Fareegeen Main Page
// Blueprint v1.0 M10

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, query, where, getCountFromServer,
  type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { EmptyState } from '@/components/ui/EmptyState';
import { ArrowRightCircle, GraduationCap, History, Users, ChevronLeft, ChevronRight } from 'lucide-react';
import { getPromotionRecords, getFareegeenStudents } from '@/services/promotion.service';
import type { PromotionRecord } from '@/types/promotion.types';
import { FAREEGEEN_STATUS_OPTIONS } from '@/constants/collections';

import { SkeletonList } from '@/components/ui/Skeleton';
// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page, cursor-based
const PAGE_SIZE = 50;

interface FareegeenStudent {
  id: string;
  studentId?: string;
  nameBangla?: string;
  name?: string;
  currentClassName?: string;
  fareegeenStatus?: string;
  fareegeenDate?: { toDate: () => Date } | null;
}

export default function PromotionPage() {
  const t = useTranslations('promotion');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();

  const [records, setRecords] = useState<PromotionRecord[]>([]);
  const [fareegeen, setFareegeen] = useState<FareegeenStudent[]>([]);
  const [fetching, setFetching] = useState(true);
  const [tab, setTab] = useState<'history' | 'fareegeen'>('history');

  // Stat totals — server-side aggregate, বাউন্ডেড নয় এমন প্রকৃত count (paginated array.length নয়)
  const [totalPromotions, setTotalPromotions] = useState(0);
  const [totalFareegeen, setTotalFareegeen] = useState(0);
  const [higherEducationCount, setHigherEducationCount] = useState(0);

  // Pagination — history tab (promotion_records)
  const [recordCursors, setRecordCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [recordPageIndex, setRecordPageIndex] = useState(0);
  const [recordHasNext, setRecordHasNext] = useState(false);

  // Pagination — fareegeen tab (students, status='inactive')
  const [fareCursors, setFareCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [farePageIndex, setFarePageIndex] = useState(0);
  const [fareHasNext, setFareHasNext] = useState(false);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin', 'principal', 'auditor')) router.push('/dashboard');
  }, [loading, hasRole, router]);

  const fetchRecordsPage = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = recordCursors) => {
    if (!userData?.madrasahId) return;
    const cursor = cursors[targetPageIndex] || null;
    try {
      const { records: recs, lastDoc } = await getPromotionRecords(userData.madrasahId, PAGE_SIZE, cursor);
      setRecords(recs);
      setRecordHasNext(recs.length === PAGE_SIZE);
      setRecordCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
      setRecordPageIndex(targetPageIndex);
    } finally { /* no-op */ }
  }, [userData, recordCursors]);

  const fetchFareegeenPage = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = fareCursors) => {
    if (!userData?.madrasahId) return;
    const cursor = cursors[targetPageIndex] || null;
    try {
      const { students: far, lastDoc } = await getFareegeenStudents(userData.madrasahId, PAGE_SIZE, cursor);
      setFareegeen(far);
      setFareHasNext(far.length === PAGE_SIZE);
      setFareCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
      setFarePageIndex(targetPageIndex);
    } finally { /* no-op */ }
  }, [userData, fareCursors]);

  const fetchCounts = useCallback(async () => {
    if (!userData?.madrasahId) return;
    const mid = userData.madrasahId;
    try {
      const [promoCountSnap, fareCountSnap, higherEduCountSnap] = await Promise.all([
        getCountFromServer(query(collection(db, COLLECTIONS.PROMOTION_RECORDS), where('madrasahId', '==', mid), where('status', '==', 'active'))),
        getCountFromServer(query(collection(db, COLLECTIONS.STUDENTS), where('madrasahId', '==', mid), where('status', '==', 'inactive'))),
        getCountFromServer(query(collection(db, COLLECTIONS.STUDENTS), where('madrasahId', '==', mid), where('status', '==', 'inactive'), where('fareegeenStatus', '==', 'higher_education'))),
      ]);
      setTotalPromotions(promoCountSnap.data().count);
      setTotalFareegeen(fareCountSnap.data().count);
      setHigherEducationCount(higherEduCountSnap.data().count);
    } finally { /* no-op */ }
  }, [userData]);

  useEffect(() => {
    if (!userData?.madrasahId) return;
    Promise.all([
      fetchRecordsPage(0, [null]).catch(() => showToast('error', t('loadError'))),
      fetchFareegeenPage(0, [null]).catch(() => showToast('error', t('loadError'))),
      fetchCounts().catch(() => { /* stat cards are non-critical — silently skip on failure */ }),
    ])
      .finally(() => setFetching(false));
  }, [userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToRecordNext = () => recordHasNext && fetchRecordsPage(recordPageIndex + 1, recordCursors).catch(() => showToast('error', t('loadError')));
  const goToRecordPrev = () => recordPageIndex > 0 && fetchRecordsPage(recordPageIndex - 1, recordCursors).catch(() => showToast('error', t('loadError')));
  const goToFareNext = () => fareHasNext && fetchFareegeenPage(farePageIndex + 1, fareCursors).catch(() => showToast('error', t('loadError')));
  const goToFarePrev = () => farePageIndex > 0 && fetchFareegeenPage(farePageIndex - 1, fareCursors).catch(() => showToast('error', t('loadError')));

  const getFareegeenLabel = (v: string) => FAREEGEEN_STATUS_OPTIONS.find(o => o.value === v)?.labelBn || v;

  const canPromote = hasRole('madrasa_admin', 'principal');

  if (loading || fetching) return (
    <DashboardLayout>
      <div className="space-y-4"><SkeletonList count={5} height="h-14" rounded="rounded-xl" /></div>
    </DashboardLayout>
  );

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1>
            <p className="text-sm text-gray-500 mt-1">{t('subtitle')}</p>
          </div>
          {canPromote && (
            <Link href="/dashboard/madrasa-admin/promotion/wizard"
              className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066]">
              <ArrowRightCircle size={16} /> {t('newPromotion')}
            </Link>
          )}
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { icon: <History size={18} className="text-blue-600" />,   bg: 'bg-blue-50',   label: t('statTotalPromotions'), value: totalPromotions },
            { icon: <Users size={18} className="text-green-600" />,    bg: 'bg-green-50',  label: t('statTotalFareegeen'),  value: totalFareegeen },
            { icon: <GraduationCap size={18} className="text-purple-600" />, bg: 'bg-purple-50', label: t('statHigherEducation'), value: higherEducationCount },
            { icon: <ArrowRightCircle size={18} className="text-orange-600" />, bg: 'bg-orange-50', label: t('statLatest'),
              value: records[0] ? (records[0].promotedAt ? new Date(records[0].promotedAt.toDate()).toLocaleDateString('bn-BD') : '—') : '—' },
          ].map(s => (
            <div key={s.label} className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
              <div className="flex items-center gap-3">
                <div className={`w-9 h-9 ${s.bg} rounded-lg flex items-center justify-center`}>{s.icon}</div>
                <div><p className="text-xs text-gray-500">{s.label}</p><p className="text-xl font-bold text-gray-900">{s.value}</p></div>
              </div>
            </div>
          ))}
        </div>

        {/* Tabs */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100">
          <div className="flex border-b border-gray-100">
            {[{ key: 'history', label: t('tabHistory') }, { key: 'fareegeen', label: t('tabFareegeen') }].map(tabItem => (
              <button key={tabItem.key} onClick={() => setTab(tabItem.key as 'history' | 'fareegeen')}
                className={`px-5 py-3 text-sm font-medium border-b-2 transition-colors ${
                  tab === tabItem.key ? 'border-[#1B4F72] text-[#1B4F72]' : 'border-transparent text-gray-500 hover:text-gray-700'
                }`}>
                {tabItem.label}
              </button>
            ))}
          </div>

          <div className="p-4">
            {tab === 'history' ? (
              records.length === 0 ? (
                <EmptyState
                  icon={ArrowRightCircle}
                  title={t('noPromotionsYet')}
                  action={canPromote ? { label: t('startFirstPromotion'), href: '/dashboard/madrasa-admin/promotion/wizard' } : undefined}
                />
              ) : (
                <>
                <div className="table-wrapper overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-gray-50 border-b border-gray-100">
                        {[t('colFrom'), t('colTo'), t('colTotal'), t('colPromoted'), t('colHeldBack'), t('colFareegeen'), t('colApprovedBy'), t('colDate')].map((h, i) => (
                          <th key={h} className={`text-left px-4 py-3 font-semibold text-gray-700 ${i === 0 ? 'sticky left-0 z-10 bg-gray-50' : ''}`}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {records.map(r => (
                        <tr key={r.id} className="hover:bg-gray-50 group">
                          <td className="px-4 py-3 text-gray-700 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{r.fromAcademicYearName}</td>
                          <td className="px-4 py-3 text-gray-700">{r.toAcademicYearName}</td>
                          <td className="px-4 py-3 font-semibold">{r.totalStudents}</td>
                          <td className="px-4 py-3 text-green-700 font-semibold">{r.promotedCount}</td>
                          <td className="px-4 py-3 text-orange-700 font-semibold">{r.heldBackCount}</td>
                          <td className="px-4 py-3 text-purple-700 font-semibold">{r.fareegeenCount}</td>
                          <td className="px-4 py-3 text-gray-600">{r.approvedByName}</td>
                          <td className="px-4 py-3 text-gray-500">
                            {r.promotedAt ? new Date(r.promotedAt.toDate()).toLocaleDateString('bn-BD') : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {/* Pagination — Blueprint R04 */}
                <div className="flex items-center justify-between px-1 py-3 text-sm">
                  <span className="text-gray-500">{t('pageShowingCount', { page: recordPageIndex + 1, shown: records.length, total: totalPromotions })}</span>
                  <div className="flex items-center gap-2">
                    <button onClick={goToRecordPrev} disabled={recordPageIndex === 0} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                      <ChevronLeft size={14} /> {tc('previous')}
                    </button>
                    <button onClick={goToRecordNext} disabled={!recordHasNext} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                      {tc('next')} <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
                </>
              )
            ) : (
              fareegeen.length === 0 ? (
                <EmptyState icon={GraduationCap} title={t('noFareegeenYet')} />
              ) : (
                <>
                <div className="table-wrapper overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-gray-50 border-b border-gray-100">
                        {['ID', t('colName'), t('colClass'), t('colStatus'), t('colDate')].map((h, i) => (
                          <th key={h} className={`text-left px-4 py-3 font-semibold text-gray-700 ${i === 0 ? 'sticky left-0 z-10 bg-gray-50' : ''}`}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {fareegeen.map(s => (
                        <tr key={s.id} className="hover:bg-gray-50 group">
                          <td className="px-4 py-3 font-mono text-[#1B4F72] sticky left-0 z-10 bg-white group-hover:bg-gray-50">{s.studentId || s.id}</td>
                          <td className="px-4 py-3 font-medium text-gray-900">{s.nameBangla || s.name}</td>
                          <td className="px-4 py-3 text-gray-600">{s.currentClassName}</td>
                          <td className="px-4 py-3">
                            <span className="px-2 py-0.5 bg-purple-50 text-purple-700 rounded-full text-xs">
                              {getFareegeenLabel(s.fareegeenStatus || '')}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-gray-500">
                            {s.fareegeenDate?.toDate ? new Date(s.fareegeenDate.toDate()).toLocaleDateString('bn-BD') : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {/* Pagination — Blueprint R04 */}
                <div className="flex items-center justify-between px-1 py-3 text-sm">
                  <span className="text-gray-500">{t('pageShowingCount', { page: farePageIndex + 1, shown: fareegeen.length, total: totalFareegeen })}</span>
                  <div className="flex items-center gap-2">
                    <button onClick={goToFarePrev} disabled={farePageIndex === 0} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                      <ChevronLeft size={14} /> {tc('previous')}
                    </button>
                    <button onClick={goToFareNext} disabled={!fareHasNext} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                      {tc('next')} <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
                </>
              )
            )}
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
