'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

import { SkeletonGrid } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
interface IncomeDoc { amount: number; date: string; category?: string; fundType?: string; description?: string; }
interface ExpenseDoc { amount: number; date: string; category?: string; fundType?: string; description?: string; expenseCategory?: string; }
interface FeeDoc { amount: number; paidAmount?: number; paymentDate: string; feeType?: string; }
interface DonationDoc { amount: number; donationDate?: string; date?: string; }

interface FundSummary {
  name: string;
  income: number;
  expense: number;
  balance: number;
  color: string;
}

function monthlyFinanceExcelColumns(t: (k: string) => string): ExportColumn<FundSummary>[] {
  return [
    { header: t('pages.monthly-finance.colFund'), accessor: r => r.name },
    { header: t('pages.monthly-finance.colIncome'), accessor: r => r.income },
    { header: t('pages.monthly-finance.colExpense'), accessor: r => r.expense },
    { header: t('pages.monthly-finance.colBalance'), accessor: r => r.balance },
  ];
}

export default function MonthlyFinanceReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [funds, setFunds] = useState<FundSummary[]>([]);
  const [fetching, setFetching] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});
  const MONTHS = [
    t('pages.monthly-finance.month1'), t('pages.monthly-finance.month2'), t('pages.monthly-finance.month3'), t('pages.monthly-finance.month4'),
    t('pages.monthly-finance.month5'), t('pages.monthly-finance.month6'), t('pages.monthly-finance.month7'), t('pages.monthly-finance.month8'),
    t('pages.monthly-finance.month9'), t('pages.monthly-finance.month10'), t('pages.monthly-finance.month11'), t('pages.monthly-finance.month12'),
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
    setFunds([]);
    try {
      const startDate = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-01`;
      const lastDay   = new Date(selectedYear, selectedMonth + 1, 0).getDate();
      const endDate   = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-${lastDay}`;
      const mid = userData.madrasahId;

      const [incSnap, expSnap, feeSnap, donSnap, hostelFeeSnap, hostelExpSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.ACCOUNTS_INCOME),  where('madrasahId','==',mid), where('date','>=',startDate), where('date','<=',endDate), where('status','==','active'))),
        getDocs(query(collection(db, COLLECTIONS.ACCOUNTS_EXPENSE), where('madrasahId','==',mid), where('date','>=',startDate), where('date','<=',endDate), where('status','==','active'))),
        getDocs(query(collection(db, COLLECTIONS.STUDENT_FEES),     where('madrasahId','==',mid), where('paymentDate','>=',startDate), where('paymentDate','<=',endDate), where('status','==','active'))),
        // বাগ ফিক্স #১০ — donors collection-এ profile ও donation উভয় ধরনের document থাকে;
        // আগে recordType/date filter ছাড়া পুরো collection আনা হতো এবং শুধু client-side reduce-এ
        // তারিখ মেলানো হতো। এখন Firestore query-তেই recordType='donation' + মাসের তারিখ সীমা
        // filter করা হচ্ছে — সঠিক ও দক্ষ উভয়ই।
        getDocs(query(collection(db, COLLECTIONS.DONORS), where('madrasahId','==',mid), where('status','==','active'), where('recordType','==','donation'), where('date','>=',startDate), where('date','<=',endDate))),
        getDocs(query(collection(db, COLLECTIONS.STUDENT_FEES),     where('madrasahId','==',mid), where('feeType','==','boarding'), where('paymentDate','>=',startDate), where('paymentDate','<=',endDate), where('status','==','active'))),
        getDocs(query(collection(db, COLLECTIONS.HOSTEL_BAZAAR_EXPENSES), where('madrasahId','==',mid), where('date','>=',startDate), where('date','<=',endDate), where('status','==','active'))),
      ]);

      // General fund
      const generalIncome  = incSnap.docs.reduce((s, d) => s + ((d.data() as IncomeDoc).amount || 0), 0);
      const generalExpense = expSnap.docs.reduce((s, d) => s + ((d.data() as ExpenseDoc).amount || 0), 0);
      // Fee income → add to general (non-boarding)
      const feeIncome = feeSnap.docs.filter(d => (d.data() as FeeDoc).feeType !== 'boarding')
        .reduce((s, d) => { const data = d.data() as FeeDoc; return s + (data.paidAmount || data.amount || 0); }, 0);

      // Zakat/Fitra/Sadakah from income by fundType
      const zakatInc  = incSnap.docs.filter(d => (d.data() as IncomeDoc).fundType === 'zakat').reduce((s,d) => s + ((d.data() as IncomeDoc).amount || 0), 0);
      const zakatExp  = expSnap.docs.filter(d => (d.data() as ExpenseDoc).fundType === 'zakat').reduce((s,d) => s + ((d.data() as ExpenseDoc).amount || 0), 0);
      const fitraInc  = incSnap.docs.filter(d => (d.data() as IncomeDoc).fundType === 'fitra').reduce((s,d) => s + ((d.data() as IncomeDoc).amount || 0), 0);
      const fitraExp  = expSnap.docs.filter(d => (d.data() as ExpenseDoc).fundType === 'fitra').reduce((s,d) => s + ((d.data() as ExpenseDoc).amount || 0), 0);
      const sadakahInc = incSnap.docs.filter(d => (d.data() as IncomeDoc).fundType === 'sadakah').reduce((s,d) => s + ((d.data() as IncomeDoc).amount || 0), 0);
      const sadakahExp = expSnap.docs.filter(d => (d.data() as ExpenseDoc).fundType === 'sadakah').reduce((s,d) => s + ((d.data() as ExpenseDoc).amount || 0), 0);

      // Donation
      const donInc = donSnap.docs.reduce((s, d) => {
        const data = d.data() as DonationDoc;
        const date = data.donationDate || data.date || '';
        if (date >= startDate && date <= endDate) return s + (data.amount || 0);
        return s;
      }, 0);

      // Hostel — Blueprint formula: T15(feeType='boarding') - T40
      const hostelInc = hostelFeeSnap.docs.reduce((s,d) => { const data = d.data() as FeeDoc; return s + (data.paidAmount || data.amount || 0); }, 0);
      const hostelExp = hostelExpSnap.docs.reduce((s,d) => s + (((d.data()) as {amount?: number}).amount || 0), 0);

      setFunds([
        { name: t('pages.monthly-finance.fundGeneral'), income: generalIncome + feeIncome - zakatInc - fitraInc - sadakahInc, expense: generalExpense - zakatExp - fitraExp - sadakahExp, balance: 0, color: 'blue' },
        { name: t('pages.monthly-finance.fundZakat'),  income: zakatInc,   expense: zakatExp,   balance: 0, color: 'green' },
        { name: t('pages.monthly-finance.fundFitra'),  income: fitraInc,   expense: fitraExp,   balance: 0, color: 'teal' },
        { name: t('pages.monthly-finance.fundSadakah'),   income: sadakahInc, expense: sadakahExp, balance: 0, color: 'emerald' },
        { name: t('pages.monthly-finance.fundDonation'), income: donInc,     expense: 0,          balance: 0, color: 'purple' },
        { name: t('pages.monthly-finance.fundHostel'),income: hostelInc,  expense: hostelExp,  balance: 0, color: 'orange' },
      ].map(f => ({ ...f, balance: f.income - f.expense })));
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, selectedMonth, selectedYear, t]);

  const colorMap: Record<string, string> = {
    blue:'border-blue-200 bg-blue-50', green:'border-green-200 bg-green-50',
    teal:'border-teal-200 bg-teal-50', emerald:'border-emerald-200 bg-emerald-50',
    purple:'border-purple-200 bg-purple-50', orange:'border-orange-200 bg-orange-50',
  };

  const grandIncome  = funds.reduce((s, f) => s + f.income, 0);
  const grandExpense = funds.reduce((s, f) => s + f.expense, 0);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800"><ChevronLeft size={22} /></Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.monthly-finance.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.monthly-finance.subtitle')}</p>
          </div>
          {funds.length > 0 && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-monthly-finance"
                filename={`monthly-finance-${selectedYear}-${selectedMonth + 1}`}
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={funds}
                columns={monthlyFinanceExcelColumns(t)}
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-3 print:hidden">
          <select value={selectedMonth} onChange={e => setSelectedMonth(Number(e.target.value))}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
            {MONTHS.map((m, i) => <option key={i} value={i}>{m}</option>)}
          </select>
          <select value={selectedYear} onChange={e => setSelectedYear(Number(e.target.value))}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
            {[2024,2025,2026,2027].map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <button onClick={fetchData}
            className="px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060]">
            {t('pages.monthly-finance.viewReportButton')}
          </button>
        </div>

        {fetching ? (
          <SkeletonGrid count={6} height="h-28" cols="grid-cols-2" gap="gap-4" />
        ) : funds.length === 0 ? (
          <EmptyState title={t('pages.monthly-finance.promptSelect')} />
        ) : (
          <>
            <div id="printable-monthly-finance" className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {funds.map(f => (
                <div key={f.name} className={`rounded-xl border p-4 ${colorMap[f.color]}`}>
                  <h3 className="font-semibold text-gray-800 text-sm mb-3">{f.name}</h3>
                  <div className="space-y-1.5 text-sm">
                    <div className="flex justify-between">
                      <span className="text-gray-500">{t('pages.monthly-finance.incomeLabel')}</span>
                      <span className="font-medium text-green-700">৳{f.income.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">{t('pages.monthly-finance.expenseLabel')}</span>
                      <span className="font-medium text-red-600">৳{f.expense.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between border-t border-gray-200 pt-1.5 mt-1.5">
                      <span className="font-semibold text-gray-700">{t('pages.monthly-finance.balanceLabel')}</span>
                      <span className={`font-bold ${f.balance >= 0 ? 'text-green-700' : 'text-red-700'}`}>
                        ৳{f.balance.toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Grand total */}
            <div className="bg-[#1B4F72] text-white rounded-xl p-5">
              <h3 className="font-semibold mb-3">{t('pages.monthly-finance.overallSummary', { month: MONTHS[selectedMonth], year: selectedYear })}</h3>
              <div className="grid grid-cols-3 gap-4 text-center">
                <div>
                  <p className="text-2xl font-bold">৳{grandIncome.toLocaleString()}</p>
                  <p className="text-sm opacity-80">{t('pages.monthly-finance.overallIncome')}</p>
                </div>
                <div>
                  <p className="text-2xl font-bold">৳{grandExpense.toLocaleString()}</p>
                  <p className="text-sm opacity-80">{t('pages.monthly-finance.overallExpense')}</p>
                </div>
                <div>
                  <p className={`text-2xl font-bold ${grandIncome - grandExpense >= 0 ? 'text-green-300' : 'text-red-300'}`}>
                    ৳{(grandIncome - grandExpense).toLocaleString()}
                  </p>
                  <p className="text-sm opacity-80">{t('pages.monthly-finance.overallNetBalance')}</p>
                </div>
              </div>
            </div>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
