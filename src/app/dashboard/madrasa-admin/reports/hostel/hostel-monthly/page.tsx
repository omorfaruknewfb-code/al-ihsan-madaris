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
interface HostelAtt {
  date: string;
  studentId: string;
  presenceStatus: 'present' | 'absent';
  mealBreakfast?: boolean;
  mealLunch?: boolean;
  mealDinner?: boolean;
}

interface BazaarExp {
  date: string;
  amount: number;
  description?: string;
  category?: string;
}

interface FeeDoc {
  paidAmount?: number;
  amount: number;
  feeType: string;
  paymentDate: string;
}

interface HostelExportRow {
  section: string;
  label: string;
  value: string;
}

function hostelMonthlyExcelColumns(t: (k: string) => string): ExportColumn<HostelExportRow>[] {
  return [
    { header: t('pages.hostel-monthly.colSection'), accessor: r => r.section },
    { header: t('pages.hostel-monthly.colLabel'), accessor: r => r.label },
    { header: t('pages.hostel-monthly.colValue'), accessor: r => r.value },
  ];
}

function buildHostelExportRows(t: (k: string) => string, stats: {
  totalResidents: number; avgPresent: number; totalBkfst: number; totalLunch: number; totalDinner: number;
  hostelIncome: number; bazaarExpense: number; netBalance: number;
  dailyExpenses: Array<{ date: string; amount: number; description: string }>;
} | null): HostelExportRow[] {
  if (!stats) return [];
  const attSection = t('pages.hostel-monthly.sectionAttendanceSummary');
  const finSection = t('pages.hostel-monthly.sectionFinanceSummary');
  const rows: HostelExportRow[] = [
    { section: attSection, label: t('pages.hostel-monthly.totalResidentsLabel'), value: String(stats.totalResidents) },
    { section: attSection, label: t('pages.hostel-monthly.avgPresentLabel'), value: String(stats.avgPresent) },
    { section: attSection, label: t('pages.hostel-monthly.totalBreakfastLabel'), value: String(stats.totalBkfst) },
    { section: attSection, label: t('pages.hostel-monthly.totalLunchLabel'), value: String(stats.totalLunch) },
    { section: attSection, label: t('pages.hostel-monthly.totalDinnerLabel'), value: String(stats.totalDinner) },
    { section: finSection, label: t('pages.hostel-monthly.hostelIncomeLabel'), value: `৳${stats.hostelIncome.toLocaleString()}` },
    { section: finSection, label: t('pages.hostel-monthly.bazaarExpenseLabel'), value: `৳${stats.bazaarExpense.toLocaleString()}` },
    { section: finSection, label: t('pages.hostel-monthly.netBalanceLabel'), value: `৳${stats.netBalance.toLocaleString()}` },
  ];
  const dailySection = t('pages.hostel-monthly.sectionDailyBazaar');
  stats.dailyExpenses.forEach(exp => {
    rows.push({ section: dailySection, label: `${exp.date} — ${exp.description}`, value: `৳${exp.amount.toLocaleString()}` });
  });
  return rows;
}

export default function HostelMonthlyReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [fetching, setFetching] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  const MONTHS = [
    t('pages.hostel-monthly.month1'), t('pages.hostel-monthly.month2'), t('pages.hostel-monthly.month3'), t('pages.hostel-monthly.month4'),
    t('pages.hostel-monthly.month5'), t('pages.hostel-monthly.month6'), t('pages.hostel-monthly.month7'), t('pages.hostel-monthly.month8'),
    t('pages.hostel-monthly.month9'), t('pages.hostel-monthly.month10'), t('pages.hostel-monthly.month11'), t('pages.hostel-monthly.month12'),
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

  // Stats state
  const [stats, setStats] = useState<{
    totalResidents: number;
    avgPresent: number;
    totalBkfst: number;
    totalLunch: number;
    totalDinner: number;
    hostelIncome: number;
    bazaarExpense: number;
    netBalance: number;
    dailyExpenses: Array<{ date: string; amount: number; description: string }>;
  } | null>(null);

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    setFetching(true);
    setStats(null);
    try {
      const startDate = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-01`;
      const lastDay   = new Date(selectedYear, selectedMonth + 1, 0).getDate();
      const endDate   = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-${lastDay}`;
      const mid = userData.madrasahId;

      const [attSnap, expSnap, feeSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.HOSTEL_ATTENDANCE),
          where('madrasahId', '==', mid),
          where('date', '>=', startDate),
          where('date', '<=', endDate),
        )),
        getDocs(query(collection(db, COLLECTIONS.HOSTEL_BAZAAR_EXPENSES),
          where('madrasahId', '==', mid),
          where('date', '>=', startDate),
          where('date', '<=', endDate),
          where('status', '==', 'active'),
        )),
        getDocs(query(collection(db, COLLECTIONS.STUDENT_FEES),
          where('madrasahId', '==', mid),
          where('feeType', '==', 'boarding'),
          where('paymentDate', '>=', startDate),
          where('paymentDate', '<=', endDate),
          where('status', '==', 'active'),
        )),
      ]);

      // Attendance stats — T41 প্রকৃত structure: প্রতি ছাত্র-প্রতি তারিখ একটি পৃথক Document
      // (hostel/page.tsx ও attendance/page.tsx দেখুন — HATT_{studentId}_{date}, map নয়)
      let totalPresent = 0, totalBkfst = 0, totalLunch = 0, totalDinner = 0;
      const residentSet = new Set<string>();
      const dateSet = new Set<string>();
      attSnap.docs.forEach(d => {
        const data = d.data() as HostelAtt;
        residentSet.add(data.studentId);
        dateSet.add(data.date);
        if (data.presenceStatus === 'present') {
          totalPresent++;
          if (data.mealBreakfast) totalBkfst++;
          if (data.mealLunch) totalLunch++;
          if (data.mealDinner) totalDinner++;
        }
      });

      // Bazaar expenses
      const dailyExpenses: Array<{ date: string; amount: number; description: string }> = [];
      expSnap.docs.forEach(d => {
        const data = d.data() as BazaarExp;
        dailyExpenses.push({ date: data.date, amount: data.amount || 0, description: data.description || data.category || '—' });
      });
      dailyExpenses.sort((a, b) => a.date.localeCompare(b.date));
      const totalBazaar = expSnap.docs.reduce((s, d) => s + (((d.data()) as BazaarExp).amount || 0), 0);

      // Hostel fee income
      const hostelIncome = feeSnap.docs.reduce((s, d) => {
        const data = d.data() as FeeDoc;
        return s + (data.paidAmount || data.amount || 0);
      }, 0);

      const days = dateSet.size || 1;
      setStats({
        totalResidents: residentSet.size,
        avgPresent: Math.round(totalPresent / days),
        totalBkfst,
        totalLunch,
        totalDinner,
        hostelIncome,
        bazaarExpense: totalBazaar,
        netBalance: hostelIncome - totalBazaar,
        dailyExpenses,
      });
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, selectedMonth, selectedYear]);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.hostel-monthly.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.hostel-monthly.subtitle')}</p>
          </div>
          {stats && (
            <div className="ml-auto print:hidden">
              <ReportExportBar
                printableElementId="printable-hostel-monthly"
                filename={`hostel-monthly-${selectedYear}-${selectedMonth + 1}`}
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={buildHostelExportRows(t, stats)}
                columns={hostelMonthlyExcelColumns(t)}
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
            {t('pages.hostel-monthly.viewReportButton')}
          </button>
        </div>

        {fetching ? (
          <SkeletonGrid count={8} height="h-24" cols="grid-cols-2 sm:grid-cols-4" />
        ) : !stats ? (
          <div className="text-center py-12 text-gray-500">{t('pages.hostel-monthly.selectMonthYearPrompt')}</div>
        ) : (
          <div id="printable-hostel-monthly" className="space-y-5">
            {/* Attendance summary */}
            <div>
              <h2 className="text-sm font-semibold text-gray-700 mb-3">{t('pages.hostel-monthly.attendanceSectionTitle', { month: MONTHS[selectedMonth], year: selectedYear })}</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {[
                  { label: t('pages.hostel-monthly.totalResidentsLabel'),   value: stats.totalResidents, color: 'border-blue-200 bg-blue-50 text-blue-700' },
                  { label: t('pages.hostel-monthly.avgPresentLabel'), value: stats.avgPresent,     color: 'border-green-200 bg-green-50 text-green-700' },
                  { label: t('pages.hostel-monthly.totalBreakfastLabel'), value: stats.totalBkfst,  color: 'border-yellow-200 bg-yellow-50 text-yellow-700' },
                  { label: t('pages.hostel-monthly.totalLunchLabel'), value: stats.totalLunch,  color: 'border-orange-200 bg-orange-50 text-orange-700' },
                  { label: t('pages.hostel-monthly.totalDinnerLabel'),  value: stats.totalDinner,  color: 'border-purple-200 bg-purple-50 text-purple-700' },
                ].map(item => (
                  <div key={item.label} className={`rounded-xl border p-4 text-center ${item.color}`}>
                    <p className="text-2xl font-bold">{item.value}</p>
                    <p className="text-xs mt-0.5">{item.label}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Financial summary — Blueprint: T15(boarding) - T40 */}
            <div>
              <h2 className="text-sm font-semibold text-gray-700 mb-3">{t('pages.hostel-monthly.financeSectionTitle')}</h2>
              <div className="grid grid-cols-3 gap-4">
                <div className="bg-white rounded-xl border border-green-200 p-4 text-center">
                  <p className="text-xl font-bold text-green-700">৳{stats.hostelIncome.toLocaleString()}</p>
                  <p className="text-xs text-gray-500">{t('pages.hostel-monthly.hostelIncomeLabel')}</p>
                </div>
                <div className="bg-white rounded-xl border border-red-200 p-4 text-center">
                  <p className="text-xl font-bold text-red-600">৳{stats.bazaarExpense.toLocaleString()}</p>
                  <p className="text-xs text-gray-500">{t('pages.hostel-monthly.bazaarExpenseLabel')}</p>
                </div>
                <div className={`rounded-xl border p-4 text-center ${stats.netBalance >= 0 ? 'border-blue-200 bg-blue-50' : 'border-red-200 bg-red-50'}`}>
                  <p className={`text-xl font-bold ${stats.netBalance >= 0 ? 'text-blue-700' : 'text-red-700'}`}>
                    ৳{stats.netBalance.toLocaleString()}
                  </p>
                  <p className="text-xs text-gray-500">{t('pages.hostel-monthly.netBalanceLabel')}</p>
                </div>
              </div>
            </div>

            {/* Daily expenses */}
            {stats.dailyExpenses.length > 0 && (
              <div>
                <h2 className="text-sm font-semibold text-gray-700 mb-3">{t('pages.hostel-monthly.dailyBazaarSectionTitle')}</h2>
                <div className="bg-white rounded-xl border border-gray-200 table-wrapper">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                        <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                        <th className="px-4 py-3 text-left">{t('pages.hostel-monthly.colDate')}</th>
                        <th className="px-4 py-3 text-left">{t('pages.hostel-monthly.colDescCategory')}</th>
                        <th className="px-4 py-3 text-right">{t('pages.hostel-monthly.colAmount')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {stats.dailyExpenses.map((exp, i) => (
                        <tr key={i} className="hover:bg-gray-50 group">
                          <td className="px-4 py-3 text-gray-400 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{i + 1}</td>
                          <td className="px-4 py-3 text-gray-700">{exp.date}</td>
                          <td className="px-4 py-3 text-gray-600">{exp.description}</td>
                          <td className="px-4 py-3 text-right font-medium text-red-600">৳{exp.amount.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-gray-50 font-semibold border-t-2 border-gray-200">
                        <td className="px-4 py-3 sticky left-0 z-10 bg-gray-50" colSpan={3}>{t('pages.hostel-monthly.totalBazaarRow')}</td>
                        <td className="px-4 py-3 text-right text-red-700">৳{stats.bazaarExpense.toLocaleString()}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
