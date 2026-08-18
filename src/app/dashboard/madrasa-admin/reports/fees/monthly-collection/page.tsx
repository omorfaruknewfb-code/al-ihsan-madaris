'use client';

import { useTranslations } from 'next-intl';
import { useState, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
interface FeeRecord {
  id: string;
  amount: number;
  paidAmount?: number;
  feeType: string;
  paymentDate: string;
  collectedBy?: string;
  waiverAmount?: number;
}

const FEE_TYPES = ['monthly','admission','exam','boarding','library','other'];

function getFeeTypeLabel(t: (k: string) => string, feeType: string): string {
  const keys: Record<string, string> = {
    monthly:   'pages.monthly-collection.feeTypeMonthly',
    admission: 'pages.monthly-collection.feeTypeAdmission',
    exam:      'pages.monthly-collection.feeTypeExam',
    boarding:  'pages.monthly-collection.feeTypeBoarding',
    library:   'pages.monthly-collection.feeTypeLibrary',
    other:     'pages.monthly-collection.feeTypeOther',
  };
  return keys[feeType] ? t(keys[feeType]) : feeType;
}

interface MonthlyCollectionRow {
  section: string;
  label: string;
  count: string | number;
  waiver: number;
  amount: number;
}

function monthlyCollectionExcelColumns(t: (k: string) => string): ExportColumn<MonthlyCollectionRow>[] {
  return [
    { header: t('pages.monthly-collection.colSection'), accessor: r => r.section },
    { header: t('pages.monthly-collection.colNameDate'), accessor: r => r.label },
    { header: t('pages.monthly-collection.colCount'), accessor: r => r.count },
    { header: t('pages.monthly-collection.colWaiverTk'), accessor: r => r.waiver },
    { header: t('pages.monthly-collection.colAmountTk'), accessor: r => r.amount },
  ];
}

export default function MonthlyCollectionReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [fees, setFees] = useState<FeeRecord[]>([]);
  const [fetching, setFetching] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  const MONTHS = [
    t('pages.monthly-collection.month1'), t('pages.monthly-collection.month2'), t('pages.monthly-collection.month3'), t('pages.monthly-collection.month4'),
    t('pages.monthly-collection.month5'), t('pages.monthly-collection.month6'), t('pages.monthly-collection.month7'), t('pages.monthly-collection.month8'),
    t('pages.monthly-collection.month9'), t('pages.monthly-collection.month10'), t('pages.monthly-collection.month11'), t('pages.monthly-collection.month12'),
  ];

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    setFetching(true);
    setFees([]);
    try {
      const startDate = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-01`;
      const lastDay   = new Date(selectedYear, selectedMonth + 1, 0).getDate();
      const endDate   = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-${lastDay}`;

      const [snap, setSnap] = await Promise.all([
        getDocs(query(
          collection(db, COLLECTIONS.STUDENT_FEES),
          where('madrasahId', '==', userData.madrasahId),
          where('paymentDate', '>=', startDate),
          where('paymentDate', '<=', endDate),
          where('status', '==', 'active'),
        )),
        getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId))),
      ]);
      setFees(snap.docs.map(d => ({ id: d.id, ...d.data() })) as FeeRecord[]);
      if (setSnap.docs.length > 0) {
        setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
      }
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, selectedMonth, selectedYear]);

  // Group by fee type
  const byType: Record<string, { count: number; total: number; waiver: number }> = {};
  FEE_TYPES.forEach(ft => { byType[ft] = { count: 0, total: 0, waiver: 0 }; });
  fees.forEach(f => {
    const ft = f.feeType in byType ? f.feeType : 'other';
    byType[ft].count++;
    byType[ft].total += f.paidAmount || f.amount || 0;
    byType[ft].waiver += f.waiverAmount || 0;
  });

  // Daily breakdown
  const byDay: Record<string, number> = {};
  fees.forEach(f => {
    byDay[f.paymentDate] = (byDay[f.paymentDate] || 0) + (f.paidAmount || f.amount || 0);
  });
  const dailyData = Object.entries(byDay).sort(([a], [b]) => a.localeCompare(b));

  const grandTotal = fees.reduce((s, f) => s + (f.paidAmount || f.amount || 0), 0);
  const totalWaiver = fees.reduce((s, f) => s + (f.waiverAmount || 0), 0);

  // Excel/CSV-এর জন্য দুই section-কে flat row list-এ combine করা হচ্ছে
  const exportRows: MonthlyCollectionRow[] = [
    ...FEE_TYPES.filter(ft => byType[ft].count > 0).map(ft => ({
      section: t('pages.monthly-collection.sectionByType'),
      label: getFeeTypeLabel(t, ft),
      count: byType[ft].count,
      waiver: byType[ft].waiver,
      amount: byType[ft].total,
    })),
    ...dailyData.map(([date, amount]) => ({
      section: t('pages.monthly-collection.sectionDaily'),
      label: date,
      count: '—',
      waiver: 0,
      amount,
    })),
  ];

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800"><ChevronLeft size={22} /></Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.monthly-collection.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.monthly-collection.subtitle')}</p>
          </div>
          {fees.length > 0 && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-monthly-collection"
                filename={`monthly-collection-${selectedYear}-${selectedMonth + 1}`}
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={exportRows}
                columns={monthlyCollectionExcelColumns(t)}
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
            {t('pages.monthly-collection.viewReportButton')}
          </button>
        </div>

        {fetching ? (
          <SkeletonList count={3} height="h-12" rounded="rounded-lg" gap="space-y-2" />
        ) : fees.length === 0 && !fetching ? (
          <EmptyState title={t('pages.monthly-collection.noRecordsForMonth', { month: MONTHS[selectedMonth], year: selectedYear })} />
        ) : fees.length > 0 ? (
          <div id="printable-monthly-collection">
            {/* Summary */}
            <div className="grid grid-cols-3 gap-4">
              <div className="bg-white rounded-xl border border-green-200 p-4 text-center">
                <p className="text-2xl font-bold text-green-700">৳{grandTotal.toLocaleString()}</p>
                <p className="text-xs text-gray-500">{t('pages.monthly-collection.totalCollectedLabel')}</p>
              </div>
              <div className="bg-white rounded-xl border border-gray-200 p-4 text-center">
                <p className="text-2xl font-bold text-gray-700">{fees.length}</p>
                <p className="text-xs text-gray-500">{t('pages.monthly-collection.totalReceiptsLabel')}</p>
              </div>
              <div className="bg-white rounded-xl border border-yellow-200 p-4 text-center">
                <p className="text-2xl font-bold text-yellow-700">৳{totalWaiver.toLocaleString()}</p>
                <p className="text-xs text-gray-500">{t('pages.monthly-collection.totalWaiverLabel')}</p>
              </div>
            </div>

            {/* By type */}
            <div>
              <h2 className="text-sm font-semibold text-gray-700 mb-3">{t('pages.monthly-collection.sectionByType')}</h2>
              <div className="bg-white rounded-xl border border-gray-200 table-wrapper">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                      <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">{t('pages.monthly-collection.colFeeType')}</th>
                      <th className="px-4 py-3 text-right">{t('pages.monthly-collection.colReceiptCount')}</th>
                      <th className="px-4 py-3 text-right">{t('pages.monthly-collection.colWaiver')}</th>
                      <th className="px-4 py-3 text-right">{t('pages.monthly-collection.colCollected')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {FEE_TYPES.filter(ft => byType[ft].count > 0).map(ft => (
                      <tr key={ft} className="hover:bg-gray-50 group">
                        <td className="px-4 py-3 font-medium text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{getFeeTypeLabel(t, ft)}</td>
                        <td className="px-4 py-3 text-right text-gray-700">{byType[ft].count}</td>
                        <td className="px-4 py-3 text-right text-yellow-600">
                          {byType[ft].waiver > 0 ? `৳${byType[ft].waiver.toLocaleString()}` : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-medium text-green-700">৳{byType[ft].total.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-gray-50 font-semibold border-t-2 border-gray-200">
                      <td className="px-4 py-3 sticky left-0 z-10 bg-gray-50">{t('pages.monthly-collection.totalRow')}</td>
                      <td className="px-4 py-3 text-right">{fees.length}</td>
                      <td className="px-4 py-3 text-right text-yellow-600">৳{totalWaiver.toLocaleString()}</td>
                      <td className="px-4 py-3 text-right text-green-700">৳{grandTotal.toLocaleString()}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Daily breakdown */}
            {dailyData.length > 0 && (
              <div>
                <h2 className="text-sm font-semibold text-gray-700 mb-3">{t('pages.monthly-collection.sectionDaily')}</h2>
                <div className="bg-white rounded-xl border border-gray-200 table-wrapper">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                        <th className="px-4 py-3 text-left">{t('pages.monthly-collection.colDate')}</th>
                        <th className="px-4 py-3 text-right">{t('pages.monthly-collection.colCollected')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {dailyData.map(([date, amount]) => (
                        <tr key={date} className="hover:bg-gray-50">
                          <td className="px-4 py-3 text-gray-700">{date}</td>
                          <td className="px-4 py-3 text-right font-medium text-green-700">৳{amount.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </DashboardLayout>
  );
}
