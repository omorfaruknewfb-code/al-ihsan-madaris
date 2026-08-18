'use client';

// Blueprint v1.0 M11 (Fee Collection — Cash Closing অংশ) / T29 cash_closings
// v1.0 R08 নীতির অনুরূপ ধরনে: Cash Closing-এর পরে Entry Lock নেই (§M11), কিন্তু
// ক্লোজিং document নিজেই immutable — একবার তৈরি হলে edit UI নেই, শুধু Super Admin
// প্রয়োজনে delete করতে পারবেন (firestore.rules)।
//
// Expected Cash হিসাব: শুধু paymentMethod='cash' entries — কারণ এটি physical
// cash counter-এর সাথে মেলানোর ফিচার, bKash/Nagad/Bank সেখানে থাকার কথা না।

import { useState, useEffect, useCallback, Suspense } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  collection, getDocs, doc, runTransaction, query, where, orderBy, limit, startAfter, serverTimestamp,
  type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { logAuditEvent } from '@/lib/auditLog';
import { useTranslations } from 'next-intl';
import { getAggregateSum } from '@/lib/stats';
import { COLLECTIONS } from '@/constants/collections';
import { Calculator, CheckCircle2, AlertTriangle, Printer, ChevronLeft, ChevronRight, Wallet } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

const PAGE_SIZE = 50;

interface CashClosing {
  id?: string;
  madrasahId: string;
  date: string;
  cashIncomeTotal: number;
  cashExpenseTotal: number;
  expectedAmount: number;
  actualAmount: number;
  difference: number;
  mismatchReason?: string;
  note?: string;
  closedBy: string;
  closedByName: string;
  closedByRole: string;
  status: string;
  createdAt?: unknown;
}

function todayStr() {
  return new Date().toISOString().split('T')[0];
}

function CashClosingPageInner() {
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const t = useTranslations('accounts.cashClosingPage');
  const tc = useTranslations('common');

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin') && !hasRole('principal') && !hasRole('accountant') && !hasRole('auditor')) {
      router.push('/dashboard');
    }
  }, [loading, hasRole, router]);

  // Accountant/Admin/Principal — closing তৈরি করতে পারবেন (firestore.rules-এর সাথে সামঞ্জস্যপূর্ণ)
  const canClose = hasRole('madrasa_admin') || hasRole('principal') || hasRole('accountant');

  // R23 দৈনিক আয়-ব্যয় রিপোর্ট থেকে ?date=YYYY-MM-DD দিয়ে সরাসরি নির্দিষ্ট তারিখে আসার সুবিধা —
  // lazy initializer দিয়ে প্রথম render-এই পড়া হয়, effect+setState লাগে না
  const [selectedDate, setSelectedDate] = useState(() => {
    const dateParam = searchParams.get('date');
    if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) && dateParam <= todayStr()) return dateParam;
    return todayStr();
  });
  const [calculating, setCalculating] = useState(true);
  const [calculated, setCalculated] = useState(false);
  const [alreadyClosed, setAlreadyClosed] = useState(false);
  const [cashIncomeTotal, setCashIncomeTotal] = useState(0);
  const [cashExpenseTotal, setCashExpenseTotal] = useState(0);
  const [actualAmount, setActualAmount] = useState('');
  const [mismatchReason, setMismatchReason] = useState('');
  const [note, setNote] = useState('');
  const [closing, setClosing] = useState(true);

  // History — cursor-based pagination (Blueprint R04)
  const [history, setHistory] = useState<CashClosing[]>([]);
  const [fetchingHistory, setFetchingHistory] = useState(true);
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);

  const [printTarget, setPrintTarget] = useState<CashClosing | null>(null);

  const expectedAmount = cashIncomeTotal - cashExpenseTotal;
  const difference = calculated ? (parseFloat(actualAmount) || 0) - expectedAmount : 0;
  const isMismatch = calculated && actualAmount !== '' && difference !== 0;

  const fetchHistory = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const baseQuery = [
        collection(db, COLLECTIONS.CASH_CLOSINGS),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
        orderBy('date', 'desc'),
      ] as const;
      const q = cursor ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE)) : query(...baseQuery, limit(PAGE_SIZE));
      const snap = await getDocs(q);
      setHistory(snap.docs.map(d => ({ id: d.id, ...d.data() })) as CashClosing[]);
      setHasNextPage(snap.docs.length === PAGE_SIZE);
      const lastDoc = snap.docs[snap.docs.length - 1] || null;
      setPageCursors(prev => {
        const next = [...prev];
        next[targetPageIndex + 1] = lastDoc;
        return next;
      });
      setPageIndex(targetPageIndex);
    } finally {
      setFetchingHistory(false);
    }
  }, [userData?.madrasahId, pageCursors]);

  useEffect(() => {
    if (userData?.madrasahId) fetchHistory(0, [null]).catch(e => { console.error(e); showToast('error', t('closeFailed')); });
  }, [userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => hasNextPage && fetchHistory(pageIndex + 1, pageCursors).catch(e => { console.error(e); showToast('error', t('closeFailed')); });
  const goToPrevPage = () => pageIndex > 0 && fetchHistory(pageIndex - 1, pageCursors).catch(e => { console.error(e); showToast('error', t('closeFailed')); });

  // তারিখ বদলালে আগের হিসাব রিসেট — effect নয়, render-এর সময়ই adjust করা হয়
  // (React-এর প্রস্তাবিত "adjusting state when a prop changes" pattern)
  const [prevSelectedDate, setPrevSelectedDate] = useState(selectedDate);
  if (selectedDate !== prevSelectedDate) {
    setPrevSelectedDate(selectedDate);
    setCalculated(false);
    setAlreadyClosed(false);
    setActualAmount('');
    setMismatchReason('');
    setNote('');
  }

  const handleCalculate = async () => {
    if (!userData?.madrasahId) return;
    if (selectedDate > todayStr()) {
      showToast('error', t('futureDateBlocked'));
      return;
    }
    try {
      const mid = userData.madrasahId;

      // একই তারিখে duplicate closing block (Blueprint M11)
      const dupSnap = await getDocs(query(
        collection(db, COLLECTIONS.CASH_CLOSINGS),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
        where('date', '==', selectedDate),
        limit(1)
      ));
      if (!dupSnap.empty) {
        setAlreadyClosed(true);
        setCalculated(false);
        showToast('error', t('alreadyClosed'));
        return;
      }
      setAlreadyClosed(false);

      // সেদিনের নগদ (cash) আয়/ব্যয় — Server-side Aggregation (stats.ts)
      const [incAgg, expAgg] = await Promise.all([
        getAggregateSum(db, COLLECTIONS.ACCOUNTS_INCOME, mid, 'amount', [
          where('date', '==', selectedDate),
          where('paymentMethod', '==', 'cash'),
        ]),
        getAggregateSum(db, COLLECTIONS.ACCOUNTS_EXPENSE, mid, 'amount', [
          where('date', '==', selectedDate),
          where('paymentMethod', '==', 'cash'),
        ]),
      ]);
      setCashIncomeTotal(incAgg.total);
      setCashExpenseTotal(expAgg.total);
      setCalculated(true);
    } catch (e) {
      console.error(e);
      showToast('error', t('closeFailed'));
    } finally {
      setCalculating(false);
    }
  };

  const handleClose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.madrasahId || !calculated || alreadyClosed) return;
    const actual = parseFloat(actualAmount);
    if (Number.isNaN(actual)) { showToast('error', t('actualAmountPlaceholder')); return; }
    const diff = actual - expectedAmount;
    if (diff !== 0 && !mismatchReason.trim()) {
      showToast('error', t('mismatchReasonRequired'));
      return;
    }
    try {
      // Race-condition ফিক্স — Deterministic Document ID + Transaction দিয়ে
      // duplicate-check ও create একসাথে atomically করা হচ্ছে (আগে ছিল query-then-write,
      // যেখানে দুইজন Accountant একসাথে Close করলে দুটো active closing তৈরি হতে পারতো)
      const closingRef = doc(db, COLLECTIONS.CASH_CLOSINGS, `CASH_${userData.madrasahId}_${selectedDate}`);

      const docData: Omit<CashClosing, 'id'> = {
        madrasahId: userData.madrasahId,
        date: selectedDate,
        cashIncomeTotal,
        cashExpenseTotal,
        expectedAmount,
        actualAmount: actual,
        difference: diff,
        mismatchReason: diff !== 0 ? mismatchReason.trim() : '',
        note: note.trim(),
        closedBy: userData.id,
        closedByName: userData.name,
        closedByRole: userData.role,
        status: 'active',
      };

      await runTransaction(db, async (transaction) => {
        const existing = await transaction.get(closingRef);
        if (existing.exists() && existing.data()?.status === 'active') {
          throw new Error('ALREADY_CLOSED');
        }
        transaction.set(closingRef, {
          ...docData,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdBy: userData.id,
          updatedBy: userData.id,
        });
      });

      await logAuditEvent({
        madrasahId: userData.madrasahId,
        action: 'cash_closing_created',
        severity: diff !== 0 ? 'warning' : 'info',
        performedBy: userData.id,
        targetCollection: COLLECTIONS.CASH_CLOSINGS,
        details: { date: selectedDate, expectedAmount, actualAmount: actual, difference: diff, mismatchReason: mismatchReason.trim() || null },
      });

      showToast('success', t('closeSuccess'));
      setCalculated(false);
      setActualAmount('');
      setMismatchReason('');
      setNote('');
      fetchHistory(0, [null]);
    } catch (e) {
      if (e instanceof Error && e.message === 'ALREADY_CLOSED') {
        setAlreadyClosed(true);
        showToast('error', t('alreadyClosed'));
      } else {
        console.error(e);
        showToast('error', t('closeFailed'));
      }
    } finally {
      setClosing(false);
    }
  };

  const handlePrint = (item: CashClosing) => {
    setPrintTarget(item);
    setTimeout(() => window.print(), 150);
  };

  if (loading) return <DashboardLayout><div className="space-y-4">{[...Array(4)].map((_, i) => <div key={i} className="h-14 skeleton rounded-xl" />)}</div></DashboardLayout>;

  return (
    <DashboardLayout>
      <div className="no-print space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1>
            <p className="text-sm text-gray-500 mt-1">{t('subtitle')}</p>
          </div>
        </div>

        {/* Calculation Panel */}
        {canClose && (
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 space-y-4">
            <div className="flex items-end gap-3 flex-wrap">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('selectDate')}</label>
                <input type="date" max={todayStr()} value={selectedDate} onChange={e => setSelectedDate(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
              </div>
              <button onClick={handleCalculate} disabled={calculating} className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066] disabled:opacity-50">
                <Calculator size={16} /> {calculating ? t('calculating') : t('calculate')}
              </button>
            </div>

            {alreadyClosed && (
              <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm">
                <AlertTriangle size={16} /> {t('alreadyClosed')}
              </div>
            )}

            {calculated && !alreadyClosed && (
              <form onSubmit={handleClose} className="space-y-4 pt-2 border-t border-gray-100">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-green-50 rounded-lg p-3">
                    <p className="text-xs text-gray-500">{t('cashIncomeToday')}</p>
                    <p className="text-lg font-bold text-green-700">৳{cashIncomeTotal.toLocaleString()}</p>
                  </div>
                  <div className="bg-red-50 rounded-lg p-3">
                    <p className="text-xs text-gray-500">{t('cashExpenseToday')}</p>
                    <p className="text-lg font-bold text-red-700">৳{cashExpenseTotal.toLocaleString()}</p>
                  </div>
                  <div className="bg-blue-50 rounded-lg p-3">
                    <p className="text-xs text-gray-500">{t('expectedAmount')}</p>
                    <p className="text-lg font-bold text-blue-700">৳{expectedAmount.toLocaleString()}</p>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('actualAmount')} *</label>
                  <input type="number" required min="0" step="0.01" value={actualAmount} onChange={e => setActualAmount(e.target.value)} placeholder={t('actualAmountPlaceholder')} className="w-full sm:w-64 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>

                {actualAmount !== '' && (
                  <div className={`flex items-center gap-2 rounded-lg px-4 py-3 text-sm font-medium ${isMismatch ? 'bg-orange-50 border border-orange-200 text-orange-700' : 'bg-green-50 border border-green-200 text-green-700'}`}>
                    {isMismatch ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
                    {t('difference')}: ৳{Math.abs(difference).toLocaleString()} {isMismatch ? `(${t('mismatch')})` : `(${t('matched')})`}
                  </div>
                )}

                {isMismatch && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('mismatchReason')}</label>
                    <textarea required value={mismatchReason} onChange={e => setMismatchReason(e.target.value)} rows={2} placeholder={t('mismatchReasonPlaceholder')} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F39C12]/30 focus:border-[#F39C12]" />
                  </div>
                )}

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('note')}</label>
                  <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>

                <button type="submit" disabled={closing || actualAmount === ''} className="flex items-center gap-2 bg-[#1B4F72] text-white px-5 py-2.5 rounded-lg text-sm font-medium hover:bg-[#154066] disabled:opacity-50">
                  <Wallet size={16} /> {closing ? t('closing') : t('closeButton')}
                </button>
              </form>
            )}
          </div>
        )}

        {/* History */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="px-5 py-3 border-b border-gray-100"><h2 className="text-base font-semibold text-gray-900">{t('historyTitle')}</h2></div>
          <div className="table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-100">
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">{tc('date')}</th>
                  <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('expectedAmount')}</th>
                  <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('actualAmount')}</th>
                  <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('difference')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('closedBy')}</th>
                  <th className="text-center px-4 py-3 font-semibold text-gray-700">{tc('actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {fetchingHistory ? (
                  <tr><td colSpan={6} className="text-center py-8 text-gray-400">{tc('loading')}</td></tr>
                ) : history.length === 0 ? (
                  <tr><td colSpan={6}><EmptyState icon={Wallet} title={t('noHistory')} compact /></td></tr>
                ) : history.map(item => (
                  <tr key={item.id} className="hover:bg-gray-50 group">
                    <td className="px-4 py-3 text-gray-700 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{item.date}</td>
                    <td className="px-4 py-3 text-right text-gray-700">৳{item.expectedAmount.toLocaleString()}</td>
                    <td className="px-4 py-3 text-right text-gray-700">৳{item.actualAmount.toLocaleString()}</td>
                    <td className={`px-4 py-3 text-right font-semibold ${item.difference === 0 ? 'text-green-700' : 'text-orange-600'}`}>
                      {item.difference === 0 ? t('matched') : `৳${Math.abs(item.difference).toLocaleString()}`}
                    </td>
                    <td className="px-4 py-3 text-gray-600 hidden sm:table-cell">{item.closedByName}</td>
                    <td className="px-4 py-3 text-center">
                      <button onClick={() => handlePrint(item)} className="text-xs text-[#1B4F72] hover:text-[#154066] font-medium inline-flex items-center gap-1">
                        <Printer size={12} /> {t('printClosing')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 text-sm">
            <span className="text-gray-500">{tc('page')} {pageIndex + 1}</span>
            <div className="flex items-center gap-2">
              <button onClick={goToPrevPage} disabled={pageIndex === 0 || fetchingHistory} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                <ChevronLeft size={14} /> {tc('previous')}
              </button>
              <button onClick={goToNextPage} disabled={!hasNextPage || fetchingHistory} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                {tc('next')} <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Print View — শুধু নির্বাচিত একটি Closing-এর জন্য, screen-এ hidden, print-এ visible (v1.1 §২.৮) */}
      {printTarget && (
        <div className="hidden print-header px-6">
          <div className="text-center mb-6">
            <h2 className="text-xl font-bold">{t('brandFallback')}</h2>
            <p className="text-base">{t('printTitle')}</p>
            <p className="text-sm">{t('printDate')}: {new Date().toLocaleDateString('bn-BD')}</p>
          </div>
          <table className="w-full text-sm border-collapse mb-6">
            <tbody>
              <tr className="border-b"><td className="py-2 font-medium">{tc('date')}</td><td className="py-2 text-right">{printTarget.date}</td></tr>
              <tr className="border-b"><td className="py-2 font-medium">{t('cashIncomeToday')}</td><td className="py-2 text-right">৳{printTarget.cashIncomeTotal.toLocaleString()}</td></tr>
              <tr className="border-b"><td className="py-2 font-medium">{t('cashExpenseToday')}</td><td className="py-2 text-right">৳{printTarget.cashExpenseTotal.toLocaleString()}</td></tr>
              <tr className="border-b"><td className="py-2 font-medium">{t('expectedAmount')}</td><td className="py-2 text-right">৳{printTarget.expectedAmount.toLocaleString()}</td></tr>
              <tr className="border-b"><td className="py-2 font-medium">{t('actualAmount')}</td><td className="py-2 text-right">৳{printTarget.actualAmount.toLocaleString()}</td></tr>
              <tr className="border-b"><td className="py-2 font-medium">{t('difference')}</td><td className="py-2 text-right">৳{Math.abs(printTarget.difference).toLocaleString()} {printTarget.difference === 0 ? `(${t('matched')})` : `(${t('mismatch')})`}</td></tr>
              {printTarget.mismatchReason && (
                <tr className="border-b"><td className="py-2 font-medium">{t('mismatchReason')}</td><td className="py-2 text-right">{printTarget.mismatchReason}</td></tr>
              )}
              {printTarget.note && (
                <tr className="border-b"><td className="py-2 font-medium">{t('note')}</td><td className="py-2 text-right">{printTarget.note}</td></tr>
              )}
              <tr><td className="py-2 font-medium">{t('closedBy')}</td><td className="py-2 text-right">{printTarget.closedByName}</td></tr>
            </tbody>
          </table>
          <div className="grid grid-cols-2 gap-8 mt-16 text-sm">
            <div className="text-center border-t border-gray-400 pt-2">{t('signature')}</div>
            <div className="text-center border-t border-gray-400 pt-2">{t('approverSignature')}</div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}

export default function CashClosingPage() {
  return (
    <Suspense fallback={null}>
      <CashClosingPageInner />
    </Suspense>
  );
}
