'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import {
  collection, query, where, orderBy, limit, getDocs,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { getAggregateSum } from '@/lib/stats';
import { useAuth } from '@/contexts/AuthContext';
import {
  DollarSign, TrendingDown, TrendingUp, CheckCircle2, AlertTriangle,
  Wallet, FileEdit, ClipboardList,
} from 'lucide-react';
import { ICON_CHIP, ICON_SOLID } from '@/constants/iconColors';

// Blueprint v1.0 §২.৭ — Accountant Dashboard:
// আজকের আয়-ব্যয় summary, Cash Closing Status, বকেয়া Fee Top 10,
// Quick Entry shortcuts (Fee আদায়, Income entry, Expense entry)

interface DueFeeRow {
  id: string;
  studentName: string;
  dueAmount: number;
}

export function AccountantDashboard() {
  const { userData } = useAuth();
  const t = useTranslations('dashboard');
  const tc = useTranslations('common');
  const tAcc = useTranslations('accounts');

  const [todayIncome, setTodayIncome] = useState(0);
  const [todayExpense, setTodayExpense] = useState(0);
  const [cashClosingDone, setCashClosingDone] = useState<boolean | null>(null);
  const [topDue, setTopDue] = useState<DueFeeRow[]>([]);
  const [fetching, setFetching] = useState(true);

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    const mid = userData.madrasahId;
    const today = new Date().toISOString().split('T')[0];
    setFetching(true);
    try {
      const [incomeAgg, expenseAgg, closingSnap, dueSnap] = await Promise.all([
        getAggregateSum(db, 'accounts_income', mid, 'amount', [where('date', '==', today)]),
        getAggregateSum(db, 'accounts_expense', mid, 'amount', [where('date', '==', today)]),
        getDocs(query(
          collection(db, 'cash_closings'),
          where('madrasahId', '==', mid), where('status', '==', 'active'),
          where('date', '==', today), limit(1)
        )),
        getDocs(query(
          collection(db, 'student_fees'),
          where('madrasahId', '==', mid), where('status', '==', 'active'),
          where('paymentStatus', 'in', ['unpaid', 'partial']),
          orderBy('dueAmount', 'desc'), limit(10)
        )).catch(() => null), // কম্পোজিট index deploy না থাকলেও dashboard যেন ভেঙে না পড়ে
      ]);
      setTodayIncome(incomeAgg.total);
      setTodayExpense(expenseAgg.total);
      setCashClosingDone(!closingSnap.empty);
      if (dueSnap) {
        setTopDue(dueSnap.docs.map(d => ({
          id: d.id,
          studentName: d.data().studentName || '',
          dueAmount: d.data().dueAmount || 0,
        })));
      }
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId]);

  // standard async data-fetch-on-mount pattern; setState calls happen inside
  // fetchData after awaits, not synchronously in the effect body.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { fetchData().catch(e => console.error(e)); }, [fetchData]);

  const statCards = [
    { label: t('todayIncome'), value: `৳${todayIncome.toLocaleString()}`, icon: <TrendingUp size={22} />, color: ICON_SOLID.success },
    { label: t('todayExpense'), value: `৳${todayExpense.toLocaleString()}`, icon: <TrendingDown size={22} />, color: 'bg-red-500' },
    { label: t('netToday'), value: `৳${(todayIncome - todayExpense).toLocaleString()}`, icon: <DollarSign size={22} />, color: ICON_SOLID.primary },
  ];

  const quickLinks = [
    { href: '/dashboard/madrasa-admin/fees', label: t('collectFeeAction'), icon: <DollarSign size={18} />, color: ICON_CHIP.accent },
    { href: '/dashboard/madrasa-admin/accounts?type=income', label: t('incomeEntryAction'), icon: <TrendingUp size={18} />, color: ICON_CHIP.success },
    { href: '/dashboard/madrasa-admin/accounts?type=expense', label: t('expenseEntryAction'), icon: <FileEdit size={18} />, color: ICON_CHIP.danger },
    { href: '/dashboard/madrasa-admin/accounts/cash-closing', label: tAcc('cashClosing'), icon: <Wallet size={18} />, color: ICON_CHIP.primary },
  ];

  return (
    <div className="space-y-6">
      {/* Welcome */}
      <div className="bg-gradient-to-r from-[#1B4F72] to-[#2E86AB] rounded-2xl p-6 text-white">
        <h1 className="text-2xl font-bold mb-1">{t('accountantGreeting', { name: userData?.name?.split(' ')[0] || '' })}</h1>
        <p className="text-blue-200 text-sm">{t('accountantSubtitle')}</p>
      </div>

      {/* Cash Closing Status */}
      <div className={`rounded-xl p-4 flex items-center gap-3 border ${cashClosingDone ? 'bg-green-50 border-green-200' : 'bg-amber-50 border-amber-200'}`}>
        {cashClosingDone ? (
          <CheckCircle2 size={20} className="text-green-600 flex-shrink-0" />
        ) : (
          <AlertTriangle size={20} className="text-amber-600 flex-shrink-0" />
        )}
        <p className={`text-sm font-medium flex-1 ${cashClosingDone ? 'text-green-800' : 'text-amber-800'}`}>
          {fetching ? tc('loading') : (cashClosingDone ? t('cashClosingDone') : t('cashClosingPending'))}
        </p>
        {!cashClosingDone && (
          <Link href="/dashboard/madrasa-admin/accounts/cash-closing" className="text-sm font-medium text-amber-700 underline flex-shrink-0">
            {t('goToCashClosing')}
          </Link>
        )}
      </div>

      {/* Today Income/Expense/Net */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {statCards.map((card, i) => (
          <div key={i} className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className={`w-10 h-10 ${card.color} rounded-lg flex items-center justify-center text-white mb-3`}>
              {card.icon}
            </div>
            <p className="text-2xl font-bold text-gray-900">
              {fetching ? <span className="inline-block w-20 h-7 skeleton rounded" /> : card.value}
            </p>
            <p className="text-xs text-gray-500 mt-1">{card.label}</p>
          </div>
        ))}
      </div>

      {/* Quick Entry Shortcuts */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
        <h2 className="font-semibold text-gray-900 mb-4">{t('quickEntryTitle')}</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {quickLinks.map((link, i) => (
            <Link key={i} href={link.href} className={`flex flex-col items-center gap-2 p-4 rounded-xl ${link.color} hover:opacity-80 transition-opacity`}>
              {link.icon}
              <span className="text-xs font-medium text-center leading-tight">{link.label}</span>
            </Link>
          ))}
        </div>
      </div>

      {/* Top 10 Due Fees */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
        <div className="flex items-center gap-2 mb-4">
          <ClipboardList size={18} className="text-gray-400" />
          <h2 className="font-semibold text-gray-900">{t('topDueTitle')}</h2>
        </div>
        {fetching ? (
          <div className="space-y-2">
            {[...Array(3)].map((_, i) => <div key={i} className="h-8 skeleton rounded" />)}
          </div>
        ) : topDue.length === 0 ? (
          <p className="text-sm text-gray-400 text-center py-6">{t('topDueEmpty')}</p>
        ) : (
          <ul className="divide-y divide-gray-50">
            {topDue.map(row => (
              <li key={row.id} className="flex items-center justify-between py-2.5">
                <span className="text-sm text-gray-800">{row.studentName}</span>
                <span className="text-sm font-semibold text-red-600">৳{row.dueAmount.toLocaleString()}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
