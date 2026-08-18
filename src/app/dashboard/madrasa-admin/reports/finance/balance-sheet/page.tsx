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
interface IncomeDoc { amount: number; fundType?: string; }
interface ExpenseDoc { amount: number; fundType?: string; }
interface FeeDoc { amount: number; paidAmount?: number; feeType?: string; }
interface DonationDoc { amount: number; }

interface FundRow {
  name: string;
  income: number;
  expense: number;
  balance: number;
  color: string;
}

function balanceSheetExcelColumns(t: (k: string) => string): ExportColumn<FundRow>[] {
  return [
    { header: t('pages.balance-sheet.colFund'), accessor: r => r.name },
    { header: t('pages.balance-sheet.colTotalIncome'), accessor: r => r.income },
    { header: t('pages.balance-sheet.colTotalExpense'), accessor: r => r.expense },
    { header: t('pages.balance-sheet.colNetBalance'), accessor: r => r.balance },
  ];
}

export default function BalanceSheetReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [funds, setFunds] = useState<FundRow[]>([]);
  const [fetching, setFetching] = useState(false);
  const [asOf, setAsOf] = useState<string>(new Date().toLocaleDateString('bn-BD'));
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

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    setFetching(true);
    setFunds([]);
    try {
      const mid = userData.madrasahId;

      // Blueprint v1.0 §8.2 — Financial Balance Formula (all-time, cumulative —
      // Balance Sheet দেখায় একটি সময়বিন্দু পর্যন্ত সামগ্রিক ব্যালেন্স, কোনো
      // তারিখ ফিল্টার ছাড়া — মাসিক/বার্ষিক রিপোর্ট থেকে এখানেই পার্থক্য)
      const [incSnap, expSnap, feeSnap, donSnap, hostelFeeSnap, hostelExpSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.ACCOUNTS_INCOME), where('madrasahId','==',mid), where('status','==','active'))),
        getDocs(query(collection(db, COLLECTIONS.ACCOUNTS_EXPENSE), where('madrasahId','==',mid), where('status','==','active'))),
        getDocs(query(collection(db, COLLECTIONS.STUDENT_FEES), where('madrasahId','==',mid), where('status','==','active'))),
        // বাগ ফিক্স #১০ (সামঞ্জস্য) — donors collection-এ profile ও donation উভয় ধরনের
        // document থাকে; শুধু recordType='donation' গুলো যোগ করা হচ্ছে
        getDocs(query(collection(db, COLLECTIONS.DONORS), where('madrasahId','==',mid), where('status','==','active'), where('recordType','==','donation'))),
        getDocs(query(collection(db, COLLECTIONS.STUDENT_FEES), where('madrasahId','==',mid), where('feeType','==','boarding'), where('status','==','active'))),
        getDocs(query(collection(db, COLLECTIONS.HOSTEL_BAZAAR_EXPENSES), where('madrasahId','==',mid), where('status','==','active'))),
      ]);

      const generalIncome  = incSnap.docs.reduce((s, d) => s + ((d.data() as IncomeDoc).amount || 0), 0);
      const generalExpense = expSnap.docs.reduce((s, d) => s + ((d.data() as ExpenseDoc).amount || 0), 0);

      const feeIncome = feeSnap.docs
        .filter(d => (d.data() as FeeDoc).feeType !== 'boarding')
        .reduce((s, d) => { const data = d.data() as FeeDoc; return s + (data.paidAmount || data.amount || 0); }, 0);

      const zakatInc   = incSnap.docs.filter(d => (d.data() as IncomeDoc).fundType === 'zakat').reduce((s,d) => s + ((d.data() as IncomeDoc).amount || 0), 0);
      const zakatExp   = expSnap.docs.filter(d => (d.data() as ExpenseDoc).fundType === 'zakat').reduce((s,d) => s + ((d.data() as ExpenseDoc).amount || 0), 0);
      const fitraInc   = incSnap.docs.filter(d => (d.data() as IncomeDoc).fundType === 'fitra').reduce((s,d) => s + ((d.data() as IncomeDoc).amount || 0), 0);
      const fitraExp   = expSnap.docs.filter(d => (d.data() as ExpenseDoc).fundType === 'fitra').reduce((s,d) => s + ((d.data() as ExpenseDoc).amount || 0), 0);
      const sadakahInc = incSnap.docs.filter(d => (d.data() as IncomeDoc).fundType === 'sadakah').reduce((s,d) => s + ((d.data() as IncomeDoc).amount || 0), 0);
      const sadakahExp = expSnap.docs.filter(d => (d.data() as ExpenseDoc).fundType === 'sadakah').reduce((s,d) => s + ((d.data() as ExpenseDoc).amount || 0), 0);

      const donInc = donSnap.docs.reduce((s, d) => s + ((d.data() as DonationDoc).amount || 0), 0);

      // হোস্টেল তহবিল = T15(feeType='boarding') − T40 (Blueprint v1.0 §8.2 — ⚠️ T15-এর সব Fee নয়)
      const hostelInc = hostelFeeSnap.docs.reduce((s,d) => { const data = d.data() as FeeDoc; return s + (data.paidAmount || data.amount || 0); }, 0);
      const hostelExp = hostelExpSnap.docs.reduce((s,d) => s + (((d.data()) as {amount?: number}).amount || 0), 0);

      setFunds([
        { name: t('pages.balance-sheet.fundGeneral'),  income: generalIncome + feeIncome - zakatInc - fitraInc - sadakahInc, expense: generalExpense - zakatExp - fitraExp - sadakahExp, balance: 0, color: 'blue' },
        { name: t('pages.balance-sheet.fundZakat'),   income: zakatInc,   expense: zakatExp,   balance: 0, color: 'green' },
        { name: t('pages.balance-sheet.fundFitra'),   income: fitraInc,   expense: fitraExp,   balance: 0, color: 'teal' },
        { name: t('pages.balance-sheet.fundSadakah'),    income: sadakahInc, expense: sadakahExp, balance: 0, color: 'emerald' },
        { name: t('pages.balance-sheet.fundDonation'),  income: donInc,     expense: 0,          balance: 0, color: 'purple' },
        { name: t('pages.balance-sheet.fundHostel'), income: hostelInc,  expense: hostelExp,  balance: 0, color: 'orange' },
      ].map(f => ({ ...f, balance: f.income - f.expense })));

      setAsOf(new Date().toLocaleDateString('bn-BD', { year: 'numeric', month: 'long', day: 'numeric' }));
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, t]);

  const colorMap: Record<string, string> = {
    blue:'border-blue-200 bg-blue-50', green:'border-green-200 bg-green-50',
    teal:'border-teal-200 bg-teal-50', emerald:'border-emerald-200 bg-emerald-50',
    purple:'border-purple-200 bg-purple-50', orange:'border-orange-200 bg-orange-50',
  };

  const totalIncome  = funds.reduce((s, f) => s + f.income, 0);
  const totalExpense = funds.reduce((s, f) => s + f.expense, 0);
  const netBalance   = totalIncome - totalExpense;

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800"><ChevronLeft size={22} /></Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.balance-sheet.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.balance-sheet.subtitle')}</p>
          </div>
          {funds.length > 0 && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-balance-sheet"
                filename="balance-sheet-report"
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={funds}
                columns={balanceSheetExcelColumns(t)}
              />
            </div>
          )}
        </div>

        {funds.length === 0 && (
          <div className="print:hidden">
            <button onClick={fetchData}
              className="px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060]">
              {t('pages.balance-sheet.generateButton')}
            </button>
          </div>
        )}

        {fetching ? (
          <SkeletonGrid count={6} height="h-28" cols="grid-cols-2" gap="gap-4" />
        ) : funds.length === 0 ? (
          <EmptyState title={t('pages.balance-sheet.promptGenerate')} />
        ) : (
          <>
            <p className="text-xs text-gray-500 -mt-2">{t('pages.balance-sheet.asOfLabel', { date: asOf })}</p>

            <div id="printable-balance-sheet" className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {funds.map(f => (
                <div key={f.name} className={`rounded-xl border p-4 ${colorMap[f.color]}`}>
                  <h3 className="font-semibold text-gray-800 text-sm mb-3">{f.name}</h3>
                  <div className="space-y-1.5 text-sm">
                    <div className="flex justify-between">
                      <span className="text-gray-500">{t('pages.balance-sheet.totalIncomeLabel')}</span>
                      <span className="font-medium text-green-700">৳{f.income.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">{t('pages.balance-sheet.totalExpenseLabel')}</span>
                      <span className="font-medium text-red-600">৳{f.expense.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between border-t border-gray-200 pt-1.5 mt-1.5">
                      <span className="font-semibold text-gray-700">{t('pages.balance-sheet.netBalanceLabel')}</span>
                      <span className={`font-bold ${f.balance >= 0 ? 'text-green-700' : 'text-red-700'}`}>
                        ৳{f.balance.toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="bg-[#1B4F72] text-white rounded-xl p-5">
              <h3 className="font-semibold mb-3">{t('pages.balance-sheet.overallSummaryTitle')}</h3>
              <div className="grid grid-cols-3 gap-4 text-center">
                <div>
                  <p className="text-2xl font-bold">৳{totalIncome.toLocaleString()}</p>
                  <p className="text-sm opacity-80">{t('pages.balance-sheet.overallTotalIncome')}</p>
                </div>
                <div>
                  <p className="text-2xl font-bold">৳{totalExpense.toLocaleString()}</p>
                  <p className="text-sm opacity-80">{t('pages.balance-sheet.overallTotalExpense')}</p>
                </div>
                <div>
                  <p className={`text-2xl font-bold ${netBalance >= 0 ? 'text-green-300' : 'text-red-300'}`}>
                    ৳{netBalance.toLocaleString()}
                  </p>
                  <p className="text-sm opacity-80">{t('pages.balance-sheet.overallNetBalance')}</p>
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
