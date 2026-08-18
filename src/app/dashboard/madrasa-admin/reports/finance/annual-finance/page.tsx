'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, TrendingUp, TrendingDown } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';

interface MonthlyData {
  month: number;
  income: number;
  expense: number;
  balance: number;
}

function annualFinanceExcelColumns(t: (k: string) => string, monthsFull: string[]): ExportColumn<MonthlyData>[] {
  return [
    { header: t('pages.annual-finance.colMonth'), accessor: r => monthsFull[r.month] },
    { header: t('pages.annual-finance.colIncomeTk'), accessor: r => r.income },
    { header: t('pages.annual-finance.colExpenseTk'), accessor: r => r.expense },
    { header: t('pages.annual-finance.colBalanceTk'), accessor: r => r.balance },
  ];
}

export default function AnnualFinanceReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [data, setData] = useState<MonthlyData[]>([]);
  const [fetching, setFetching] = useState(false);
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  const MONTHS_FULL = [
    t('pages.annual-finance.month1'), t('pages.annual-finance.month2'), t('pages.annual-finance.month3'), t('pages.annual-finance.month4'),
    t('pages.annual-finance.month5'), t('pages.annual-finance.month6'), t('pages.annual-finance.month7'), t('pages.annual-finance.month8'),
    t('pages.annual-finance.month9'), t('pages.annual-finance.month10'), t('pages.annual-finance.month11'), t('pages.annual-finance.month12'),
  ];
  const MONTHS_BN = [
    t('pages.annual-finance.monthShort1'), t('pages.annual-finance.monthShort2'), t('pages.annual-finance.monthShort3'), t('pages.annual-finance.monthShort4'),
    t('pages.annual-finance.monthShort5'), t('pages.annual-finance.monthShort6'), t('pages.annual-finance.monthShort7'), t('pages.annual-finance.monthShort8'),
    t('pages.annual-finance.monthShort9'), t('pages.annual-finance.monthShort10'), t('pages.annual-finance.monthShort11'), t('pages.annual-finance.monthShort12'),
  ];

  useEffect(() => {
    if (!userData?.madrasahId) return;
    getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId)))
      .then(setSnap => {
        if (setSnap.docs.length > 0) {
          setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
        }
      });
  }, [userData?.madrasahId]);

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    setFetching(true);
    setData([]);
    try {
      const startDate = `${selectedYear}-01-01`;
      const endDate   = `${selectedYear}-12-31`;
      const mid = userData.madrasahId;

      const [incSnap, expSnap, feeSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.ACCOUNTS_INCOME),
          where('madrasahId', '==', mid),
          where('date', '>=', startDate),
          where('date', '<=', endDate),
          where('status', '==', 'active'),
        )),
        getDocs(query(collection(db, COLLECTIONS.ACCOUNTS_EXPENSE),
          where('madrasahId', '==', mid),
          where('date', '>=', startDate),
          where('date', '<=', endDate),
          where('status', '==', 'active'),
        )),
        getDocs(query(collection(db, COLLECTIONS.STUDENT_FEES),
          where('madrasahId', '==', mid),
          where('paymentDate', '>=', startDate),
          where('paymentDate', '<=', endDate),
          where('status', '==', 'active'),
        )),
      ]);

      // Initialize monthly buckets
      const monthly: MonthlyData[] = Array.from({ length: 12 }, (_, i) => ({
        month: i,
        income: 0,
        expense: 0,
        balance: 0,
      }));

      incSnap.docs.forEach(d => {
        const docData = d.data() as { amount?: number; date?: string };
        if (!docData.date) return;
        const m = parseInt(docData.date.slice(5, 7)) - 1;
        monthly[m].income += docData.amount || 0;
      });

      feeSnap.docs.forEach(d => {
        const docData = d.data() as { amount?: number; paidAmount?: number; paymentDate?: string };
        if (!docData.paymentDate) return;
        const m = parseInt(docData.paymentDate.slice(5, 7)) - 1;
        monthly[m].income += docData.paidAmount || docData.amount || 0;
      });

      expSnap.docs.forEach(d => {
        const docData = d.data() as { amount?: number; date?: string };
        if (!docData.date) return;
        const m = parseInt(docData.date.slice(5, 7)) - 1;
        monthly[m].expense += docData.amount || 0;
      });

      monthly.forEach(m => { m.balance = m.income - m.expense; });
      setData(monthly);
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, selectedYear]);

  const totalIncome  = data.reduce((s, m) => s + m.income, 0);
  const totalExpense = data.reduce((s, m) => s + m.expense, 0);
  const totalBalance = totalIncome - totalExpense;
  const maxIncome    = Math.max(...data.map(m => m.income), 1);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.annual-finance.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.annual-finance.subtitle')}</p>
          </div>
          {data.length > 0 && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-annual-finance"
                filename={`annual-finance-${selectedYear}`}
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={data}
                columns={annualFinanceExcelColumns(t, MONTHS_FULL)}
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-3 print:hidden">
          <select value={selectedYear} onChange={e => setSelectedYear(Number(e.target.value))}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
            {[2023, 2024, 2025, 2026, 2027].map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <button onClick={fetchData}
            className="px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060]">
            {t('pages.annual-finance.viewReportButton')}
          </button>
        </div>

        {fetching ? (
          <div className="space-y-3">
            <Skeleton height="h-32" rounded="rounded-xl" />
            <Skeleton height="h-48" rounded="rounded-xl" />
          </div>
        ) : data.length === 0 ? (
          <EmptyState title={t('pages.annual-finance.selectYearPrompt')} />
        ) : (
          <>
            {/* Annual totals */}
            <div className="grid grid-cols-3 gap-4">
              <div className="bg-white rounded-xl border border-green-200 p-4 text-center">
                <div className="flex items-center justify-center gap-1 text-green-600 mb-1">
                  <TrendingUp size={16} />
                  <span className="text-xs font-medium">{t('pages.annual-finance.totalIncomeLabel')}</span>
                </div>
                <p className="text-2xl font-bold text-green-700">৳{totalIncome.toLocaleString()}</p>
              </div>
              <div className="bg-white rounded-xl border border-red-200 p-4 text-center">
                <div className="flex items-center justify-center gap-1 text-red-500 mb-1">
                  <TrendingDown size={16} />
                  <span className="text-xs font-medium">{t('pages.annual-finance.totalExpenseLabel')}</span>
                </div>
                <p className="text-2xl font-bold text-red-600">৳{totalExpense.toLocaleString()}</p>
              </div>
              <div className={`rounded-xl border p-4 text-center ${totalBalance >= 0 ? 'border-blue-200 bg-blue-50' : 'border-red-200 bg-red-50'}`}>
                <p className="text-xs font-medium text-gray-500 mb-1">{t('pages.annual-finance.netBalanceLabel')}</p>
                <p className={`text-2xl font-bold ${totalBalance >= 0 ? 'text-blue-700' : 'text-red-700'}`}>
                  ৳{totalBalance.toLocaleString()}
                </p>
              </div>
            </div>

            {/* Visual bar chart */}
            <div className="bg-white rounded-xl border border-gray-200 p-5">
              <h2 className="text-sm font-semibold text-gray-700 mb-4">{t('pages.annual-finance.chartTitle', { year: selectedYear })}</h2>
              <div className="flex items-end gap-1.5 h-40">
                {data.map((m, i) => (
                  <div key={i} className="flex-1 flex flex-col items-center gap-1">
                    <div className="w-full flex flex-col justify-end gap-0.5" style={{ height: '120px' }}>
                      {/* Income bar */}
                      <div
                        className="w-full bg-green-400 rounded-t-sm transition-all"
                        style={{ height: `${maxIncome > 0 ? (m.income / maxIncome) * 100 : 0}px`, minHeight: m.income > 0 ? '2px' : '0' }}
                        title={t('pages.annual-finance.incomeTooltip', { amount: m.income.toLocaleString() })}
                      />
                    </div>
                    <span className="text-xs text-gray-500">{MONTHS_BN[i]}</span>
                  </div>
                ))}
              </div>
              <div className="flex items-center gap-4 mt-3 text-xs text-gray-500">
                <span className="flex items-center gap-1"><span className="w-3 h-3 bg-green-400 rounded-sm inline-block" /> {t('pages.annual-finance.incomeLegend')}</span>
              </div>
            </div>

            {/* Monthly table */}
            <div id="printable-annual-finance" className="bg-white rounded-xl border border-gray-200 table-wrapper">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                    <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">{t('pages.annual-finance.colMonth')}</th>
                    <th className="px-4 py-3 text-right">{t('pages.annual-finance.colIncome')}</th>
                    <th className="px-4 py-3 text-right">{t('pages.annual-finance.colExpense')}</th>
                    <th className="px-4 py-3 text-right">{t('pages.annual-finance.colBalance')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {data.map((m, i) => (
                    <tr key={i} className="hover:bg-gray-50 group">
                      <td className="px-4 py-3 font-medium text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{MONTHS_FULL[i]}</td>
                      <td className="px-4 py-3 text-right text-green-700 font-medium">
                        {m.income > 0 ? `৳${m.income.toLocaleString()}` : '—'}
                      </td>
                      <td className="px-4 py-3 text-right text-red-600">
                        {m.expense > 0 ? `৳${m.expense.toLocaleString()}` : '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {(m.income > 0 || m.expense > 0) ? (
                          <span className={`font-medium ${m.balance >= 0 ? 'text-blue-700' : 'text-red-700'}`}>
                            ৳{m.balance.toLocaleString()}
                          </span>
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-gray-50 font-bold border-t-2 border-gray-300 text-sm">
                    <td className="px-4 py-3 sticky left-0 z-10 bg-gray-50">{t('pages.annual-finance.totalRowLabel', { year: selectedYear })}</td>
                    <td className="px-4 py-3 text-right text-green-700">৳{totalIncome.toLocaleString()}</td>
                    <td className="px-4 py-3 text-right text-red-600">৳{totalExpense.toLocaleString()}</td>
                    <td className={`px-4 py-3 text-right ${totalBalance >= 0 ? 'text-blue-700' : 'text-red-700'}`}>
                      ৳{totalBalance.toLocaleString()}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
