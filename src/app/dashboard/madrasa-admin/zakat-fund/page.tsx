'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, addDoc, doc, query, where, orderBy, limit, startAfter, serverTimestamp,
  runTransaction,
  type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { logAuditEvent } from '@/lib/auditLog';
import { EmptyState } from '@/components/ui/EmptyState';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { getMultipleAggregateSums } from '@/lib/stats';
import { Plus, TrendingUp, TrendingDown, Wallet, HandCoins, ChevronLeft, ChevronRight, Ban, RotateCcw } from 'lucide-react';

// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page
const PAGE_SIZE = 50;

// Blueprint M13 — যাকাত / ফিতরা / সদকা তিনটি সম্পূর্ণ আলাদা তহবিল
// Implementation: accounts_income (T27) ও accounts_expense (T28) একই collection ব্যবহার করে,
// কিন্তু fundType field দিয়ে আলাদা করা হয় (general থেকে সম্পূর্ণ পৃথক হিসাব রাখার জন্য)।
// সাধারণ হিসাব (M12, fundType ছাড়া বা 'general') এই পেজে দেখানো হয় না।

type FundType = 'zakat' | 'fitra' | 'sadakah';

const FUND_INCOME_CATEGORIES: Record<FundType, string[]> = {
  zakat: ['যাকাত আদায়', 'যাকাত অগ্রিম', 'অন্যান্য যাকাত আয়'],
  fitra: ['ফিতরা আদায়', 'অন্যান্য ফিতরা আয়'],
  sadakah: ['সদকা', 'কুরবানির চামড়া', 'মান্নত', 'অন্যান্য সদকা আয়'],
};

const FUND_EXPENSE_CATEGORIES: Record<FundType, string[]> = {
  zakat: ['এতিম সহায়তা', 'গরিব ছাত্র বৃত্তি', 'দরিদ্র পরিবার সহায়তা', 'অন্যান্য যাকাত ব্যয়'],
  fitra: ['এতিম সহায়তা', 'দরিদ্র পরিবার সহায়তা', 'অন্যান্য ফিতরা ব্যয়'],
  sadakah: ['এতিম সহায়তা', 'চিকিৎসা সহায়তা', 'দুর্যোগ সহায়তা', 'অন্যান্য সদকা ব্যয়'],
};

interface FundEntry {
  id?: string;
  type: 'income' | 'expense';
  fundType: FundType;
  amount: number;
  category: string;
  description: string;
  date: string;
  paymentMethod: string;
  voucherNumber?: string;
  madrasahId: string;
  status: string;
  createdAt: unknown;
  // Void/Reversal fields (Blueprint v1.0 R08 / M13 — HARD CONSTRAINT: Delete নিষিদ্ধ, accounts/page.tsx-এর সাথে অভিন্ন প্যাটার্ন)
  entryKind?: 'normal' | 'reversal';
  originalEntryId?: string;
  isVoided?: boolean;
  voidReason?: string;
  voidedBy?: string;
  voidedByRole?: string;
  voidedAt?: unknown;
}

// Module scope-এ রাখা — component render body-র বাইরে, যাতে react-hooks/purity
// Date.now()-কে impure call হিসেবে flag না করে
function generateVoucherNumber(prefix: string): string {
  return `${prefix.toUpperCase()}-${Date.now().toString().slice(-8)}`;
}

export default function ZakatFundPage() {
  const t = useTranslations('zakatFund');
  const tc = useTranslations('common');
  const { user, userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();

  const FUND_LABELS: Record<FundType, string> = {
    zakat: t('fundZakat'),
    fitra: t('fundFitra'),
    sadakah: t('fundSadakah'),
  };

  const [entries, setEntries] = useState<FundEntry[]>([]);
  const [fetching, setFetching] = useState(true);
  const [activeFund, setActiveFund] = useState<FundType>('zakat');
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(true);
  // 'all' — সাম্প্রতিক প্রিভিউ (pagination নেই)। 'income'/'expense' — সেই collection-এ পূর্ণ cursor pagination (R04)
  const [filterType, setFilterType] = useState<'all' | 'income' | 'expense'>('all');

  const emptyForm = {
    type: 'income' as 'income' | 'expense',
    amount: '',
    category: '',
    description: '',
    date: new Date().toISOString().split('T')[0],
    paymentMethod: 'cash',
  };
  const [formData, setFormData] = useState(emptyForm);

  const canManage = hasRole('madrasa_admin', 'principal', 'accountant');
  // Void/Reversal (Blueprint v1.0 R08 — Void শুধু Admin/Principal, Accountant নয় — accounts/page.tsx-এর সাথে অভিন্ন)
  const canVoid = hasRole('madrasa_admin') || hasRole('principal');
  const [voidTarget, setVoidTarget] = useState<FundEntry | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidPassword, setVoidPassword] = useState('');
  const [voiding, setVoiding] = useState(false);

  // Pagination — Blueprint R04
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);

  // প্রতিটি তহবিলের আয়/ব্যয় — Server-side Aggregation Query (sum), pagination-নিরপেক্ষ সঠিক টোটাল (R04)
  const [fundAgg, setFundAgg] = useState<Record<FundType, { income: number; expense: number }>>({
    zakat: { income: 0, expense: 0 },
    fitra: { income: 0, expense: 0 },
    sadakah: { income: 0, expense: 0 },
  });

  useEffect(() => {
    if (!loading && !canManage && !hasRole('auditor')) {
      router.push('/dashboard');
    }
  }, [loading, canManage, hasRole, router]);

  const [fundAggLoaded, setFundAggLoaded] = useState(false);

  const fetchAggregates = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const funds: FundType[] = ['zakat', 'fitra', 'sadakah'];
      const results = await getMultipleAggregateSums(db, funds.flatMap(f => ([
        { collectionName: 'accounts_income', madrasahId: mid, sumField: 'amount', extraConstraints: [where('fundType', '==', f)] },
        { collectionName: 'accounts_expense', madrasahId: mid, sumField: 'amount', extraConstraints: [where('fundType', '==', f)] },
      ])));
      const next = { ...fundAgg };
      funds.forEach((f, i) => {
        next[f] = { income: results[i * 2].total, expense: results[i * 2 + 1].total };
      });
      setFundAgg(next);
    } finally {
      setFundAggLoaded(true);
    }
  }, [userData, fundAgg]);

  const fetchData = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors, type: 'all' | 'income' | 'expense' = filterType, fund: FundType = activeFund) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;

      if (type === 'all') {
        const [incSnap, expSnap] = await Promise.all([
          getDocs(query(collection(db, 'accounts_income'), where('madrasahId', '==', mid), where('status', '==', 'active'), where('fundType', '==', fund), orderBy('date', 'desc'), limit(PAGE_SIZE))),
          getDocs(query(collection(db, 'accounts_expense'), where('madrasahId', '==', mid), where('status', '==', 'active'), where('fundType', '==', fund), orderBy('date', 'desc'), limit(PAGE_SIZE))),
        ]);
        const inc = incSnap.docs.map(d => ({ id: d.id, type: 'income' as const, ...d.data() }));
        const exp = expSnap.docs.map(d => ({ id: d.id, type: 'expense' as const, ...d.data() }));
        const all = [...inc, ...exp].sort((a, b) => ((b as Record<string, string>).date || '').localeCompare(((a as Record<string, string>).date || '')));
        setEntries(all as FundEntry[]);
        setHasNextPage(false);
        setPageIndex(0);
      } else {
        const collectionName = type === 'income' ? 'accounts_income' : 'accounts_expense';
        const cursor = cursors[targetPageIndex] || null;
        const baseQuery = [
          collection(db, collectionName),
          where('madrasahId', '==', mid),
          where('status', '==', 'active'),
          where('fundType', '==', fund),
          orderBy('date', 'desc'),
        ] as const;
        const q = cursor ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE)) : query(...baseQuery, limit(PAGE_SIZE));
        const snap = await getDocs(q);
        setEntries(snap.docs.map(d => ({ id: d.id, type, ...d.data() })) as FundEntry[]);
        setHasNextPage(snap.docs.length === PAGE_SIZE);
        const lastDoc = snap.docs[snap.docs.length - 1] || null;
        setPageCursors(prev => {
          const next = [...prev];
          next[targetPageIndex + 1] = lastDoc;
          return next;
        });
        setPageIndex(targetPageIndex);
      }
    } finally { setFetching(false); }
  }, [userData?.madrasahId, filterType, activeFund, pageCursors]);

  useEffect(() => {
    if (userData?.madrasahId) {
      fetchData(0, [null], filterType, activeFund).catch(e => { console.error(e); showToast('error', t('loadError')); });
      fetchAggregates().catch(e => console.error('Aggregate fetch failed', e));
    }
  }, [userData?.madrasahId, filterType, activeFund]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => hasNextPage && fetchData(pageIndex + 1, pageCursors, filterType, activeFund).catch(e => { console.error(e); showToast('error', t('loadError')); });
  const goToPrevPage = () => pageIndex > 0 && fetchData(pageIndex - 1, pageCursors, filterType, activeFund).catch(e => { console.error(e); showToast('error', t('loadError')); });
  const changeFilter = (ft: 'all' | 'income' | 'expense') => { setFilterType(ft); setPageCursors([null]); setPageIndex(0); };
  const changeFund = (f: FundType) => { setActiveFund(f); setPageCursors([null]); setPageIndex(0); };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.madrasahId) return;
    if (!formData.category) { showToast('error', t('categoryRequiredToast')); return; }
    try {
      const collectionName = formData.type === 'income' ? 'accounts_income' : 'accounts_expense';
      const voucherNumber = generateVoucherNumber(activeFund);
      await addDoc(collection(db, collectionName), {
        ...formData,
        fundType: activeFund, // ⚠️ M13 HARD RULE — তিনটি তহবিল সম্পূর্ণ আলাদা, একসাথে মেশানো নিষিদ্ধ
        amount: parseFloat(formData.amount) || 0,
        voucherNumber,
        madrasahId: userData.madrasahId,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: userData.id,
        updatedBy: userData.id,
      });
      showToast('success', t('entrySaved', { fund: FUND_LABELS[activeFund], type: formData.type === 'income' ? t('income') : t('expense') }));
      setShowForm(false);
      setFormData(emptyForm);
      fetchData(0, [null], filterType, activeFund).catch(e => console.error(e));
      fetchAggregates().catch(e => console.error(e));
    } catch (e) { console.error(e); showToast('error', t('saveFailed')); }
    finally { setSaving(false); }
  };

  // Void/Reversal — ভুল Entry Delete নয়, লাল Counter-entry তৈরি হবে (originalEntryId সহ)
  // accounts/page.tsx-এর সাথে অভিন্ন প্যাটার্ন — একই accounts_income/accounts_expense collection,
  // শুধু fundType field দিয়ে zakat/fitra/sadakah আলাদা রাখা হয় (M13 HARD RULE)
  const handleVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget?.id || !userData?.madrasahId || !user?.email) return;
    if (!voidReason.trim()) { showToast('error', t('voidReasonRequired')); return; }
    setVoiding(true);
    try {
      const credential = EmailAuthProvider.credential(user.email, voidPassword);
      await reauthenticateWithCredential(user, credential);

      const collectionName = voidTarget.type === 'income' ? 'accounts_income' : 'accounts_expense';
      const reversalVoucher = generateVoucherNumber(`${voidTarget.fundType}-rev`);
      const originalRef = doc(db, collectionName, voidTarget.id);
      const reversalRef = doc(collection(db, collectionName));

      await runTransaction(db, async (tx) => {
        const originalSnap = await tx.get(originalRef);
        if (!originalSnap.exists()) throw new Error('original-not-found');
        if (originalSnap.data()?.isVoided) throw new Error('already-voided');

        tx.set(reversalRef, {
          type: voidTarget.type,
          entryKind: 'reversal',
          originalEntryId: voidTarget.id,
          fundType: voidTarget.fundType, // ⚠️ M13 — reversal-ও একই fund-এ থাকবে, general-এ মিশবে না
          amount: -Math.abs(voidTarget.amount || 0),
          category: voidTarget.category,
          description: `${t('voidReversalDescPrefix')} ${voidReason.trim()}`,
          date: new Date().toISOString().split('T')[0],
          paymentMethod: voidTarget.paymentMethod,
          voucherNumber: reversalVoucher,
          madrasahId: userData.madrasahId,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdBy: userData.id,
          updatedBy: userData.id,
        });

        tx.update(originalRef, {
          isVoided: true,
          voidReason: voidReason.trim(),
          voidedBy: userData.id,
          voidedByRole: userData.role,
          voidedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          updatedBy: userData.id,
        });
      });

      await logAuditEvent({
        madrasahId: userData.madrasahId,
        action: 'transaction_voided',
        severity: 'warning',
        performedBy: userData.id,
        targetCollection: collectionName,
        targetId: voidTarget.id,
        details: {
          reason: voidReason.trim(),
          amount: voidTarget.amount,
          reversalVoucher,
          fundType: voidTarget.fundType,
          approvedByRole: userData.role,
        },
      });

      showToast('success', t('voidSuccess', { voucher: reversalVoucher }));
      setVoidTarget(null);
      setVoidReason('');
      setVoidPassword('');
      fetchData(0, [null], filterType, activeFund).catch(err => console.error(err));
      fetchAggregates().catch(err => console.error(err));
    } catch (err) {
      const code = (err as { code?: string })?.code;
      const msg = (err as { message?: string })?.message;
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        showToast('error', t('errorWrongPassword'));
      } else if (msg === 'already-voided') {
        showToast('error', t('errorAlreadyVoided'));
        setVoidTarget(null);
        fetchData(0, [null], filterType, activeFund).catch(err2 => console.error(err2));
      } else if (msg === 'original-not-found') {
        showToast('error', t('errorOriginalNotFound'));
        setVoidTarget(null);
        fetchData(0, [null], filterType, activeFund).catch(err2 => console.error(err2));
      } else {
        showToast('error', t('errorVoidFailed'));
      }
    } finally {
      setVoiding(false);
    }
  };

  // প্রতিটি তহবিলের আলাদা ব্যালেন্স — Server-side Aggregation থেকে (R04, pagination-নিরপেক্ষ সঠিক টোটাল)
  const fundTotals = (fund: FundType) => {
    const { income, expense } = fundAgg[fund];
    return { income, expense, balance: income - expense };
  };

  const zakatTotals = fundTotals('zakat');
  const fitraTotals = fundTotals('fitra');
  const sadakahTotals = fundTotals('sadakah');
  const combinedBalance = zakatTotals.balance + fitraTotals.balance + sadakahTotals.balance;

  const activeEntries = entries; // ইতিমধ্যে activeFund + filterType অনুযায়ী query-তে filter হয়েছে
  const activeTotals = fundTotals(activeFund);

  if (loading || fetching) return (
    <DashboardLayout>
      <div className="space-y-4">{[...Array(5)].map((_, i) => <div key={i} className="h-14 skeleton rounded-xl" />)}</div>
    </DashboardLayout>
  );

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1>
            <p className="text-sm text-gray-500 mt-1">{t('subtitle')}</p>
          </div>
          {canManage && (
            <button onClick={() => { setFormData(emptyForm); setShowForm(true); }} className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066]">
              <Plus size={16} /> {t('addEntry')}
            </button>
          )}
        </div>

        {/* সম্মিলিত ব্যালেন্স */}
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 flex items-center gap-3">
          <div className="w-10 h-10 bg-[#1D6A3A]/10 rounded-lg flex items-center justify-center"><Wallet size={20} className="text-[#1D6A3A]" /></div>
          <div>
            <p className="text-xs text-gray-500">{t('combinedBalanceNote')}</p>
            <p className="text-xl font-bold text-[#1D6A3A]">{fundAggLoaded ? `৳${combinedBalance.toLocaleString()}` : '…'}</p>
          </div>
        </div>

        {/* Fund Tabs */}
        <div className="flex gap-2 flex-wrap">
          {(['zakat', 'fitra', 'sadakah'] as FundType[]).map(f => {
            const totals = fundTotals(f);
            const active = activeFund === f;
            return (
              <button
                key={f}
                onClick={() => changeFund(f)}
                className={`flex-1 min-w-[160px] text-left p-4 rounded-xl border transition-colors ${active ? 'bg-[#1B4F72] border-[#1B4F72] text-white' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-300'}`}
              >
                <p className={`text-sm font-semibold ${active ? 'text-white' : 'text-gray-800'}`}>{FUND_LABELS[f]}</p>
                <p className={`text-lg font-bold mt-1 ${active ? 'text-white' : totals.balance >= 0 ? 'text-green-600' : 'text-red-600'}`}>৳{totals.balance.toLocaleString()}</p>
              </button>
            );
          })}
        </div>

        {/* Active Fund Summary */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-green-100 rounded-lg flex items-center justify-center"><TrendingUp size={20} className="text-green-600" /></div>
              <div><p className="text-xs text-gray-500">{FUND_LABELS[activeFund]} — {t('statTotalIncome')}</p><p className="text-xl font-bold text-green-700">৳{activeTotals.income.toLocaleString()}</p></div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-red-100 rounded-lg flex items-center justify-center"><TrendingDown size={20} className="text-red-600" /></div>
              <div><p className="text-xs text-gray-500">{FUND_LABELS[activeFund]} — {t('statTotalExpense')}</p><p className="text-xl font-bold text-red-700">৳{activeTotals.expense.toLocaleString()}</p></div>
            </div>
          </div>
          <div className={`bg-white rounded-xl p-4 shadow-sm border ${activeTotals.balance >= 0 ? 'border-green-200' : 'border-red-200'}`}>
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${activeTotals.balance >= 0 ? 'bg-blue-100' : 'bg-red-100'}`}><HandCoins size={20} className={activeTotals.balance >= 0 ? 'text-blue-600' : 'text-red-600'} /></div>
              <div><p className="text-xs text-gray-500">{FUND_LABELS[activeFund]} — {t('statBalance')}</p><p className={`text-xl font-bold ${activeTotals.balance >= 0 ? 'text-blue-700' : 'text-red-700'}`}>৳{Math.abs(activeTotals.balance).toLocaleString()}</p></div>
            </div>
          </div>
        </div>

        {/* Filter */}
        <div className="flex items-center gap-2 flex-wrap">
          {(['all', 'income', 'expense'] as const).map(f => (
            <button key={f} onClick={() => changeFilter(f)} className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${filterType === f ? 'bg-[#1B4F72] text-white' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-50'}`}>
              {f === 'all' ? t('filterAll') : f === 'income' ? t('income') : t('expense')}
            </button>
          ))}
          {filterType === 'all' && <span className="text-xs text-gray-400">{t('recentEntriesHint')}</span>}
        </div>

        {/* Table */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-100">
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">{t('colDate')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700">{t('colDescription')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('colCategory')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('colVoucher')}</th>
                  <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('colType')}</th>
                  <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('colAmount')}</th>
                  {canVoid && <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('actions')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {activeEntries.length === 0 ? (
                  <tr><td colSpan={canVoid ? 7 : 6} className="py-4"><EmptyState icon={HandCoins} title={t('noRecordsInFund', { fund: FUND_LABELS[activeFund] })} compact /></td></tr>
                ) : activeEntries.map(entry => (
                  <tr key={entry.id} className={`hover:bg-gray-50 group ${entry.isVoided ? 'opacity-60' : ''}`}>
                    <td className="px-4 py-3 text-gray-600 text-xs sticky left-0 z-10 bg-white group-hover:bg-gray-50">{entry.date}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">
                      {entry.description || '—'}
                      {entry.entryKind === 'reversal' && (
                        <span className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-orange-100 text-orange-700"><RotateCcw size={10} /> {t('reversalBadge')}</span>
                      )}
                      {entry.isVoided && (
                        <span className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-gray-200 text-gray-600"><Ban size={10} /> {t('voidedBadge')}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-gray-600 hidden sm:table-cell">{entry.category}</td>
                    <td className="px-4 py-3 text-gray-400 text-xs hidden md:table-cell">{entry.voucherNumber || '—'}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${entry.type === 'income' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                        {entry.type === 'income' ? t('income') : t('expense')}
                      </span>
                    </td>
                    <td className={`px-4 py-3 text-right font-semibold ${(entry.amount || 0) < 0 ? 'text-orange-600' : entry.type === 'income' ? 'text-green-700' : 'text-red-700'}`}>
                      {(entry.amount || 0) < 0 ? '' : entry.type === 'income' ? '+' : '-'}৳{Math.abs(entry.amount || 0).toLocaleString()}
                    </td>
                    {canVoid && (
                      <td className="px-4 py-3 text-center">
                        {!entry.isVoided && entry.entryKind !== 'reversal' && (
                          <button onClick={() => setVoidTarget(entry)} className="text-xs text-red-600 hover:text-red-800 font-medium inline-flex items-center gap-1">
                            <Ban size={12} /> {t('voidBtn')}
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filterType !== 'all' && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 text-sm">
              <span className="text-gray-500">{t('pageInfo', { page: pageIndex + 1, count: entries.length })}</span>
              <div className="flex items-center gap-2">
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
      </div>

      {/* Add Entry Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowForm(false)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md">
            <div className="p-5 border-b border-gray-100">
              <h2 className="text-lg font-semibold text-gray-900">{t('newEntryTitle', { fund: FUND_LABELS[activeFund] })}</h2>
            </div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div className="flex gap-2">
                {(['income', 'expense'] as const).map(entryType => (
                  <button key={entryType} type="button" onClick={() => setFormData(p => ({ ...p, type: entryType, category: '' }))}
                    className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${formData.type === entryType ? (entryType === 'income' ? 'bg-green-600 text-white border-green-600' : 'bg-red-600 text-white border-red-600') : 'bg-white text-gray-600 border-gray-300'}`}>
                    {entryType === 'income' ? t('income') : t('expense')}
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('categoryRequired')}</label>
                <select required value={formData.category} onChange={e => setFormData(p => ({ ...p, category: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  <option value="">{t('selectCategory')}</option>
                  {(formData.type === 'income' ? FUND_INCOME_CATEGORIES[activeFund] : FUND_EXPENSE_CATEGORIES[activeFund]).map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('descriptionLabel')}</label>
                <input value={formData.description} onChange={e => setFormData(p => ({ ...p, description: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" placeholder={t('descriptionPlaceholder')} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('amountTakaRequired')}</label>
                  <input type="number" required min="0" value={formData.amount} onChange={e => setFormData(p => ({ ...p, amount: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('dateLabel')}</label>
                  <input type="date" value={formData.date} onChange={e => setFormData(p => ({ ...p, date: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('paymentMethodLabel')}</label>
                <select value={formData.paymentMethod} onChange={e => setFormData(p => ({ ...p, paymentMethod: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  <option value="cash">{t('paymentCash')}</option>
                  <option value="bkash">{t('paymentBkash')}</option>
                  <option value="nagad">{t('paymentNagad')}</option>
                  <option value="bank">{t('paymentBank')}</option>
                </select>
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setShowForm(false)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
                <button type="submit" disabled={saving} className="flex-1 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium disabled:opacity-50">
                  {saving ? tc('saving') : tc('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Void/Reversal Modal — Blueprint v1.0 R08 / v1.1 §4.7 — accounts/page.tsx-এর সাথে অভিন্ন প্যাটার্ন */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => !voiding && setVoidTarget(null)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md">
            <div className="p-5 border-b border-gray-100">
              <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2"><Ban size={18} className="text-red-600" /> {t('voidModalTitle')}</h2>
              <p className="text-xs text-gray-500 mt-1">{t('voidModalNote')}</p>
            </div>
            <form onSubmit={handleVoid} className="p-5 space-y-4">
              <div className="bg-gray-50 rounded-lg p-3 text-sm">
                <p className="text-gray-700"><span className="font-medium">{voidTarget.description || voidTarget.category}</span></p>
                <p className={`font-semibold ${voidTarget.type === 'income' ? 'text-green-700' : 'text-red-700'}`}>৳{(voidTarget.amount || 0).toLocaleString()}</p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('voidReasonLabel')}</label>
                <textarea required value={voidReason} onChange={e => setVoidReason(e.target.value)} rows={2} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#E74C3C]/30 focus:border-[#E74C3C]" placeholder={t('voidReasonPlaceholder')} />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('voidPasswordLabel')}</label>
                <PasswordInput required value={voidPassword} onChange={setVoidPassword} inputClassName="w-full border border-gray-300 rounded-lg px-3 py-2 pr-11 text-sm focus:outline-none focus:ring-2 focus:ring-[#E74C3C]/30 focus:border-[#E74C3C]" />
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" disabled={voiding} onClick={() => setVoidTarget(null)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
                <button type="submit" disabled={voiding} className="flex-1 py-2 bg-red-600 text-white rounded-lg text-sm font-medium disabled:opacity-50">
                  {voiding ? t('voidProcessing') : t('voidConfirm')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
