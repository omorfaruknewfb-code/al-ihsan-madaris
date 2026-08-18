'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { COLLECTIONS } from '@/constants/collections';
import { TrendingUp, TrendingDown, Lock, LockOpen } from 'lucide-react';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton, SkeletonList } from '@/components/ui/Skeleton';

interface Transaction {
  id?: string;
  type: 'income' | 'expense';
  amount: number;
  category: string;
  description?: string;
  date: string;
  paymentMethod?: string;
  voucherNumber?: string;
}

interface CashClosingInfo {
  difference: number;
}

function dailyIncomeExpenseExcelColumns(t: (k: string) => string): ExportColumn<Transaction>[] {
  return [
    { header: t('pages.daily-income-expense.colDate'), accessor: r => r.date },
    { header: t('pages.daily-income-expense.colType'), accessor: r => r.type === 'income' ? t('pages.daily-income-expense.typeIncome') : t('pages.daily-income-expense.typeExpense') },
    { header: t('pages.daily-income-expense.colCategory'), accessor: r => r.category },
    { header: t('pages.daily-income-expense.colDescription'), accessor: r => r.description || '—' },
    { header: t('pages.daily-income-expense.colAmount'), accessor: r => r.amount },
    { header: t('pages.daily-income-expense.colMethod'), accessor: r => r.paymentMethod || '—' },
    { header: t('pages.daily-income-expense.colVoucher'), accessor: r => r.voucherNumber || '—' },
  ];
}

export default function DailyIncomeExpenseReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [fetching, setFetching] = useState(true);
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date(); d.setDate(1);
    return d.toISOString().split('T')[0];
  });
  const [toDate, setToDate] = useState(new Date().toISOString().split('T')[0]);
  const [filterType, setFilterType] = useState<'all' | 'income' | 'expense'>('all');
  // Cash Closing (T29) স্ট্যাটাস — কোন তারিখ ক্লোজড হয়েছে দেখানোর জন্য (Blueprint M11)
  const [closings, setClosings] = useState<Record<string, CashClosingInfo>>({});
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  useEffect(() => {
    if (!userData?.madrasahId) return;
    getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId)))
      .then(setSnap => {
        if (setSnap.docs.length > 0) {
          setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
        }
      });
  }, [userData?.madrasahId]);

  const [closingsLoaded, setClosingsLoaded] = useState(false);

  const fetchClosings = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const snap = await getDocs(query(
        collection(db, COLLECTIONS.CASH_CLOSINGS),
        where('madrasahId', '==', userData.madrasahId),
        where('status', '==', 'active'),
        where('date', '>=', fromDate),
        where('date', '<=', toDate),
      ));
      const map: Record<string, CashClosingInfo> = {};
      snap.docs.forEach(d => {
        const data = d.data() as { date: string; difference: number };
        map[data.date] = { difference: data.difference || 0 };
      });
      setClosings(map);
    } finally {
      setClosingsLoaded(true);
    }
  }, [userData, fromDate, toDate]);

  useEffect(() => {
    fetchClosings().catch(e => console.error(e));
  }, [fetchClosings]);

  const fetchReport = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const [incSnap, expSnap] = await Promise.all([
        getDocs(query(
          collection(db, 'accounts_income'),
          where('madrasahId', '==', mid), where('status', '==', 'active'),
          where('date', '>=', fromDate), where('date', '<=', toDate),
        )),
        getDocs(query(
          collection(db, 'accounts_expense'),
          where('madrasahId', '==', mid), where('status', '==', 'active'),
          where('date', '>=', fromDate), where('date', '<=', toDate),
        )),
      ]);
      const inc = incSnap.docs.map(d => ({ id: d.id, type: 'income' as const, ...d.data() }));
      const exp = expSnap.docs.map(d => ({ id: d.id, type: 'expense' as const, ...d.data() }));
      const all = ([...inc, ...exp] as Transaction[])
        .filter(t => t.date >= fromDate && t.date <= toDate)
        .sort((a, b) => a.date.localeCompare(b.date));
      setTransactions(all as Transaction[]);
    } finally { setFetching(false); }
  }, [userData?.madrasahId, fromDate, toDate]);

  useEffect(() => { fetchReport(); }, [fetchReport]);

  const filtered = filterType === 'all' ? transactions : transactions.filter(t => t.type === filterType);
  const totalIncome = transactions.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const totalExpense = transactions.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  const balance = totalIncome - totalExpense;

  // Group by date
  const byDate = filtered.reduce((acc, t) => {
    if (!acc[t.date]) acc[t.date] = [];
    acc[t.date].push(t);
    return acc;
  }, {} as Record<string, Transaction[]>);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.daily-income-expense.title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{t('pages.daily-income-expense.subtitle')}</p>
          </div>
          <div className="no-print">
            <ReportExportBar
              printableElementId="printable-daily-income-expense"
              filename={`income-expense-${fromDate}-${toDate}`}
              madrasaNameBangla={settings.nameBangla || settings.name}
              madrasaAddress={settings.address}
              logoDataUrl={settings.logo}
              printedBy={userData?.name}
              rows={filtered}
              columns={dailyIncomeExpenseExcelColumns(t)}
            />
          </div>
        </div>

        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 flex flex-wrap gap-3 no-print">
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('pages.daily-income-expense.fromDateLabel')}</label>
            <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('pages.daily-income-expense.toDateLabel')}</label>
            <input type="date" value={toDate} onChange={e => setToDate(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('pages.daily-income-expense.typeLabel')}</label>
            <select value={filterType} onChange={e => setFilterType(e.target.value as 'all')}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
              <option value="all">{t('pages.daily-income-expense.typeAll')}</option>
              <option value="income">{t('pages.daily-income-expense.typeOnlyIncome')}</option>
              <option value="expense">{t('pages.daily-income-expense.typeOnlyExpense')}</option>
            </select>
          </div>
        </div>

        <div className="hidden print-header text-center mb-4">
          <h2 className="text-xl font-bold">{t('pages.daily-income-expense.brandFallback')}</h2>
          <p>{t('pages.daily-income-expense.printTitle')} | {fromDate} — {toDate}</p>
        </div>

        {/* Summary */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-sm flex items-center gap-3">
            <div className="w-9 h-9 bg-green-100 rounded-lg flex items-center justify-center flex-shrink-0">
              <TrendingUp size={18} className="text-green-600" />
            </div>
            <div>
              <p className="text-xs text-gray-500">{t('pages.daily-income-expense.statTotalIncome')}</p>
              <p className="text-lg font-bold text-green-700">৳{totalIncome.toLocaleString()}</p>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-sm flex items-center gap-3">
            <div className="w-9 h-9 bg-red-100 rounded-lg flex items-center justify-center flex-shrink-0">
              <TrendingDown size={18} className="text-red-600" />
            </div>
            <div>
              <p className="text-xs text-gray-500">{t('pages.daily-income-expense.statTotalExpense')}</p>
              <p className="text-lg font-bold text-red-700">৳{totalExpense.toLocaleString()}</p>
            </div>
          </div>
          <div className={`bg-white rounded-xl p-4 border shadow-sm flex items-center gap-3 ${balance >= 0 ? 'border-blue-200' : 'border-red-200'}`}>
            <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${balance >= 0 ? 'bg-blue-100' : 'bg-red-100'}`}>
              <TrendingUp size={18} className={balance >= 0 ? 'text-blue-600' : 'text-red-600'} />
            </div>
            <div>
              <p className="text-xs text-gray-500">{t('pages.daily-income-expense.statNetBalance')}</p>
              <p className={`text-lg font-bold ${balance >= 0 ? 'text-blue-700' : 'text-red-700'}`}>
                {balance >= 0 ? '+' : '-'}৳{Math.abs(balance).toLocaleString()}
              </p>
            </div>
          </div>
        </div>

        {/* Grouped by Date */}
        {fetching ? (
          <SkeletonList count={5} height="h-12" rounded="rounded-xl" />
        ) : Object.keys(byDate).length === 0 ? (
          <div className="bg-white rounded-xl border border-gray-100">
            <EmptyState title={t('pages.daily-income-expense.noTransactions')} />
          </div>
        ) : (
          <div id="printable-daily-income-expense" className="space-y-4">
            {Object.entries(byDate).map(([date, txns]) => {
              const dayInc = txns.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
              const dayExp = txns.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
              const closingInfo = closings[date];
              return (
                <div key={date} className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
                  <div className="px-5 py-3 bg-gray-50 border-b border-gray-100 flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-gray-900">{date}</span>
                      {!closingsLoaded ? (
                        <Skeleton width="w-20" height="h-4" rounded="rounded-full" className="inline-block" />
                      ) : closingInfo ? (
                        closingInfo.difference === 0 ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700">
                            <Lock size={10} /> {t('pages.daily-income-expense.closedMatched')}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-orange-100 text-orange-700">
                            <Lock size={10} /> {t('pages.daily-income-expense.closedMismatch', { amount: Math.abs(closingInfo.difference).toLocaleString() })}
                          </span>
                        )
                      ) : (
                        <Link href={`/dashboard/madrasa-admin/accounts/cash-closing?date=${date}`} className="no-print inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-500 hover:bg-gray-200">
                          <LockOpen size={10} /> {t('pages.daily-income-expense.notClosed')}
                        </Link>
                      )}
                    </div>
                    <div className="flex gap-4 text-xs">
                      <span className="text-green-600 font-medium">{t('pages.daily-income-expense.dayIncome')}: ৳{dayInc.toLocaleString()}</span>
                      <span className="text-red-600 font-medium">{t('pages.daily-income-expense.dayExpense')}: ৳{dayExp.toLocaleString()}</span>
                    </div>
                  </div>
                  <div className="divide-y divide-gray-50">
                    {txns.map((t, i) => (
                      <div key={t.id || i} className="flex items-center gap-3 px-5 py-3 hover:bg-gray-50">
                        <div className={`w-2 h-2 rounded-full flex-shrink-0 ${t.type === 'income' ? 'bg-green-500' : 'bg-red-500'}`} />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-gray-900">{t.category}</p>
                          {t.description && <p className="text-xs text-gray-500 truncate">{t.description}</p>}
                        </div>
                        {t.voucherNumber && (
                          <span className="text-xs text-gray-400 hidden sm:block">{t.voucherNumber}</span>
                        )}
                        <span className={`text-sm font-semibold ${t.type === 'income' ? 'text-green-700' : 'text-red-600'}`}>
                          {t.type === 'income' ? '+' : '-'}৳{t.amount.toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
